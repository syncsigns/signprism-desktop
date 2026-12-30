// The video clips of a sign added by signing it (My signs): kept on this computer only, in the app's
// data folder (my-signs/<sign id>/), each file encrypted by the system as the history is (safeStorage: the Keychain on a
// Mac, DPAPI on Windows). At most 3 for each sign, the newest. Never sent anywhere again: nothing here reads a clip back
// for anything to send. Removing the sign (its name) removes its clips; "Delete my data" removes the folder
// (forgetData.ts). When the system cannot encrypt, nothing is written: a clip is never kept as it is.
import { existsSync, readdirSync } from "node:fs";
import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SafeStorageLike } from "./secrets";

/** The folder in the app's data folder; forgetData.ts deletes it by this name. */
export const CLIPS_FOLDER = "my-signs";
export const CLIPS_PER_SIGN = 3;

export interface MySignClips {
  /**
   * Keeps one clip of the sign, encrypted; the oldest beyond CLIPS_PER_SIGN go. True when this clip was kept. Nothing is
   * written when it cannot be encrypted, when writing has stopped, or when the sign is no longer in the settings (asked
   * before the write and again before the file is put in place).
   */
  save(signId: string, clip: Uint8Array, mimeType: string): Promise<boolean>;
  /** Deletes every clip of the sign. */
  remove(signId: string): Promise<void>;
  /** Deletes the clips of every sign not in `ids` (the settings' signs): a sign removed or pushed off the list. */
  keepOnly(ids: string[]): Promise<void>;
  /** How many clips are kept for the sign. */
  count(signId: string): number;
  /**
   * Whether clips of a removed sign could not be deleted, even after retries (a file held open on Windows): the settings
   * window says so. They are tried again at the next sweep (each settings save, and each start).
   */
  left(): boolean;
}

/** A sign's id as the app makes them (a UUID, or "sign-…"): letters, digits and dashes only, so it is one folder's name. */
export const isSignId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9-]{1,64}$/.test(id);

const checked = (id: string) => {
  if (!isSignId(id)) throw new Error("not a sign");
  return id;
};

/** A delete, tried again for a moment before it fails: a file held open for a moment (Windows) does not stop it. */
const removeFolder = (path: string) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

/**
 * `canWrite`: false once the person deleted their data and something was left (forgetData.ts): nothing is written.
 * `listed`: whether the sign is in the settings now: a clip of a sign removed meanwhile is not kept. `remove`: for tests.
 * Every save, remove and sweep runs in turn, one after another, so none of them sees another half done.
 */
export function createMySignClips(o: {
  folder: string;
  safeStorage: SafeStorageLike;
  canWrite?: () => boolean;
  listed?: (signId: string) => boolean;
  now?: () => number;
  remove?: (path: string) => Promise<void>;
}): MySignClips {
  const now = o.now ?? (() => Date.now());
  const removeAll = o.remove ?? removeFolder;
  let made = 0;
  /** Signs whose clips could not be deleted. */
  const stuck = new Set<string>();
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };
  const folderOf = (id: string) => join(o.folder, checked(id));
  const filesOf = (id: string): string[] => {
    try {
      return readdirSync(folderOf(id)).filter((f) => f.endsWith(".bin")).sort();
    } catch {
      return [];
    }
  };
  const mayKeep = (id: string) => (!o.canWrite || o.canWrite()) && (!o.listed || o.listed(id));
  /** Deletes one sign's folder; what cannot be deleted is remembered, and tried again at the next sweep. */
  const drop = async (id: string) => {
    try {
      await removeAll(folderOf(id));
    } catch {
      // Said by left() below.
    }
    if (existsSync(folderOf(id))) stuck.add(id);
    else stuck.delete(id);
  };
  /** The folder itself, once no sign has a clip in it. */
  const tidyUp = async () => {
    try {
      if (existsSync(o.folder) && readdirSync(o.folder).length === 0) await removeFolder(o.folder);
    } catch {
      // Left as it is: an empty folder holds nothing.
    }
  };
  return {
    save: (signId, clip, mimeType) =>
      inTurn(async () => {
        const dir = folderOf(signId);
        if (!mayKeep(signId) || !o.safeStorage.isEncryptionAvailable()) return false;
        const sealed = o.safeStorage.encryptString(JSON.stringify({ mimeType, data: Buffer.from(clip).toString("base64") }));
        await mkdir(dir, { recursive: true, mode: 0o700 });
        // Names that sort by when they were kept: the newest last.
        const name = `${String(now()).padStart(15, "0")}-${String(made++).padStart(6, "0")}.bin`;
        const tmp = join(dir, `${name}.tmp`);
        await writeFile(tmp, sealed, { mode: 0o600 });
        if (process.platform !== "win32") await chmod(tmp, 0o600);
        // The person deleted their data, or removed the sign, while this was being written: nothing is kept.
        if (!mayKeep(signId)) {
          await rm(tmp, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
          if (filesOf(signId).length === 0) await drop(signId);
          await tidyUp();
          return false;
        }
        await rename(tmp, join(dir, name));
        const files = filesOf(signId);
        for (const old of files.slice(0, Math.max(0, files.length - CLIPS_PER_SIGN))) await rm(join(dir, old), { force: true, maxRetries: 5, retryDelay: 100 });
        return true;
      }),
    remove: (signId) =>
      inTurn(async () => {
        await drop(signId);
        await tidyUp();
      }),
    keepOnly: (ids) =>
      inTurn(async () => {
        let held: string[];
        try {
          held = readdirSync(o.folder);
        } catch {
          stuck.clear();
          return;
        }
        for (const id of held) if (!ids.includes(id) && isSignId(id)) await drop(id);
        for (const id of [...stuck]) if (ids.includes(id)) stuck.delete(id);
        await tidyUp();
      }),
    count: (signId) => filesOf(signId).length,
    left: () => stuck.size > 0,
  };
}
