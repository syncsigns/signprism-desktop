// Whether the key listener is working, and making it work again when it safely can. Nothing here sends a key or a click
// to find out: the app only looks at what it has anyway.
//
// What the library does (uiohook-napi 1.5.5, read in node_modules: src/lib/addon.c, src/lib/uiohook_worker.c, and
// libuiohook's windows/ and darwin/ input_hook.c):
// - Its start throws when the hook cannot be set (a Mac without Accessibility, SetWindowsHookEx refused). Its stop throws
//   only when the native stop failed, and it then still counts itself running, so its next start does nothing and says
//   nothing (keyListener.ts calls that "stuck").
// - Windows: one thread holds two low-level hooks, one for keys and one for the mouse. Windows takes a hook away, saying
//   nothing, when its callback is too slow (LowLevelHooksTimeout), each hook on its own: the keyboard hook can be gone
//   while the mouse hook still reports. The thread runs on in its message loop, so stop (WM_QUIT, then join) and start
//   (a new thread, new hooks) work, and the thread never waits on the app's main thread.
// - A Mac: one event tap carries keys and the mouse. libuiohook turns it on again by itself after
//   kCGEventTapDisabledByTimeout; it does nothing about kCGEventTapDisabledByUserInput, and nothing tells JavaScript
//   whether the tap is on. Its thread waits on the app's main thread (dispatch_sync_f to the main queue) for every key or
//   modifier going down (process_key_pressed) and for every NX_SYSDEFINED event, whatever its subtype
//   (process_system_key). Of those, Caps Lock, volume up and down, mute, eject, play, fast and rewind (subtype 8) then
//   reach JavaScript as key events (keyListener.ts drops Caps Lock; the others come to the app as "Other"); the rest
//   (brightness and other media keys, the other subtypes, likely one with each mouse click) wait and never reach it.
//   uiohook-napi's stop runs on the main thread and waits for the tap's thread to end (uiohook_worker_stop joins it).
//   If the tap is in one of those waits when the stop comes, each waits for the other for good: the app hangs. Nothing
//   the app can see tells it that a live tap is not in such a wait: an ordinary key or a modifier is handed to
//   JavaScript before its wait, but JavaScript may read it only later; Caps Lock and the other subtype 8 keys named
//   above wait once before they are handed over (process_system_key) and, when the key goes down, once more after
//   that (process_key_pressed); the other waits give the app nothing. So on a Mac this keeper never stops a running
//   listener: it only starts one that is not running. A change of sign key does not stop it either (keyChange.ts
//   keeps it running and only the keys it looks for change); quitting the app stops it, as it did before this keeper.
//
// What the app reads, all of it there anyway:
// - Each event the listener gives, by kind: a key event shows keys are coming, a mouse event that clicks are. On
//   Windows the two hooks are judged apart; on a Mac one tap carries both, and the kinds are kept the same way.
// - The app's own keystrokes (the paste, the Undo) go through the system: a working listener reports a key soon after.
//   A key in one of the app's own windows the same (Windows only: on a Mac a password field there turns on secure input,
//   which hides keys from every listener). A click in one of its windows: a mouse event should follow. A check is made
//   only when no event of its kind came in the LEAD_MS before, and any event of its kind within EVIDENCE_MS answers it:
//   the code cannot know that the event it saw was the one it waited for. A check whose timer fires more than STALL_MS
//   late (the app itself was held up, and events may still be queued) gets one more look, EVIDENCE_MS on, before it
//   counts.
// - A Mac: the Accessibility permission, read without a prompt.
// - Not evidence: an Undo asked for (asked()). The click or key that asked should be reported too, and the Undo waits
//   for that (settled()): a key or click of the person's from LEAD_MS before the ask to the end of the wait. The app's
//   own keystrokes never count for it (the first Windows run, 50554102904: the paste's own keys, reported under
//   LEAD_MS before the menu's Undo, stood for the click that asked, and an Undo went out after the listener had gone
//   quiet). The input may be one no listener sees (a touch, a pen, VoiceOver, Switch Control, Voice Control), so if it
//   is not reported that Undo is refused and nothing else happens. The tray menu opening, likewise, is not looked at.
// - What it cannot know: a hook gone quietly after its last event of that kind, with nothing of that kind expected
//   since. On Windows upkeep restarts the listener now and then for that. An Undo goes only when no trouble was noticed
//   since the paste, the listener reported the paste's own keystroke, and some key or click came around the ask; a
//   keyboard hook gone quietly after the paste, with the Undo asked by a click, is not seen.
import type { ListenerTrouble } from "./keyListener";
import type { KeysInUse } from "./shortcuts";

/**
 * An input of the app's own, or one in its windows, must be reported by the listener within this long. A hook alive but
 * behind on a busy machine was seen reporting the app's own paste 4.2 s late (run 50411820135): taken for one that gives
 * nothing, it would cost that take its Undo and a restart for nothing, so the time is longer than that.
 */
export const EVIDENCE_MS = 5_000;
/** An event of the same kind reported this long before the input counts for it: the hook sees it before the window. */
export const LEAD_MS = 500;
/** A check's timer this late means the app itself was held up (its events may be just behind): it looks once more. */
export const STALL_MS = 1_000;
/** A restart (Windows) waits this long, again and again, while a paste or an Undo is going out. */
export const HEAL_WAIT_MS = 250;
/** While it cannot be made to work, it is tried again this often (on a Mac only while it is not running). */
export const RETRY_MS = 5_000;
/** Windows: restarted as upkeep at most this often, for a hook gone with nothing to show it. */
export const UPKEEP_MS = 60_000;
/** Upkeep waits for this long with no key or click. */
export const QUIET_MS = 2_000;
/** How often the keeper looks: the permission, a retry due, upkeep due. */
export const TICK_MS = 1_000;

/**
 * What the person is told: nothing ("ok", "off"), or the notice with why. `quit`: a Mac whose tap still runs, which this
 * keeper never stops: only quitting the app and opening it again gives it a new one.
 */
export type Seeing = { kind: "ok" } | { kind: "off" } | { kind: "down"; why: ListenerTrouble["why"] | "silent"; code?: string; quit?: true };

export interface KeeperDeps {
  platform: NodeJS.Platform;
  /** The keys in use now; null before there are any, or when no listener is wanted. */
  keys(): Pick<KeysInUse, "restart" | "standIn" | "listening" | "held" | "mouseDown"> | null;
  /** Why the listener's last start failed (keyListener.ts). */
  trouble(): ListenerTrouble | null;
  /** A Mac: Accessibility is allowed now, asked without a prompt. */
  trusted?(): boolean;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(timer: unknown): void;
  /** A paste or an Undo is going out now: a restart waits for it. */
  sending(): boolean;
  /** Something is in flight (a take open, its Undo still offered, settings waiting for a key): no upkeep. */
  busy(): boolean;
  /** What the person is told changed: the menu, settings and the note follow. */
  changed(s: Seeing): void;
  /** The listener broke (restarted, stopped, gave nothing, could not start): an Undo open now is not safe. */
  broke(): void;
  /** For the e2e run's record: each step, with what it found (never a key). */
  trace?(step: string, detail?: Record<string, string | number | boolean>): void;
  /** For the e2e run only: upkeep sooner, so a run can show it. */
  upkeepMs?: number;
}

type Phase = "ok" | "suspect" | "down" | "off";
type Kind = "key" | "mouse";
interface Check {
  /** What was expected: the app's own keystroke, a key or a click in its windows, or the input that asked for an Undo. */
  why: "own" | "key" | "mouse" | "asked";
  /** The kind of event that answers it; "any" for an Undo asked for (a click or a key). */
  answer: Kind | "any";
  at: number;
  timer: unknown;
  again: boolean;
}

export function createListenerKeeper(d: KeeperDeps) {
  const upkeepMs = d.upkeepMs ?? UPKEEP_MS;
  const mac = d.platform === "darwin";
  let phase: Phase = "off";
  let down: Extract<Seeing, { kind: "down" }> | null = null;
  /** Counts every break; an Undo goes only if it is the same as at the paste. */
  let epoch = 0;
  const last: Record<Kind, number> = { key: Number.NEGATIVE_INFINITY, mouse: Number.NEGATIVE_INFINITY };
  const lastAny = () => Math.max(last.key, last.mouse);
  /** The last event the person made (the app's own keystrokes left out): only these can be the input that asked. */
  let lastPerson = Number.NEGATIVE_INFINITY;
  let lastRestart = 0;
  let nextRetry = Number.POSITIVE_INFINITY;
  /** Windows: the last restart was for evidence: the next evidence means it did not help. */
  let healedOnce = false;
  let checks: Check[] = [];
  let waiters: { resolve(ok: boolean): void; timer: unknown }[] = [];
  let healTimer: unknown = null;
  let tickTimer: unknown = null;
  let trusted = d.trusted?.() ?? true;
  let shown: string = JSON.stringify({ kind: "off" });

  const seeing = (): Seeing => (phase === "down" && down ? down : phase === "off" ? { kind: "off" } : { kind: "ok" });
  const tell = () => {
    const s = seeing();
    const now = JSON.stringify(s);
    if (now === shown) return;
    shown = now;
    d.changed(s);
  };
  const broke = () => {
    epoch++;
    d.broke();
  };
  const settle = (ok: boolean) => {
    for (const w of waiters.splice(0)) {
      d.clearTimer(w.timer);
      w.resolve(ok);
    }
  };
  /** Takes the checks `which` picks away; true when that left none. */
  const dropChecks = (which: (c: Check) => boolean) => {
    const gone = checks.filter(which);
    if (gone.length === 0) return false;
    for (const c of gone) d.clearTimer(c.timer);
    checks = checks.filter((c) => !gone.includes(c));
    return checks.length === 0;
  };
  const clearChecks = () => void dropChecks(() => true);
  const goDown = (s: Extract<Seeing, { kind: "down" }>) => {
    phase = "down";
    down = s;
    nextRetry = d.now() + RETRY_MS;
    d.trace?.("listener down", { why: s.why, ...(s.code ? { code: s.code } : {}), ...(s.quit ? { quit: true } : {}) });
  };
  const fromTrouble = (): Extract<Seeing, { kind: "down" }> => {
    const t = d.trouble();
    return { kind: "down", why: t?.why ?? "start", ...(t?.code ? { code: t.code } : {}) };
  };

  /**
   * Stops and starts the listener; what comes of it decides what is shown. Never while the app's own keys go out (the
   * callers wait), and never on a Mac while the listener runs (see above): there it only starts one that is not running.
   */
  function restart(why: string) {
    const keys = d.keys();
    if (!keys) return;
    if (mac && keys.listening()) return;
    const was = phase;
    broke();
    clearChecks();
    const began = d.now();
    const ok = keys.restart();
    lastRestart = d.now();
    const t = ok ? null : d.trouble();
    // tookMs: the stop and the start, the most the listener can have been deaf for (a key then goes by unseen).
    d.trace?.("listener restarted", { why, ok, tookMs: Math.round(lastRestart - began), ...(t ? { trouble: t.why } : {}), ...(t?.code ? { code: t.code } : {}) });
    if (!ok) {
      settle(false);
      goDown(fromTrouble());
    } else if (was === "down" && down?.why === "silent") {
      // Started, as before; whether it gives anything this time only an event can show.
      nextRetry = d.now() + RETRY_MS;
    } else {
      phase = "ok";
      down = null;
      nextRetry = Number.POSITIVE_INFINITY;
    }
    tell();
  }

  /** Windows: the quiet restart, once the app's own keys have gone out, unless the listener answered meanwhile. */
  function heal() {
    if (healTimer !== null) return;
    if (phase === "ok") return;
    if (d.sending()) {
      healTimer = d.setTimer(() => {
        healTimer = null;
        heal();
      }, HEAL_WAIT_MS);
      return;
    }
    restart("gave nothing");
  }

  /** Evidence about keys: the listener did not report a key it should have. The notice and the heal follow keys. */
  function gaveNoKeys(c: Check) {
    clearChecks();
    settle(false);
    if (phase !== "ok") return;
    const msSinceEvent = Number.isFinite(last.key) ? Math.round(d.now() - last.key) : -1;
    d.trace?.("listener gave nothing", { for: c.why, msSinceEvent });
    // At once, before anything else: an Undo open now is not offered any more.
    broke();
    if (mac || healedOnce) {
      // A Mac: a running tap is never stopped; Windows: a restart did not help. The notice and the stand-in shortcut.
      d.keys()?.standIn(true);
      goDown({ kind: "down", why: "silent", ...(mac ? { quit: true as const } : {}) });
      tell();
      if (mac) return;
    } else phase = "suspect";
    healedOnce = true;
    heal();
  }

  /**
   * Evidence about clicks: a click in the app's own window was not reported. Clicks since the paste may have gone
   * unseen, so an Undo open now is refused; the sign key is a key, so nothing is restarted and nothing is shown.
   */
  function gaveNoClicks(c: Check) {
    const none = dropChecks((x) => x.answer === "mouse");
    if (none) settle(false);
    if (phase !== "ok") return;
    d.trace?.("listener gave nothing", { for: c.why, msSinceEvent: Number.isFinite(last.mouse) ? Math.round(d.now() - last.mouse) : -1 });
    broke();
  }

  function expire(c: Check, due: number) {
    if (!checks.includes(c)) return;
    if (!c.again && d.now() - due > STALL_MS) {
      // Held up itself: what the listener gave meanwhile may still be on its way in. One more look.
      c.again = true;
      const next = d.now() + EVIDENCE_MS;
      c.timer = d.setTimer(() => expire(c, next), EVIDENCE_MS);
      return;
    }
    // An Undo asked for by an input no listener saw: that Undo is refused (settled), and nothing else happens.
    if (c.why === "asked") {
      if (dropChecks((x) => x === c)) settle(false);
      return;
    }
    if (c.answer === "mouse") gaveNoClicks(c);
    else gaveNoKeys(c);
  }

  function expect(why: Check["why"]) {
    if (phase !== "ok" || !d.keys()?.listening()) return;
    const answer: Check["answer"] = why === "asked" ? "any" : why === "mouse" ? "mouse" : "key";
    const now = d.now();
    const since = now - (answer === "any" ? lastPerson : last[answer]);
    if (why === "asked") d.trace?.("undo asked", { checked: since > LEAD_MS, msSincePersonEvent: Number.isFinite(since) ? Math.round(since) : -1 });
    if (since <= LEAD_MS) return;
    const c: Check = { why, answer, at: now, timer: null, again: false };
    const due = now + EVIDENCE_MS;
    c.timer = d.setTimer(() => expire(c, due), EVIDENCE_MS);
    checks.push(c);
  }

  /** A Mac: the Accessibility switch changed. A listener not running is started; a running one is never stopped. */
  function permission(given: boolean, keys: NonNullable<ReturnType<KeeperDeps["keys"]>>) {
    if (!keys.listening()) return restart(given ? "permission given" : "permission taken");
    broke();
    clearChecks();
    settle(false);
    d.trace?.(given ? "permission given" : "permission taken", { running: true });
    if (!given) {
      keys.standIn(true);
      goDown({ kind: "down", why: "permission", quit: true });
    } else if (phase === "down") {
      // Back, with the old tap still running: whether it gives anything again only an event can show.
      goDown({ kind: "down", why: "silent", quit: true });
    }
    tell();
  }

  function tick() {
    tickTimer = d.setTimer(tick, TICK_MS);
    const now = d.now();
    const keys = d.keys();
    if (!keys) return;
    // Nothing is restarted while the app's own keys go out; the next look tries again.
    if (d.sending()) return;
    if (mac && d.trusted) {
      const t = d.trusted();
      if (t !== trusted) {
        trusted = t;
        return permission(t, keys);
      }
      if (!t) return;
    }
    if (phase === "down") {
      // A Mac: only a listener not running is tried again; a running one is left alone (see above).
      if (down?.why !== "stuck" && now >= nextRetry && (!mac || !keys.listening())) restart("again");
      return;
    }
    if (!mac && phase === "ok" && now - lastRestart >= upkeepMs && checks.length === 0 && now - lastAny() >= QUIET_MS && !d.busy() && !keys.held() && !keys.mouseDown()) {
      restart("upkeep");
    }
  }

  /** Where things stand from the keys alone: after a start, and whenever the keys are taken again. */
  function fromKeys() {
    const keys = d.keys();
    clearChecks();
    settle(false);
    healedOnce = false;
    if (!keys) {
      phase = "off";
      down = null;
    } else if (keys.listening()) {
      phase = "ok";
      down = null;
      nextRetry = Number.POSITIVE_INFINITY;
    } else goDown(fromTrouble());
    lastRestart = d.now();
  }

  return {
    /** Looks at the keys and starts looking every TICK_MS. */
    start() {
      fromKeys();
      shown = JSON.stringify(seeing());
      tickTimer ??= d.setTimer(tick, TICK_MS);
    },
    stop() {
      if (tickTimer !== null) d.clearTimer(tickTimer);
      if (healTimer !== null) d.clearTimer(healTimer);
      tickTimer = healTimer = null;
      clearChecks();
      settle(false);
    },
    /**
     * The keys were let go and taken again (a new sign key, the permission come): what the app looks for changed.
     * `kept`: the same listener ran before and runs on (a new sign key: keyChange.ts), so nothing about it changed and
     * nothing it gave was missed: what is known stays (the notice too), and the new keys get the stand-in shortcut while
     * the notice is up. Otherwise it is looked at afresh, and an Undo open now is not safe.
     */
    keysChanged(o?: { kept?: boolean }) {
      const keys = d.keys();
      if (o?.kept && phase !== "off" && keys?.listening()) {
        if (phase === "down") keys.standIn(true);
        return;
      }
      broke();
      fromKeys();
      tell();
    },
    /**
     * The listener gave an event: a key, or a mouse button. `own`: one of the app's own keystrokes, which shows the
     * listener works, but is never the input that asked for an Undo.
     */
    delivered(kind: Kind, o?: { own?: boolean }) {
      last[kind] = d.now();
      if (!o?.own) lastPerson = d.now();
      if (dropChecks((c) => c.answer === kind || (c.answer === "any" && !o?.own))) settle(true);
      // The notice is about the sign key: only a key takes it away.
      if (kind === "mouse") return;
      // A restart for evidence helped: the next evidence gets a quiet restart of its own again.
      if (phase === "ok") return void (healedOnce = false);
      if (!d.keys()?.listening()) return;
      const wasDown = phase === "down";
      phase = "ok";
      down = null;
      nextRetry = Number.POSITIVE_INFINITY;
      healedOnce = false;
      d.keys()?.standIn(false);
      if (wasDown) d.trace?.("listener seen again", {});
      tell();
    },
    /** A key or a click reached one of the app's own windows: the listener should report it too. */
    ourInput(kind: Kind) {
      if (kind === "key" && mac) return;
      expect(kind);
    },
    /**
     * An Undo was asked for (the note's button, the menu's item, Type it, the note's offer). The click or key that asked
     * should be reported, and settled() waits for it; if it is not, that Undo is refused. Never evidence: the input may
     * be one no listener sees.
     */
    asked() {
      expect("asked");
    },
    /** The app sends a keystroke of its own (a paste, an Undo): the listener should report a key. */
    sent() {
      expect("own");
    },
    /** For an Undo: the break count now, or -1 when trouble with the listener has been noticed and not yet cleared. */
    mark: () => (phase === "ok" ? epoch : -1),
    /** No trouble noticed since the mark (no break), and none noticed now. */
    unbroken: (mark: number) => mark >= 0 && mark === epoch && phase === "ok",
    /**
     * Resolves true once nothing is waiting to be reported, or false when something still is after `maxMs`, or the
     * listener was found giving nothing meanwhile. An Undo waits on it.
     */
    settled(maxMs: number): Promise<boolean> {
      if (checks.length === 0) return Promise.resolve(phase === "ok");
      return new Promise((resolve) => {
        const w = {
          resolve,
          timer: d.setTimer(() => {
            waiters = waiters.filter((x) => x !== w);
            resolve(false);
          }, maxMs),
        };
        waiters.push(w);
      });
    },
    seeing,
  };
}

export type ListenerKeeper = ReturnType<typeof createListenerKeeper>;
