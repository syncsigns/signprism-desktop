import { EventEmitter } from "node:events";
import { describe, expect, test, vi } from "vitest";
import { createFakeListener, createUiohookListener } from "./keyListener";
import type { KeyListener } from "./keyListener";
import { defaultSettings } from "./settingsStore";
import { createOwnKeys, OWN_KEYS_MS, PASTE_EVENTS } from "./ownKeys";
import { holdEscape, registerKeys } from "./shortcuts";
import type { Shortcuts } from "./shortcuts";

/** Electron's global shortcuts, faked: some keys are held by another app. */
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

const refusing: KeyListener = { start: () => false, stop: () => {} };
const mac = defaultSettings("darwin");
const handlers = () => ({ sign: vi.fn(), signToMe: vi.fn() });

describe("registerKeys", () => {
  // Re-review of 108a9ba, Minor b: an Undo on Windows is refused at once when the key listener is known not to run.
  test("says whether the key listener is running: not when it cannot start, nor when no tap key is set, nor once released", () => {
    const { shortcuts } = fakeShortcuts();
    expect(registerKeys(mac, handlers(), { listener: refusing, shortcuts }).listening()).toBe(false);
    const running = registerKeys(mac, handlers(), { listener: createFakeListener(), shortcuts: fakeShortcuts().shortcuts });
    expect(running.listening()).toBe(true);
    running.release();
    expect(running.listening()).toBe(false);
    const noTap = registerKeys({ ...mac, signKey: "Alt+Shift+S", signToMeKey: "Alt+Shift+A" }, handlers(), { listener: createFakeListener(), shortcuts: fakeShortcuts().shortcuts });
    expect(noTap.listening()).toBe(false);
  });

  test("without a handler for Sign this to me no key is held for it: no shortcut, and its tap fires nothing", () => {
    const listener = createFakeListener();
    const { shortcuts, registered } = fakeShortcuts();
    const sign = vi.fn();
    const keys = registerKeys(mac, { sign }, { listener, shortcuts });
    expect(keys).toMatchObject({ sign: true, signToMe: false, keys: { sign: "RightOption", signToMe: "" } });
    listener.press("RightOption", true);
    listener.press("RightShift", true);
    listener.press("RightShift", false);
    listener.press("RightOption", false);
    expect(sign).not.toHaveBeenCalled();
    keys.release();
    // Nor when the listener cannot start: only the sign key's fallback is registered.
    const fallback = registerKeys(mac, { sign }, { listener: refusing, shortcuts });
    expect([...registered.keys()]).toEqual(["Alt+Shift+S"]);
    expect(fallback.keys).toEqual({ sign: "Alt+Shift+S", signToMe: "" });
  });

  test("with the listener running, the tap keys are used and no shortcut is registered", () => {
    const listener = createFakeListener();
    const { shortcuts, registered } = fakeShortcuts();
    const h = handlers();
    const keys = registerKeys(mac, h, { listener, shortcuts });
    expect(keys).toMatchObject({ sign: true, signToMe: true, using: "single", keys: { sign: "RightOption", signToMe: "RightOption+RightShift" } });
    expect(registered.size).toBe(0);

    listener.tap("RightOption");
    expect(h.sign).toHaveBeenCalledOnce();
    listener.press("RightOption", true);
    listener.press("RightShift", true);
    listener.press("RightShift", false);
    listener.press("RightOption", false);
    expect(h.signToMe).toHaveBeenCalledOnce();
    expect(h.sign).toHaveBeenCalledOnce();
  });

  test("when the listener cannot start, registerKeys reports using 'fallback' with Alt+Shift+S and Alt+Shift+A", () => {
    const { shortcuts, registered } = fakeShortcuts();
    const h = handlers();
    const keys = registerKeys(mac, h, { listener: refusing, shortcuts });
    expect(keys).toMatchObject({ sign: true, signToMe: true, using: "fallback", keys: { sign: "Alt+Shift+S", signToMe: "Alt+Shift+A" } });
    expect([...registered.keys()].sort()).toEqual(["Alt+Shift+A", "Alt+Shift+S"]);
    registered.get("Alt+Shift+S")!();
    expect(h.sign).toHaveBeenCalledOnce();
  });

  test("a listener that throws as it starts counts as one that cannot start", () => {
    const { shortcuts } = fakeShortcuts();
    const throwing: KeyListener = { start: () => { throw new Error("no hook here"); }, stop: () => {} };
    expect(registerKeys(mac, handlers(), { listener: throwing, shortcuts }).using).toBe("fallback");
  });

  test("registerKeys reports false for a key another app holds, and leaves the other registered", () => {
    const { shortcuts, registered } = fakeShortcuts(["Alt+Shift+S"]);
    const keys = registerKeys(mac, handlers(), { listener: refusing, shortcuts });
    expect(keys).toMatchObject({ sign: false, signToMe: true, using: "fallback" });
    expect([...registered.keys()]).toEqual(["Alt+Shift+A"]);
  });

  test("a key set as a shortcut goes to Electron's registration, with the listener started only for a tap key", () => {
    const listener = createFakeListener();
    const { shortcuts, registered } = fakeShortcuts();
    const keys = registerKeys({ ...mac, signKey: "Control+Alt+S", signToMeKey: "Control+Alt+A" }, handlers(), { listener, shortcuts });
    expect(keys).toMatchObject({ sign: true, signToMe: true, using: "single", keys: { sign: "Control+Alt+S", signToMe: "Control+Alt+A" } });
    expect(listener.running).toBe(false);
    expect([...registered.keys()].sort()).toEqual(["Control+Alt+A", "Control+Alt+S"]);
  });

  test("reset (the screen locked or unlocked, the machine woke) forgets every key down", () => {
    const listener = createFakeListener(() => 0);
    const { shortcuts } = fakeShortcuts();
    const h = handlers();
    const keys = registerKeys(mac, h, { listener, shortcuts });
    listener.press("Modifier", true); // Its release is never seen: the screen locked.
    listener.tap("RightOption");
    expect(h.sign).not.toHaveBeenCalled();
    keys.reset();
    listener.tap("RightOption");
    expect(h.sign).toHaveBeenCalledOnce();
  });

  test("release stops the listener and unregisters every key, so registering again starts clean", () => {
    const listener = createFakeListener();
    const { shortcuts, registered } = fakeShortcuts();
    const h = handlers();
    const first = registerKeys({ ...mac, signToMeKey: "Control+Alt+A" }, h, { listener, shortcuts });
    first.release();
    expect(listener.running).toBe(false);
    expect(registered.size).toBe(0);
    listener.tap("RightOption");
    expect(h.sign).not.toHaveBeenCalled();
    expect(registerKeys(mac, h, { listener, shortcuts }).using).toBe("single");
  });
});

describe("holdEscape", () => {
  test("registers Escape while held and releases it once", () => {
    const { shortcuts, registered } = fakeShortcuts();
    const onEscape = vi.fn();
    const release = holdEscape(shortcuts, onEscape);
    expect([...registered.keys()]).toEqual(["Escape"]);
    registered.get("Escape")!();
    expect(onEscape).toHaveBeenCalledOnce();
    release();
    release();
    expect(registered.size).toBe(0);
  });
});

describe("the app's own keystrokes, and the keys held", () => {
  const setup = () => {
    let now = 0;
    const listener = createFakeListener(() => now);
    const { shortcuts } = fakeShortcuts();
    const h = handlers();
    const seen: string[] = [];
    const own = createOwnKeys(() => now);
    const keys = registerKeys(mac, { ...h, key: (e) => seen.push(`${e.key}${e.down ? "↓" : "↑"}`) }, { listener, shortcuts, own, now: () => now });
    return { listener, h, seen, own, keys, advance: (ms: number) => (now += ms) };
  };

  test("the app's own paste passes neither the taps nor the key count; the person's keys do", () => {
    const t = setup();
    t.own.expect(PASTE_EVENTS);
    for (const e of PASTE_EVENTS) t.listener.press(e.key, e.down);
    expect(t.seen).toEqual([]);
    t.listener.press("Other", true);
    expect(t.seen).toEqual(["Other↓"]);
  });

  test("an own keystroke that never arrives is forgotten soon, so it cannot hide a key of the person's", () => {
    const t = setup();
    t.own.expect(PASTE_EVENTS);
    t.advance(OWN_KEYS_MS + 1);
    t.listener.press("Other", true);
    expect(t.seen).toEqual(["Other↓"]);
  });

  test("the app's own Command or Control does not spoil the next tap of the sign key", () => {
    const t = setup();
    t.own.expect(PASTE_EVENTS);
    t.listener.press("Modifier", true);
    t.listener.tap("RightOption");
    t.listener.press("Other", true);
    t.listener.press("Other", false);
    t.listener.press("Modifier", false);
    expect(t.h.sign).toHaveBeenCalledOnce();
  });

  test("held() says whether a key is down now: the sign key still down after its tap holds the paste back", () => {
    const t = setup();
    expect(t.keys.held()).toBe(false);
    t.listener.press("RightOption", true);
    expect(t.keys.held()).toBe(true);
    t.listener.press("RightOption", false);
    expect(t.keys.held()).toBe(false);
    t.listener.press("Mouse", true);
    expect(t.keys.held()).toBe(false);
  });

  test("mouseDown() says whether a mouse button is down now, which held() leaves out; a release it missed is forgotten in time", () => {
    const t = setup();
    expect(t.keys.mouseDown()).toBe(false);
    t.listener.press("Mouse", true);
    expect(t.keys.mouseDown()).toBe(true);
    expect(t.keys.held()).toBe(false);
    t.listener.press("Mouse", false);
    expect(t.keys.mouseDown()).toBe(false);
    t.listener.press("Mouse", true);
    t.advance(10 * 60_000);
    expect(t.keys.mouseDown()).toBe(false);
    const { shortcuts } = fakeShortcuts();
    expect(registerKeys(mac, handlers(), { listener: refusing, shortcuts }).mouseDown()).toBe(false);
  });

  test("heldKeys() names the kinds of key down now, for the record (never which letter)", () => {
    const t = setup();
    expect(t.keys.heldKeys()).toEqual([]);
    t.listener.press("Other", true);
    t.listener.press("Modifier", true);
    t.listener.press("Mouse", true);
    expect(t.keys.heldKeys().sort()).toEqual(["Modifier", "Other"]);
  });

  test("quietKey() gives when an ordinary key went down, while it is the only key down and has not repeated", () => {
    const t = setup();
    expect(t.keys.quietKey()).toBeNull();
    t.advance(100);
    t.listener.press("Other", true);
    t.advance(900);
    expect(t.keys.quietKey()).toBe(100);
    t.listener.press("Other", true);
    expect(t.keys.quietKey()).toBeNull();
    const { shortcuts } = fakeShortcuts();
    expect(registerKeys(mac, handlers(), { listener: refusing, shortcuts }).quietKey()).toBeNull();
  });
});

// The heal (listenerKeeper.ts): the listener stopped and started again in place, and the fallback shortcuts put in
// beside the tap keys while it cannot be made to work.
describe("restarting the listener", () => {
  class Hook extends EventEmitter {
    start() {}
    stop() {}
  }
  /** The real listener on a fake hook, as on Windows: each event with the system's stamp. */
  const windowsListener = (clock: { now: number; sys: number }) => {
    const hook = new Hook();
    const listener = createUiohookListener({ platform: "win32", trusted: () => true, load: () => hook, now: () => clock.now, sysNow: () => clock.sys });
    return { hook, listener };
  };

  test("a tap begun before a restart and ended after it fires once; no event is given twice", () => {
    const listener = createFakeListener(() => 0);
    const { shortcuts } = fakeShortcuts();
    const h = handlers();
    const keys = registerKeys(mac, h, { listener, shortcuts, now: () => 0 });
    listener.press("RightOption", true);
    expect(keys.restart()).toBe(true);
    expect(keys.held()).toBe(true);
    listener.press("RightOption", false);
    expect(h.sign).toHaveBeenCalledOnce();
    listener.tap("RightOption");
    expect(h.sign).toHaveBeenCalledTimes(2);
    expect(listener.starts).toBe(2);
  });

  test("a restart that fails puts the fallback shortcut in, and says so; one that works takes it out, unless it stands in", () => {
    const listener = createFakeListener();
    const { shortcuts, registered } = fakeShortcuts();
    const h = handlers();
    const keys = registerKeys(mac, h, { listener, shortcuts });
    listener.refuseStarts(1);
    expect(keys.restart()).toBe(false);
    expect(keys.listening()).toBe(false);
    expect(keys).toMatchObject({ using: "fallback", sign: true, keys: { sign: "Alt+Shift+S" } });
    expect([...registered.keys()].sort()).toEqual(["Alt+Shift+A", "Alt+Shift+S"]);
    registered.get("Alt+Shift+S")!();
    expect(h.sign).toHaveBeenCalledOnce();
    expect(keys.restart()).toBe(true);
    expect(keys).toMatchObject({ using: "single", keys: { sign: "RightOption" } });
    expect(registered.size).toBe(0);
    // Standing in (the listener ran and gave nothing): a restart that works keeps the fallback until told.
    keys.standIn(true);
    expect(keys.restart()).toBe(true);
    expect(keys.using).toBe("fallback");
    keys.standIn(false);
    expect(keys.using).toBe("single");
    expect(registered.size).toBe(0);
  });

  test("standIn(true) puts the fallback in beside a listener that runs but gives nothing; the tap key still works if it comes back", () => {
    const listener = createFakeListener();
    const { shortcuts, registered } = fakeShortcuts();
    const h = handlers();
    const keys = registerKeys(mac, h, { listener, shortcuts });
    keys.standIn(true);
    expect(keys.using).toBe("fallback");
    expect([...registered.keys()].sort()).toEqual(["Alt+Shift+A", "Alt+Shift+S"]);
    listener.tap("RightOption");
    expect(h.sign).toHaveBeenCalledOnce();
    keys.standIn(true);
    expect(registered.size).toBe(2);
  });

  test("a shortcut sign key starts the listener too when the keys since a paste are counted, and needs no fallback", () => {
    const listener = createFakeListener();
    const { shortcuts, registered } = fakeShortcuts();
    const key = vi.fn();
    const keys = registerKeys({ ...mac, signKey: "Control+Alt+S", signToMeKey: "Control+Alt+A" }, { sign: vi.fn(), key }, { listener, shortcuts });
    expect(keys.listening()).toBe(true);
    expect(keys.tapKeys).toBe(false);
    listener.press("Other", true);
    expect(key).toHaveBeenCalledOnce();
    listener.refuseStarts(1);
    expect(keys.restart()).toBe(false);
    expect(keys.using).toBe("single");
    expect([...registered.keys()]).toEqual(["Control+Alt+S"]);
  });

  test("every event the listener gives is told first, the app's own too, saying which are the app's own", () => {
    const listener = createFakeListener(() => 3);
    const { shortcuts } = fakeShortcuts();
    const own = createOwnKeys(() => 3);
    const seen = vi.fn();
    registerKeys(mac, handlers(), { listener, shortcuts, own, seen });
    own.expect(PASTE_EVENTS);
    listener.press("Modifier", true);
    listener.press("Other", true);
    listener.press("Mouse", true);
    expect(seen.mock.calls.map(([e, isOwn]) => [e.key, isOwn])).toEqual([
      ["Modifier", true],
      ["Other", true],
      ["Mouse", false],
    ]);
  });

  test("after release, restart does nothing", () => {
    const listener = createFakeListener();
    const keys = registerKeys(mac, handlers(), { listener, shortcuts: fakeShortcuts().shortcuts });
    keys.release();
    expect(keys.restart()).toBe(false);
    expect(listener.running).toBe(false);
  });

  // Windows: the app's own keys are told by the system's stamp (ownKeys.ts). A restart touches none of it: an own event
  // still to come is held for its stamp across it, and the person's key after it is theirs.
  test("Windows: across a restart, an own event still to come is told by its stamp, and the person's next key is counted", () => {
    const clock = { now: 1_000, sys: 50_000 };
    const { hook, listener } = windowsListener(clock);
    const own = createOwnKeys(() => clock.now, { sysNow: () => clock.sys });
    const { shortcuts } = fakeShortcuts();
    const counted: string[] = [];
    const keys = registerKeys(defaultSettings("win32"), { sign: vi.fn(), key: (e) => counted.push(`${e.key}${e.down ? "↓" : "↑"}`) }, { listener, shortcuts, own, now: () => clock.now });
    own.expect(PASTE_EVENTS);
    clock.sys += 5;
    // Two of the paste's events reported before the restart, two after it, 3 s late but stamped at the send.
    hook.emit("keydown", { keycode: 29, time: 50_001 });
    hook.emit("keydown", { keycode: 47, time: 50_001 });
    clock.now += 100;
    clock.sys += 100;
    expect(keys.restart()).toBe(true);
    clock.now += 3_000;
    clock.sys += 3_000;
    hook.emit("keyup", { keycode: 47, time: 50_002 });
    hook.emit("keyup", { keycode: 29, time: 50_002 });
    expect(counted).toEqual([]);
    expect(own.heard()).toMatchObject({ reported: true });
    hook.emit("keydown", { keycode: 30, time: clock.sys });
    expect(counted).toEqual(["Other↓"]);
  });

  // The 60 s hold: an own event lost in a restart's gap is held for its stamp, and can only take a stamp inside its
  // send's half second, so a key of the person's after the restart is never taken for it.
  test("Windows: an own event lost to a restart never hides a later key of the person's, within the 60 s hold or after", () => {
    const clock = { now: 1_000, sys: 50_000 };
    const { hook, listener } = windowsListener(clock);
    const own = createOwnKeys(() => clock.now, { sysNow: () => clock.sys });
    const counted: string[] = [];
    const keys = registerKeys(defaultSettings("win32"), { sign: vi.fn(), key: (e) => counted.push(e.key) }, { listener, shortcuts: fakeShortcuts().shortcuts, own, now: () => clock.now });
    own.expect(PASTE_EVENTS);
    clock.sys += 5;
    hook.emit("keydown", { keycode: 29, time: 50_001 });
    // The rest of the paste is lost in the restart.
    expect(keys.restart()).toBe(true);
    for (const after of [800, 30_000, 61_000]) {
      clock.now = 1_000 + after;
      clock.sys = 50_000 + after;
      hook.emit("keydown", { keycode: 30, time: clock.sys });
      hook.emit("keyup", { keycode: 30, time: clock.sys });
      hook.emit("keydown", { keycode: 29, time: clock.sys });
      hook.emit("keyup", { keycode: 29, time: clock.sys });
    }
    expect(counted.filter((k) => k === "Other")).toHaveLength(6);
    expect(counted.filter((k) => k === "Modifier")).toHaveLength(6);
    expect(own.heard()).toMatchObject({ reported: false });
  });
});
