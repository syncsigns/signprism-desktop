import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createHistory, createHistoryKeeper, HISTORY_MAX } from "./history";
import type { SafeStorageLike } from "./secrets";

// Made-up English only, and a made-up safeStorage: the real keychain is never touched.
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

let dir: string;
let file: string;
let on: boolean;
let clock: number;
let ids: number;
const make = (safeStorage = fakeSafeStorage()) =>
  createHistory({ file, safeStorage, isOn: () => on, now: () => clock++, newId: () => `h${ids++}` });
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "signtype-history-"));
  file = join(dir, "history.bin");
  on = true;
  clock = 1_000;
  ids = 0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const ENGLISH = "I can meet on Friday at the made-up place.";

test("with history off, nothing about a result is written to disk", () => {
  on = false;
  make().add({ english: ENGLISH, app: "TextEdit", practice: false, how: "typed" });
  expect(readdirSync(dir)).toEqual([]);
  expect(make().list()).toEqual([]);
});

test("a practice sample is never kept", () => {
  make().add({ english: ENGLISH, app: "TextEdit", practice: true, how: "typed" });
  expect(readdirSync(dir)).toEqual([]);
});

test("kept as text only, newest first, encrypted: the English is not in the file as text", () => {
  const h = make();
  h.add({ english: ENGLISH, app: "TextEdit", practice: false, how: "typed" });
  h.add({ english: "Second one.", app: null, practice: false, how: "typed" });
  expect(h.list()).toEqual([
    { id: "h1", english: "Second one.", app: null, at: 1_001, how: "typed" },
    { id: "h0", english: ENGLISH, app: "TextEdit", at: 1_000, how: "typed" },
  ]);
  const raw = readFileSync(file);
  expect(raw.toString("utf8")).not.toContain("Friday");
  expect(raw.toString("latin1")).not.toContain("Friday");
  expect(Buffer.from(raw.toString("utf8"), "base64").toString("utf8")).not.toContain("Friday");
  // Another run reads it back.
  expect(make().list()).toHaveLength(2);
});

test(`only the last ${HISTORY_MAX} are kept`, () => {
  const h = make();
  for (let i = 0; i < HISTORY_MAX + 5; i++) h.add({ english: `Take ${i}.`, app: null, practice: false, how: "typed" });
  const list = h.list();
  expect(list).toHaveLength(HISTORY_MAX);
  expect(list[0]!.english).toBe(`Take ${HISTORY_MAX + 4}.`);
  expect(list.at(-1)!.english).toBe("Take 5.");
});

test("one entry is deleted, then all; all deleted leaves no file", () => {
  const h = make();
  h.add({ english: "One.", app: null, practice: false, how: "typed" });
  h.add({ english: "Two.", app: null, practice: false, how: "typed" });
  h.remove("h0");
  expect(h.list().map((e) => e.english)).toEqual(["Two."]);
  h.clear();
  expect(h.list()).toEqual([]);
  expect(existsSync(file)).toBe(false);
});

test("when the system cannot encrypt, nothing is kept, never as plain text", () => {
  const h = make(fakeSafeStorage(false));
  h.add({ english: ENGLISH, app: null, practice: false, how: "typed" });
  expect(readdirSync(dir)).toEqual([]);
  expect(h.list()).toEqual([]);
});

test("a file that cannot be read is an empty history, not an error", () => {
  const h = make();
  h.add({ english: ENGLISH, app: null, practice: false, how: "typed" });
  expect(createHistory({ file, safeStorage: { ...fakeSafeStorage(), decryptString: () => { throw new Error("locked"); } }, isOn: () => true, now: () => 0, newId: () => "x" }).list()).toEqual([]);
});

test("add gives the new entry's id, or null when nothing was kept; each entry says what happened to the English", () => {
  const h = make();
  expect(h.add({ english: "Typed.", app: "TextEdit", practice: false, how: "typed" })).toBe("h0");
  expect(h.add({ english: "Left.", app: null, practice: false, how: "clipboard" })).toBe("h1");
  expect(h.add({ english: "Drafted.", app: null, practice: false, how: "email" })).toBe("h2");
  expect(h.add({ english: "Sample.", app: null, practice: true, how: "typed" })).toBeNull();
  expect(h.list().map((e) => e.how)).toEqual(["email", "clipboard", "typed"]);
  on = false;
  expect(h.add({ english: "Off.", app: null, practice: false, how: "typed" })).toBeNull();
});

test("a history that cannot be deleted says so: clear answers false and the file is still there", () => {
  mkdirSync(file);
  on = false;
  const h = make();
  expect(h.left()).toBe(true);
  expect(h.clear()).toBe(false);
  expect(h.left()).toBe(true);
  rmSync(file, { recursive: true });
  expect(h.clear()).toBe(true);
  expect(h.left()).toBe(false);
});

test("turned on again after a delete that failed, the old entries are still said to be there until a delete works", () => {
  const h = make();
  h.add({ english: "Old.", app: null, practice: false, how: "typed" });
  // On, with its own entries, nothing is left over.
  expect(h.left()).toBe(false);
  rmSync(file);
  mkdirSync(file);
  on = false;
  expect(h.clear()).toBe(false);
  on = true;
  expect(h.left()).toBe(true);
  rmSync(file, { recursive: true });
  h.add({ english: "New.", app: null, practice: false, how: "typed" });
  expect(h.clear()).toBe(true);
  expect(h.left()).toBe(false);
});

test("a delete of one entry reports failure when the file cannot be read or written", () => {
  const h = make();
  h.add({ english: "One.", app: null, practice: false, how: "typed" });
  expect(h.remove("h0")).toBe(true);
  h.add({ english: "Two.", app: null, practice: false, how: "typed" });
  h.add({ english: "Three.", app: null, practice: false, how: "typed" });
  const locked = createHistory({ file, safeStorage: { ...fakeSafeStorage(), decryptString: () => { throw new Error("locked"); } }, isOn: () => true, now: () => 0, newId: () => "x" });
  expect(locked.remove("h1")).toBe(false);
  const broken = createHistory({ file, safeStorage: { ...fakeSafeStorage(), encryptString: () => { throw new Error("refused"); } }, isOn: () => true, now: () => 0, newId: () => "x" });
  expect(broken.remove("h1")).toBe(false);
  expect(h.list().map((e) => e.english)).toEqual(["Three.", "Two."]);
});


test("keeping is best effort: a read, a write or a delete that fails never throws to the send", () => {
  const broken: SafeStorageLike = { isEncryptionAvailable: () => true, encryptString: () => { throw new Error("keychain refused"); }, decryptString: () => { throw new Error("locked"); } };
  const tell = vi.fn();
  const keeper = createHistoryKeeper({ history: make(broken), tell });
  expect(() => keeper.kept({ english: ENGLISH, run: 1, practice: false, how: "typed", app: "TextEdit" })).not.toThrow();
  // A write that fails: the folder is gone.
  const lost = createHistory({ file: join(dir, "gone", "history.bin"), safeStorage: fakeSafeStorage(), isOn: () => true, now: () => 0, newId: () => "x" });
  const k2 = createHistoryKeeper({ history: lost, tell });
  expect(() => k2.kept({ english: ENGLISH, run: 2, practice: false, how: "typed", app: null })).not.toThrow();
  // Each part throwing outright.
  const throwing = { list: () => { throw new Error("read"); }, add: () => { throw new Error("add"); }, remove: () => { throw new Error("remove"); }, clear: () => false, left: () => true };
  const k3 = createHistoryKeeper({ history: throwing, tell: () => { throw new Error("tell"); } });
  expect(() => k3.kept({ english: ENGLISH, run: 3, practice: false, how: "typed", app: null })).not.toThrow();
  expect(() => k3.undone(3)).not.toThrow();
});

test("entries are found by main's number for the take, so a page that loaded again cannot reach another take's entry", () => {
  const h = make();
  const keeper = createHistoryKeeper({ history: h, tell: () => {} });
  keeper.kept({ english: "Before the reload.", run: 1, practice: false, how: "typed", app: null });
  // After a reload the page numbers its first take 1 again; main gives it 2. It was a practice sample, so not kept.
  keeper.kept({ english: "Sample.", run: 2, practice: true, how: "typed", app: null });
  keeper.undone(2);
  expect(h.list().map((e) => e.english)).toEqual(["Before the reload."]);
});

test("Undo removes the entry of the text it took out, once; other takes stay", () => {
  const h = make();
  const tell = vi.fn();
  const keeper = createHistoryKeeper({ history: h, tell });
  keeper.kept({ english: "First.", run: 1, practice: false, how: "typed", app: "TextEdit" });
  keeper.kept({ english: "Second.", run: 2, practice: false, how: "typed", app: "TextEdit" });
  keeper.undone(2);
  expect(h.list().map((e) => e.english)).toEqual(["First."]);
  // Unknown takes, and the same Undo twice, change nothing.
  keeper.undone(2);
  keeper.undone(9);
  expect(h.list().map((e) => e.english)).toEqual(["First."]);
  expect(tell).toHaveBeenCalled();
});

test("after the data was deleted and something was left, nothing is added to the history", () => {
  let open = true;
  const h = createHistory({ file, safeStorage: fakeSafeStorage(), isOn: () => on, now: () => clock++, newId: () => `h${ids++}`, canWrite: () => open });
  h.add({ english: "One.", app: "TextEdit", how: "typed", practice: false });
  rmSync(file);
  open = false;
  expect(h.add({ english: "Two.", app: "TextEdit", how: "typed", practice: false })).toBeNull();
  expect(existsSync(file)).toBe(false);
});
