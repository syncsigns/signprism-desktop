// The note after typing, in its own small window: shown without focus for NOTE_MS near the bottom of the screen, kept
// open while the pointer is over it. It never takes the keyboard (the window cannot be focused), so the person goes
// on typing where the English went; the tray menu has its Undo and Check for the keyboard and screen readers.
import type { BrowserWindowConstructorOptions, Rectangle } from "electron";
import type { Language, Preset, SpokenState } from "@signtype/core";
import { CHANNELS } from "../shared/channels";
import { cornerPlacement, MARGIN } from "./panelWindow";
import { windowOptions } from "./window-options";

/** How long the note stays. */
export const NOTE_MS = 6000;
/** How long it stays once the pointer has left it. */
export const LEAVE_MS = 2000;
/** How long "Undone" stays. */
export const UNDONE_MS = 1500;
/** Width of the note after typing. */
export const NOTE_WIDTH = 440;
/** Its height until the page has measured it. */
const FIRST_HEIGHT = 76;

export interface NoteInfo {
  appName: string | null;
  style: Preset;
  unsure: number;
  mayBeWrong: boolean;
  /** What it was typed in; English when not given. */
  language?: Language;
  /** A video message's link was typed, not English. */
  link?: boolean;
  /** Its spoken version, when one was asked for: being made, then how it went (made apart from the send). */
  spoken?: SpokenState | null;
  canUndo: boolean;
  undone: boolean;
  /** An Undo was asked for and nothing was sent: the app typed into is not answering (or, with keysUnseen, that). */
  notUndone?: boolean;
  /** No Undo: the app could not see every key since the paste. The note says so, with the undo key to press instead. */
  keysUnseen?: { undoKey: string } | null;
  /** My signs: a change only offered for what was typed; the note offers it while Undo is possible. */
  offer?: { meaning: string; was: string } | null;
  /**
   * The note's offer changed nothing: "kept", what was typed is as it was; "removed", it was undone and the new English
   * could not be pasted, so it is on the clipboard; "removedNotKept", the same, but it could not be put on the clipboard.
   */
  notChanged?: "kept" | "removed" | "removedNotKept";
}

/** The parts of the window the note uses. */
export interface NoteWindow {
  isDestroyed(): boolean;
  isVisible(): boolean;
  showInactive(): void;
  hide(): void;
  setBounds(bounds: Rectangle): void;
  send(channel: string, ...args: unknown[]): void;
}

export function noteOptions(preload: string, platform: NodeJS.Platform): BrowserWindowConstructorOptions {
  const base = windowOptions(preload);
  const options: BrowserWindowConstructorOptions = {
    ...base,
    width: NOTE_WIDTH,
    height: FIRST_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    roundedCorners: true,
    // Never focusable: a click on Undo or Check leaves the keyboard with the app the English went to.
    focusable: false,
    webPreferences: { ...base.webPreferences, backgroundThrottling: false },
  };
  if (platform === "darwin") Object.assign(options, { type: "panel", acceptFirstMouse: true, hiddenInMissionControl: true });
  else if (platform === "win32") options.type = "toolbar";
  return options;
}

export function createNoteController(win: NoteWindow, d: { workArea(): Rectangle }) {
  let info: NoteInfo | null = null;
  let height = FIRST_HEIGHT;
  let workArea: Rectangle | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hovered = false;
  /** A save dialog or the share menu asked for from the note is up: it stays until that is done. */
  let held = false;

  const alive = () => !win.isDestroyed();
  const hide = () => {
    clearTimeout(timer);
    info = null;
    hovered = false;
    held = false;
    workArea = null;
    if (alive() && win.isVisible()) win.hide();
  };
  const closeIn = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(hide, ms);
  };
  const place = () => {
    if (!alive() || !workArea) return;
    win.setBounds({ ...cornerPlacement(workArea, { width: NOTE_WIDTH, height }), width: Math.min(NOTE_WIDTH, workArea.width - 2 * MARGIN) });
  };
  const tell = () => {
    if (alive() && info) win.send(CHANNELS.note, info);
  };

  const controller = {
    get visible() {
      return info !== null;
    },
    show(next: NoteInfo) {
      if (!alive()) return;
      info = next;
      hovered = false;
      workArea = d.workArea();
      tell();
      place();
      win.showInactive();
      closeIn(NOTE_MS);
    },
    /**
     * A change while it shows (Undo no longer possible); nothing when it is gone. `renew`: it stays its full time from
     * now (a link's spoken version made, so its Save audio file can be reached), unless the pointer or a dialog holds it.
     */
    update(change: Partial<NoteInfo>, o: { renew?: boolean } = {}) {
      if (!info) return;
      info = { ...info, ...change };
      tell();
      // Not for a note undone, or whose Undo could not be done: it keeps its own time.
      if (o.renew && !hovered && !held && !info.undone && !info.notUndone) closeIn(NOTE_MS);
    },
    undone() {
      if (!info) return;
      info = { ...info, canUndo: false, undone: true };
      tell();
      closeIn(UNDONE_MS);
    },
    /** The note's offer changed nothing (My signs): the note says so, shown again, for its usual time. */
    notChanged(of: NoteInfo) {
      controller.show(of);
    },
    /**
     * The Undo sent nothing, the app typed into not answering: the note says so, shown again if it had gone (the tray
     * menu's Undo comes after it), for its usual time.
     */
    notUndone(of: NoteInfo) {
      controller.show({ ...of, canUndo: false, notUndone: true });
    },
    /** The pointer came over the note, or left it. */
    hover(inside: boolean) {
      if (!info || inside === hovered) return;
      hovered = inside;
      if (inside) clearTimeout(timer);
      else if (!held) closeIn(LEAVE_MS);
    },
    /** A save dialog or the share menu from the note is up (true), or done (false): held open until then. */
    hold(on: boolean) {
      if (!info || on === held) return;
      held = on;
      if (on) clearTimeout(timer);
      else if (!hovered) closeIn(LEAVE_MS);
    },
    /** The page's measured height. */
    size(h: number) {
      height = h;
      place();
    },
    hide,
  };
  return controller;
}

export type NoteController = ReturnType<typeof createNoteController>;
