import { EventEmitter } from "node:events";
import { describe, expect, test, vi } from "vitest";
import { createFakeListener, createUiohookListener, keyName } from "./keyListener";
import type { KeyEvent } from "./taps";

/** uiohook-napi's codes, as its UiohookKey names them. */
const CODE = {
  AltRight: 3640, CtrlRight: 3613, ShiftRight: 54, MetaRight: 3676, F13: 91, F19: 102, A: 30, Escape: 1,
  AltLeft: 56, CtrlLeft: 29, ShiftLeft: 42, MetaLeft: 3675, CapsLock: 58,
};

class FakeHook extends EventEmitter {
  started = 0;
  stopped = 0;
  start() {
    this.started++;
  }
  stop() {
    this.stopped++;
  }
}

describe("keyName", () => {
  test("names the tap keys, and every other key is Other", () => {
    expect(keyName(CODE.AltRight)).toBe("RightOption");
    expect(keyName(CODE.CtrlRight)).toBe("RightControl");
    expect(keyName(CODE.ShiftRight)).toBe("RightShift");
    expect(keyName(CODE.MetaRight)).toBe("RightCommand");
    expect(keyName(CODE.F13)).toBe("F13");
    expect(keyName(CODE.F19)).toBe("F19");
    for (const other of [CODE.A, CODE.Escape, 0, 99999]) expect(keyName(other)).toBe("Other");
  });

  test("the other modifiers are Modifier, not saying which (they do not repeat when held on a Mac)", () => {
    for (const modifier of [CODE.AltLeft, CODE.CtrlLeft, CODE.ShiftLeft, CODE.MetaLeft]) expect(keyName(modifier)).toBe("Modifier");
  });

  test("Caps Lock is not given at all: on a Mac it stays down while it is on", () => {
    expect(keyName(CODE.CapsLock)).toBeNull();
  });
});

describe("createUiohookListener", () => {
  test("on a Mac without the accessibility permission it does not start, and never loads the hook (which would ask)", () => {
    const load = vi.fn(() => new FakeHook());
    const listener = createUiohookListener({ platform: "darwin", trusted: () => false, load, now: () => 0 });
    expect(listener.start(() => {})).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  test("gives each key as a tap key, Other or Mouse, with the time, and stops", () => {
    const hook = new FakeHook();
    let t = 0;
    const listener = createUiohookListener({ platform: "darwin", trusted: () => true, load: () => hook, now: () => (t += 10) });
    const seen: KeyEvent[] = [];
    expect(listener.start((e) => seen.push(e))).toBe(true);
    expect(hook.started).toBe(1);
    hook.emit("keydown", { keycode: CODE.AltRight });
    hook.emit("keydown", { keycode: CODE.A });
    hook.emit("keyup", { keycode: CODE.A });
    hook.emit("mousedown", { button: 1 });
    hook.emit("mouseup", { button: 1 });
    hook.emit("keyup", { keycode: CODE.AltRight });
    expect(seen).toEqual([
      { tMs: 10, key: "RightOption", down: true },
      { tMs: 20, key: "Other", down: true },
      { tMs: 30, key: "Other", down: false },
      { tMs: 40, key: "Mouse", down: true },
      { tMs: 50, key: "Mouse", down: false },
      { tMs: 60, key: "RightOption", down: false },
    ]);
    listener.stop();
    expect(hook.stopped).toBe(1);
    hook.emit("keydown", { keycode: CODE.AltRight });
    expect(seen).toHaveLength(6);
  });

  // Run 50411820135: the hook reported the app's own paste 4.2 s late. On Windows each key carries the system's stamp
  // (when it was pressed or sent) and how long it took to reach the app; on a Mac the hook's time is not the key's.
  test("on Windows each key carries the system's stamp and how late it was reported; on a Mac neither", () => {
    const hook = new FakeHook();
    let tick = 5_000;
    const win = createUiohookListener({ platform: "win32", trusted: () => true, load: () => hook, now: () => 7, sysNow: () => tick });
    const seen: KeyEvent[] = [];
    win.start((e) => seen.push(e));
    hook.emit("keydown", { keycode: CODE.CtrlLeft, time: 800 });
    tick = 2 ** 32 + 20;
    hook.emit("keyup", { keycode: CODE.CtrlLeft, time: 2 ** 32 - 30 });
    hook.emit("mousedown", { button: 1, time: 10 });
    expect(seen).toEqual([
      { tMs: 7, key: "Modifier", down: true, sysMs: 800, lagMs: 4200 },
      { tMs: 7, key: "Modifier", down: false, sysMs: 2 ** 32 - 30, lagMs: 50 },
      { tMs: 7, key: "Mouse", down: true, sysMs: 10, lagMs: 10 },
    ]);
    const macHook = new FakeHook();
    const mac = createUiohookListener({ platform: "darwin", trusted: () => true, load: () => macHook, now: () => 7, sysNow: () => tick });
    const macSeen: KeyEvent[] = [];
    mac.start((e) => macSeen.push(e));
    macHook.emit("keydown", { keycode: CODE.CtrlLeft, time: 123456789 });
    expect(macSeen).toEqual([{ tMs: 7, key: "Modifier", down: true }]);
  });

  test("on Windows it starts with no permission check", () => {
    const trusted = vi.fn(() => false);
    const listener = createUiohookListener({ platform: "win32", trusted, load: () => new FakeHook(), now: () => 0 });
    expect(listener.start(() => {})).toBe(true);
    expect(trusted).not.toHaveBeenCalled();
  });

  test("a hook that fails to load or to start gives false", () => {
    const broken = createUiohookListener({ platform: "win32", trusted: () => true, load: () => { throw new Error("no binary"); }, now: () => 0 });
    expect(broken.start(() => {})).toBe(false);
    const hook = new FakeHook();
    hook.start = () => { throw new Error("hook refused"); };
    const refusing = createUiohookListener({ platform: "win32", trusted: () => true, load: () => hook, now: () => 0 });
    expect(refusing.start(() => {})).toBe(false);
    expect(hook.listenerCount("keydown")).toBe(0);
  });

  test("starting twice keeps one hook", () => {
    const hook = new FakeHook();
    const listener = createUiohookListener({ platform: "win32", trusted: () => true, load: () => hook, now: () => 0 });
    listener.start(() => {});
    listener.start(() => {});
    expect(hook.started).toBe(1);
    expect(hook.listenerCount("keydown")).toBe(1);
  });
});

// The heal (listenerKeeper.ts) stops and starts the hook again. uiohook-napi 1.5.5's own start does nothing while its
// native side still counts itself running, which is what a refused stop leaves (src/lib/addon.c AddonStart, AddonStop).
describe("stopping and starting again", () => {
  test("a restart takes the hook again with one set of handlers: each key comes once, before and after", () => {
    const hook = new FakeHook();
    const listener = createUiohookListener({ platform: "win32", trusted: () => true, load: () => hook, now: () => 1 });
    const seen: KeyEvent[] = [];
    expect(listener.start((e) => seen.push(e))).toBe(true);
    expect(listener.stop()).toBe(true);
    expect(listener.start((e) => seen.push(e))).toBe(true);
    expect([hook.started, hook.stopped]).toEqual([2, 1]);
    expect(hook.listenerCount("keydown")).toBe(1);
    hook.emit("keydown", { keycode: CODE.CtrlRight });
    expect(seen).toEqual([{ tMs: 1, key: "RightControl", down: true }]);
  });

  test("a stop the hook refuses leaves it stuck: no start from then on, and it says so", () => {
    const hook = new FakeHook();
    hook.stop = () => {
      throw Object.assign(new Error("An unknown hook error occurred."), { code: "UIOHOOK_FAILURE" });
    };
    const listener = createUiohookListener({ platform: "darwin", trusted: () => true, load: () => hook, now: () => 0 });
    expect(listener.start(() => {})).toBe(true);
    expect(listener.stop()).toBe(false);
    expect(hook.listenerCount("keydown")).toBe(0);
    expect(listener.start(() => {})).toBe(false);
    expect(hook.started).toBe(1);
    expect(listener.trouble()).toEqual({ why: "stuck", code: "UIOHOOK_FAILURE" });
  });

  test("says why it did not start: the permission on a Mac, the hook not loading, the hook refusing (with its code)", () => {
    const mac = createUiohookListener({ platform: "darwin", trusted: () => false, load: () => new FakeHook(), now: () => 0 });
    expect(mac.trouble()).toBeNull();
    expect(mac.start(() => {})).toBe(false);
    expect(mac.trouble()).toEqual({ why: "permission" });
    const noBinary = createUiohookListener({ platform: "win32", trusted: () => true, load: () => { throw new Error("no binary"); }, now: () => 0 });
    noBinary.start(() => {});
    expect(noBinary.trouble()).toEqual({ why: "load" });
    const hook = new FakeHook();
    hook.start = () => {
      throw Object.assign(new Error("Failed to register low level windows hook."), { code: "UIOHOOK_ERROR_SET_WINDOWS_HOOK_EX" });
    };
    const refusing = createUiohookListener({ platform: "win32", trusted: () => true, load: () => hook, now: () => 0 });
    refusing.start(() => {});
    expect(refusing.trouble()).toEqual({ why: "start", code: "UIOHOOK_ERROR_SET_WINDOWS_HOOK_EX" });
    // Once it starts, the trouble is gone.
    hook.start = () => {};
    expect(refusing.start(() => {})).toBe(true);
    expect(refusing.trouble()).toBeNull();
  });
});

describe("the stand-in listener", () => {
  test("silenced, it gives nothing though it counts as started, until it is started again (as a hook the system took away)", () => {
    const fake = createFakeListener(() => 5);
    const seen: KeyEvent[] = [];
    fake.start((e) => seen.push(e));
    fake.silence();
    fake.tap("RightOption");
    expect(fake.running).toBe(true);
    expect(seen).toEqual([]);
    fake.stop();
    fake.start((e) => seen.push(e));
    fake.tap("RightOption");
    expect(seen).toHaveLength(2);
  });

  test("can be made to refuse its next starts, saying why", () => {
    const fake = createFakeListener();
    fake.refuseStarts(2);
    expect(fake.start(() => {})).toBe(false);
    expect(fake.trouble()).toEqual({ why: "start" });
    expect(fake.start(() => {})).toBe(false);
    expect(fake.start(() => {})).toBe(true);
    expect(fake.trouble()).toBeNull();
    expect(fake.starts).toBe(3);
  });
});
