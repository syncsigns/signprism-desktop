// Telling a tap of the sign key from the same key used as a modifier. The key listener gives every key and click as
// it goes down and up, named only when it is one of TAP_KEYS: every other modifier is "Modifier", every other key
// "Other" and every click "Mouse", so nothing here knows which keys were typed. The state holds the keys down now, for
// as long as they are down, or until a release that was never seen (the screen locked, a password typed where the
// hook cannot see) is given up on.

/** The keys a tap can be made of: the right-hand modifiers and F13 to F19, which nothing types. */
export const TAP_KEYS = [
  "RightOption", "RightControl", "RightCommand", "RightShift",
  "F13", "F14", "F15", "F16", "F17", "F18", "F19",
] as const;
export type TapKey = (typeof TAP_KEYS)[number];

/** A key going down or up. `key` is one of TAP_KEYS, "Modifier" for any other modifier, "Other" for any other key, or "Mouse" for a click. */
export interface KeyEvent {
  tMs: number;
  key: string;
  down: boolean;
  /** Windows: the system's stamp of the event (its tick, in milliseconds): when the key was pressed, or sent. */
  sysMs?: number;
  /** Windows: how long after that stamp the event reached the app. */
  lagMs?: number;
}

export interface TapState {
  /** The keys down now, and when each went down. */
  down: Record<string, number>;
  /** When each key down now was last seen going down (its first down, or its latest repeat). */
  seen: Record<string, number>;
  /** The tap keys pressed since the first of the keys down now went down. */
  pressed: TapKey[];
  /** Something not part of a tap went down, or a key was held too long: this press fires nothing. */
  spoiled: boolean;
  /** When the first of the keys down now went down. */
  startMs: number;
}

export interface TapConfig { signKey: string; signToMeKey: string; maxTapMs: number }

/** A key let go within this long of going down is tapped. */
export const MAX_TAP_MS = 400;
/**
 * A key already down that goes down again after this long with no repeat in between was let go unseen (the screen
 * locked, say) and pressed anew. Held keys repeat sooner than this: at most 1 s on Windows, 1.8 s on a Mac.
 * Mac modifiers do not repeat; they are never pressed again without a release first.
 */
export const REPEAT_GAP_MS = 2_500;
/**
 * Keys that send no repeats while held (the modifiers, on a Mac) and mouse buttons count as held this long after they
 * went down, then are forgotten: a missed release blocks the sign key for half a minute at most.
 */
export const HOLD_MS = 30_000;

/** Kinds that repeat while held: silent for REPEAT_GAP_MS, they were let go unseen. Every other kind: HOLD_MS. */
const REPEATS = new Set<string>(["Other", "F13", "F14", "F15", "F16", "F17", "F18", "F19"]);
const limitFor = (key: string) => (REPEATS.has(key) ? REPEAT_GAP_MS : HOLD_MS);

const isTapKey = (key: string): key is TapKey => (TAP_KEYS as readonly string[]).includes(key);

/** The tap keys a setting names ("RightOption", "RightOption+RightShift"), or null when it is not a tap. */
export function parseTap(setting: string): TapKey[] | null {
  const keys = setting.split("+");
  if (keys.length === 0 || keys.length > 2 || !keys.every(isTapKey)) return null;
  return new Set(keys).size === keys.length ? keys : null;
}

export function initialTaps(): TapState {
  return { down: {}, seen: {}, pressed: [], spoiled: false, startMs: 0 };
}

const sameKeys = (a: readonly string[], b: readonly string[] | null) =>
  b !== null && a.length === b.length && a.every((k) => b.includes(k));

/**
 * One key event. `sign` fires when the sign key alone is let go within maxTapMs of going down, with nothing else
 * pressed in between; `signToMe` when the keys of that setting were pressed together, nothing else, each let go within
 * maxTapMs. A held key's repeats are ignored: holding a key is one press, timed from its first down.
 */
export function reduceTaps(s: TapState, e: KeyEvent, cfg: TapConfig): { state: TapState; fired: "sign" | "signToMe" | null } {
  s = withoutLost(s, e.tMs);
  if (e.down) {
    const last = s.seen[e.key];
    if (last !== undefined && e.tMs - last <= REPEAT_GAP_MS) return { state: { ...s, seen: { ...s.seen, [e.key]: e.tMs } }, fired: null };
    // Down again after a silence: its release was missed, and this is a new press of it.
    if (last !== undefined) s = forget(s, e.key);
    const fresh = Object.keys(s.down).length === 0;
    const base = fresh ? initialTaps() : s;
    const tap = isTapKey(e.key);
    return {
      state: {
        down: { ...base.down, [e.key]: e.tMs },
        seen: { ...base.seen, [e.key]: e.tMs },
        pressed: tap ? [...base.pressed, e.key as TapKey] : base.pressed,
        spoiled: base.spoiled || !tap,
        startMs: fresh ? e.tMs : base.startMs,
      },
      fired: null,
    };
  }

  const since = s.down[e.key];
  if (since === undefined) return { state: s, fired: null };
  const spoiled = s.spoiled || e.tMs - since > cfg.maxTapMs;
  const rest = forget(s, e.key);
  if (Object.keys(rest.down).length > 0) return { state: { ...rest, spoiled }, fired: null };

  // Every key is up: the press is over.
  let fired: "sign" | "signToMe" | null = null;
  if (!spoiled && sameKeys(s.pressed, parseTap(cfg.signKey))) fired = "sign";
  else if (!spoiled && sameKeys(s.pressed, parseTap(cfg.signToMeKey))) fired = "signToMe";
  return { state: initialTaps(), fired };
}

/** Whether a key (not a mouse button) is down at `tMs`, as far as the listener has seen. */
export function keysDown(s: TapState, tMs: number): boolean {
  return heldNow(s, tMs).length > 0;
}

/** Whether a mouse button is down at `tMs`, as far as the listener has seen (a release missed is forgotten in time). */
export function mouseDown(s: TapState, tMs: number): boolean {
  return withoutLost(s, tMs).down.Mouse !== undefined;
}

/** The keys down now, by the listener's kind ("Other", "Modifier", a tap key), mouse buttons left out. */
export function heldNow(s: TapState, tMs: number): string[] {
  return Object.keys(withoutLost(s, tMs).down).filter((key) => key !== "Mouse");
}

/**
 * When the one key down went down, if it is an ordinary key ("Other") not seen since: no repeat yet, so either it is
 * held where keys do not repeat, or its release was missed and the listener forgets it REPEAT_GAP_MS after it went
 * down. Null when anything else is down too (a modifier, a tap key, a mouse button), when it has repeated (it is held),
 * or when nothing is.
 */
export function quietKey(s: TapState, tMs: number): number | null {
  s = withoutLost(s, tMs);
  const keys = Object.keys(s.down);
  if (keys.length !== 1 || keys[0] !== "Other") return null;
  return s.seen.Other === s.down.Other ? s.down.Other! : null;
}

/** The state without the keys silent past their limit: their releases were missed, and they are not down. */
function withoutLost(s: TapState, tMs: number): TapState {
  for (const key of Object.keys(s.down)) {
    if (tMs - (s.seen[key] ?? s.down[key]!) > limitFor(key)) s = forget(s, key);
  }
  return s;
}

/** The state without `key` down; the press that had only it down is over, and fires nothing. */
function forget(s: TapState, key: string): TapState {
  const down = { ...s.down };
  const seen = { ...s.seen };
  delete down[key];
  delete seen[key];
  return Object.keys(down).length === 0 ? initialTaps() : { ...s, down, seen };
}
