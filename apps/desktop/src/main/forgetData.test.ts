import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { forgetData, restartArgs } from "./forgetData";
import { createSettingsStore } from "./settingsStore";
import type { ForgetDeps } from "./forgetData";
import { QUIT_RESTORE_MS } from "./typeAtCursor";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "signtype-forget-"));
  for (const f of ["settings.json", "settings.json.4242.tmp", "secrets.json", "history.bin", "history.bin.tmp", "Local State"]) writeFileSync(join(folder, f), "x");
  mkdirSync(join(folder, "Local Storage"));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

function deps(over: Partial<ForgetDeps> = {}) {
  const calls: string[] = [];
  const d: ForgetDeps = {
    folder,
    stopWriting: () => void calls.push("stop writing"),
    clearBrowser: async () => void calls.push("clear browser"),
    clipboardBack: async () => void calls.push("clipboard back"),
    restart: () => void calls.push("restart"),
    ...over,
  };
  return { d, calls };
}

describe("Delete my data from this computer", () => {
  test("writing stops first, the browser's storage is cleared, the app's own files go, then the app starts again", async () => {
    const t = deps();
    expect(await forgetData(t.d)).toEqual({ ok: true });
    expect(t.calls).toEqual(["stop writing", "clear browser", "clipboard back", "restart"]);
    // Only this app's own files; Chromium's own files in the folder are its to keep (their contents were cleared).
    expect(readdirSync(folder).sort()).toEqual(["Local State", "Local Storage"]);
  });

  test("the videophone number kept for voicemails goes with the settings: after, it is off with no number", async () => {
    const file = join(folder, "settings.json");
    createSettingsStore(file, "darwin").save({ videophone: { on: true, number: "212-555-0134" } });
    expect(createSettingsStore(file, "darwin").load().videophone).toEqual({ on: true, number: "212-555-0134" });
    expect(await forgetData(deps().d)).toEqual({ ok: true });
    expect(readdirSync(folder)).not.toContain("settings.json");
    expect(createSettingsStore(file, "darwin").load().videophone).toEqual({ on: false, number: "" });
  });

  test("a paste moments before: the restart waits until the person's clipboard is back, since the restart ends this run", async () => {
    let back = () => {};
    const t = deps({ clipboardBack: () => new Promise<void>((resolve) => (back = resolve)) });
    const done = forgetData(t.d);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(t.calls).toEqual(["stop writing", "clear browser"]);
    back();
    expect(await done).toEqual({ ok: true });
    expect(t.calls).toEqual(["stop writing", "clear browser", "restart"]);
  });

  test("the wait for the clipboard has the Quit's limit: then the restart goes on", async () => {
    vi.useFakeTimers();
    try {
      const t = deps({ clipboardBack: () => new Promise<void>(() => {}) });
      const done = forgetData(t.d);
      await vi.advanceTimersByTimeAsync(QUIT_RESTORE_MS - 1);
      expect(t.calls).not.toContain("restart");
      await vi.advanceTimersByTimeAsync(1);
      expect(await done).toEqual({ ok: true });
      expect(t.calls).toContain("restart");
    } finally {
      vi.useRealTimers();
    }
  });

  test("a file that cannot be deleted: no restart, and what is left is said by part; writing stays stopped", async () => {
    const t = deps({ remove: (path) => { if (path.endsWith("history.bin")) throw new Error("in use"); rmSync(path, { force: true }); } });
    expect(await forgetData(t.d)).toEqual({ ok: false, left: ["history"] });
    expect(t.calls).toEqual(["stop writing", "clear browser"]);
  });

  test("the browser's storage that cannot be cleared is said too; the files still go", async () => {
    const t = deps({ clearBrowser: async () => { throw new Error("no"); } });
    expect(await forgetData(t.d)).toEqual({ ok: false, left: ["browser"] });
    expect(readdirSync(folder)).not.toContain("secrets.json");
  });

  test("deleting the app's data deletes every video clip of the signs added by signing them, from an old folder left behind too", async () => {
    // Made-up bytes, in the folders the app keeps the video clips of added signs in (mySignClips.ts).
    for (const id of ["sign-one", "sign-two"]) {
      mkdirSync(join(folder, "my-signs", id), { recursive: true });
      writeFileSync(join(folder, "my-signs", id, "000000000001000-000000.bin"), "x");
    }
    const old = mkdtempSync(join(tmpdir(), "signtype-forget-old-"));
    try {
      mkdirSync(join(old, "my-signs", "sign-three"), { recursive: true });
      writeFileSync(join(old, "my-signs", "sign-three", "000000000001000-000000.bin"), "x");
      writeFileSync(join(old, "Preferences"), "x");
      const t = deps({ oldFolder: old });
      expect(await forgetData(t.d)).toEqual({ ok: true });
      expect(readdirSync(folder).sort()).toEqual(["Local State", "Local Storage"]);
      // From the old folder only the clips: nothing else of it is this app's to delete.
      expect(readdirSync(old)).toEqual(["Preferences"]);
    } finally {
      rmSync(old, { recursive: true, force: true });
    }
  });

  test("clips that cannot be deleted are said as their own part", async () => {
    mkdirSync(join(folder, "my-signs", "sign-one"), { recursive: true });
    const t = deps({ remove: (path) => { if (path.endsWith("my-signs")) throw new Error("in use"); rmSync(path, { force: true, recursive: true }); } });
    expect(await forgetData(t.d)).toEqual({ ok: false, left: ["mySigns"] });
  });

  test.each(["EACCES", "EIO"])("unreadable data (%s) cannot be reported as deleted", async (code) => {
    const t = deps({ list: () => { throw Object.assign(new Error(), { code }); } });
    expect(await forgetData(t.d)).toEqual({ ok: false, left: ["secrets", "history", "settings", "mySigns"] });
    expect(t.calls).not.toContain("restart");
    expect(readdirSync(folder)).toContain("settings.json");
  });

  test("nothing there to delete is not a failure", async () => {
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder);
    const t = deps();
    expect(await forgetData(t.d)).toEqual({ ok: true });
  });
});

// Final desktop review M6: the restart ends this run, and with it a video on its way; a quit asks first, and so does this.
describe("while a video is on its way", () => {
  test("it asks first, before anything is deleted; Keep sending deletes nothing and does not restart", async () => {
    const t = deps({ sending: () => true, askWhileSending: async () => (t.calls.push("asked"), false) });
    expect(await forgetData(t.d)).toEqual({ ok: false, kept: "sending" });
    expect(t.calls).toEqual(["asked"]);
    expect(readdirSync(folder)).toContain("settings.json");
  });

  test("Delete anyway deletes it all and starts again, as with nothing on its way", async () => {
    const t = deps({ sending: () => true, askWhileSending: async () => (t.calls.push("asked"), true) });
    expect(await forgetData(t.d)).toEqual({ ok: true });
    expect(t.calls).toEqual(["asked", "stop writing", "clear browser", "clipboard back", "restart"]);
  });

  test("a question that cannot be shown deletes nothing: the video is never dropped unasked", async () => {
    const t = deps({ sending: () => true, askWhileSending: () => Promise.reject(new Error("no dialog")) });
    expect(await forgetData(t.d)).toEqual({ ok: false, kept: "sending" });
    expect(t.calls).toEqual([]);
  });

  test("with nothing on its way, nothing is asked", async () => {
    const ask = vi.fn(async () => false);
    const t = deps({ sending: () => false, askWhileSending: ask });
    expect(await forgetData(t.d)).toEqual({ ok: true });
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("the start after the delete", () => {
  test("is given the same arguments, less any link: a used invitation link never comes back", () => {
    expect(restartArgs(["C:\\SignPrism\\SignPrism.exe", "signprism://claim?code=ABCD-EFGH"], "signprism")).toEqual([]);
    expect(restartArgs(["/x/Electron", "/x/app", "--use-fake-ui", "SIGNPRISM://other"], "signprism")).toEqual(["/x/app", "--use-fake-ui"]);
  });
});
