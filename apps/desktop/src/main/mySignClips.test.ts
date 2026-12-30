import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { CLIPS_FOLDER, CLIPS_PER_SIGN, createMySignClips, isSignId } from "./mySignClips";
import type { SafeStorageLike } from "./secrets";

// Made-up bytes for the video, and a made-up safeStorage: the real keychain is never touched.
function fakeSafeStorage(available = true): SafeStorageLike {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (text) => Buffer.concat([Buffer.from("ENC1"), Buffer.from(text, "utf8").map((b) => b ^ 0x5a)]),
    decryptString: (data) => {
      if (data.subarray(0, 4).toString() !== "ENC1") throw new Error("cannot decrypt");
      return Buffer.from(data.subarray(4).map((b) => b ^ 0x5a)).toString("utf8");
    },
  };
}

const SIGN = "0b6c2a4e-1f3d-4c5b-9a8e-7d6c5b4a3f21";
const OTHER = "sign-mabc123-x1y2z3";
/** Bytes that stand for a video clip: a run anyone would see in the file if it were not encrypted. */
const clip = (n: number) => new Uint8Array(Buffer.from(`MADE-UP-VIDEO-CLIP-${n}-`.repeat(40)));

let data: string;
let writing: boolean;
let clock: number;
/** The signs in the settings now, as main answers for them. */
let listed: Set<string>;
const make = (safeStorage = fakeSafeStorage(), remove?: (path: string) => Promise<void>) =>
  createMySignClips({ folder: join(data, CLIPS_FOLDER), safeStorage, canWrite: () => writing, listed: (id) => listed.has(id), now: () => clock++, ...(remove ? { remove } : {}) });
beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), "signtype-my-signs-"));
  writing = true;
  listed = new Set([SIGN, OTHER]);
  clock = 1_000;
});
afterEach(() => rmSync(data, { recursive: true, force: true }));

const filesOf = (id: string) => (existsSync(join(data, CLIPS_FOLDER, id)) ? readdirSync(join(data, CLIPS_FOLDER, id)) : []);

describe("the video clips of a sign added by signing it", () => {
  test("kept in the app's data folder, encrypted: the video's bytes are not in the file as they are", async () => {
    const clips = make();
    await clips.save(SIGN, clip(1), "video/mp4");
    expect(clips.count(SIGN)).toBe(1);
    const [name] = filesOf(SIGN);
    const raw = readFileSync(join(data, CLIPS_FOLDER, SIGN, name!));
    expect(raw.includes(Buffer.from("MADE-UP-VIDEO-CLIP"))).toBe(false);
    expect(raw.includes(Buffer.from("video/mp4"))).toBe(false);
    // What the system's encryption gives back is the clip and its kind, whole.
    const kept = JSON.parse(fakeSafeStorage().decryptString(raw)) as { mimeType: string; data: string };
    expect(kept.mimeType).toBe("video/mp4");
    expect(new Uint8Array(Buffer.from(kept.data, "base64"))).toEqual(clip(1));
  });

  test("at most 3 for each sign: the newest are kept", async () => {
    const clips = make();
    for (let n = 1; n <= 5; n++) await clips.save(SIGN, clip(n), "video/webm");
    expect(CLIPS_PER_SIGN).toBe(3);
    expect(clips.count(SIGN)).toBe(3);
    const kept = filesOf(SIGN)
      .sort()
      .map((f) => JSON.parse(fakeSafeStorage().decryptString(readFileSync(join(data, CLIPS_FOLDER, SIGN, f)))) as { data: string })
      .map((k) => Buffer.from(k.data, "base64").toString().slice(0, 21));
    expect(kept).toEqual(["MADE-UP-VIDEO-CLIP-3-", "MADE-UP-VIDEO-CLIP-4-", "MADE-UP-VIDEO-CLIP-5-"]);
  });

  test("when the system cannot encrypt, or writing has stopped, nothing is written: a clip is never kept as it is", async () => {
    await make(fakeSafeStorage(false)).save(SIGN, clip(1), "video/mp4");
    expect(existsSync(join(data, CLIPS_FOLDER))).toBe(false);
    writing = false;
    await make().save(SIGN, clip(1), "video/mp4");
    expect(existsSync(join(data, CLIPS_FOLDER))).toBe(false);
  });

  test("removing the entry deletes its clips; the clips of every other sign stay", async () => {
    const clips = make();
    await clips.save(SIGN, clip(1), "video/mp4");
    await clips.save(OTHER, clip(2), "video/mp4");
    await clips.remove(SIGN);
    expect(clips.count(SIGN)).toBe(0);
    expect(existsSync(join(data, CLIPS_FOLDER, SIGN))).toBe(false);
    expect(clips.count(OTHER)).toBe(1);
  });

  test("the clips of signs no longer in the settings are deleted (a name removed, a sign pushed off the list)", async () => {
    const clips = make();
    await clips.save(SIGN, clip(1), "video/mp4");
    await clips.save(OTHER, clip(2), "video/mp4");
    await clips.keepOnly([OTHER]);
    expect(readdirSync(join(data, CLIPS_FOLDER))).toEqual([OTHER]);
    await clips.keepOnly([]);
    expect(existsSync(join(data, CLIPS_FOLDER))).toBe(false);
    // With nothing kept, there is nothing to do.
    await clips.keepOnly([]);
  });

  test("save says whether this clip was kept", async () => {
    const clips = make();
    expect(await clips.save(SIGN, clip(1), "video/mp4")).toBe(true);
    expect(await make(fakeSafeStorage(false)).save(SIGN, clip(2), "video/mp4")).toBe(false);
    listed.delete(SIGN);
    expect(await clips.save(SIGN, clip(3), "video/mp4")).toBe(false);
  });

  test("a sign removed while its clip is being written keeps nothing: removed before the write, or between the check and the write", async () => {
    // Removed from the settings, and its clips swept, while the clip was on its way: the sweep and the save run in turn.
    const clips = make();
    const saving = clips.save(SIGN, clip(1), "video/mp4");
    listed.delete(SIGN);
    const sweeping = clips.keepOnly([OTHER]);
    await Promise.all([saving, sweeping]);
    expect(existsSync(join(data, CLIPS_FOLDER, SIGN))).toBe(false);
    // Removed between the check and the write (here, while it is encrypted): the save checks again before it keeps it.
    listed.add(SIGN);
    const late = make({ ...fakeSafeStorage(), encryptString: (text) => (listed.delete(SIGN), fakeSafeStorage().encryptString(text)) });
    expect(await late.save(SIGN, clip(2), "video/mp4")).toBe(false);
    expect(existsSync(join(data, CLIPS_FOLDER, SIGN))).toBe(false);
  });

  test("a clip being saved is never swept away with an empty folder by a remove running at the same time", async () => {
    const clips = make();
    for (let round = 0; round < 20; round++) {
      await Promise.all([clips.save(SIGN, clip(round), "video/mp4"), clips.remove(OTHER), clips.keepOnly([SIGN]), clips.save(SIGN, clip(round + 100), "video/mp4")]);
      expect(clips.count(SIGN)).toBe(Math.min(CLIPS_PER_SIGN, (round + 1) * 2));
    }
  });

  test("clips that could not be deleted are said to be left; the next sweep deletes them, and then none are left", async () => {
    let failing = 1;
    const clips = make(fakeSafeStorage(), async (path) => {
      if (path.endsWith(SIGN) && failing-- > 0) throw Object.assign(new Error("busy"), { code: "EBUSY" });
      await rm(path, { recursive: true, force: true });
    });
    await clips.save(SIGN, clip(1), "video/mp4");
    listed.delete(SIGN);
    await clips.keepOnly([OTHER]);
    expect(clips.left()).toBe(true);
    expect(clips.count(SIGN)).toBe(1);
    // At the next settings save, or the next start.
    await clips.keepOnly([OTHER]);
    expect(clips.left()).toBe(false);
    expect(existsSync(join(data, CLIPS_FOLDER, SIGN))).toBe(false);
    // The same through remove.
    failing = 1;
    listed.add(SIGN);
    await clips.save(SIGN, clip(2), "video/mp4");
    await clips.remove(SIGN);
    expect(clips.left()).toBe(true);
    await clips.remove(SIGN);
    expect(clips.left()).toBe(false);
  });

  test("a sign's id is only ever a name of letters, digits and dashes: nothing can be written outside the folder", async () => {
    expect(isSignId(SIGN)).toBe(true);
    expect(isSignId(OTHER)).toBe(true);
    for (const bad of ["", "../secrets", "a/b", "a\\b", ".", "x".repeat(65), "a b"]) expect(isSignId(bad)).toBe(false);
    const clips = make();
    await expect(clips.save("../outside", clip(1), "video/mp4")).rejects.toThrow();
    await expect(clips.remove("../outside")).rejects.toThrow();
    expect(readdirSync(data)).toEqual([]);
  });
});
