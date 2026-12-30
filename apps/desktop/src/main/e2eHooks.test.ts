import { describe, expect, test } from "vitest";
import { createE2E, e2eMode, e2eReal } from "./e2eHooks";

describe("the e2e mode", () => {
  test("is never on in a packaged app, whatever its environment says", () => {
    expect(e2eMode({ SIGNTYPE_E2E: "1" }, true)).toBe(false);
    expect(e2eMode({}, false)).toBe(false);
    expect(e2eMode({ SIGNTYPE_E2E: "1" }, false)).toBe(true);
  });
});

describe("the real-machine e2e run", () => {
  const asked = { SIGNTYPE_E2E: "1", SIGNTYPE_E2E_REAL: "1", GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "github-hosted" };

  test("is on only on Windows, on GitHub's throwaway machine, when asked", () => {
    expect(e2eReal(asked, "win32")).toBe(true);
    expect(e2eReal(asked, "darwin")).toBe(false);
    expect(e2eReal(asked, "linux")).toBe(false);
    expect(e2eReal({ ...asked, GITHUB_ACTIONS: undefined }, "win32")).toBe(false);
    expect(e2eReal({ ...asked, GITHUB_ACTIONS: "1" }, "win32")).toBe(false);
    // GITHUB_ACTIONS set by hand on a person's own PC, or a runner of their own: not GitHub's throwaway machine.
    expect(e2eReal({ ...asked, RUNNER_ENVIRONMENT: undefined }, "win32")).toBe(false);
    expect(e2eReal({ ...asked, RUNNER_ENVIRONMENT: "self-hosted" }, "win32")).toBe(false);
    expect(e2eReal({ ...asked, SIGNTYPE_E2E_REAL: undefined }, "win32")).toBe(false);
  });

  test("on a Mac, asked or not, every stand-in stays: the real keyboard, clipboard and keychain are never used", () => {
    const e2e = createE2E(asked, "darwin");
    expect(e2e.real).toBe(false);
    expect(e2e.listener).toBeDefined();
    expect(e2e.shortcuts).toBeDefined();
    expect(e2e.getFrontmost).toBeDefined();
    expect(e2e.clipboard).toBeDefined();
    expect(e2e.keyTap).toBeDefined();
    expect(e2e.safeStorage).toBeDefined();
    expect(e2e.exists).toBeDefined();
  });

  test("the Mac's stand-in for the app in front gives a new window id each time, as a dropdown or a popover would", async () => {
    const e2e = createE2E({ SIGNTYPE_E2E: "1" }, "darwin");
    const a = await e2e.getFrontmost!();
    const b = await e2e.getFrontmost!();
    expect(a?.pid).toBe(b?.pid);
    expect(a?.windowId).toBeDefined();
    expect(a?.windowId).not.toBe(b?.windowId);
    // Elsewhere one window, as Windows' foreground window is.
    const w = createE2E({ SIGNTYPE_E2E: "1" }, "win32");
    expect((await w.getFrontmost!())?.windowId).toBe((await w.getFrontmost!())?.windowId);
  });

  test("on the throwaway Windows machine, the stand-ins for the keyboard, clipboard, app in front and DPAPI are left out", () => {
    const e2e = createE2E(asked, "win32");
    expect(e2e.real).toBe(true);
    expect(e2e.listener).toBeUndefined();
    expect(e2e.shortcuts).toBeUndefined();
    expect(e2e.getFrontmost).toBeUndefined();
    expect(e2e.clipboard).toBeUndefined();
    expect(e2e.keyTap).toBeUndefined();
    expect(e2e.safeStorage).toBeUndefined();
    expect(e2e.exists).toBeUndefined();
    // Translation stays the saved example, and the server one where nothing answers.
    expect(e2e.replay).toBe(true);
    expect(e2e.hostedUrl).toBe("http://127.0.0.1:9");
  });
});

describe("the stand-in listener stopped by a test", () => {
  test("goes silent, says so, and the record has the stop with its time; a start brings it back", () => {
    const e2e = createE2E({ SIGNTYPE_E2E: "1" }, "win32");
    e2e.listener!.start(() => {});
    const hooks = (globalThis as unknown as { signtypeE2E: { stopListener(): void; typingSteps(): { ms: number; step: string }[]; listener(): { silenced: boolean | null } } }).signtypeE2E;
    expect(hooks.listener().silenced).toBe(false);
    hooks.stopListener();
    expect(hooks.listener().silenced).toBe(true);
    expect(hooks.typingSteps().map((s) => s.step)).toEqual(["listener stopped by the test"]);
    expect(typeof hooks.typingSteps()[0]!.ms).toBe("number");
    // Already running: a start only swaps the callback, as the real hook does; a stop and a start bring it back.
    e2e.listener!.stop();
    e2e.listener!.start(() => {});
    expect(hooks.listener().silenced).toBe(false);
  });
});
