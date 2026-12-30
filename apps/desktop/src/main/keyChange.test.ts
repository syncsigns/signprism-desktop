import { describe, expect, test, vi } from "vitest";
import { createFakeListener } from "./keyListener";
import { changeSignKey, isKeySetting } from "./keyChange";
import { defaultSettings } from "./settingsStore";
import type { DesktopSettings } from "./settingsStore";
import { registerKeys } from "./shortcuts";
import type { Shortcuts } from "./shortcuts";

function fakeShortcuts(taken: string[] = []) {
  const registered = new Map<string, () => void>();
  const shortcuts: Shortcuts = {
    register: (key, fn) => {
      if (taken.includes(key) || registered.has(key)) return false;
      registered.set(key, fn);
      return true;
    },
    unregister: (key) => void registered.delete(key),
  };
  return { shortcuts, registered };
}

function setup(o: { listening: boolean; taken?: string[]; settings?: Partial<DesktopSettings> }) {
  let settings: DesktopSettings = { ...defaultSettings("darwin"), ...o.settings };
  const listener = o.listening ? createFakeListener() : { start: () => false, stop: () => {} };
  const { shortcuts, registered } = fakeShortcuts(o.taken);
  const sign = vi.fn();
  const register = (s: DesktopSettings) => registerKeys(s, { sign }, { listener, shortcuts });
  const save = vi.fn((change: Partial<DesktopSettings>) => void (settings = { ...settings, ...change }));
  let keys = register(settings);
  const change = (setting: string) => {
    const out = changeSignKey({ setting, settings, current: keys, register, save });
    keys = out.keys;
    return out.result;
  };
  return { change, save, registered, keys: () => keys, settings: () => settings, sign, listener };
}

describe("isKeySetting", () => {
  test("a tap key or two, or a shortcut with Control, Alt or Command", () => {
    for (const ok of ["RightOption", "RightOption+RightShift", "F13", "Alt+Shift+S", "Control+9", "Command+F5", "Control+Alt+Space"]) expect(isKeySetting(ok)).toBe(true);
    for (const no of ["", "S", "Shift+S", "RightOption+RightShift+RightCommand", "Alt+", "Banana+S", "Alt+Shift+S+T", "x".repeat(80)]) expect(isKeySetting(no)).toBe(false);
  });
});

describe("changing the sign key", () => {
  test("a new key that cannot be saved is let go, the old key is held again, and the change says it was not saved", () => {
    const run = setup({ listening: true });
    run.save.mockImplementation(() => {
      throw new Error("EACCES");
    });
    expect(run.change("Control+Alt+S")).toEqual({ ok: false, why: "storage" });
    expect(run.registered.has("Control+Alt+S")).toBe(false);
    expect(run.keys()).toMatchObject({ keys: { sign: run.settings().signKey } });
    expect(run.settings().signKey).not.toBe("Control+Alt+S");
  });

  test("when the old key cannot be taken back either, what is really held is what is shown", () => {
    const run = setup({ listening: true });
    const before = run.keys();
    run.save.mockImplementation(() => {
      throw new Error("EACCES");
    });
    const out = changeSignKey({
      setting: "F13",
      settings: run.settings(),
      current: before,
      register: (s) => (s.signKey === "F13" ? registerKeys(s, { sign: run.sign }, { listener: createFakeListener(), shortcuts: fakeShortcuts().shortcuts }) : { ...before, sign: false, release: () => {} }),
      save: run.save,
    });
    expect(out.result).toEqual({ ok: false, why: "storage" });
    expect(out.keys.sign).toBe(false);
  });

  test("a new tap key is used at once and kept", () => {
    const run = setup({ listening: true });
    expect(run.change("F13")).toEqual({ ok: true });
    expect(run.settings().signKey).toBe("F13");
    expect(run.keys().keys.sign).toBe("F13");
  });

  test("a key another app holds says so, and the old key stays in use and in the file", () => {
    const run = setup({ listening: true, taken: ["Control+Alt+S"] });
    expect(run.change("Control+Alt+S")).toEqual({ ok: false, why: "taken" });
    expect(run.save).not.toHaveBeenCalled();
    expect(run.keys()).toMatchObject({ sign: true, keys: { sign: "RightOption" } });
  });

  test("a shortcut that is free is registered, and the old one let go", () => {
    const run = setup({ listening: false, settings: { signKey: "Control+Alt+S" } });
    expect([...run.registered.keys()]).toEqual(["Control+Alt+S"]);
    expect(run.change("Control+Alt+D")).toEqual({ ok: true });
    expect([...run.registered.keys()]).toEqual(["Control+Alt+D"]);
  });

  test("the two keys can never be the same: the key kept for Sign this to me is refused, in any order", () => {
    const run = setup({ listening: true });
    expect(run.change("RightShift+RightOption")).toEqual({ ok: false, why: "same" });
    expect(run.change("RightOption+RightShift")).toEqual({ ok: false, why: "same" });
    expect(run.save).not.toHaveBeenCalled();
  });

  test("a setting that is not a key is refused before anything is let go", () => {
    const run = setup({ listening: true });
    const before = run.keys();
    expect(run.change("Shift+S")).toEqual({ ok: false, why: "invalid" });
    expect(run.keys()).toBe(before);
  });
});

// A change of sign key used to stop the key listener and start it again. On a Mac a stop while the hook is handling a
// key hangs the app (listenerKeeper.ts), so the listener now keeps running and only what the app looks for changes.
describe("changing the sign key keeps the key listener running", () => {
  const counting = () => {
    const listener = createFakeListener(() => 0);
    const stop = listener.stop;
    let stops = 0;
    listener.stop = () => (stops++, stop());
    return { listener, stops: () => stops };
  };

  test("a new tap key: no stop, the new key opens the panel, the old one does nothing", () => {
    const { listener, stops } = counting();
    let settings: DesktopSettings = { ...defaultSettings("darwin"), signKey: "RightOption" };
    const { shortcuts } = fakeShortcuts();
    const sign = vi.fn();
    const register = (s: DesktopSettings) => registerKeys(s, { sign, key: () => {} }, { listener, shortcuts, now: () => 0 });
    let keys = register(settings);
    const out = changeSignKey({ setting: "RightControl", settings, current: keys, register, save: (c) => void (settings = { ...settings, ...c }) });
    keys = out.keys;
    expect(out.result).toEqual({ ok: true });
    expect(stops()).toBe(0);
    expect(keys.listening()).toBe(true);
    listener.tap("RightOption");
    expect(sign).not.toHaveBeenCalled();
    listener.tap("RightControl");
    expect(sign).toHaveBeenCalledTimes(1);
  });

  test("a key another app holds: the old key comes back, still with no stop", () => {
    const { listener, stops } = counting();
    const settings: DesktopSettings = { ...defaultSettings("darwin"), signKey: "RightOption" };
    const { shortcuts } = fakeShortcuts(["Control+Alt+S"]);
    const sign = vi.fn();
    const register = (s: DesktopSettings) => registerKeys(s, { sign, key: () => {} }, { listener, shortcuts, now: () => 0 });
    const out = changeSignKey({ setting: "Control+Alt+S", settings, current: register(settings), register, save: () => {} });
    expect(out.result).toEqual({ ok: false, why: "taken" });
    expect(stops()).toBe(0);
    listener.tap("RightOption");
    expect(sign).toHaveBeenCalledTimes(1);
  });

  test("keys let go for good (quit) still stop it", () => {
    const { listener, stops } = counting();
    const keys = registerKeys({ ...defaultSettings("darwin"), signKey: "RightOption" }, { sign: () => {} }, { listener, shortcuts: fakeShortcuts().shortcuts });
    keys.release();
    expect(stops()).toBe(1);
  });
});
