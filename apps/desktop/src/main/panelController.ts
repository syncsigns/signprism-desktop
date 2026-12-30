// What the one panel window does, driven by what the page reports (panel.ts gives it the real window): hidden when idle;
// shown without focus while the camera is on and while the English comes, with Escape held as a global key while the
// camera is on; focused at the check so Enter, Tab and Edit work there (on Windows the check panel keeps the keyboard
// as it turns to sending, until the typing hides it: keepsKeyboardAtSending). The window is always exactly the panel, at the
// top of the screen it opened on, in the middle (panelWindow.ts, placement). A crashed page is loaded again, and a request to close is Cancel.
import type { Rectangle } from "electron";
import type { Stage } from "@signtype/core";
import { CHANNELS } from "../shared/channels";
import type { PanelReport } from "../preload/api";
import { holdsEscape, modeFor, placement, wantsMaterial } from "./panelWindow";
import type { PanelMode } from "./panelWindow";
import { holdEscape } from "./shortcuts";
import type { Shortcuts } from "./shortcuts";

/** How long the done panel stays before the panel closes itself. */
export const DONE_MS = 1500;
/** How long it stays when it says the English is on the clipboard: a sentence to read and act on. */
export const CLIPBOARD_DONE_MS = 6000;
/** A sign the page has not answered in this long (its first report after it) is taken as lost. */
export const OPENING_MS = 2000;
/** A page that crashes within this long of loading is not loaded again by itself, only by the next tap: no reload loop. */
export const RELOAD_GUARD_MS = 10_000;

/** The parts of the window the panel uses. */
export interface PanelWindow {
  isDestroyed(): boolean;
  isVisible(): boolean;
  /** The window has the keyboard now. */
  isFocused(): boolean;
  hide(): void;
  showInactive(): void;
  show(): void;
  /** `entering`: the panel is coming to the keyboard now (not a resize of one that has it). */
  focus(entering: boolean): void;
  setFocusable(focusable: boolean): void;
  setBounds(bounds: Rectangle): void;
  /** The system's blur material on or off. */
  setMaterial(on: boolean): void;
  /** Loads the page (again). */
  load(): void;
  send(channel: string, ...args: unknown[]): void;
}

export interface PanelControllerDeps {
  platform: NodeJS.Platform;
  /** Whether the window has the system's blur material (hasMaterial). */
  material: boolean;
  shortcuts: Shortcuts;
  /** The work area of the screen with the pointer. */
  workArea(): Rectangle;
  now(): number;
  /**
   * The window is about to give up the keyboard by the app's own doing: hidden, or made unfocusable (on a Mac, the
   * check panel as the page turns to sending, before main's typing begins). A key the listener reports a moment after is the
   * panel's own (afterTyping.ts createOurKeyboard), and its grace starts now, not when the blur is heard.
   */
  lettingGo?(): void;
}

type SignContext = { appName: string | null } | null;

export interface Panel {
  /** Follows the page's stage and size. */
  apply(r: PanelReport): void;
  /** The panel is open on a take: the sign key then ends the take instead of opening another. */
  readonly up: boolean;
  /** Tells the page the sign key was tapped, with the app in front when this opens the panel. */
  sign(context: SignContext): void;
  /** Whether Escape is held now. */
  readonly holdingEscape: boolean;
  /** How the window was last asked to behave (modeFor). */
  readonly mode: PanelMode;
  /** The page's process is gone (crashed or killed). */
  gone(): void;
  /** Cmd+W, Alt+F4 or the like: true when the close is turned into Cancel and the window kept. */
  closeRequested(): boolean;
  /** The app is quitting: closing is let through. */
  quitting(): void;
  /** The window is closed for good. */
  closed(): void;
  /** The page did not load: the next tap loads it again. */
  loadFailed(): void;
  /** The English is about to be pasted: the window hides, and stays hidden while it is typed. */
  hideForTyping(): void;
  /**
   * How the typing went. "typed": the note takes over, and the done panel never shows. "clipboard": the done panel
   * shows, saying the English is on the clipboard, for CLIPBOARD_DONE_MS.
   */
  typingDone(outcome: "typed" | "clipboard"): void;
  /** The check panel on take `id`, as the page sent it (the note's Check); false when the panel cannot show it now. */
  review(context: { appName: string | null }, id: number): boolean;
  /** The note's offer (My signs): the page sends take `id` again with it taken. Only while the panel is down. */
  takeOffer(id: number): boolean;
  /** The question a link to an invitation asks (the page shows it); false when the panel cannot show it now. */
  claimLink(link: { code: string; replacing: "invitation" | "ownKeys" | null }): boolean;
  /** Adding a sign by signing it (My signs): the page teaches this sign. False when the panel cannot show it now. */
  teach(sign: { signId: string; meaning: string }): boolean;
}

/**
 * On Windows the check panel keeps the keyboard as the page turns to sending (Type it, or another way chosen there),
 * until the typing hides it. Electron's setFocusable(false) deactivates the window there, and Chromium then hands the
 * front to the next visible window under the panel (HWNDMessageHandler::Deactivate), whichever app that is: in runs
 * 32a3450 and 127de01 an Explorer window, not Notepad, and Type it left the edited English on the clipboard. Kept, the
 * typing asks Windows for the target while the app still has the front (platform.ts), as it was meant to, then hides
 * the panel. A panel without the keyboard (a take typed with no check) is never given it.
 */
export function keepsKeyboardAtSending(platform: NodeJS.Platform, stage: Stage, focused: boolean): boolean {
  return platform === "win32" && stage === "sending" && focused;
}

export function createPanelController(w: PanelWindow, d: PanelControllerDeps): Panel {
  // Run 50229058121: the grace for a late key began only at the hide, after the panel had already given up the keyboard
  // for sending; a key reported in between was counted as one pressed in the app typed into (run 50225071355).
  const lettingGo = () => {
    if (!w.isDestroyed() && w.isFocused()) d.lettingGo?.();
  };
  const win: PanelWindow = {
    ...w,
    hide: () => {
      lettingGo();
      w.hide();
    },
    setFocusable: (focusable) => {
      if (!focusable) lettingGo();
      w.setFocusable(focusable);
    },
  };
  let report: PanelReport = { stage: "idle", finishing: false, width: 0, height: 0 };
  /** "opening": the sign key was tapped and the page has not yet left idle; an idle report then is from before. */
  let state: "closed" | "opening" | "open" = "closed";
  let openingAt = 0;
  /** The page has reported since it last loaded: it hears the sign key. */
  let pageReady = false;
  /** The page is gone and waits for the next tap to be loaded again. */
  let reloadHeld = false;
  let loadedAt = d.now();
  /** A tap that came while the page was loading: given to it when it is there. */
  let pending: { context: SignContext } | null = null;
  let materialOn = d.material;
  let workArea: Rectangle | null = null;
  let releaseEscape: (() => void) | null = null;
  let doneTimer: ReturnType<typeof setTimeout> | undefined;
  let mode: PanelMode = "hidden";
  let quitting = false;
  /** Hidden for the paste: reports do not show the window until typingDone. */
  let hiddenForTyping = false;
  /**
   * The check panel kept the keyboard as the page turned to sending (keepsKeyboardAtSending): later sending reports
   * leave it focusable too, though the typing's ask has since taken the front, since made unfocusable then it would hand
   * the front on again on Windows. Ends with the hide, a stage other than sending, and the panel's close.
   */
  let keptAtSending = false;
  /** How the last typing went, for the done report that follows it. */
  let typed: "typed" | "clipboard" | null = null;
  /** Typed, and the page told to close its done panel: once. */
  let cancelTold = false;

  const tell = (channel: string, ...args: unknown[]) => {
    if (!win.isDestroyed()) win.send(channel, ...args);
  };
  const letEscapeGo = () => {
    releaseEscape?.();
    releaseEscape = null;
  };
  const isOpening = () => state === "opening" && d.now() - openingAt <= OPENING_MS;
  /**
   * Only the camera panel is glass: on a Mac the material comes off for the solid panels and back for the camera. On
   * Windows it stays behind every stage, each panel drawn with the window's own corners (panel.css): taking acrylic
   * off did not always take there, and the solid panels' rounder corners showed it, light, around them.
   */
  const setMaterial = (on: boolean) => {
    if (!d.material || on === materialOn || d.platform === "win32") return;
    materialOn = on;
    win.setMaterial(on);
  };
  const close = () => {
    clearTimeout(doneTimer);
    letEscapeGo();
    hiddenForTyping = false;
    keptAtSending = false;
    typed = null;
    cancelTold = false;
    state = "closed";
    mode = "hidden";
    workArea = null;
    if (!win.isDestroyed() && win.isVisible()) win.hide();
  };
  const load = () => {
    reloadHeld = false;
    loadedAt = d.now();
    win.load();
  };
  const open = (
    context: SignContext | (SignContext & { id: number }) | { code: string; replacing: "invitation" | "ownKeys" | null } | { signId: string; meaning: string },
    channel: string = CHANNELS.sign,
  ) => {
    state = "opening";
    openingAt = d.now();
    tell(channel, context);
  };

  return {
    get up() {
      return state === "open" ? report.stage !== "done" : isOpening();
    },
    get holdingEscape() {
      return releaseEscape !== null;
    },
    get mode() {
      return mode;
    },
    sign(context) {
      if (win.isDestroyed()) return;
      if (!pageReady) {
        // Loading again, or gone: the tap waits for the page, and loads it if it waited for a tap.
        pending = { context };
        if (reloadHeld) load();
        return;
      }
      // Before the page has left idle a second tap is a bounce or a double tap: it must not end the take at once.
      if (isOpening()) return;
      if (state === "open") tell(CHANNELS.sign, context);
      else open(context);
    },
    apply(r) {
      report = r;
      pageReady = true;
      clearTimeout(doneTimer);
      if (win.isDestroyed()) return;
      if (pending && r.stage === "idle") {
        const { context } = pending;
        pending = null;
        open(context);
        return;
      }
      const wanted = modeFor(r.stage, r.finishing);
      if (wanted === "hidden" && isOpening()) return;
      if (wanted === "hidden") return close();
      // A page past idle while the panel counts as closed (its sign lapsed, then a late idle report came first) is
      // shown: the camera is never on behind a hidden window.
      state = "open";
      // Typed: the note says so, and the done panel is closed unseen. Until then a late report of the stage before (a
      // last resize of the check panel) shows nothing: shown, it would take the keyboard from the app typed into.
      // Unseen until the page is idle: the done panel's own resizes show nothing either.
      if (typed === "typed") {
        if (r.stage === "done" && !cancelTold) {
          cancelTold = true;
          tell(CHANNELS.cancel);
        }
        return;
      }
      if (hiddenForTyping) return;
      const entering = mode !== wanted || !win.isVisible();
      mode = wanted;
      workArea ??= d.workArea();
      setMaterial(wantsMaterial(r.stage, r.finishing));
      win.setBounds(placement(workArea, r));
      if (mode === "inactive") {
        // The keyboard stays with the app the English goes to; while the camera is on, Escape still ends the take.
        keptAtSending = r.stage === "sending" && (keptAtSending || keepsKeyboardAtSending(d.platform, r.stage, win.isFocused()));
        if (!keptAtSending) win.setFocusable(false);
        if (holdsEscape(r.stage, r.finishing)) releaseEscape ??= holdEscape(d.shortcuts, () => tell(CHANNELS.cancel));
        else letEscapeGo();
        if (!win.isVisible()) win.showInactive();
      } else {
        keptAtSending = false;
        letEscapeGo();
        win.setFocusable(true);
        if (!win.isVisible()) win.show();
        win.focus(entering);
      }
      if (r.stage === "done") doneTimer = setTimeout(() => tell(CHANNELS.cancel), typed === "clipboard" ? CLIPBOARD_DONE_MS : DONE_MS);
    },
    gone() {
      // The camera went with the page. Nothing may stay held, and the next tap must find a page.
      pageReady = false;
      pending = null;
      report = { stage: "idle", finishing: false, width: 0, height: 0 };
      close();
      if (win.isDestroyed()) return;
      if (d.now() - loadedAt > RELOAD_GUARD_MS) load();
      else reloadHeld = true;
    },
    closeRequested() {
      if (quitting || win.isDestroyed()) return false;
      // Cancel: the page goes idle, the camera off, and the window hides when the page says so.
      if (pageReady && state !== "closed") tell(CHANNELS.cancel);
      else close();
      return true;
    },
    quitting() {
      quitting = true;
    },
    closed() {
      clearTimeout(doneTimer);
      letEscapeGo();
    },
    loadFailed() {
      pageReady = false;
      reloadHeld = true;
    },
    hideForTyping() {
      hiddenForTyping = true;
      keptAtSending = false;
      letEscapeGo();
      mode = "hidden";
      if (!win.isDestroyed() && win.isVisible()) win.hide();
    },
    typingDone(outcome) {
      hiddenForTyping = false;
      // Typed with the panel down (the note's offer): there is no done panel to close, and the next panel must show.
      typed = state === "closed" ? null : outcome;
      cancelTold = false;
    },
    review(context, id) {
      if (win.isDestroyed() || !pageReady || state !== "closed") return false;
      open({ ...context, id }, CHANNELS.review);
      return true;
    },
    takeOffer(id) {
      if (win.isDestroyed() || !pageReady || state !== "closed") return false;
      tell(CHANNELS.takeOffer, id);
      return true;
    },
    claimLink(link) {
      if (win.isDestroyed() || !pageReady || state !== "closed") return false;
      open({ code: link.code, replacing: link.replacing }, CHANNELS.claimLink);
      return true;
    },
    teach(sign) {
      if (win.isDestroyed() || !pageReady || state !== "closed") return false;
      open({ signId: sign.signId, meaning: sign.meaning }, CHANNELS.mySignOpen);
      return true;
    },
  };
}
