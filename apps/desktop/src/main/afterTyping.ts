// After a take is typed: how the next one joins it, and whether it can be undone. Undo sends the system's undo
// shortcut once, and only while it would undo the paste: the same app in front, no key pressed since (the key listener
// counts them, the app's own keystrokes left out), and under a minute gone.
import type { Language, Preset, SpokenState } from "@signtype/core";
import type { Frontmost } from "./frontmost";
import type { KeyEvent } from "./taps";

/** A take typed into the same app within this long of the last one follows it after one space. */
export const JOIN_MS = 60_000;
/** Undo is offered for this long after the paste. */
export const UNDO_MS = 60_000;

/** Languages written with no space between sentences. */
const NO_SPACE: readonly Language[] = ["zh-Hans", "zh-Hant", "ja", "th"];

/**
 * The text to paste. Line breaks and spaces at either end go, so a take never ends in Enter; one space goes in front
 * when the last take was typed into the same app less than JOIN_MS ago, except in a language written without one.
 */
export function joinText(english: string, last: { pid: number; atMs: number } | null, target: Frontmost, nowMs: number, language: Language = "en"): string {
  const text = english.trim();
  if (!text) return "";
  return follows(last, target, nowMs) && !NO_SPACE.includes(language) ? ` ${text}` : text;
}

/** Whether a take typed now follows the last one: the same app, less than JOIN_MS ago. */
export function follows(last: { pid: number; atMs: number } | null, target: Frontmost, nowMs: number): boolean {
  return last !== null && last.pid === target.pid && nowMs - last.atMs < JOIN_MS;
}

export interface UndoState { typedPid: number; frontPid: number | null; keysSince: number; msSince: number }

export function canUndo(s: UndoState): boolean {
  return s.frontPid === s.typedPid && s.keysSince === 0 && s.msSince >= 0 && s.msSince < UNDO_MS;
}

export interface UndoDeps {
  canSendKeys(): boolean;
  keysHeld(): boolean;
  sendUndo(): Promise<void>;
}

/** Why no undo may be sent now, for the e2e record; null when it may. Null state: a newer take was typed since. */
export function undoRefused(deps: Pick<UndoDeps, "canSendKeys" | "keysHeld">, s: UndoState | null): string | null {
  if (s === null) return "a newer take";
  if (s.frontPid !== s.typedPid) return "another app in front";
  if (s.keysSince !== 0) return `${s.keysSince} keys since`;
  if (s.msSince < 0 || s.msSince >= UNDO_MS) return "too late";
  if (!deps.canSendKeys()) return "no permission";
  if (deps.keysHeld()) return "a key held";
  return null;
}

/** Sends undo once, if canUndo; false when it did not. A key still held would join the shortcut, so none may be. */
export async function undoLast(deps: UndoDeps, s: UndoState): Promise<boolean> {
  if (undoRefused(deps, s) !== null) return false;
  await deps.sendUndo();
  return true;
}

/**
 * How late the key listener may report a key: it comes from the system's own hook, through another thread, and may
 * reach the app after the app has already acted on that key in its own window (Type it, chosen by Enter on the check
 * panel, hides the panel at once).
 */
export const LATE_KEY_MS = 300;

/**
 * Whether one of the app's own windows had the keyboard when a key reported now was pressed: it has it now, or gave
 * it up less than LATE_KEY_MS ago. A key really pressed in the app typed into within that time is taken for the app's
 * own too: pressed in the 100 ms or so before Type it's Undo, that Undo would take the key out, not the first text, and
 * the new English would go in beside the first. Narrow, and accepted (review of run 50169958950, Minor 1).
 */
export function createOurKeyboard(o: { now(): number; focusedNow(): boolean }) {
  let leftAt = Number.NEGATIVE_INFINITY;
  return {
    /** One of the app's own windows gives up the keyboard now: it hides for typing, or loses the focus. */
    left() {
      leftAt = o.now();
    },
    had: () => o.focusedNow() || o.now() - leftAt < LATE_KEY_MS,
    /** For the record: whether one of the app's windows has the keyboard now, and how long since one last gave it up. */
    state(): { ours: boolean; msSinceLeft?: number } {
      const ours = o.focusedNow();
      return Number.isFinite(leftAt) ? { ours, msSinceLeft: Math.round(o.now() - leftAt) } : { ours };
    },
  };
}

/** What the note shows about a typed take. */
export interface TypedInfo {
  style: Preset;
  /** Parts shaping marked as unsure. */
  unsure: number;
  /** Some parts may be wrong with none marked. */
  mayBeWrong: boolean;
  /** What it was typed in, when not English: the note names it. English when not given. */
  language?: Language;
  /** A video message's link, not English: the note says a link was typed, and offers no change of signs. */
  link?: boolean;
  /** My signs: the first change only offered for what was typed (in English only); the note offers to make it. */
  offer?: { meaning: string; was: string } | null;
  /** A link's spoken version, when one was asked for: being made, or how it went. */
  spoken?: SpokenState | null;
}

/** A key or click since the paste, for the record: never which key. */
export interface SeenKey {
  /** As the key listener names it: "Other", "Modifier", a tap key, "Mouse". */
  kind: string;
  msSincePaste: number;
  /** Counted as pressed in the app typed into: it ends the offer of Undo. */
  counted: boolean;
  /** For a click: whether the pointer was on one of the app's own windows. */
  pointerOnOurs?: boolean;
  /** Windows: how long after the system's stamp the hook reported it. */
  lagMs?: number;
}

export interface LastTyped extends TypedInfo {
  /** The panel page's number for the take, so the check panel opens, and replaces, this one and no other. */
  id: number;
  /** Main's number for the take, unique in the run (the page's restart when it loads again): for the history. */
  run: number;
  target: Frontmost;
  /** What was pasted, leading space included. */
  text: string;
  /** It followed the take before it (with a space or, in Chinese, Japanese or Thai, without): its replacement does too. */
  followed: boolean;
  atMs: number;
  /** Keys the person pressed since the paste. */
  keysSince: number;
  undone: boolean;
  /** An undo is under way: a second may not start (a double-click, or the note's Undo and the menu's). */
  undoing: boolean;
  /** The key listener's break count just before the paste (listenerKeeper.ts mark); -1 when it was not known to work. */
  listenerMark: number;
  /** The key listener broke since the paste, or was not working at it: keys may have gone unseen, and no Undo goes. */
  unseen: boolean;
}

/**
 * The last take typed, and the keys pressed and clicks made since. Nothing about a key is kept but that one went down;
 * for a click, only whether the pointer was on one of the app's own windows at that moment, asked then and not kept.
 */
export function createAfterTyping(o: {
  now(): number;
  /** One of the app's own windows has the keyboard. */
  oursHasKeyboard?(): boolean;
  /** The pointer is on one of the app's own windows (the note, the panel) or the tray icon. */
  pointerOnOurs?(): boolean;
  /**
   * For the record (the e2e run's): each key or click going down while the Undo is still open, up to and with the
   * first one counted. Its kind only, as the listener names it, never which key.
   */
  seen?(s: SeenKey): void;
}) {
  let last: LastTyped | null = null;
  let menuOpen = false;
  const offered = () => last !== null && !last.undone && !last.undoing && !last.unseen && last.keysSince === 0 && o.now() - last.atMs < UNDO_MS;
  return {
    typed(target: Frontmost, text: string, info: TypedInfo, id: number, run = id, followed = text.startsWith(" "), listenerMark = -1) {
      last = { id, run, target, text, followed, atMs: o.now(), keysSince: 0, undone: false, undoing: false, listenerMark, unseen: false, ...info };
    },
    /**
     * The key listener broke (or was not working at the paste): keys since may have gone unseen, so the last take's
     * Undo is off for good. True when that ended an offer of Undo, for the note and the menu to follow.
     */
    keysUnseen(): boolean {
      if (!last || last.unseen) return false;
      const was = offered();
      last.unseen = true;
      return was;
    },
    /**
     * A key or click from the listener (the app's own keystrokes already left out). A key typed in another app, or a
     * click outside the app's own windows (it may put the cursor in another field), ends the offer of Undo.
     */
    key(e: KeyEvent) {
      if (!last || !e.down || menuOpen) return;
      const mouse = e.key === "Mouse";
      const ours = (mouse ? o.pointerOnOurs?.() : o.oursHasKeyboard?.()) === true;
      // While the Undo is open, or claimed by one under way (Type it's): the keys that decide it.
      if (o.seen && !last.undone && last.keysSince === 0 && o.now() - last.atMs < UNDO_MS) {
        o.seen({ kind: e.key, msSincePaste: Math.round(o.now() - last.atMs), counted: !ours, ...(mouse ? { pointerOnOurs: ours } : {}), ...(e.lagMs !== undefined ? { lagMs: e.lagMs } : {}) });
      }
      if (ours) return;
      last.keysSince++;
    },
    /** The app's tray menu is open: keys then go to the menu, not to the app typed into. */
    menuOpen(open: boolean) {
      menuOpen = open;
    },
    last: (): LastTyped | null => last,
    /** For joinText: the last take, unless it was undone. */
    joinFrom: () => (last && !last.undone ? { pid: last.target.pid, atMs: last.atMs } : null),
    /** Undo is offered (the note's button, the menu's item): no key since, within the minute, not done already. */
    undoOffered: offered,
    /** Takes the undo before anything is awaited, so only one runs; null when it is not offered. */
    claimUndo(): LastTyped | null {
      if (!last || !offered()) return null;
      last.undoing = true;
      return last;
    },
    /** Gives the claim back, when no keystroke went out. */
    releaseUndo(claimed: LastTyped) {
      claimed.undoing = false;
    },
    /**
     * Whether the claimed take can be undone now. Null when a newer take was typed since it was claimed: an undo then
     * would undo the newer one, so none is sent.
     */
    undoState(claimed: LastTyped, frontPid: number | null): UndoState | null {
      if (last !== claimed) return null;
      return { typedPid: last.target.pid, frontPid, keysSince: last.keysSince, msSince: o.now() - last.atMs };
    },
    undone(claimed: LastTyped) {
      claimed.undone = true;
    },
  };
}

export type AfterTyping = ReturnType<typeof createAfterTyping>;
