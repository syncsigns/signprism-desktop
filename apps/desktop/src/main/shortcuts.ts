// The two keys, Sign and Sign this to me. A tap key goes to the key listener; a shortcut (or the fallback, when the
// listener cannot start) goes to Electron's own registration. While the camera panel is up, Escape is registered too,
// for as long as it is up and no longer: elsewhere Escape belongs to the app in front.
import type { KeyListener } from "./keyListener";
import type { OwnKeys } from "./ownKeys";
import type { DesktopSettings } from "./settingsStore";
import { FALLBACK_KEYS } from "./settingsStore";
import { heldNow, initialTaps, keysDown, MAX_TAP_MS, mouseDown, parseTap, quietKey, reduceTaps } from "./taps";
import type { KeyEvent } from "./taps";

/** The part of Electron's globalShortcut this uses. register is false when another app holds the key. */
export interface Shortcuts {
  register(accelerator: string, fn: () => void): boolean;
  unregister(accelerator: string): void;
}

export interface KeyDeps {
  listener: KeyListener;
  shortcuts: Shortcuts;
  /** The app's own keystrokes, let pass unseen: they are neither taps nor keys the person pressed. */
  own?: OwnKeys;
  /** The listener's clock, for held(). */
  now?: () => number;
  /**
   * Every event the listener gives, the app's own too, before anything else: the proof that it is giving them. `own`:
   * one of the app's own keystrokes (ownKeys.ts), which shows the listener works but was never pressed by the person.
   */
  seen?(e: KeyEvent, own: boolean): void;
}

export interface KeysInUse {
  /** Whether each key is working: false when another app holds it. */
  readonly sign: boolean;
  readonly signToMe: boolean;
  /** "fallback": the fallback shortcuts stand in for the tap keys (the listener could not start, or gives nothing). */
  readonly using: "single" | "fallback";
  /** The keys working now, for settings and the menu to show. */
  readonly keys: { sign: string; signToMe: string };
  /** A tap key is set: the sign key needs the listener, and the fallback stands in while it cannot be had. */
  readonly tapKeys: boolean;
  /**
   * Unregisters every key this registered, and stops the listener, unless `keepListening` (a new sign key comes next and
   * takes the running listener over: no stop, which on a Mac can hang the app; listenerKeeper.ts). From then on this
   * ignores every event.
   */
  release(o?: { keepListening?: boolean }): void;
  /** Forgets every key down: the screen locked or unlocked, the machine slept or woke, the user changed. */
  reset(): void;
  /**
   * Stops the listener and starts it again, keeping what it knows of the keys down, so a tap begun before ends after;
   * false when it did not start again (the fallback shortcuts then stand in for the tap keys). Nothing once released.
   */
  restart(): boolean;
  /**
   * The fallback shortcuts stand in for the tap keys (true) while the listener runs but gives nothing, or no longer
   * (false; only while it runs: a listener that is not running always has them).
   */
  standIn(on: boolean): void;
  /** The key listener runs now: false when it could not start, when it is not wanted, and once released. */
  listening(): boolean;
  /** A key is down now, as far as the listener has seen; false when there is no listener. */
  held(): boolean;
  /**
   * A mouse button is down now, as far as the listener has seen; false when there is no listener. Apart from held(),
   * which a mouse must not hold up (the paste waits on it): the listener's upkeep waits on both.
   */
  mouseDown(): boolean;
  /** The kinds of key down now (heldNow in taps.ts), for the record; none when there is no listener. */
  heldKeys(): string[];
  /** When the one key down, an ordinary key with no repeat yet, went down (quietKey in taps.ts); null otherwise, or with no listener. */
  quietKey(): number | null;
}

export interface KeyHandlers {
  sign(): void;
  /** Sign this to me. Without it no key is held for it, and its tap fires nothing. */
  signToMe?(): void;
  /**
   * Every key event the person made (the app's own left out), for counting keys since a paste. Given, the listener runs
   * whatever the sign key is: a shortcut sign key needs no listener, but the count does.
   */
  key?(e: KeyEvent): void;
}

export function registerKeys(s: DesktopSettings, handlers: KeyHandlers, deps: KeyDeps): KeysInUse {
  const withMe = handlers.signToMe !== undefined;
  const signTap = parseTap(s.signKey);
  const meTap = withMe ? parseTap(s.signToMeKey) : null;
  const tapKeys = Boolean(signTap || meTap);
  const wanted = tapKeys || handlers.key !== undefined;
  const cfg = { signKey: s.signKey, signToMeKey: withMe ? s.signToMeKey : "", maxTapMs: MAX_TAP_MS };

  let listening = false;
  let released = false;
  let standingIn = false;
  let state = initialTaps();
  const onKey = (e: KeyEvent) => {
    if (released) return;
    const own = deps.own?.isOwn(e) ?? false;
    deps.seen?.(e, own);
    if (own) return;
    handlers.key?.(e);
    const result = reduceTaps(state, e, cfg);
    state = result.state;
    if (result.fired === "sign") handlers.sign();
    else if (result.fired === "signToMe") handlers.signToMe?.();
  };
  const start = () => {
    try {
      return deps.listener.start(onKey);
    } catch {
      return false;
    }
  };
  if (wanted) listening = start();

  const registered: string[] = [];
  const register = (key: string, fn: () => void) => {
    const ok = deps.shortcuts.register(key, fn);
    if (ok) registered.push(key);
    return ok;
  };
  const unregister = (key: string) => {
    const i = registered.indexOf(key);
    if (i < 0) return;
    registered.splice(i, 1);
    deps.shortcuts.unregister(key);
  };
  const signFn = () => handlers.sign();
  const meFn = () => handlers.signToMe?.();
  // A key set as a shortcut is registered once, for good. A tap key is the listener's, or its fallback's while the
  // listener is not running or stands aside (sync below).
  const plain = {
    sign: signTap ? null : { key: s.signKey, ok: register(s.signKey, signFn) },
    signToMe: !withMe ? { key: "", ok: false } : meTap ? null : { key: s.signToMeKey, ok: register(s.signToMeKey, meFn) },
  };
  let fallback: { sign: boolean; signToMe: boolean } | null = null;
  const sync = () => {
    const want = tapKeys && !released && (!listening || standingIn);
    if (want && !fallback) {
      fallback = {
        sign: signTap ? register(FALLBACK_KEYS.signKey, signFn) : false,
        signToMe: meTap ? register(FALLBACK_KEYS.signToMeKey, meFn) : false,
      };
    } else if (!want && fallback) {
      if (signTap) unregister(FALLBACK_KEYS.signKey);
      if (meTap) unregister(FALLBACK_KEYS.signToMeKey);
      fallback = null;
    }
  };
  sync();
  const tapUse = (tap: unknown, setting: string, fallbackKey: string, ok: (f: NonNullable<typeof fallback>) => boolean) =>
    fallback ? { key: fallbackKey, ok: ok(fallback) } : { key: setting, ok: Boolean(tap) && listening };
  const signUse = () => plain.sign ?? tapUse(signTap, s.signKey, FALLBACK_KEYS.signKey, (f) => f.sign);
  const meUse = () => plain.signToMe ?? tapUse(meTap, s.signToMeKey, FALLBACK_KEYS.signToMeKey, (f) => f.signToMe);

  return {
    get sign() {
      return signUse().ok;
    },
    get signToMe() {
      return meUse().ok;
    },
    get using() {
      return fallback ? "fallback" : "single";
    },
    get keys() {
      return { sign: signUse().key, signToMe: meUse().key };
    },
    tapKeys,
    reset() {
      state = initialTaps();
    },
    restart() {
      if (released || !wanted) return false;
      if (listening) deps.listener.stop();
      listening = start();
      sync();
      return listening;
    },
    standIn(on) {
      standingIn = on;
      sync();
    },
    listening: () => listening,
    held() {
      return listening && keysDown(state, (deps.now ?? Date.now)());
    },
    mouseDown() {
      return listening && mouseDown(state, (deps.now ?? Date.now)());
    },
    heldKeys() {
      return listening ? heldNow(state, (deps.now ?? Date.now)()) : [];
    },
    quietKey() {
      return listening ? quietKey(state, (deps.now ?? Date.now)()) : null;
    },
    release(o) {
      if (listening && !o?.keepListening) deps.listener.stop();
      listening = false;
      released = true;
      fallback = null;
      for (const key of registered.splice(0)) deps.shortcuts.unregister(key);
    },
  };
}

/** Registers Escape until the returned function is called; calling it again does nothing. */
export function holdEscape(shortcuts: Shortcuts, onEscape: () => void): () => void {
  const held = shortcuts.register("Escape", onEscape);
  let released = !held;
  return () => {
    if (released) return;
    released = true;
    shortcuts.unregister("Escape");
  };
}
