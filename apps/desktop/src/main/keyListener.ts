// Watching the keyboard for the sign key, which Electron's own shortcuts cannot do: they need a combination, and the
// sign key is one key tapped alone. The hook is uiohook-napi. It sees every key in every app, so this is the one place
// a key's code is read, and it is turned at once into a tap key's name, "Modifier", "Other" or "Mouse". Nothing here logs or keeps
// a key: each event goes straight to the callback and is gone.
import type { EventEmitter } from "node:events";
import type { KeyEvent, TapKey } from "./taps";
import { tickSince } from "./tick";

export interface KeyListener {
  /**
   * Starts giving key events; false when it cannot start here (no permission, or the hook will not load or run). Already
   * running, the new callback takes the old one's place and the hook is not touched (a new sign key: keyChange.ts).
   */
  start(onKey: (e: KeyEvent) => void): boolean;
  /** Stops giving them. False when the hook refused to stop: it cannot be started again in this run (trouble "stuck"). */
  stop(): boolean | void;
  /** Why the last start gave false (null once one has started), for the notice and the record. */
  trouble?(): ListenerTrouble | null;
}

/**
 * Why the listener is not running: no Accessibility permission (a Mac), the hook would not load or refused to start
 * (with the library's error code), or its stop was refused, after which uiohook-napi's start does nothing at all while
 * its native side still counts itself running (src/lib/addon.c): only a new run of the app can take the hook again.
 */
export interface ListenerTrouble {
  why: "permission" | "load" | "start" | "stuck";
  code?: string;
}

/** The library's error code (uiohook-napi throws "UIOHOOK_ERROR_…" codes), when it gave one. */
const codeOf = (e: unknown): Pick<ListenerTrouble, "code"> => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z_]{1,64}$/.test(code) ? { code } : {};
};

/** The part of uiohook-napi's hook this uses. */
export interface Hook extends Pick<EventEmitter, "on" | "off"> {
  start(): void;
  stop(): void;
}

/** uiohook-napi's codes for the tap keys (its UiohookKey table). */
const CODES: Record<number, TapKey> = {
  3640: "RightOption", // AltRight
  3613: "RightControl", // CtrlRight
  3676: "RightCommand", // MetaRight
  54: "RightShift", // ShiftRight
  91: "F13",
  92: "F14",
  93: "F15",
  99: "F16",
  100: "F17",
  101: "F18",
  102: "F19",
};

/** uiohook-napi's codes for the other modifiers (left Option, Control, Shift, Command), which all go as "Modifier". */
const MODIFIERS = new Set([56, 29, 42, 3675]);
/** Caps Lock: on a Mac it is down for as long as it is on, so it is not given at all. */
const CAPS_LOCK = 58;

/** A tap key's name, "Modifier" for any other modifier, "Other" for any other key; null for Caps Lock. */
export function keyName(code: number): TapKey | "Modifier" | "Other" | null {
  if (code === CAPS_LOCK) return null;
  return CODES[code] ?? (MODIFIERS.has(code) ? "Modifier" : "Other");
}

export interface UiohookDeps {
  platform: NodeJS.Platform;
  /** Whether macOS already trusts the app for accessibility, asked without a prompt. */
  trusted(): boolean;
  /** Loads the hook (uiohook-napi's `uIOhook`). */
  load(): Hook;
  now(): number;
  /** The system's tick now, in milliseconds: on Windows the clock of the hook's own time for each event. */
  sysNow?(): number;
}

/**
 * The listener on uiohook-napi. On a Mac the hook needs the accessibility permission, and starting it without that
 * makes macOS ask; so without it this does not start at all, and the app uses its fallback shortcuts until first run
 * has walked the person through the permission.
 */
export function createUiohookListener(deps: UiohookDeps): KeyListener & { trouble(): ListenerTrouble | null } {
  let running: { hook: Hook; off(): void } | null = null;
  let trouble: ListenerTrouble | null = null;
  /** The hook refused a stop: its start would now do nothing and say nothing, so none is tried. */
  let stuck: ListenerTrouble | null = null;
  const refused = (t: ListenerTrouble) => {
    trouble = t;
    return false;
  };
  /** Hands the hook's key and mouse-button events to `onKey`, as names; returns how to stop that. */
  const attach = (hook: Hook, onKey: (e: KeyEvent) => void) => {
    // On Windows the hook's time is the system's stamp of the event (when it was pressed, or sent); on a Mac it is
    // when the hook handled it, so it is not given.
    const stamp = (e: { time?: unknown }): Pick<KeyEvent, "sysMs" | "lagMs"> =>
      deps.platform === "win32" && deps.sysNow && typeof e.time === "number" ? { sysMs: e.time, lagMs: Math.round(tickSince(deps.sysNow(), e.time)) } : {};
    const key = (down: boolean) => (e: { keycode: number; time?: unknown }) => {
      const name = keyName(e.keycode);
      if (name !== null) onKey({ tMs: deps.now(), key: name, down, ...stamp(e) });
    };
    const mouse = (down: boolean) => (e: { time?: unknown }) => onKey({ tMs: deps.now(), key: "Mouse", down, ...stamp(e) });
    const handlers: [string, (e: { keycode: number; time?: unknown }) => void][] = [
      ["keydown", key(true)],
      ["keyup", key(false)],
      ["mousedown", mouse(true)],
      ["mouseup", mouse(false)],
    ];
    for (const [name, fn] of handlers) hook.on(name, fn);
    return () => {
      for (const [name, fn] of handlers) hook.off(name, fn);
    };
  };
  return {
    trouble: () => trouble,
    start(onKey) {
      if (running) {
        running.off();
        running.off = attach(running.hook, onKey);
        return true;
      }
      if (stuck) return refused(stuck);
      if (deps.platform === "darwin" && !deps.trusted()) return refused({ why: "permission" });
      let hook: Hook;
      try {
        hook = deps.load();
      } catch {
        return refused({ why: "load" });
      }
      const off = attach(hook, onKey);
      try {
        hook.start();
      } catch (e) {
        off();
        return refused({ why: "start", ...codeOf(e) });
      }
      running = { hook, off };
      trouble = null;
      return true;
    },
    stop() {
      if (!running) return true;
      running.off();
      const { hook } = running;
      running = null;
      try {
        hook.stop();
        return true;
      } catch (e) {
        // uiohook-napi throws only when its native stop failed (its stop is a no-op when it is not running), and then
        // still counts itself running: a later start would return at once with no hook and no error.
        stuck = { why: "stuck", ...codeOf(e) };
        return false;
      }
    },
  };
}

/** A listener driven by hand, for tests and the e2e run: nothing watches the real keyboard. */
export function createFakeListener(now: () => number = () => Date.now()) {
  let onKey: ((e: KeyEvent) => void) | null = null;
  /** Taken away, as Windows takes a hook that is too slow: counted as started, giving nothing, until started again. */
  let silent = false;
  let refusals = 0;
  let trouble: ListenerTrouble | null = null;
  const listener = {
    get running() {
      return onKey !== null;
    },
    /** How many starts were asked for, refused ones too. */
    starts: 0,
    start(fn: (e: KeyEvent) => void) {
      listener.starts++;
      // Already running: only the callback changes, as with the real hook (silenced stays silenced).
      if (onKey !== null) {
        onKey = fn;
        return true;
      }
      if (refusals > 0) {
        refusals--;
        trouble = { why: "start" };
        return false;
      }
      onKey = fn;
      silent = false;
      trouble = null;
      return true;
    },
    stop() {
      onKey = null;
      return true;
    },
    trouble: () => trouble,
    /** Silenced now: counted as started, giving nothing. */
    get silenced() {
      return silent;
    },
    /** From now until the next start, nothing is given. */
    silence() {
      silent = true;
    },
    /** The next `n` starts are refused. */
    refuseStarts(n: number) {
      refusals = n;
    },
    press(key: string, down: boolean) {
      if (!silent) onKey?.({ tMs: now(), key, down });
    },
    /** The key down and straight up again. */
    tap(key: string) {
      listener.press(key, true);
      listener.press(key, false);
    },
  };
  return listener;
}
