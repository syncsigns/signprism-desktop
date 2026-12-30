// The history on this computer: off until the person turns it on in Privacy. Text only (never video), the last 50
// results, newest first, in one file the system encrypts as it does the stored keys (safeStorage: the Keychain on a
// Mac, DPAPI on Windows). When the system cannot encrypt, or cannot read the file back, nothing is written: the
// English is never kept as plain text. A practice sample is never kept.
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { SafeStorageLike } from "./secrets";

export const HISTORY_MAX = 50;
/** As long as English the panel may send (ipc.ts). */
const MAX_ENGLISH = 20_000;
const MAX_APP = 200;

/** What happened to the English: typed into the app, left on the clipboard, opened as an email draft or a post. */
export type HistoryHow = "typed" | "clipboard" | "email" | "post";
const HOWS: readonly string[] = ["typed", "clipboard", "email", "post"];

export interface HistoryEntry {
  id: string;
  english: string;
  /** The app it was typed into, when known. */
  app: string | null;
  /** When, in ms since 1970. */
  at: number;
  how: HistoryHow;
}

export interface History {
  list(): HistoryEntry[];
  /** The new entry's id, or null when nothing was kept (off, practice, nothing to keep, or the file cannot be read). */
  add(r: { english: string; app: string | null; practice: boolean; how: HistoryHow }): string | null;
  /** False when it could not be deleted: the file cannot be read or written now. */
  remove(id: string): boolean;
  /** Deletes the file; false when it could not be deleted. */
  clear(): boolean;
  /**
   * History the person asked to delete is still on disk: a file while the history is off, or, once it is on again,
   * until a delete works (the old entries are in the list, and the window says why).
   */
  left(): boolean;
}

const isEntry = (e: unknown): e is HistoryEntry => {
  if (!e || typeof e !== "object") return false;
  const x = e as Record<string, unknown>;
  return (
    typeof x.id === "string" &&
    typeof x.english === "string" &&
    (x.app === null || typeof x.app === "string") &&
    typeof x.at === "number" &&
    typeof x.how === "string" &&
    HOWS.includes(x.how)
  );
};

/** `canWrite`: false once the person deleted their data and something was left (forgetData.ts): nothing is added. */
export function createHistory(o: { file: string; safeStorage: SafeStorageLike; isOn(): boolean; now(): number; newId(): string; canWrite?: () => boolean }): History {
  /** The last delete asked for did not work (memory only; with the history off, a file is enough to tell). */
  let clearFailed = false;
  /** The entries, or null when the file is there but cannot be read now (a locked keychain): then nothing is written. */
  const read = (): HistoryEntry[] | null => {
    if (!existsSync(o.file)) return [];
    try {
      const text = o.safeStorage.decryptString(readFileSync(o.file));
      const parsed: unknown = JSON.parse(text);
      return Array.isArray(parsed) ? parsed.filter(isEntry).slice(0, HISTORY_MAX) : [];
    } catch {
      return null;
    }
  };
  const write = (entries: HistoryEntry[]) => {
    if (entries.length === 0) return void rmSync(o.file, { force: true });
    if (!o.safeStorage.isEncryptionAvailable()) return;
    const tmp = `${o.file}.tmp`;
    writeFileSync(tmp, o.safeStorage.encryptString(JSON.stringify(entries)), { mode: 0o600 });
    if (process.platform !== "win32") chmodSync(tmp, 0o600);
    renameSync(tmp, o.file);
  };
  return {
    list: () => read() ?? [],
    add(r) {
      if (!o.isOn() || r.practice || !r.english.trim() || !o.safeStorage.isEncryptionAvailable()) return null;
      if (o.canWrite && !o.canWrite()) return null;
      const entries = read();
      if (entries === null) return null;
      const entry: HistoryEntry = { id: o.newId(), english: r.english.slice(0, MAX_ENGLISH), app: r.app ? r.app.slice(0, MAX_APP) : null, at: o.now(), how: r.how };
      write([entry, ...entries].slice(0, HISTORY_MAX));
      return entry.id;
    },
    remove(id) {
      const entries = read();
      if (!entries) return false;
      try {
        write(entries.filter((e) => e.id !== id));
        return true;
      } catch {
        return false;
      }
    },
    clear() {
      try {
        rmSync(o.file, { force: true });
        clearFailed = false;
        return true;
      } catch {
        clearFailed = true;
        return false;
      }
    },
    left: () => existsSync(o.file) && (clearFailed || !o.isOn()),
  };
}

/** How many takes' entries are remembered, for Undo to find. */
const REMEMBERED = 10;

/**
 * Keeps each result as it goes, for the main process. Best effort: nothing here may change what a send did, so every
 * failure (a full disk, a locked keychain, a file another program holds) is let go. Undo removes the entry of the text
 * it took out, Type it after Check included.
 */
export function createHistoryKeeper(o: { history: History; tell(): void }) {
  /**
   * Main's number for each take (unique in the run: the page's own numbers restart when it loads again) to its entry.
   */
  const entryOf = new Map<number, string>();
  const quietly = (fn: () => void) => {
    try {
      fn();
    } catch {
      // Best effort: the history is never the reason a send fails.
    }
  };
  return {
    kept(r: { english: string; run: number; practice: boolean; how: HistoryHow; app: string | null }) {
      quietly(() => {
        const id = o.history.add({ english: r.english, app: r.how === "typed" ? r.app : null, practice: r.practice, how: r.how });
        if (id === null) return;
        entryOf.set(r.run, id);
        for (const k of entryOf.keys()) if (entryOf.size > REMEMBERED) entryOf.delete(k);
      });
      quietly(o.tell);
    },
    undone(run: number) {
      const id = entryOf.get(run);
      if (id === undefined) return;
      entryOf.delete(run);
      quietly(() => o.history.remove(id));
      quietly(o.tell);
    },
  };
}
