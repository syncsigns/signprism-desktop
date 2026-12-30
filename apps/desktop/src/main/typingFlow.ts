// What happens to a take's English once the page sends it, and to the last take afterwards: typed at the cursor of the
// app that was in front when the panel opened, or left on the clipboard; Undo, at most once; Check, which opens the
// check panel on that same take, and Type it from there, which replaces the first text by Undo, or, when Undo can no
// longer be done safely, leaves the first text alone and puts the new English on the clipboard. Never a second copy.
// The note's offer (My signs) is Type it without the panel: the page sends the take again with the offer taken, and
// it replaces the first text under the same rules.
import type { SendOutcome } from "@signtype/core/ui";
import { createAfterTyping, follows, joinText, undoLast, undoRefused } from "./afterTyping";
import type { LastTyped, TypedInfo, UndoDeps } from "./afterTyping";
import type { Frontmost } from "./frontmost";
import type { TakeIds } from "./ipc";
import type { NoteInfo } from "./noteController";
import { FRONT_WAIT_MS, isTarget, POLL_MS } from "./typeAtCursor";
import type { TypeDeps, TypeOptions, TypeResult, TypeTrace } from "./typeAtCursor";

export interface FlowDeps {
  typer: {
    type(target: Frontmost, english: string, o?: TypeOptions): Promise<TypeResult>;
    leave(english: string): Promise<boolean>;
  };
  keys: Pick<TypeDeps, "byWindow" | "hidePanel" | "activate" | "getFrontmost" | "sleep" | "now"> & UndoDeps;
  after: ReturnType<typeof createAfterTyping>;
  panel: {
    typingDone(outcome: "typed" | "clipboard"): void;
    review(context: { appName: string | null }, id: number): boolean;
    /** Asks the page to send take `id` again with its first offer taken (My signs); false when it cannot now. */
    takeOffer(id: number): boolean;
  };
  note: { show(info: NoteInfo): void; undone(): void; notUndone(info: NoteInfo): void; notChanged(info: NoteInfo): void; hide(): void };
  /** What the tray menu offers may have changed. */
  changed(): void;
  /** Before any keystroke: on a Mac, the keyboard layout's id is read again. */
  beforeKeys(): Promise<void>;
  /** An Undo was sent: the text of this take (by main's number for it) was taken out, and its history entry goes. */
  tookOut(run: number): void;
  /** Where each step is recorded, in the e2e run only: here, why an Undo was not sent. */
  trace?: TypeTrace;
  /**
   * The key listener ran and gave its events for the whole time since this take's paste: nothing broke since its mark,
   * and it reported the app's own last keystroke, waited for a short while (ownKeys.ts waitHeard, listenerKeeper.ts).
   * False: keys the person typed since may not have been seen, and no Undo may go. Asked before an Undo only, never
   * before typing.
   */
  listenerHeard?(of: LastTyped): Promise<boolean>;
  /**
   * An Undo was asked for, now: the click or key that asked (the note's Undo, the menu's, Type it after Check, the note's
   * offer) went through the system, and the listener must report it before the Undo goes (listenerKeeper.ts asked).
   */
  asked?(): void;
  /** The key listener's break count now (listenerKeeper.ts mark), read just before each paste; -1: not known to work. */
  listenerMark?(): number;
  /** The undo shortcut of the app typed into, in words ("Command+Z"), for the note's line when Undo is off for that. */
  undoKey?: string;
}

/** Why the note's Undo was not sent, when the key listener has been silent since the paste. */
const LISTENER_SILENT = "the key listener is silent since the paste";

/** The clipboard could not be written for a second: the English is neither typed nor on it. */
export class ClipboardBusyError extends Error {
  constructor() {
    super("the clipboard could not be written: another program kept it open");
  }
}

/** The ends of Type it before the typer is called, recorded with why. */
type NotTypedReason = "replacement_gone" | "undo_claimed" | "no_target" | "listener_silent";

export function createTypingFlow(d: FlowDeps) {
  /** The note's line when the take's Undo is off because keys could not be seen. */
  const unseenLine = (of: LastTyped): Pick<NoteInfo, "keysUnseen"> => (of.unseen && d.undoKey ? { keysUnseen: { undoKey: d.undoKey } } : {});
  /** The app in front when the panel last opened, or the app of the take opened again by Check. Typing goes there. */
  let front: Frontmost | null = null;
  /** The take the check panel shows again (Check): typing from there replaces it. */
  let replacing: LastTyped | null = null;
  /** The take whose offer the note's button took (My signs): the page's next send replaces it, or nothing does. */
  let offering: LastTyped | null = null;

  /**
   * The note again, after the note's offer changed nothing: "kept", the text typed is as it was; "removed", its Undo
   * went out and the paste did not, so the English is on the clipboard, as the note then says; "removedNotKept", the
   * same, but the clipboard could not be written, so the note does not say the English is there (review R1).
   */
  function offerNotTaken(of: LastTyped, how: NonNullable<NoteInfo["notChanged"]>) {
    const { style, unsure, mayBeWrong, offer } = of;
    const canUndo = how === "kept" && d.after.last() === of && d.after.undoOffered();
    // Kept because keys could not be seen (the offer's Undo refused): the note says why Undo is off, as every note does.
    const why = how === "kept" ? unseenLine(of) : {};
    d.note.notChanged({ appName: of.target.name, style, unsure, mayBeWrong, offer, canUndo, undone: false, notChanged: how, ...why });
  }

  /**
   * Undo once in the app the last take was typed into. The undo is claimed before anything is awaited, so a second
   * (a double-click, or the note's and the menu's) does nothing; it is given back only when no keystroke went out.
   */
  async function undo(hidePanelFirst: boolean, only?: LastTyped): Promise<boolean> {
    d.asked?.();
    const last = d.after.claimUndo();
    if (!last) return false;
    if (only && last !== only) {
      d.after.releaseUndo(last);
      return false;
    }
    d.changed();
    let sent = false;
    try {
      if (d.listenerHeard && !(await d.listenerHeard(last))) {
        d.trace?.("undo not sent", { why: LISTENER_SILENT });
        d.after.keysUnseen();
        const { style, unsure, mayBeWrong } = last;
        d.note.notUndone({ appName: last.target.name, style, unsure, mayBeWrong, canUndo: false, undone: false, ...unseenLine(last) });
        return false;
      }
      await d.beforeKeys();
      // Asked to the front before the panel hides: on Windows only the app in front may hand the front on. An app that
      // does not answer gets no key (run 50181654553: keys sent to it then are not handled): its text and history entry
      // stay, and the note says it was not undone.
      if (!(await d.keys.activate(last.target))) {
        d.trace?.("undo not sent", { why: "the app is not answering" });
        const { style, unsure, mayBeWrong } = last;
        d.note.notUndone({ appName: last.target.name, style, unsure, mayBeWrong, canUndo: false, undone: false });
        return false;
      }
      if (hidePanelFirst) await d.keys.hidePanel();
      let inFront: Frontmost | null;
      const until = d.keys.now() + FRONT_WAIT_MS;
      for (;;) {
        inFront = await d.keys.getFrontmost();
        if (isTarget(inFront, last.target, d.keys.byWindow) || d.keys.now() >= until) break;
        await d.keys.sleep(POLL_MS);
      }
      // Tied to the take claimed: if a newer one was typed meanwhile, nothing is sent.
      const state = d.after.undoState(last, isTarget(inFront, last.target, d.keys.byWindow) ? inFront.pid : null);
      // A keystroke that throws may have gone out: the claim is kept, so Undo is not offered again.
      sent = state !== null && (await undoLast(d.keys, state));
      if (!sent) d.trace?.("undo not sent", { why: undoRefused(d.keys, state) ?? "unknown" });
    } catch (e) {
      sent = true;
      throw e;
    } finally {
      if (!sent) d.after.releaseUndo(last);
      d.changed();
    }
    if (!sent) return false;
    d.after.undone(last);
    d.note.undone();
    d.tookOut(last.run);
    return true;
  }

  /**
   * Leaves the English on the clipboard, and the panel says so. A clipboard that cannot be written throws: the page
   * then keeps the English and offers to try again, and nothing says it is on the clipboard.
   */
  /**
   * The English left on the clipboard before the typer is called, recorded with why, as the typer records its own ends:
   * the check panel's take no longer waits to be replaced, its Undo was taken elsewhere, or no app was in front.
   */
  async function leave(english: string, firstKept: boolean, reason: NotTypedReason): Promise<SendOutcome> {
    d.trace?.("not typed", { reason });
    const left = await d.typer.leave(english.trim());
    d.panel.typingDone("clipboard");
    if (!left) throw new ClipboardBusyError();
    return firstKept ? { onClipboard: true, firstKept: true } : { onClipboard: true };
  }

  return {
    /** The sign key opened the panel over this app. */
    opened(app: Frontmost | null) {
      front = app;
      replacing = null;
    },
    front: () => front,
    /** The panel is back to idle and down: a replacement no longer waits. */
    idle() {
      replacing = null;
    },

    /** `take.run`: main's number for the take, unique in the run (the page's number when not given). */
    async type(english: string, meta: TypedInfo, take: TakeIds & { run?: number }): Promise<SendOutcome> {
      const target = front;
      const old = replacing;
      replacing = null;
      // The note's offer: on its path the English is never left on the clipboard, where no panel could say it is.
      const offered = offering !== null && take.replaces === offering.id ? offering : null;
      offering = null;
      /**
       * The offer's paste did not land. With its Undo sent, the first text is gone: the English goes on the clipboard
       * after all, so nothing is lost, and the note says so; when the clipboard could not be written, the note says
       * that instead (the text typed is no longer as it was either way). Otherwise nothing was changed, and the
       * person's clipboard is as it was.
       */
      const firstGone = async (of: LastTyped, undone: boolean): Promise<SendOutcome> => {
        if (!undone) return void offerNotTaken(of, "kept");
        const kept = await d.typer.leave(english.trim()).catch(() => false);
        offerNotTaken(of, kept ? "removed" : "removedNotKept");
      };
      /** Recorded with why, as leave() records the same ends of Type it, and the typer its own. */
      const notTaken = (reason: NotTypedReason): SendOutcome => {
        d.trace?.("not typed", { reason });
        d.panel.typingDone("typed");
        offerNotTaken(offered!, "kept");
      };
      let join = d.after.joinFrom();
      /** Type it after Check: the first text, to be taken out by one Undo right before the paste. */
      let claimed: LastTyped | null = null;
      if (take.replaces !== null) {
        // Type it after Check was asked for now; the note's offer was asked for when it was taken (offer()).
        if (!offered) d.asked?.();
        // The first text goes by one Undo, or stays, with the new English on the clipboard.
        const same = old !== null && old.id === take.replaces && target !== null && old.target.pid === target.pid;
        if (!same) return offered ? notTaken("replacement_gone") : leave(english, true, "replacement_gone");
        if (!old.undone) {
          claimed = d.after.claimUndo();
          if (claimed !== old) {
            if (claimed) d.after.releaseUndo(claimed);
            return offered ? notTaken("undo_claimed") : leave(english, true, "undo_claimed");
          }
          // Before any key: a key listener silent since the paste may have missed the person's typing, which the
          // Undo would then take out instead of the first text.
          if (d.listenerHeard && !(await d.listenerHeard(claimed))) {
            d.after.keysUnseen();
            d.after.releaseUndo(claimed);
            return offered ? notTaken("listener_silent") : leave(english, true, "listener_silent");
          }
          d.changed();
          join = old.followed ? { pid: old.target.pid, atMs: d.keys.now() } : null;
        }
      }
      if (!target) return offered ? notTaken("no_target") : leave(english, false, "no_target");
      await d.beforeKeys();
      const followed = follows(join, target, d.keys.now());
      const text = joinText(english, join, target, d.keys.now(), meta.language);
      if (!text) {
        d.trace?.("not typed", { reason: "nothing_to_type" });
        if (claimed) d.after.releaseUndo(claimed);
        d.panel.typingDone("typed");
        if (offered) offerNotTaken(offered, "kept");
        return;
      }
      // The first text is taken out only once the new English is on the clipboard and the app is in front, right
      // before the paste: never undone with nothing ready to take its place.
      let undoSent = false;
      const first = claimed;
      const beforePaste = first
        ? async (inFront: Frontmost) => {
            // The app in front as the typer has just read it, never assumed to be the target.
            const state = d.after.undoState(first, inFront.pid);
            // A keystroke that throws may have gone out: the claim is then kept, so Undo is not offered again.
            undoSent = true;
            const sent = state !== null && (await undoLast(d.keys, state));
            undoSent = sent;
            if (!sent) d.trace?.("undo not sent", { why: undoRefused(d.keys, state) ?? "unknown" });
            return sent;
          }
        : undefined;
      // Read before the paste's keys go: a break from then on ends this take's Undo.
      const mark = d.listenerMark?.();
      let result;
      try {
        result = await d.typer.type(target, text, { beforePaste, ...(offered ? { keepClipboard: true } : {}) });
      } catch (e) {
        if (first && !undoSent) d.after.releaseUndo(first);
        if (offered) {
          // Never left for the page to swallow (review N4): the typer has recorded it as "error".
          d.panel.typingDone("typed");
          // The Undo may have gone out (its claim is kept, as below): the first text is taken as gone.
          return firstGone(offered, undoSent);
        }
        d.panel.typingDone("clipboard");
        throw e;
      }
      if (first) {
        if (undoSent) {
          d.after.undone(first);
          d.tookOut(first.run);
        } else d.after.releaseUndo(first);
        d.changed();
      }
      if (!result.typed && offered) {
        d.panel.typingDone("typed");
        return firstGone(offered, first !== null && undoSent);
      }
      if (!result.typed) {
        d.panel.typingDone("clipboard");
        // Not written at all, or a newer copy of the person's left alone: the page keeps the English and offers to try
        // again, the first text untouched (both are found before any key goes out).
        if (result.reason === "clipboard_busy" || result.reason === "clipboard_changed") {
          replacing = old;
          throw new ClipboardBusyError();
        }
        // The Undo went out and the paste did not: the first text is gone, and the panel says so.
        if (first && undoSent) return { onClipboard: true, firstRemoved: true };
        return first ? { onClipboard: true, firstKept: true } : { onClipboard: true };
      }
      d.after.typed(target, text, meta, take.id, take.run ?? take.id, followed, mark);
      // The listener not known to work at the paste: typed all the same, with no Undo, and the note says why.
      if (mark !== undefined && mark < 0) d.after.keysUnseen();
      d.panel.typingDone("typed");
      const typed = d.after.last()!;
      d.note.show({ appName: target.name, ...meta, canUndo: d.after.undoOffered(), undone: false, ...unseenLine(typed) });
      d.changed();
      return;
    },

    undo: (hidePanelFirst: boolean) => undo(hidePanelFirst),

    /**
     * The note's offer (My signs): the page sends the last take again with the offer taken, to replace it as Type it
     * after Check does. Only while Undo is offered: the replacement needs the same Undo.
     */
    offer() {
      const last = d.after.last();
      if (!last?.offer || !d.after.undoOffered()) return;
      d.asked?.();
      d.note.hide();
      if (d.panel.takeOffer(last.id)) {
        front = last.target;
        replacing = last;
        offering = last;
      } else {
        d.trace?.("not typed", { reason: "offer_not_taken" });
        offerNotTaken(last, "kept");
      }
      d.changed();
    },

    /** The page no longer has take `id` (or cannot send it now): nothing was changed, and the note says so. */
    offerLost(id: number) {
      if (offering?.id !== id) return;
      const of = offering;
      offering = null;
      replacing = null;
      d.trace?.("not typed", { reason: "offer_clip_gone" });
      offerNotTaken(of, "kept");
      d.changed();
    },

    /** The note's Check, and the menu's: the check panel on the last take typed, by its number. */
    check() {
      const last = d.after.last();
      if (!last) return;
      d.note.hide();
      if (d.panel.review({ appName: last.target.name }, last.id)) {
        front = last.target;
        replacing = last;
      }
      d.changed();
    },
  };
}

export type TypingFlow = ReturnType<typeof createTypingFlow>;
