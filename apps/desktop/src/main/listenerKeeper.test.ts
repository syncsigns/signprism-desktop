import { describe, expect, test, vi } from "vitest";
import type { ListenerTrouble } from "./keyListener";
import { createListenerKeeper, EVIDENCE_MS, HEAL_WAIT_MS, LEAD_MS, QUIET_MS, RETRY_MS, STALL_MS, TICK_MS, UPKEEP_MS } from "./listenerKeeper";
import type { KeeperDeps } from "./listenerKeeper";
import { changeSignKey } from "./keyChange";
import { createFakeListener } from "./keyListener";
import { defaultSettings } from "./settingsStore";
import type { DesktopSettings } from "./settingsStore";
import { registerKeys } from "./shortcuts";
import type { Shortcuts } from "./shortcuts";
import type { KeyEvent } from "./taps";

/** A clock and timers run by hand: advance() fires each timer due, in order, at its own time. */
function clock() {
  let now = 0;
  let id = 0;
  let timers: { id: number; at: number; fn: () => void }[] = [];
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => {
      timers.push({ id: ++id, at: now + ms, fn });
      return id;
    },
    clearTimer: (t: unknown) => void (timers = timers.filter((x) => x.id !== t)),
    advance(ms: number) {
      const until = now + ms;
      for (;;) {
        const next = timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!next) break;
        timers = timers.filter((t) => t !== next);
        now = Math.max(now, next.at);
        next.fn();
      }
      now = until;
    },
    /** The app stalls: time passes and no timer fires until it is over. */
    stall(ms: number) {
      now += ms;
    },
  };
}

/** The keys as the keeper uses them: a listener that starts, or not, as the test says. */
function keysLike() {
  const k = {
    running: true,
    startsOk: true,
    standing: false,
    restarts: 0,
    /** Restarts made while the listener ran: each one stopped a running hook. */
    stopsWhileRunning: 0,
    heldNow: false,
    mouseNow: false,
    tapKeys: true,
    trouble: null as ListenerTrouble | null,
    restart() {
      k.restarts++;
      if (k.running) k.stopsWhileRunning++;
      k.running = k.startsOk;
      k.trouble = k.startsOk ? null : (k.trouble ?? { why: "start" });
      return k.running;
    },
    standIn(on: boolean) {
      k.standing = on;
    },
    listening: () => k.running,
    held: () => k.heldNow,
    mouseDown: () => k.mouseNow,
  };
  return k;
}

function setup(o: { platform?: NodeJS.Platform; running?: boolean; trouble?: ListenerTrouble; trusted?: () => boolean } = {}) {
  const c = clock();
  const k = keysLike();
  k.running = o.running ?? true;
  if (o.trouble) k.trouble = o.trouble;
  const state = { sending: false, busy: false };
  const changed = vi.fn();
  const broke = vi.fn();
  const steps: { step: string; detail?: Record<string, unknown> }[] = [];
  const deps: KeeperDeps = {
    platform: o.platform ?? "win32",
    keys: () => k,
    trouble: () => k.trouble,
    ...(o.trusted ? { trusted: o.trusted } : {}),
    now: c.now,
    setTimer: c.setTimer,
    clearTimer: c.clearTimer,
    sending: () => state.sending,
    busy: () => state.busy,
    changed,
    broke,
    trace: (step, detail) => void steps.push(detail ? { step, detail } : { step }),
  };
  const keeper = createListenerKeeper(deps);
  keeper.start();
  return { c, k, state, changed, broke, steps, keeper };
}

describe("knowing the listener is not giving keys", () => {
  test("running at the start: all is well, and a mark taken now holds", () => {
    const t = setup();
    expect(t.keeper.seeing()).toEqual({ kind: "ok" });
    const mark = t.keeper.mark();
    expect(t.keeper.unbroken(mark)).toBe(true);
  });

  test("the app's own keystroke reported in time: nothing happens", () => {
    const t = setup();
    t.c.advance(10_000);
    t.keeper.sent();
    t.c.advance(30);
    t.keeper.delivered("key");
    t.c.advance(EVIDENCE_MS * 2);
    expect(t.k.restarts).toBe(0);
    expect(t.broke).not.toHaveBeenCalled();
  });

  test("the app's own keystroke never reported: the listener is restarted quietly, and a mark from before no longer holds", () => {
    const t = setup();
    t.c.advance(10_000);
    const mark = t.keeper.mark();
    t.keeper.sent();
    t.c.advance(EVIDENCE_MS - 1);
    expect(t.k.restarts).toBe(0);
    t.c.advance(1);
    expect(t.k.restarts).toBe(1);
    expect(t.broke).toHaveBeenCalled();
    expect(t.keeper.unbroken(mark)).toBe(false);
    // Quiet: nothing is shown while it heals.
    expect(t.keeper.seeing()).toEqual({ kind: "ok" });
    expect(t.changed).not.toHaveBeenCalled();
    expect(t.k.standing).toBe(false);
    expect(t.steps.map((s) => s.step)).toEqual(["listener gave nothing", "listener restarted"]);
    expect(t.steps[0]!.detail).toMatchObject({ for: "own" });
    expect(t.steps[1]!.detail).toMatchObject({ why: "gave nothing", ok: true });
  });

  test("still nothing after the restart: the notice, with the fallback standing in; the next event takes both away", () => {
    const t = setup();
    t.c.advance(10_000);
    t.keeper.sent();
    t.c.advance(EVIDENCE_MS);
    expect(t.k.restarts).toBe(1);
    t.keeper.sent();
    t.c.advance(EVIDENCE_MS);
    expect(t.keeper.seeing()).toEqual({ kind: "down", why: "silent" });
    expect(t.k.standing).toBe(true);
    expect(t.changed).toHaveBeenLastCalledWith({ kind: "down", why: "silent" });
    // It keeps trying.
    t.c.advance(RETRY_MS);
    expect(t.k.restarts).toBe(3);
    expect(t.keeper.seeing()).toEqual({ kind: "down", why: "silent" });
    t.keeper.delivered("key");
    expect(t.keeper.seeing()).toEqual({ kind: "ok" });
    expect(t.k.standing).toBe(false);
    expect(t.changed).toHaveBeenLastCalledWith({ kind: "ok" });
    expect(t.steps.at(-1)).toMatchObject({ step: "listener seen again" });
  });

  test("Windows: a key in one of the app's windows that the listener did not report is evidence; one it did report is not", () => {
    const t = setup();
    t.c.advance(10_000);
    t.keeper.ourInput("key");
    t.c.advance(20);
    t.keeper.delivered("key");
    t.c.advance(EVIDENCE_MS);
    expect(t.k.restarts).toBe(0);
    t.c.advance(10_000);
    t.keeper.ourInput("key");
    t.c.advance(EVIDENCE_MS);
    expect(t.k.restarts).toBe(1);
    expect(t.steps[0]!.detail).toMatchObject({ for: "key" });
  });

  test("an event of the same kind reported just before the input counts for it: the hook sees a key before the window does", () => {
    const t = setup();
    t.c.advance(10_000);
    t.keeper.delivered("key");
    t.c.advance(LEAD_MS);
    t.keeper.ourInput("key");
    t.c.advance(EVIDENCE_MS);
    expect(t.k.restarts).toBe(0);
    t.keeper.delivered("key");
    t.c.advance(LEAD_MS + 1);
    t.keeper.ourInput("key");
    t.c.advance(EVIDENCE_MS);
    expect(t.k.restarts).toBe(1);
  });

  test("the app's own keystroke with a key reported in the LEAD_MS before it: no check is made; a key longer before than that: checked", () => {
    const t = setup();
    t.c.advance(10_000);
    t.keeper.delivered("key");
    t.c.advance(LEAD_MS);
    t.keeper.sent();
    t.c.advance(EVIDENCE_MS);
    expect(t.k.restarts).toBe(0);
    expect(t.broke).not.toHaveBeenCalled();
    t.keeper.delivered("key");
    t.c.advance(LEAD_MS + 1);
    t.keeper.sent();
    t.c.advance(EVIDENCE_MS - 1);
    expect(t.k.restarts).toBe(0);
    t.c.advance(1);
    expect(t.k.restarts).toBe(1);
    expect(t.steps[0]).toMatchObject({ step: "listener gave nothing", detail: { for: "own" } });
  });

  test("a Mac: a key in the app's own window is no evidence (a password field hides keys from every listener), a click is (about clicks)", () => {
    const t = setup({ platform: "darwin", trusted: () => true });
    t.c.advance(10_000);
    t.keeper.ourInput("key");
    t.c.advance(EVIDENCE_MS * 2);
    expect(t.broke).not.toHaveBeenCalled();
    t.keeper.ourInput("mouse");
    t.c.advance(EVIDENCE_MS);
    expect(t.broke).toHaveBeenCalledTimes(1);
    expect(t.k.restarts).toBe(0);
  });

  test("the app itself stalled past the time: it looks once more before deciding, and an event then is enough", () => {
    const t = setup();
    t.c.advance(10_000);
    t.keeper.sent();
    t.c.stall(EVIDENCE_MS + STALL_MS + 500);
    t.c.advance(0);
    expect(t.k.restarts).toBe(0);
    t.keeper.delivered("key");
    t.c.advance(EVIDENCE_MS * 2);
    expect(t.k.restarts).toBe(0);
    // Stalled again with nothing reported: it decides at the second look.
    t.keeper.sent();
    t.c.stall(EVIDENCE_MS + STALL_MS + 500);
    t.c.advance(0);
    expect(t.k.restarts).toBe(0);
    t.c.advance(EVIDENCE_MS);
    expect(t.k.restarts).toBe(1);
  });

  test("evidence while it is already known to be down changes nothing", () => {
    const t = setup({ running: false, trouble: { why: "start" } });
    t.keeper.ourInput("key");
    t.keeper.sent();
    t.c.advance(EVIDENCE_MS);
    expect(t.steps.filter((s) => s.step === "listener gave nothing")).toEqual([]);
  });
});

describe("healing", () => {
  test("a restart waits while a paste or an Undo is going out, then goes", () => {
    const t = setup();
    t.c.advance(10_000);
    t.keeper.sent();
    t.state.sending = true;
    t.c.advance(EVIDENCE_MS + HEAL_WAIT_MS * 3);
    expect(t.k.restarts).toBe(0);
    t.state.sending = false;
    t.c.advance(HEAL_WAIT_MS);
    expect(t.k.restarts).toBe(1);
  });

  test("a listener that could not start: the notice at once, and it tries again every few seconds until it starts", () => {
    const t = setup({ running: false, trouble: { why: "start", code: "UIOHOOK_ERROR_SET_WINDOWS_HOOK_EX" } });
    expect(t.keeper.seeing()).toEqual({ kind: "down", why: "start", code: "UIOHOOK_ERROR_SET_WINDOWS_HOOK_EX" });
    expect(t.keeper.mark()).toBe(-1);
    t.k.startsOk = false;
    t.c.advance(RETRY_MS);
    expect(t.k.restarts).toBe(1);
    t.k.startsOk = true;
    t.c.advance(RETRY_MS);
    expect(t.k.restarts).toBe(2);
    expect(t.keeper.seeing()).toEqual({ kind: "ok" });
    expect(t.changed).toHaveBeenLastCalledWith({ kind: "ok" });
  });

  test("a hook that refused to stop: the notice says so, and no start is tried again in this run", () => {
    const t = setup();
    t.c.advance(10_000);
    t.k.startsOk = false;
    t.k.trouble = { why: "stuck", code: "UIOHOOK_FAILURE" };
    t.keeper.sent();
    t.c.advance(EVIDENCE_MS);
    expect(t.keeper.seeing()).toEqual({ kind: "down", why: "stuck", code: "UIOHOOK_FAILURE" });
    t.c.advance(RETRY_MS * 5);
    expect(t.k.restarts).toBe(1);
  });

  test("upkeep: restarted once a minute at most, only when nothing is in flight, nothing is held and no key came for a moment", () => {
    const t = setup();
    t.c.advance(UPKEEP_MS - TICK_MS);
    expect(t.k.restarts).toBe(0);
    t.state.busy = true;
    t.c.advance(TICK_MS * 3);
    expect(t.k.restarts).toBe(0);
    t.state.busy = false;
    t.k.heldNow = true;
    t.c.advance(TICK_MS * 3);
    expect(t.k.restarts).toBe(0);
    t.k.heldNow = false;
    // A mouse button held down (a drag): its release must not fall in the restart's gap.
    t.k.mouseNow = true;
    t.c.advance(TICK_MS * 3);
    expect(t.k.restarts).toBe(0);
    t.k.mouseNow = false;
    t.keeper.delivered("key");
    t.c.advance(QUIET_MS - TICK_MS);
    expect(t.k.restarts).toBe(0);
    t.c.advance(TICK_MS);
    expect(t.k.restarts).toBe(1);
    expect(t.steps.at(-1)).toMatchObject({ step: "listener restarted", detail: { why: "upkeep", ok: true } });
    t.c.advance(UPKEEP_MS - TICK_MS);
    expect(t.k.restarts).toBe(1);
    t.c.advance(TICK_MS);
    expect(t.k.restarts).toBe(2);
    // An upkeep restart that fails is not silent either.
    t.k.startsOk = false;
    t.c.advance(UPKEEP_MS);
    expect(t.keeper.seeing()).toMatchObject({ kind: "down", why: "start" });
  });

  test("upkeep breaks a mark too: an Undo is never sent across a restart", () => {
    const t = setup();
    const mark = t.keeper.mark();
    t.c.advance(UPKEEP_MS);
    expect(t.k.restarts).toBe(1);
    expect(t.keeper.unbroken(mark)).toBe(false);
    expect(t.keeper.unbroken(t.keeper.mark())).toBe(true);
  });

  test("a Mac: Accessibility turned off with the tap running: the notice at once (turn it on, then quit and open again), the tap left running; on again, a key takes the notice away", () => {
    let trusted = true;
    const t = setup({ platform: "darwin", trusted: () => trusted });
    const mark = t.keeper.mark();
    trusted = false;
    t.c.advance(TICK_MS);
    expect(t.keeper.seeing()).toEqual({ kind: "down", why: "permission", quit: true });
    expect(t.k.standing).toBe(true);
    expect(t.keeper.unbroken(mark)).toBe(false);
    t.c.advance(RETRY_MS * 3);
    trusted = true;
    t.c.advance(TICK_MS);
    // The old tap still runs: only an event can show it gives keys again; until then, quit and open again.
    expect(t.keeper.seeing()).toEqual({ kind: "down", why: "silent", quit: true });
    expect(t.k.restarts).toBe(0);
    t.keeper.delivered("key");
    expect(t.keeper.seeing()).toEqual({ kind: "ok" });
    expect(t.k.standing).toBe(false);
  });

  test("a Mac: Accessibility turned on for a listener that never started: it is started, and the notice goes by itself", () => {
    let trusted = false;
    const t = setup({ platform: "darwin", trusted: () => trusted, running: false, trouble: { why: "permission" } });
    expect(t.keeper.seeing()).toEqual({ kind: "down", why: "permission" });
    // No retries without the permission: a start would fail.
    t.c.advance(RETRY_MS * 3);
    expect(t.k.restarts).toBe(0);
    trusted = true;
    t.c.advance(TICK_MS);
    expect(t.k.restarts).toBe(1);
    expect(t.keeper.seeing()).toEqual({ kind: "ok" });
  });

  test("the keys taken again (a new sign key, the permission come): a mark from before no longer holds, and the state follows", () => {
    const t = setup();
    const mark = t.keeper.mark();
    t.k.running = false;
    t.k.trouble = { why: "permission" };
    t.keeper.keysChanged();
    expect(t.keeper.unbroken(mark)).toBe(false);
    expect(t.keeper.seeing()).toEqual({ kind: "down", why: "permission" });
    t.k.running = true;
    t.k.trouble = null;
    t.keeper.keysChanged();
    expect(t.keeper.seeing()).toEqual({ kind: "ok" });
  });

  test("no keys at all (none wanted): nothing to show", () => {
    const c = clock();
    const keeper = createListenerKeeper({
      platform: "win32", keys: () => null, trouble: () => null, now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer,
      sending: () => false, busy: () => false, changed: () => {}, broke: () => {},
    });
    keeper.start();
    expect(keeper.seeing()).toEqual({ kind: "off" });
    expect(keeper.mark()).toBe(-1);
  });
});

describe("settled: what an Undo waits for", () => {
  test("nothing pending: at once", async () => {
    const t = setup();
    await expect(t.keeper.settled(2000)).resolves.toBe(true);
  });

  test("the click on Undo itself, reported by the listener: true", async () => {
    const t = setup();
    t.c.advance(10_000);
    t.keeper.ourInput("mouse");
    const settled = t.keeper.settled(2000);
    t.c.advance(15);
    t.keeper.delivered("mouse");
    await expect(settled).resolves.toBe(true);
  });

  test("not reported within the wait: false", async () => {
    const t = setup();
    t.c.advance(10_000);
    t.keeper.ourInput("mouse");
    const settled = t.keeper.settled(2000);
    t.c.advance(2000);
    await expect(settled).resolves.toBe(false);
  });
});

describe("upkeep, by system", () => {
  test("no upkeep on a Mac: a running tap is never stopped there", () => {
    const t = setup({ platform: "darwin", trusted: () => true });
    t.c.advance(UPKEEP_MS * 5);
    expect(t.k.restarts).toBe(0);
  });

  test("Windows keeps its upkeep", () => {
    const t = setup();
    t.c.advance(UPKEEP_MS * 3);
    expect(t.k.restarts).toBeGreaterThan(0);
  });

  test("a Mac: one that could not start (nothing running to stop) is still tried again", () => {
    const t = setup({ platform: "darwin", trusted: () => true, running: false, trouble: { why: "start" } });
    t.c.advance(RETRY_MS);
    expect(t.k.restarts).toBe(1);
    expect(t.keeper.seeing()).toEqual({ kind: "ok" });
  });
});

describe("evidence answered before the restart", () => {
  test("Windows: a key reported while the restart waits for a paste to go out: it was not dead, and it is not restarted", () => {
    const t = setup();
    t.c.advance(10_000);
    t.keeper.sent();
    t.state.sending = true;
    t.c.advance(EVIDENCE_MS + HEAL_WAIT_MS);
    expect(t.k.restarts).toBe(0);
    t.keeper.delivered("key");
    t.state.sending = false;
    t.c.advance(HEAL_WAIT_MS * 4);
    expect(t.k.restarts).toBe(0);
    expect(t.keeper.seeing()).toEqual({ kind: "ok" });
  });
});

describe("nothing restarts while the app's own keys go out", () => {
  test("the retry while it is down waits for a paste or an Undo to go out", () => {
    const t = setup({ running: false, trouble: { why: "start" } });
    t.state.sending = true;
    t.c.advance(RETRY_MS * 3);
    expect(t.k.restarts).toBe(0);
    t.state.sending = false;
    t.c.advance(TICK_MS);
    expect(t.k.restarts).toBe(1);
  });

  test("a Mac: the Accessibility switch turned on during a paste: the start comes after it", () => {
    let trusted = false;
    const t = setup({ platform: "darwin", trusted: () => trusted, running: false, trouble: { why: "permission" } });
    t.c.advance(10_000);
    trusted = true;
    t.state.sending = true;
    t.c.advance(TICK_MS * 3);
    expect(t.k.restarts).toBe(0);
    t.state.sending = false;
    t.c.advance(TICK_MS);
    expect(t.k.restarts).toBe(1);
  });
});

describe("an Undo asked for: the input that asked must be reported, on both systems", () => {
  for (const platform of ["win32", "darwin"] as const) {
    test(`${platform}: reported (just before, or within the wait): settled; never reported: not`, async () => {
      const t = setup({ platform, trusted: () => true });
      t.c.advance(10_000);
      // The click on the menu item, reported just before the menu said so.
      t.keeper.delivered("key");
      t.c.advance(100);
      t.keeper.asked();
      await expect(t.keeper.settled(2000)).resolves.toBe(true);
      // Reported a moment after.
      t.c.advance(10_000);
      t.keeper.asked();
      const after = t.keeper.settled(2000);
      t.c.advance(40);
      t.keeper.delivered("key");
      await expect(after).resolves.toBe(true);
      // Never reported: a hook gone quietly since the paste.
      t.c.advance(10_000);
      t.keeper.asked();
      const never = t.keeper.settled(2000);
      t.c.advance(2000);
      await expect(never).resolves.toBe(false);
    });
  }
});

// Fix round 2. An Undo asked for is never evidence (an input the listener cannot see, such as a touch, VoiceOver or
// Switch Control, refuses that Undo and nothing more); evidence has a kind (Windows hooks keys and the mouse apart); and
// on a Mac the keeper never stops a running listener.
describe("round 2: the probe: a working listener and two Undos asked for with nothing reported", () => {
  for (const platform of ["win32", "darwin"] as const) {
    test(`${platform}: no restart, no notice, no stand-in, nothing broken`, async () => {
      const t = setup({ platform, trusted: () => true });
      t.c.advance(10_000);
      t.keeper.asked();
      const first = t.keeper.settled(2000);
      t.c.advance(EVIDENCE_MS * 2);
      await expect(first).resolves.toBe(false);
      t.keeper.asked();
      t.c.advance(EVIDENCE_MS * 2);
      expect(t.k.restarts).toBe(0);
      expect(t.keeper.seeing()).toEqual({ kind: "ok" });
      expect(t.k.standing).toBe(false);
      expect(t.broke).not.toHaveBeenCalled();
      // Only the asks themselves are in the record.
      expect(t.steps.filter((s) => s.step !== "undo asked")).toEqual([]);
    });
  }

});

describe("round 2: Windows: the keyboard hook gone, the mouse hook alive", () => {
  test("the paste's keys unreported while clicks still come: noticed and healed, and the Undo from before is refused", () => {
    const t = setup();
    t.c.advance(10_000);
    const mark = t.keeper.mark();
    t.keeper.sent();
    t.c.advance(300);
    t.keeper.delivered("mouse");
    t.c.advance(1_000);
    t.keeper.delivered("mouse");
    t.c.advance(EVIDENCE_MS);
    expect(t.k.restarts).toBe(1);
    expect(t.keeper.unbroken(mark)).toBe(false);
    expect(t.steps[0]).toMatchObject({ step: "listener gave nothing", detail: { for: "own" } });
    // Still no keys after the restart, with clicks all along: the notice and the stand-in.
    t.keeper.sent();
    t.c.advance(200);
    t.keeper.delivered("mouse");
    t.c.advance(EVIDENCE_MS);
    expect(t.keeper.seeing()).toEqual({ kind: "down", why: "silent" });
    expect(t.k.standing).toBe(true);
    // A click does not take the notice away; a key does.
    t.keeper.delivered("mouse");
    expect(t.keeper.seeing()).toEqual({ kind: "down", why: "silent" });
    t.keeper.delivered("key");
    expect(t.keeper.seeing()).toEqual({ kind: "ok" });
  });

  test("a key does not answer for a click: a click in the app's window unreported breaks the Undo, with no restart or notice", () => {
    const t = setup();
    t.c.advance(10_000);
    const mark = t.keeper.mark();
    t.keeper.ourInput("mouse");
    t.c.advance(100);
    t.keeper.delivered("key");
    t.c.advance(EVIDENCE_MS);
    expect(t.keeper.unbroken(mark)).toBe(false);
    expect(t.k.restarts).toBe(0);
    expect(t.keeper.seeing()).toEqual({ kind: "ok" });
    expect(t.steps[0]).toMatchObject({ step: "listener gave nothing", detail: { for: "mouse" } });
  });
});

describe("round 2: a Mac: the keeper never stops a running listener", () => {
  test("over every kind of evidence and the permission poll: no stop of a running tap; the notice and the stand-in instead", () => {
    let trusted = true;
    const t = setup({ platform: "darwin", trusted: () => trusted });
    t.c.advance(10_000);
    // The app's own paste unreported: at once the notice and the stand-in, no restart.
    t.keeper.sent();
    t.c.advance(EVIDENCE_MS);
    expect(t.keeper.seeing()).toEqual({ kind: "down", why: "silent", quit: true });
    expect(t.k.standing).toBe(true);
    t.keeper.delivered("key");
    expect(t.keeper.seeing()).toEqual({ kind: "ok" });
    // A click unreported, a key in the app's own window, an Undo asked for: none stops it.
    t.c.advance(10_000);
    t.keeper.ourInput("mouse");
    t.keeper.ourInput("key");
    t.keeper.asked();
    t.c.advance(EVIDENCE_MS * 2);
    // Retries for a long while, upkeep due many times over.
    t.c.advance(UPKEEP_MS * 3);
    // The Accessibility switch off with the tap running: the notice, the tap left running.
    trusted = false;
    t.c.advance(TICK_MS * 3);
    expect(t.keeper.seeing()).toMatchObject({ kind: "down", why: "permission" });
    trusted = true;
    t.c.advance(TICK_MS * 3);
    t.c.advance(RETRY_MS * 5);
    expect(t.k.stopsWhileRunning).toBe(0);
    expect(t.k.restarts).toBe(0);
  });

  test("a listener not running is started when the permission comes, and tried again when its start failed", () => {
    let trusted = false;
    const t = setup({ platform: "darwin", trusted: () => trusted, running: false, trouble: { why: "permission" } });
    t.c.advance(RETRY_MS * 3);
    expect(t.k.restarts).toBe(0);
    trusted = true;
    t.k.startsOk = false;
    t.k.trouble = { why: "start" };
    t.c.advance(TICK_MS);
    expect(t.k.restarts).toBe(1);
    expect(t.keeper.seeing()).toMatchObject({ kind: "down", why: "start" });
    t.k.startsOk = true;
    t.c.advance(RETRY_MS);
    expect(t.k.restarts).toBe(2);
    expect(t.keeper.seeing()).toEqual({ kind: "ok" });
    expect(t.k.stopsWhileRunning).toBe(0);
  });
});

describe("round 3: a change of sign key keeps what is known of the listener", () => {
  /**
   * As index.ts wires it: the real keys (registerKeys) on a stand-in listener, the keeper looking at them, and a change of
   * sign key as settings makes it (changeSignKey), told to the keeper as index.ts tells it.
   */
  function wired(platform: NodeJS.Platform, o: { trusted?: () => boolean } = {}) {
    const c = clock();
    const listener = createFakeListener(c.now);
    const registered = new Map<string, () => void>();
    const shortcuts: Shortcuts = {
      register: (key, fn) => (registered.has(key) ? false : (registered.set(key, fn), true)),
      unregister: (key) => void registered.delete(key),
    };
    let settings: DesktopSettings = { ...defaultSettings(platform), signKey: "RightOption" };
    const sign = vi.fn();
    let keeper: ReturnType<typeof createListenerKeeper> | null = null;
    const deps = { listener, shortcuts, now: c.now, seen: (e: KeyEvent) => keeper?.delivered(e.key === "Mouse" ? "mouse" : "key") };
    const register = (s: DesktopSettings) => registerKeys(s, { sign, key: () => {} }, deps);
    let keys = register(settings);
    const steps: string[] = [];
    const changed = vi.fn();
    const broke = vi.fn();
    keeper = createListenerKeeper({
      platform,
      keys: () => keys,
      trouble: () => listener.trouble(),
      ...(o.trusted ? { trusted: o.trusted } : {}),
      now: c.now,
      setTimer: c.setTimer,
      clearTimer: c.clearTimer,
      sending: () => false,
      busy: () => false,
      changed,
      broke,
      trace: (step) => void steps.push(step),
    });
    keeper.start();
    const change = (setting: string) => {
      const out = changeSignKey({ setting, settings, current: keys, register, save: (ch) => void (settings = { ...settings, ...ch }) });
      keys = out.keys;
      keeper!.keysChanged({ kept: out.kept });
      return out;
    };
    return { c, listener, registered, sign, keeper, keys: () => keys, change, steps, changed, broke };
  }
  /** What the person can see and use: the notice's state, and whether the stand-in shortcut is held. */
  const standing = (w: ReturnType<typeof wired>) => ({ using: w.keys().using, held: [...w.registered.keys()] });

  for (const platform of ["darwin", "win32"] as const) {
    const otherTap = "RightControl";
    test(`${platform}: a tap that gives nothing, then a new sign key: the notice and the stand-in shortcut are still there 30 s later`, () => {
      const w = wired(platform);
      w.c.advance(10_000);
      w.listener.silence();
      // Windows restarts it once quietly; the stand-in listener then gives nothing again.
      for (let i = 0; i < 2 && w.keeper.seeing().kind === "ok"; i++) {
        w.keeper.sent();
        w.c.advance(EVIDENCE_MS + HEAL_WAIT_MS);
        w.listener.silence();
      }
      const before = w.keeper.seeing();
      expect(before).toMatchObject({ kind: "down", why: "silent" });
      expect(standing(w).using).toBe("fallback");
      const out = w.change(otherTap);
      expect(out.result).toEqual({ ok: true });
      w.c.advance(30_000);
      expect(w.keeper.seeing()).toEqual(before);
      expect(standing(w).using).toBe("fallback");
      expect(w.registered.has(w.keys().keys.sign)).toBe(true);
      // The stand-in opens the panel; the new tap key does nothing (the tap gives nothing).
      w.registered.get(w.keys().keys.sign)!();
      expect(w.sign).toHaveBeenCalledTimes(1);
    });

    test(`${platform}: all is well, then a new sign key: no notice, no stand-in, nothing broken, and the new key works`, () => {
      const w = wired(platform);
      w.c.advance(10_000);
      const mark = w.keeper.mark();
      w.change(otherTap);
      w.c.advance(30_000);
      expect(w.keeper.seeing()).toEqual({ kind: "ok" });
      expect(standing(w)).toEqual({ using: "single", held: [] });
      expect(w.changed).not.toHaveBeenCalled();
      expect(w.keeper.unbroken(mark)).toBe(true);
      w.listener.tap(otherTap);
      expect(w.sign).toHaveBeenCalledTimes(1);
    });

    test(`${platform}: a tap that gives nothing, from a tap key to a shortcut and back: what is known stays, and the stand-in comes back with the tap key`, () => {
      const w = wired(platform);
      w.c.advance(10_000);
      w.listener.silence();
      for (let i = 0; i < 2 && w.keeper.seeing().kind === "ok"; i++) {
        w.keeper.sent();
        w.c.advance(EVIDENCE_MS + HEAL_WAIT_MS);
        w.listener.silence();
      }
      const before = w.keeper.seeing();
      expect(before.kind).toBe("down");
      expect(w.change("Control+Alt+K").result).toEqual({ ok: true });
      w.c.advance(10_000);
      expect(w.keeper.seeing()).toEqual(before);
      expect(w.change(otherTap).result).toEqual({ ok: true });
      w.c.advance(10_000);
      expect(w.keeper.seeing()).toEqual(before);
      expect(standing(w).using).toBe("fallback");
    });

    test(`${platform}: all is well, from a tap key to a shortcut and back: nothing raised`, () => {
      const w = wired(platform);
      w.c.advance(10_000);
      w.change("Control+Alt+K");
      w.c.advance(10_000);
      w.change(otherTap);
      w.c.advance(10_000);
      expect(w.keeper.seeing()).toEqual({ kind: "ok" });
      expect(standing(w)).toEqual({ using: "single", held: [] });
      expect(w.changed).not.toHaveBeenCalled();
    });
  }

  test("darwin: the permission taken while the tap runs, then a new sign key: the notice and the stand-in shortcut are still there 30 s later", () => {
    let trusted = true;
    const w = wired("darwin", { trusted: () => trusted });
    w.c.advance(10_000);
    trusted = false;
    w.c.advance(TICK_MS);
    const before = w.keeper.seeing();
    expect(before).toEqual({ kind: "down", why: "permission", quit: true });
    expect(standing(w).using).toBe("fallback");
    w.change("RightControl");
    w.c.advance(30_000);
    expect(w.keeper.seeing()).toEqual(before);
    expect(standing(w).using).toBe("fallback");
    expect(w.steps).not.toContain("listener restarted");
  });
});

describe("after the first Windows run: the app's own keys never stand for the input that asked for an Undo", () => {
  for (const platform of ["win32", "darwin"] as const) {
    test(`${platform}: the paste's own keys reported just before the ask, then nothing: not settled, and the record says the ask was checked`, async () => {
      const t = setup({ platform, trusted: () => true });
      t.c.advance(10_000);
      // The paste's own keystroke, reported; the listener then goes quiet; the menu's Undo 300 ms later.
      t.keeper.sent();
      t.keeper.delivered("key", { own: true });
      t.c.advance(300);
      t.keeper.asked();
      const settled = t.keeper.settled(2000);
      t.c.advance(2000);
      await expect(settled).resolves.toBe(false);
      expect(t.steps.find((s) => s.step === "undo asked")?.detail).toMatchObject({ checked: true });
    });

    test(`${platform}: the app's own keys inside the wait do not answer it either; a key of the person's does`, async () => {
      const t = setup({ platform, trusted: () => true });
      t.c.advance(10_000);
      t.keeper.asked();
      const first = t.keeper.settled(2000);
      t.keeper.delivered("key", { own: true });
      t.c.advance(2000);
      await expect(first).resolves.toBe(false);
      t.c.advance(10_000);
      t.keeper.asked();
      const second = t.keeper.settled(2000);
      t.keeper.delivered("mouse");
      await expect(second).resolves.toBe(true);
    });
  }
});
