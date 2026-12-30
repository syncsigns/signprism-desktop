// Typing the English at the cursor of the app that was in front when the sign key was tapped. The dependable way on
// both systems: keep what is on the clipboard, put the English there, give the keyboard back to that app, send the
// paste shortcut, then put the clipboard back. Pasted, never sent as key presses, so a line break inside the English
// never sends a chat message early; and nothing is ever followed by Enter. When the English cannot be pasted (no
// permission, the app gone or no longer in front, a key held down), it is left on the clipboard and the panel says so.
//
// On Windows one program at a time may hold the clipboard open (another app, a clipboard history, remote desktop or a
// virtual machine's clipboard sharing), and a write or a read then fails without an error. So the English is read back
// before the paste, and written again for a short time until it is there; the person's clipboard is read again when it
// was busy, never taken for an empty one; and a restore is tried again for a few seconds and checked.
//
// The person's clipboard is kept only in memory until it is put back, PASTE_SETTLE_MS after the paste. If the app
// ends in that time without a Quit (a crash, Windows signing out or shutting down, an installer closing it), the
// English stays on the clipboard and the person's copy is lost: never written to a file, so never left behind.
import type { Frontmost } from "./frontmost";
import type { QuitWait } from "./quitGate";
import { REPEAT_GAP_MS } from "./taps";

/** One entry of a clipboard item: its type (a MIME type, or a system format) and its bytes, text or bookmark. */
export interface ClipboardEntry { type: string; data: Uint8Array | string | { title: string; url: string } }
/** What was on the clipboard: every item, with every type it was offered in, as raw bytes. */
export interface ClipboardSnapshot { items: ClipboardEntry[][] }

export interface TypeClipboard {
  snapshot(): Promise<ClipboardSnapshot>;
  restore(s: ClipboardSnapshot): Promise<void>;
  /** Puts back only the standard formats (text, rich text, HTML, a picture, a link): for when restore was refused. */
  restorePlain(s: ClipboardSnapshot): Promise<void>;
  /**
   * Puts the English on the clipboard, marked as passing where the system lets clipboard histories skip it; with
   * plain, without the marks: English left for the person to paste is theirs, and a clipboard history may keep it.
   */
  writeText(text: string, o?: { plain?: boolean }): Promise<void>;
  /** The clipboard holds exactly this text still. */
  holds(text: string): Promise<boolean>;
  /**
   * The clipboard holds this text as the app wrote it, not a copy of the same words someone made since: told by the
   * marks written with the English, where the system showed them when it was written (platform.ts). Only then is the
   * clipboard the app's to put back.
   */
  ours(text: string): Promise<boolean>;
  /** Whether the English last written showed its mark right after the write. For the e2e record. */
  ownMarked?(): boolean;
  /** The paste has gone out: the moment for a second look at a mark not seen at the write (platform.ts). */
  pasted?(): void;
}

/** The clipboard is held open by another program (Windows): what was asked of it may be asked again in a moment. */
export class ClipboardBusy extends Error {
  constructor() {
    super("the clipboard is busy: another program has it open");
  }
}

/** One step of typing, for the e2e run's record: what was done, and how it went. Never the text. */
export type TypeTrace = (step: string, detail?: Record<string, string | number | boolean>) => void;

export interface TypeDeps {
  clipboard: TypeClipboard;
  /** Where each step is recorded, in the e2e run only. */
  trace?: TypeTrace;
  /** Hides the panel; on a Mac, when the app has the keyboard, the app too, so the last app gets it back. */
  hidePanel(): Promise<void>;
  /**
   * Brings the target back to the front, where the system needs it done (Windows, when this app's own window has the
   * keyboard). Asked before the panel hides, while this app may still hand the front on. False: the target's app did
   * not answer, and keys sent to it would not be handled as typed. "could not ask": the asking itself could not be made
   * (nothing is known of the app); the front is looked at next, and no second ask is made.
   */
  activate(target: Frontmost): Promise<boolean | "could not ask">;
  getFrontmost(): Promise<Frontmost | null>;
  /**
   * Windows only: asks once more for the target, when the wait for it ends with no other app in front. "our window": a
   * window of this app's own that the person chose has the keyboard (settings, first run, the quit question), so
   * nothing is asked; a hidden panel still holding the front is not one. "not answering": the target's app did not
   * answer. "asked": the front is looked at next.
   */
  askAgain?(target: Frontmost): Promise<"asked" | "not answering" | "our window">;
  /** The process is still running. */
  exists(pid: number): boolean;
  /** The system lets the app send keystrokes (on a Mac: the Accessibility permission). */
  canSendKeys(): boolean;
  /** The app in front is told by its window too (Windows: the id is the foreground window's handle). */
  byWindow?: boolean;
  /** A key is down now, as the key listener knows it: a modifier still held would join the paste's shortcut. */
  keysHeld(): boolean;
  /** The keys the listener has down now, by kind ("Other", "Modifier"…), for the record when the wait for them ends. */
  heldKeys?(): string[];
  /**
   * When the one key down went down, if it is an ordinary key not seen since (no repeat): its release may have been
   * missed, and the listener forgets it REPEAT_GAP_MS after (taps.ts). Null otherwise.
   */
  quietKey?(): number | null;
  sendPaste(): Promise<void>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

export type TypeResult =
  | { typed: true }
  | { typed: false; reason: "no_permission" | "target_gone" | "focus_changed" | "keys_held" | "paste_failed" | "not_replaced" | "not_answering" }
  /**
   * The clipboard could not be written, or could not be read at every last look before the paste: the English is not
   * typed. The person's copy is put back if there was one; if there was none, the English may stay on the clipboard.
   */
  | { typed: false; reason: "clipboard_busy" }
  /**
   * The person copied something new while the English was on its way, and it could not be read: nothing is pasted, and
   * their copy is left alone (the English is neither typed nor on the clipboard).
   */
  | { typed: false; reason: "clipboard_changed" };

export interface TypeOptions {
  /**
   * Run once the English is on the clipboard and the target is in front, right before the paste (Type it's Undo of the
   * first text), with the app in front as it was just read. False: no paste, the English stays on the clipboard, reason
   * not_replaced.
   */
  beforePaste?(front: Frontmost): Promise<boolean>;
  /**
   * The English is never left on the clipboard (the note's offer, My signs, where no panel can say it is there): when
   * nothing is pasted, the person's own copy is put back, as after a paste.
   */
  keepClipboard?: boolean;
}

/**
 * The app in front is the target: the same process, and with `byWindow` the same window when both are known (another
 * window of the same app may hold another message, or another person's). Only on Windows, where the id is the
 * foreground window's own handle; on a Mac it is the app's topmost window of any kind, which may be a dropdown, a
 * hover card or a popover that comes and goes, so there the process alone is compared.
 */
export function isTarget(front: Frontmost | null, target: Frontmost, byWindow = false): front is Frontmost {
  if (front === null || front.pid !== target.pid) return false;
  return !byWindow || front.windowId === undefined || target.windowId === undefined || front.windowId === target.windowId;
}

/** How many times the English is put back when the clipboard changes right before the paste, before none is sent. */
export const PASTE_ROUNDS = 3;

/** How long the target has to come to the front. */
export const FRONT_WAIT_MS = 1000;
/** How long the paste waits for every key to be let go. */
export const KEYS_UP_WAIT_MS = 1000;
/** How often the app in front and the keys are looked at while waiting. */
export const POLL_MS = 50;
/**
 * After the paste, before the clipboard is put back: the app in front takes the paste in this time. An app that took it
 * later would paste what the person had copied before, perhaps a password or a private message, in place of the
 * English, and the note would say it was typed: on GitHub's Windows machine (run 50158822923) a Notepad slow at its
 * first use did so after half a second. Neither system says when an app has read the clipboard, so the wait is long:
 * three seconds. The other way round costs little: the person's own paste within it gives the English. Nothing waits
 * for it: the note shows at the paste.
 */
export const PASTE_SETTLE_MS = 3000;
/** How long a busy clipboard is tried again, for the snapshot and for the English. */
export const CLIPBOARD_TRY_MS = 1000;
/** How long a restore is tried again (each time checked), unless the person copies something meanwhile. */
export const RESTORE_TRY_MS = 3000;
/** Between tries at a busy clipboard. */
export const CLIPBOARD_RETRY_MS = 50;
/** After the step before the paste (an Undo), before the paste: the app takes the Undo in before the paste. */
export const BEFORE_PASTE_SETTLE_MS = 100;

/** Waits until `ready` is true, looking every POLL_MS for at most `withinMs`. */
async function waitFor(deps: Pick<TypeDeps, "sleep" | "now">, withinMs: number, ready: () => Promise<boolean> | boolean): Promise<boolean> {
  const until = deps.now() + withinMs;
  for (;;) {
    if (await ready()) return true;
    if (deps.now() >= until) return false;
    await deps.sleep(POLL_MS);
  }
}

/** A restore still to come: what the person had, and the English that was put over it. */
interface Pending { before: ClipboardSnapshot; english: string; cancelled: boolean }

/** How far one typing got, for an error to be met by: the person's clipboard as read, and whether the step began. */
interface Progress { before: ClipboardSnapshot | null; stepBegun: boolean }

/**
 * Types takes, one after another. The clipboard is put back PASTE_SETTLE_MS after each paste, in the background. A
 * take, or English left on the clipboard, within that time takes over the restore still to come: the person's own
 * clipboard is carried on, and the English that was only passing through is never kept as if it were theirs.
 */
export function createTyper(deps: TypeDeps) {
  let pending: Pending | null = null;
  /** Restores still to come, each with its own: one dropped (cancelled) is no longer waited for. */
  const running = new Map<Promise<void>, Pending>();
  /**
   * Every clipboard step runs here, one after another: a restore that has begun finishes before a new take looks at
   * the clipboard, so the English passing through is never kept as the person's, and no late restore lands on newer
   * English.
   */
  let chain: Promise<unknown> = Promise.resolve();
  function serial<T>(step: () => Promise<T>): Promise<T> {
    const run = chain.then(step);
    chain = run.catch(() => {});
    return run;
  }

  const trace: TypeTrace = (step, detail) => deps.trace?.(step, detail);

  /** Tries `step` while the clipboard is busy, for at most `withinMs`; null when it never answered. */
  async function tryFor<T>(withinMs: number, step: () => Promise<T>): Promise<{ value: T; tries: number } | null> {
    const until = deps.now() + withinMs;
    for (let tries = 1; ; tries++) {
      try {
        return { value: await step(), tries };
      } catch (e) {
        if (!(e instanceof ClipboardBusy) || deps.now() >= until) return null;
        await deps.sleep(CLIPBOARD_RETRY_MS);
      }
    }
  }

  /** What the person has on the clipboard now: a restore still to come hands its snapshot on, unless they copied since. */
  async function personsClipboard(): Promise<ClipboardSnapshot | null> {
    const p = pending;
    pending = null;
    if (p) {
      p.cancelled = true;
      const still = await tryFor(CLIPBOARD_TRY_MS, () => deps.clipboard.ours(p.english));
      // Not readable for a second: most likely still the English, put there moments ago; the person's goes on. A copy
      // of the same words made by the person since is theirs: it is read below, and comes back after this take.
      if (!still || still.value) return p.before;
    }
    // A clipboard that cannot be read is not put back: better that than writing back something half read.
    const read = await tryFor(CLIPBOARD_TRY_MS, () => deps.clipboard.snapshot());
    trace("snapshot", { ok: read !== null, tries: read?.tries ?? 0, items: read?.value.items.length ?? 0 });
    return read?.value ?? null;
  }

  /**
   * Puts the English on the clipboard and reads it back, again and again for a short time while the clipboard is busy.
   * False when it never got there.
   */
  async function put(english: string, plain = false): Promise<boolean> {
    const until = deps.now() + CLIPBOARD_TRY_MS;
    for (let tries = 1; ; tries++) {
      try {
        await deps.clipboard.writeText(english, plain ? { plain: true } : undefined);
      } catch {
        // Read back below.
      }
      let there = false;
      try {
        there = await deps.clipboard.holds(english);
      } catch {
        // Busy: tried again.
      }
      if (there || deps.now() >= until) {
        trace("english written", { ok: there, tries, ...(deps.clipboard.ownMarked ? { marked: deps.clipboard.ownMarked() } : {}) });
        return there;
      }
      await deps.sleep(CLIPBOARD_RETRY_MS);
    }
  }

  /**
   * Right before the keys go out: the clipboard still holds the English. When the person has copied something new
   * since, that newer copy is read and the English put again, and it is the newer copy that comes back after the
   * paste; when it cannot be read, nothing is pasted and it is left alone.
   */
  async function readyToPaste(english: string, before: ClipboardSnapshot | null): Promise<{ ready: boolean; before: ClipboardSnapshot | null; reason?: "clipboard_busy" | "clipboard_changed" }> {
    const looked = await tryFor(CLIPBOARD_TRY_MS, () => deps.clipboard.holds(english));
    trace("english still there", { ok: looked?.value === true, tries: looked?.tries ?? 0, answered: looked !== null });
    if (!looked) return { ready: false, before, reason: "clipboard_busy" };
    if (looked.value) return { ready: true, before };
    const newer = await tryFor(CLIPBOARD_TRY_MS, () => deps.clipboard.snapshot());
    trace("newer copy", { ok: newer !== null, tries: newer?.tries ?? 0, items: newer?.value.items.length ?? 0 });
    if (!newer) return { ready: false, before: null, reason: "clipboard_changed" };
    if (!(await put(english))) return { ready: false, before: newer.value, reason: "clipboard_busy" };
    return { ready: true, before: newer.value };
  }

  /** The person's clipboard comes back PASTE_SETTLE_MS from now, in the background, if it still holds the English. */
  function restoreSoon(before: ClipboardSnapshot | null, english: string) {
    if (!before) return;
    const p: Pending = { before, english, cancelled: false };
    pending = p;
    const done = restoreLater(p);
    running.set(done, p);
    void done.finally(() => running.delete(done));
  }

  /**
   * The person's clipboard put back now, if it still holds the English, for an error before anything was pasted
   * (keepClipboard, review R2): no wait for an app to take a paste in. Resolves once done.
   */
  function restoreNow(before: ClipboardSnapshot | null, english: string): Promise<void> {
    if (!before) return Promise.resolve();
    const p: Pending = { before, english, cancelled: false };
    pending = p;
    const done = restoreLater(p, 0);
    running.set(done, p);
    void done.finally(() => running.delete(done));
    return done;
  }

  /** The person's clipboard is back: its text, when it had some, or at least no longer the English. */
  async function isBack(p: Pending): Promise<boolean> {
    const text = p.before.items[0]?.find((e) => e.type === "text/plain")?.data;
    return typeof text === "string" ? deps.clipboard.holds(text) : !(await deps.clipboard.holds(p.english));
  }

  /**
   * Puts the person's clipboard back, unless they copied something since: tried again for a few seconds while the
   * clipboard is busy or the restore did not take, each try checked. Never fails the take: it is typed.
   */
  async function restoreLater(p: Pending, waitMs = PASTE_SETTLE_MS) {
    if (waitMs > 0) await deps.sleep(waitMs);
    const until = deps.now() + RESTORE_TRY_MS;
    for (let tries = 1; ; tries++) {
      const outcome = await serial(async (): Promise<"cancelled" | "copied" | "back" | "again"> => {
        if (p.cancelled) return "cancelled";
        // The app's own English, not a copy of the same words the person made since: only that is put back over.
        let holding: boolean;
        try {
          holding = await deps.clipboard.ours(p.english);
        } catch {
          return "again";
        }
        if (!holding) return tries === 1 ? "copied" : "back";
        try {
          await deps.clipboard.restore(p.before);
        } catch {
          try {
            await deps.clipboard.restorePlain(p.before);
          } catch {
            return "again";
          }
        }
        try {
          return (await isBack(p)) ? "back" : "again";
        } catch {
          return "again";
        }
      });
      const over = outcome !== "again" || deps.now() >= until;
      if (over) {
        if (pending === p) pending = null;
        trace("restore", { outcome: outcome === "again" ? "given up" : outcome, tries });
        return;
      }
      await deps.sleep(CLIPBOARD_RETRY_MS);
    }
  }

  /**
   * Every typing that ends without the paste is recorded with its reason, and one that throws as "error" before the
   * error goes on (run 50193773472: the wait for keys up ran out, and nothing in the record said so).
   */
  async function typeTraced(target: Frontmost, english: string, o: TypeOptions): Promise<TypeResult> {
    let result: TypeResult;
    const at: Progress = { before: null, stepBegun: false };
    try {
      result = await typeOnce(target, english, o, at);
    } catch (e) {
      // Before the step (the note's offer, review R2): with keepClipboard the person's copy is put back before the
      // error goes on, so no note can show while the English is on their clipboard. Nothing was pasted: no wait.
      if (o.keepClipboard && !at.stepBegun) {
        try {
          await restoreNow(at.before, english);
        } catch {
          // The error below is the one that matters.
        }
      }
      // The record failing too must not take the error's place.
      try {
        trace("not typed", { reason: "error" });
      } catch {
        // The error below is the one that matters.
      }
      throw e;
    }
    if (!result.typed) {
      const held = result.reason === "keys_held" ? deps.heldKeys?.() : undefined;
      trace("not typed", { reason: result.reason, ...(held ? { held: held.join(" ") } : {}) });
    }
    return result;
  }

  /**
   * The wait for keys up ran out. If the only key down is an ordinary key that has not repeated, its release was most
   * likely missed (run 50193773472: the Enter that chose Type it; run 50198837805: the panel's page never sees that
   * Enter come up either, having given up the keyboard first). It is waited for until the listener forgets it
   * (REPEAT_GAP_MS after it went down) or sees it come up: true, and the English is typed. Seen again (a repeat: it is
   * held), or any other key down: false, and the English stays on the clipboard, as at one second before. A key held
   * where keys do not repeat (a Mac with key repeat off) is forgotten the same way; the paste then goes out with it
   * down, as it already did when such a key had been down for REPEAT_GAP_MS before the typing began.
   */
  async function quietKeyGone(): Promise<boolean> {
    const since = deps.quietKey?.() ?? null;
    if (since === null) return false;
    const start = deps.now();
    await waitFor(deps, REPEAT_GAP_MS + POLL_MS, () => !deps.keysHeld() || deps.quietKey?.() !== since);
    const up = !deps.keysHeld();
    trace("key with no repeat", { ok: up, waitedMs: Math.round(deps.now() - start) });
    return up;
  }

  async function typeOnce(target: Frontmost, english: string, o: TypeOptions, at: Progress): Promise<TypeResult> {
    const first = await serial(async () => {
      const kept = await personsClipboard();
      return { before: kept, written: await put(english) };
    });
    if (!first.written) return { typed: false, reason: "clipboard_busy" };
    let before = (at.before = first.before);
    /**
     * Not pasted, the English on the clipboard: it stays there for the panel to tell of, unless keepClipboard. Left
     * for the person, it is written again without the marks (final desktop review M3), if it is still the app's own
     * English: a copy made since is left alone. A write that does not take leaves the marked English, as before.
     */
    const notPasted = async (reason: Extract<TypeResult, { typed: false }>["reason"]): Promise<TypeResult> => {
      if (o.keepClipboard) restoreSoon(before, english);
      else
        await serial(async () => {
          if (await deps.clipboard.ours(english)) await deps.clipboard.writeText(english, { plain: true });
        }).catch(() => {});
      return { typed: false, reason } as TypeResult;
    };
    if (!deps.canSendKeys()) return notPasted("no_permission");
    if (!deps.exists(target.pid)) return notPasted("target_gone");

    // Asked before the panel hides: on Windows only the app in front may hand the front on (platform.ts).
    // A target that does not answer gets no key at all: the English stays on the clipboard, and the panel, still up,
    // says so (run 50181654553: an Undo and a paste sent to such a window took the first text out and left nothing).
    const activated = await deps.activate(target);
    if (!activated) {
      trace("target not answering", { ok: false });
      return notPasted("not_answering");
    }
    await deps.hidePanel();
    const isIt = (front: Frontmost | null): front is Frontmost => isTarget(front, target, deps.byWindow);
    /** The app in front at the wait's last look. */
    const seen = { front: null as Frontmost | null };
    const targetInFront = async () => isIt((seen.front = await deps.getFrontmost()));
    let inFront = await waitFor(deps, FRONT_WAIT_MS, targetInFront);
    // Run 50372451260: the panel let go of the keyboard and a second later the target was still not in front, with
    // nothing that asked for it (no ask is made when this app no longer has the front as the typing begins). When no
    // other app is in front then, the target is asked for once more. Another app in front, the target's own other
    // window, or a window of this app's own the person chose is their choice: nothing is asked, and no key goes. Nor is
    // it asked again when the first ask could not be made at all, so that the longest wait is not doubled. Either way
    // the front is looked at again before every key (below).
    let again: "asked" | "our window" | "could not ask before" | undefined;
    if (!inFront && seen.front === null && deps.askAgain && deps.exists(target.pid)) {
      if (activated === "could not ask") again = "could not ask before";
      else {
        const asked = await deps.askAgain(target);
        if (asked === "not answering") {
          trace("target not answering", { ok: false, again: "asked" });
          return notPasted("not_answering");
        }
        again = asked;
        if (asked === "asked") inFront = await waitFor(deps, FRONT_WAIT_MS, targetInFront);
      }
    }
    // What had the front instead: the app's name and whether it is the target's own, never a window's title.
    const instead = (): Record<string, string> =>
      seen.front
        ? { front: seen.front.pid === target.pid ? "the target's other window" : "another app", frontName: seen.front.name }
        : { front: again === "our window" ? "our window" : "none" };
    trace("target in front", { ok: inFront, ...(again ? { again } : {}), ...(inFront ? {} : instead()) });
    if (!inFront) return notPasted(deps.exists(target.pid) ? "focus_changed" : "target_gone");
    if (!(await waitFor(deps, KEYS_UP_WAIT_MS, () => !deps.keysHeld())) && !(await quietKeyGone())) return notPasted("keys_held");
    let stepDone = !o.beforePaste;
    for (let round = 1; ; round++) {
      // The keys go out only with the English known to be on the clipboard.
      const ready = await serial(() => readyToPaste(english, before));
      if (!ready.ready) {
        // Not written, or a newer copy not read: the person's clipboard is put back if the English is on it.
        if (ready.reason === "clipboard_busy") restoreSoon(ready.before, english);
        return { typed: false, reason: ready.reason ?? "clipboard_busy" };
      }
      before = at.before = ready.before;
      // Each key goes out only with the target in front at that moment: looked at again after the read-back (which
      // may have waited on a busy clipboard, and after the wait for keys: letting go of Cmd+Tab or Alt+Tab switches
      // apps), and again after the step before the paste.
      let front = await deps.getFrontmost();
      trace("front before keys", { ok: isIt(front) });
      if (!isIt(front)) return notPasted("focus_changed");
      if (!stepDone && o.beforePaste) {
        stepDone = true;
        at.stepBegun = true;
        const done = await o.beforePaste(front);
        trace("before paste", { ok: done });
        if (!done) return notPasted("not_replaced");
        await deps.sleep(BEFORE_PASTE_SETTLE_MS);
        front = await deps.getFrontmost();
        trace("front before paste", { ok: isIt(front) });
        if (!isIt(front)) return notPasted("focus_changed");
      }
      // One last look, with nothing else between it and the paste: something copied while the app in front was read
      // (on a Mac, a helper program's run) is never pasted in the English's place. Then round again, a few times.
      let still = false;
      let busy = false;
      try {
        still = await deps.clipboard.holds(english);
      } catch {
        // Busy: looked at again in the next round.
        busy = true;
      }
      trace("english at the paste", { ok: still, round });
      if (still) break;
      if (round >= PASTE_ROUNDS) {
        // Still busy at the last look: the English may be on the clipboard, so the person's copy is put back (as
        // after any busy clipboard), and the page keeps the English.
        if (busy) {
          restoreSoon(before, english);
          return { typed: false, reason: "clipboard_busy" };
        }
        return { typed: false, reason: "clipboard_changed" };
      }
    }

    try {
      await deps.sendPaste();
    } catch {
      // Nothing went out: the English stays on the clipboard, as the panel then says.
      trace("paste", { ok: false });
      return notPasted("paste_failed");
    }
    trace("paste", { ok: true });
    deps.clipboard.pasted?.();
    restoreSoon(before, english);
    return { typed: true };
  }

  return {
    type: (target: Frontmost, english: string, o: TypeOptions = {}): Promise<TypeResult> => typeTraced(target, english, o),
    /**
     * Leaves the English on the clipboard, for the person to paste: a restore still to come is dropped. False when the
     * clipboard could not be written (then it does not hold the English, and nothing may say so).
     */
    leave(english: string): Promise<boolean> {
      return serial(async () => {
        if (pending) pending.cancelled = true;
        pending = null;
        return put(english, true);
      });
    },
    /**
     * Whether a restore is still to come. One dropped (by leave or a second take, always between the clipboard steps)
     * only sleeps out its wait and puts nothing back, so it is not counted.
     */
    busy: () => [...running.values()].some((p) => !p.cancelled),
    /** Resolves once every restore still to come is done. */
    async settled(): Promise<void> {
      for (;;) {
        const live = [...running].filter(([, p]) => !p.cancelled).map(([done]) => done);
        if (live.length === 0) return;
        await Promise.all(live);
      }
    },
  };
}

export type Typer = ReturnType<typeof createTyper>;

/**
 * How long a Quit is held for a restore still to come: the rest of the wait after the paste (never cut short, or a
 * slow app could still paste the person's copy), and a second more for a busy clipboard. Four seconds at most.
 */
export const QUIT_RESTORE_MS = PASTE_SETTLE_MS + 1000;

/** The Quit's wait for the person's clipboard (quitGate.ts). */
export function restoreOnQuit(typer: Typer): QuitWait {
  return { wait: () => typer.settled(), limitMs: QUIT_RESTORE_MS, pending: () => typer.busy() };
}

/** One take, the clipboard put back before it resolves. */
export async function typeAtCursor(deps: TypeDeps, target: Frontmost, english: string): Promise<TypeResult> {
  const typer = createTyper(deps);
  const result = await typer.type(target, english);
  await typer.settled();
  return result;
}
