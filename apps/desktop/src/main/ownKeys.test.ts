import { writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { createOwnKeys, HEARD_POLL_MS, OWN_HOLD_MS, OWN_KEYS_MS, OWN_KEYS_WAIT_MS, PASTE_EVENTS, waitHeard } from "./ownKeys";
import { tickSince } from "./tick";
import type { KeyEvent } from "./taps";

const WRAP = 2 ** 32;

/** The app's clock and the system's tick (Windows), each moved by hand. */
function setup(o: { sys?: boolean } = {}) {
  let now = 0;
  let tick = 1_000_000;
  const late: unknown[] = [];
  const own = createOwnKeys(() => now, { sysNow: o.sys === false ? undefined : () => tick, late: (e) => void late.push(e) });
  /** An event as the hook gives it: stamped by the system at `stamp`, reaching the app now. */
  const ev = (key: string, down: boolean, stamp?: number): KeyEvent => (stamp === undefined ? { tMs: now, key, down } : { tMs: now, key, down, sysMs: stamp % WRAP });
  return {
    own,
    late,
    ev,
    get tick() {
      return tick;
    },
    setTick: (t: number) => (tick = t),
    advance: (ms: number) => ((now += ms), (tick += ms)),
  };
}

describe("the app's own keys", () => {
  // Run 50411820135: on a busy runner the hook reported the paste's own Control 4.2 s after it was sent, past the half
  // second the app waited for it: it was counted as a key of the person's, and Type it's Undo was given up.
  test("on Windows, the paste's own events are told by the system's stamp, however late the hook reports them", () => {
    const t = setup();
    const sentAt = t.tick;
    t.own.expect(PASTE_EVENTS);
    t.advance(4184);
    expect(PASTE_EVENTS.map((e) => t.own.isOwn(t.ev(e.key, e.down, sentAt + 1)))).toEqual([true, true, true, true]);
    // The record says so: each own event that reached the app late, and how late.
    expect(t.late).toEqual(PASTE_EVENTS.map((e) => ({ key: e.key, down: e.down, msAfterSend: 4184 })));
  });

  test("on Windows, a key of the person's stamped after the window is never taken for the app's own, even before the app's own arrive", () => {
    const t = setup();
    const sentAt = t.tick;
    t.own.expect(PASTE_EVENTS);
    t.advance(4000);
    // The person's Control, pressed 600 ms after the paste went out, reported first.
    expect(t.own.isOwn(t.ev("Modifier", true, sentAt + OWN_KEYS_MS + 100))).toBe(false);
    // Then the app's own, stamped as they were sent.
    expect(PASTE_EVENTS.map((e) => t.own.isOwn(t.ev(e.key, e.down, sentAt)))).toEqual([true, true, true, true]);
  });

  // Third re-review: the system stamps the app's own keys at or after the tick read at their send. A key stamped before
  // it is the person's, pressed just before, or the app's own on a clock behind the tick: the stamps cannot tell, and
  // the rest of the run goes by when keys arrive, as at c922a3e, with the record saying so.
  test("on Windows, a key stamped before the send's tick read: the rest of the run by arrival, and the record says so", () => {
    let now = 0;
    let tick = 1_000_000;
    const off: unknown[] = [];
    const own = createOwnKeys(() => now, { sysNow: () => tick, off: (e) => void off.push(e) });
    const sentAt = tick;
    own.expect(PASTE_EVENTS);
    now = tick - 1_000_000 + 5;
    tick += 5;
    expect(own.isOwn({ tMs: now, key: "Modifier", down: true, sysMs: sentAt - 1, lagMs: 6 })).toBe(true);
    // The record carries the key's kind and direction and how late it was reported, so a Windows record alone tells a
    // real key just before the send, reported late, from clocks that disagree (fourth re-review, Minor).
    expect(off).toEqual([{ why: "stamp before its send", for: "run", sinceMs: -1, kind: "Modifier", down: true, lagMs: 6 }]);
    // By its stamp the send's own V, but past the half second by arrival: counted.
    now += OWN_KEYS_MS;
    tick += OWN_KEYS_MS;
    expect(own.isOwn({ tMs: now, key: "Other", down: true, sysMs: sentAt + 1, lagMs: OWN_KEYS_MS + 4 })).toBe(false);
  });

  // Third re-review, Minor 1: uptime() * 1000 is off by a hair. Just before the 32-bit count goes round (49.7 days up),
  // 4294867297 ms reads 4294867297.0000005: an own key stamped at its send's tick then lay "before" it, and the
  // nearest-send choice gave it an earlier send's leftover.
  test("on Windows, the tick read is taken to the whole millisecond, as the stamps are: Type it's paste's own keys are the paste's", () => {
    let now = 0;
    const tick = 4_294_867_297;
    let read = tick - 113;
    const off: unknown[] = [];
    const own = createOwnKeys(() => now, { sysNow: () => read, off: (e) => void off.push(e) });
    // Type it's Undo; its Control+Z reported, but for the Z going down, never reported.
    own.expect(PASTE_EVENTS);
    now = 2;
    for (const e of PASTE_EVENTS.filter((x) => !(x.key === "Other" && x.down))) expect(own.isOwn({ tMs: now, key: e.key, down: e.down, sysMs: tick - 113, lagMs: 2 })).toBe(true);
    // The paste 113 ms later, its tick read through uptime() * 1000, and its own keys stamped at that tick.
    now = 113;
    read = (tick / 1000) * 1000;
    own.expect(PASTE_EVENTS);
    now = 115;
    expect(PASTE_EVENTS.map((e) => own.isOwn({ tMs: now, key: e.key, down: e.down, sysMs: tick, lagMs: 0 }))).toEqual(Array(4).fill(true));
    // Each took the paste's own entry: the paste is reported, its first stamp at the tick read.
    expect(own.heard()).toEqual({ reported: true, events: 4, stampFromSendMs: 0 });
    expect(off).toEqual([]);
  });

  test("on Windows, a stamp ahead of the tick when reported: the stamps are off for the session, and the record says so", () => {
    const t = setup();
    const off: unknown[] = [];
    const own = createOwnKeys(() => t.ev("x", true).tMs, { sysNow: () => t.tick, off: (e) => void off.push(e) });
    own.expect(PASTE_EVENTS);
    t.advance(5);
    expect(own.isOwn({ ...t.ev("Other", false, t.tick + 20), lagMs: -20 })).toBe(true);
    expect(off).toEqual([{ why: "stamp ahead of the tick", for: "session", lagMs: -20, kind: "Other", down: false }]);
    // A later run: still by arrival. Its own keys reported 4 s late are counted, as at c922a3e.
    t.advance(20_000);
    const sentAt = t.tick;
    own.expect(PASTE_EVENTS);
    t.advance(4000);
    expect(own.isOwn(t.ev("Modifier", true, sentAt))).toBe(false);
    expect(off).toHaveLength(1);
  });

  test("a key of the person's inside the window takes the place of one of the app's own: the count of the person's keys stays the same", () => {
    const t = setup();
    const sentAt = t.tick;
    t.own.expect(PASTE_EVENTS);
    const person = t.own.isOwn(t.ev("Modifier", true, sentAt + 100));
    const ours = PASTE_EVENTS.map((e) => t.own.isOwn(t.ev(e.key, e.down, sentAt)));
    expect([person, ...ours].filter((x) => !x)).toHaveLength(1);
  });

  test("the system's tick going round (every 49.7 days) changes nothing", () => {
    const t = setup();
    t.setTick(WRAP - 100);
    t.own.expect(PASTE_EVENTS);
    t.advance(2000);
    expect(t.own.isOwn(t.ev("Modifier", true, WRAP + 50))).toBe(true);
    expect(tickSince(50, WRAP - 100)).toBe(150);
    expect(tickSince(WRAP - 100, 50)).toBe(-150);
  });

  test("each keystroke is told by its own send: Type it's Undo, then its paste 113 ms later, every event reported 4 s late", () => {
    const t = setup();
    const undoAt = t.tick;
    t.own.expect(PASTE_EVENTS);
    t.advance(113);
    const pasteAt = t.tick;
    t.own.expect(PASTE_EVENTS);
    t.advance(4000);
    expect(PASTE_EVENTS.map((e) => t.own.isOwn(t.ev(e.key, e.down, undoAt)))).toEqual([true, true, true, true]);
    expect(PASTE_EVENTS.map((e) => t.own.isOwn(t.ev(e.key, e.down, pasteAt)))).toEqual([true, true, true, true]);
  });

  test("on Windows, own events never reported are forgotten in the end", () => {
    const t = setup();
    const sentAt = t.tick;
    t.own.expect(PASTE_EVENTS);
    t.advance(OWN_HOLD_MS + 1);
    expect(t.own.isOwn(t.ev("Modifier", true, sentAt))).toBe(false);
  });

  test("a stamp whose clock does not agree with the system's tick (reported hours off, or ahead): the time it arrives counts, as before", () => {
    for (const lagMs of [-5_000, 3_600_000]) {
      const t = setup();
      const sentAt = t.tick;
      t.own.expect(PASTE_EVENTS);
      t.advance(100);
      expect(t.own.isOwn({ ...t.ev("Modifier", true, sentAt + 1), lagMs })).toBe(true);
      t.advance(OWN_KEYS_MS);
      expect(t.own.isOwn({ ...t.ev("Other", true, sentAt + 1), lagMs })).toBe(false);
    }
  });

  test("with no stamp (a Mac, or no system tick), an own event is waited for half a second after the send, as before", () => {
    for (const sys of [false, true]) {
      const t = setup({ sys });
      t.own.expect(PASTE_EVENTS);
      t.advance(OWN_KEYS_MS);
      expect(t.own.isOwn(t.ev("Modifier", true))).toBe(true);
      t.advance(1);
      expect(t.own.isOwn(t.ev("Other", true))).toBe(false);
      expect(t.late).toEqual([]);
    }
  });

  // Review of 327760e, Important 1: without a stamp the rule must stay as it was at c922a3e, every event expected waited
  // for until half a second after the latest send. Type it on a Mac sends the Undo, then the paste 113 ms later.
  test("without a stamp, an Undo and a paste 113 ms apart, all reported 560 ms after the Undo: all eight are the app's own", () => {
    const t = setup({ sys: false });
    t.own.expect(PASTE_EVENTS);
    t.advance(113);
    t.own.expect(PASTE_EVENTS);
    t.advance(447);
    expect([...PASTE_EVENTS, ...PASTE_EVENTS].map((e) => t.own.isOwn(t.ev(e.key, e.down)))).toEqual(Array(8).fill(true));
    t.own.expect(PASTE_EVENTS);
    t.advance(OWN_KEYS_MS + 1);
    expect(t.own.isOwn(t.ev("Modifier", true))).toBe(false);
  });

  // Run 28's review, (d): Windows removes a key hook that times out, with nothing said. Whether the app's own last
  // keystroke was ever reported tells a listener still alive from one gone silent.
  test("whether the last keystroke the app sent has been reported, and how many events came since", () => {
    const t = setup();
    expect(t.own.heard()).toBeNull();
    const sentAt = t.tick;
    t.own.expect(PASTE_EVENTS);
    expect(t.own.heard()).toEqual({ reported: false, events: 0 });
    t.advance(30);
    t.own.isOwn(t.ev("Modifier", true, sentAt + 2));
    t.own.isOwn(t.ev("Other", true, sentAt + 2));
    expect(t.own.heard()).toEqual({ reported: false, events: 2, stampFromSendMs: 2 });
    t.own.isOwn(t.ev("Other", false, sentAt + 2));
    t.own.isOwn(t.ev("Modifier", false, sentAt + 2));
    t.own.isOwn(t.ev("Other", true, sentAt + 900));
    expect(t.own.heard()).toEqual({ reported: true, events: 5, stampFromSendMs: 2 });
    // A new send: its own events are waited for again.
    t.own.expect(PASTE_EVENTS);
    expect(t.own.heard()).toEqual({ reported: false, events: 0 });
    // Never reported: not heard, however long after.
    t.advance(OWN_HOLD_MS + 1);
    t.own.isOwn(t.ev("Other", true, t.tick));
    expect(t.own.heard()).toEqual({ reported: false, events: 1 });
  });

  test("a key of the person's that takes the place of one of the app's own still leaves the keystroke reported", () => {
    const t = setup();
    const sentAt = t.tick;
    t.own.expect(PASTE_EVENTS);
    t.own.isOwn(t.ev("Modifier", true, sentAt + 100));
    for (const e of PASTE_EVENTS) t.own.isOwn(t.ev(e.key, e.down, sentAt));
    expect(t.own.heard()?.reported).toBe(true);
  });

  // Review of 327760e, Minor 2: what is left exposed, pinned. One of the app's own events never reported, and a key of
  // the person's of the same kind stamped inside its window, reported late: that key is taken for the app's own, and
  // the keystroke counts as reported. It needs the hook to drop one event and report the next; uiohook-napi's queue
  // drops none (its threadsafe function is unbounded), and a hook Windows removes reports nothing at all.
  test("left exposed: the app's own Control never reported, and the person's Control stamped in its window, reported late", () => {
    const t = setup();
    const sentAt = t.tick;
    t.own.expect(PASTE_EVENTS);
    t.advance(3000);
    expect(t.own.isOwn(t.ev("Modifier", true, sentAt + 200))).toBe(true);
    for (const e of PASTE_EVENTS.slice(1)) t.own.isOwn(t.ev(e.key, e.down, sentAt));
    expect(t.own.heard()?.reported).toBe(true);
  });

  describe("waiting for the last keystroke to be reported, before an Undo", () => {
    const deps = (t: ReturnType<typeof setup>, onSleep: () => void = () => {}) => ({
      now: () => t.ev("x", true).tMs,
      sleep: async (ms: number) => {
        t.advance(ms);
        onSleep();
      },
    });

    test("reported within the wait: heard, and how long the Undo waited", async () => {
      const t = setup();
      const sentAt = t.tick;
      t.own.expect(PASTE_EVENTS);
      let slept = 0;
      const d = deps(t, () => {
        if (++slept === 6) for (const e of PASTE_EVENTS) t.own.isOwn(t.ev(e.key, e.down, sentAt));
      });
      expect(await waitHeard(t.own, d)).toEqual({ ok: true, waitedMs: 300, events: 4, stampFromSendMs: 0 });
    });

    test("never reported: not heard, after the wait", async () => {
      const t = setup();
      t.own.expect(PASTE_EVENTS);
      expect(await waitHeard(t.own, deps(t))).toEqual({ ok: false, waitedMs: OWN_KEYS_WAIT_MS, events: 0 });
    });

    // Second re-review, Minor 1: the wait is bounded by the number of passes too, not only by the clock moving.
    test("a clock that does not move: the wait still ends, after as many passes as the wait holds", async () => {
      const t = setup();
      t.own.expect(PASTE_EVENTS);
      let slept = 0;
      const d = { now: () => 0, sleep: async () => void slept++ };
      expect(await waitHeard(t.own, d)).toEqual({ ok: false, waitedMs: 0, events: 0 });
      expect(slept).toBe(OWN_KEYS_WAIT_MS / HEARD_POLL_MS);
    });

    test("already reported, or nothing sent yet: no wait", async () => {
      const t = setup();
      expect(await waitHeard(t.own, deps(t))).toEqual({ ok: true, waitedMs: 0, events: 0 });
      const sentAt = t.tick;
      t.own.expect(PASTE_EVENTS);
      for (const e of PASTE_EVENTS) t.own.isOwn(t.ev(e.key, e.down, sentAt));
      expect(await waitHeard(t.own, deps(t))).toEqual({ ok: true, waitedMs: 0, events: 4, stampFromSendMs: 0 });
    });
  });

  // Re-review of 108a9ba, Important I: with stamps present but not trusted (a clock that disagrees), an event may only
  // use entries the arrival rule of c922a3e would still have kept: those of the latest run of sends, each within half a
  // second of the one before, while that run's half second lasts. Never an earlier take's leftovers, held for 60 s.
  describe("stamps present but not trusted", () => {
    const untrusted = (t: ReturnType<typeof setup>, key: string, down: boolean) => ({ ...t.ev(key, down, t.tick), lagMs: -5_000 });
    const CTRL_BACKSPACE = PASTE_EVENTS;

    test("take 1's own events reported late leave entries; take 2's own use take 2's, and the person's Control+Backspace after is the person's", () => {
      const t = setup();
      t.own.expect(PASTE_EVENTS);
      t.advance(800);
      expect(PASTE_EVENTS.map((e) => t.own.isOwn(untrusted(t, e.key, e.down)))).toEqual(Array(4).fill(false));
      t.advance(20_000);
      t.own.expect(PASTE_EVENTS);
      t.advance(100);
      expect(PASTE_EVENTS.map((e) => t.own.isOwn(untrusted(t, e.key, e.down)))).toEqual(Array(4).fill(true));
      // Minor a: the latest send's own events used its own entries, so its keystroke is reported.
      expect(t.own.heard()?.reported).toBe(true);
      t.advance(200);
      expect(CTRL_BACKSPACE.map((e) => t.own.isOwn(untrusted(t, e.key, e.down)))).toEqual(Array(4).fill(false));
    });

    test("an Undo and a paste 113 ms apart, all reported 560 ms after the Undo: all eight are the app's own, as at c922a3e", () => {
      const t = setup();
      t.own.expect(PASTE_EVENTS);
      t.advance(113);
      t.own.expect(PASTE_EVENTS);
      t.advance(447);
      expect([...PASTE_EVENTS, ...PASTE_EVENTS].map((e) => t.own.isOwn(untrusted(t, e.key, e.down)))).toEqual(Array(8).fill(true));
    });

    // Second re-review: once a stamp in a run of sends cannot be told, the rest of the run goes by c922a3e's rule alone,
    // trusted stamps or not; the next run goes by stamps again (unless a stamp ahead of the tick put them off for the
    // session: third re-review).
    test("one event with no stamp: the rest of the run by arrival alone, the next run by stamps again", () => {
      const t = setup();
      const sentAt = t.tick;
      t.own.expect(PASTE_EVENTS);
      t.advance(10);
      const off: unknown[] = [];
      const own = createOwnKeys(() => t.ev("x", true).tMs, { sysNow: () => t.tick, off: (e) => void off.push(e) });
      own.expect(PASTE_EVENTS);
      expect(own.isOwn(t.ev("Modifier", true))).toBe(true);
      expect(off).toEqual([{ why: "no stamp", for: "run", kind: "Modifier", down: true }]);
      expect(t.own.isOwn(t.ev("Modifier", true))).toBe(true);
      // By its stamp this is the send's own Control V; by arrival, past the half second, it is counted.
      t.advance(OWN_KEYS_MS);
      expect(t.own.isOwn(t.ev("Other", true, sentAt + 1))).toBe(false);
      // A new run: the own events reported 4 s late are told by their stamps.
      t.advance(20_000);
      const nextAt = t.tick;
      t.own.expect(PASTE_EVENTS);
      t.advance(4000);
      expect(PASTE_EVENTS.map((e) => t.own.isOwn(t.ev(e.key, e.down, nextAt + 1)))).toEqual(Array(4).fill(true));
    });

    test("one stamp not trusted: an entry the stamps left, which c922a3e had used up, is not taken", () => {
      const t = setup();
      const sentAt = t.tick;
      t.own.expect(PASTE_EVENTS);
      t.advance(30);
      // The person's V, pressed just before the send and reported after. Its stamp before the send's tick read puts the
      // run on arrival (third re-review), so it is taken as c922a3e takes it, using up the send's V.
      expect(t.own.isOwn(t.ev("Other", true, sentAt - 200))).toBe(true);
      // The send's own V is never reported; a stamp not trusted; then the person's V, trusted, inside the send's window.
      expect(t.own.isOwn(untrusted(t, "Modifier", true))).toBe(true);
      t.advance(100);
      expect(t.own.isOwn(t.ev("Other", true, sentAt + 130))).toBe(false);
    });

    test("after the run's half second, nothing more is the app's own", () => {
      const t = setup();
      t.own.expect(PASTE_EVENTS);
      t.advance(OWN_KEYS_MS + 1);
      expect(t.own.isOwn(untrusted(t, "Modifier", true))).toBe(false);
    });
  });

  test("a key hook known not to be running: the Undo is refused at once, with no wait", async () => {
    const t = setup();
    t.own.expect(PASTE_EVENTS);
    let slept = 0;
    const d = { now: () => t.ev("x", true).tMs, sleep: async (ms: number) => void (slept++, t.advance(ms)) };
    expect(await waitHeard(t.own, d, () => false)).toEqual({ ok: false, waitedMs: 0, events: 0, notRunning: true });
    expect(slept).toBe(0);
  });

  // Second re-review of the run 28 fixes, Important: a trusted event took the first entry in its window, which could be
  // an earlier run's leftover. Send A; A's own reported untrusted just after its half second; send B 505 ms after A, its
  // tick only 484 ms after A's (the tick moves in steps of about 16 ms); B's own reported trusted took A's leftovers,
  // and the person's Control+Backspace after took B's.
  test("a trusted event never takes an earlier run's leftover over its own send's entry: the person's Control+Backspace after B is the person's", () => {
    let now = 0;
    let tick = 1_000_000;
    const own = createOwnKeys(() => now, { sysNow: () => tick });
    const ev = (key: string, down: boolean, stamp: number, lagMs: number): KeyEvent => ({ tMs: now, key, down, sysMs: stamp, lagMs });
    const aTick = tick;
    own.expect(PASTE_EVENTS);
    now = 502;
    tick = aTick + 500;
    expect(PASTE_EVENTS.map((e) => own.isOwn(ev(e.key, e.down, aTick + 1, -60)))).toEqual(Array(4).fill(false));
    now = 505;
    tick = aTick + 484;
    const bTick = tick;
    own.expect(PASTE_EVENTS);
    now = 510;
    tick = aTick + 490;
    expect(PASTE_EVENTS.map((e) => own.isOwn(ev(e.key, e.down, bTick + 2, 4)))).toEqual(Array(4).fill(true));
    expect(own.heard()?.reported).toBe(true);
    now = 605;
    tick = bTick + 100;
    for (const lagMs of [5, -60]) expect(PASTE_EVENTS.map((e) => own.isOwn(ev(e.key, e.down, bTick + 100, lagMs)))).toEqual(Array(4).fill(false));
  });
});

/**
 * c922a3e's rule, kept here as the reference: every event expected is the app's own if it arrives by half a second
 * after the latest send; the list is emptied at an event after that.
 */
function referenceOwnKeys(now: () => number) {
  let expected: { key: string; down: boolean }[] = [];
  let until = 0;
  return {
    expect(events: readonly { key: string; down: boolean }[]) {
      expected.push(...events);
      until = now() + OWN_KEYS_MS;
    },
    isOwn(e: KeyEvent) {
      if (now() > until) expected = [];
      const i = expected.findIndex((x) => x.key === e.key && x.down === e.down);
      if (i < 0) return false;
      expected.splice(i, 1);
      return true;
    },
  };
}

/** A small seeded generator (mulberry32), so every failure can be run again by its seed. */
function random(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return { next, int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)), pick: <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)]! };
}

// The binding rule, checked against c922a3e's arrival rule over many made-up clips: sends (Type it's Undo and paste
// 113 ms apart, or any spacing, with the half-second edge), the app's own events reported at once, late, very late or
// never, the person's keys at any time, and stamps trusted, untrusted, or flipping from event to event. The system's
// tick moves in steps of 15.6 ms, apart from the app's clock.
describe("never more than c922a3e, except where the stamp rule is meant to allow it", () => {
  const TICK_STEP = 15.6;
  type Planned = { at: number; kind: "send"; send: number } | { at: number; kind: "event"; key: string; down: boolean; stamp: number; lag: number; owner: number | null };

  test("over 5000 clips, no key the reference counts as the person's is taken for the app's own, but for the allowed case", () => {
    const failures: string[] = [];
    let allowed = 0;
    let byArrivalEvents = 0;
    for (let seed = 1; seed <= 5000 && failures.length < 3; seed++) {
      const r = random(seed);
      const trust = r.pick(["trusted", "untrusted", "flipping"] as const);
      const offset = r.int(0, 15);
      const tickAt = (t: number) => 1_000_000 + Math.floor((t + offset) / TICK_STEP) * TICK_STEP;
      const plan: Planned[] = [];
      const sends: { at: number; tick: number }[] = [];
      let at = r.int(0, 300);
      const n = r.int(1, 4);
      for (let i = 0; i < n; i++) {
        sends.push({ at, tick: tickAt(at) });
        plan.push({ at, kind: "send", send: i });
        at += r.pick([113, 113, 499, 500, 501, 505, 516, r.int(20, 3000)]);
      }
      // The hook reports in the order keys were pressed or sent: each event no earlier than the one before it.
      const lagOf = () => r.pick([r.int(0, 30), r.int(0, 30), r.int(400, 700), r.int(800, 6000), -1]);
      const inputs: { key: string; down: boolean; stamp: number; pressed: number; owner: number | null }[] = [];
      sends.forEach((s, i) => {
        const late = r.int(0, 1) * TICK_STEP;
        for (const e of PASTE_EVENTS) inputs.push({ key: e.key, down: e.down, stamp: s.tick + late, pressed: s.at, owner: i });
      });
      const persons = r.int(0, 6);
      const span = at + 1000;
      for (let i = 0; i < persons; i++) {
        const pressed = r.int(0, span);
        inputs.push({ key: r.pick(["Modifier", "Other"]), down: r.next() < 0.5, stamp: tickAt(pressed), pressed, owner: null });
      }
      inputs.sort((x, y) => x.pressed - y.pressed);
      let reportedBy = 0;
      for (const x of inputs) {
        const lag = lagOf();
        if (lag < 0) continue; // never reported
        reportedBy = Math.max(reportedBy, x.pressed + lag);
        plan.push({ at: reportedBy, kind: "event", key: x.key, down: x.down, stamp: x.stamp, lag, owner: x.owner });
      }
      // Sends first at the same moment; the hook reports in the order the keys were pressed or sent.
      plan.sort((x, y) => x.at - y.at || (x.kind === "send" ? 0 : 1) - (y.kind === "send" ? 0 : 1));
      let now = 0;
      const mod = createOwnKeys(() => now, { sysNow: () => tickAt(now) });
      const ref = referenceOwnKeys(() => now);
      const reported = new Set<string>();
      let byArrival = false;
      let runUntil = Number.NEGATIVE_INFINITY;
      const log: string[] = [];
      for (const p of plan) {
        now = p.at;
        if (p.kind === "send") {
          if (p.at > runUntil) byArrival = false;
          runUntil = p.at + OWN_KEYS_MS;
          mod.expect(PASTE_EVENTS);
          ref.expect(PASTE_EVENTS);
          log.push(`${p.at}: send ${p.send}`);
          continue;
        }
        const trusted = trust === "trusted" || (trust === "flipping" && r.next() < 0.5);
        const e: KeyEvent = { tMs: now, key: p.key, down: p.down, sysMs: p.stamp, lagMs: trusted ? Math.round(tickAt(now) - p.stamp) : -5_000 };
        const m = mod.isOwn(e);
        const f = ref.isOwn(e);
        log.push(`${p.at}: ${p.owner === null ? "person" : `own ${p.owner}`} ${p.key}${p.down ? "↓" : "↑"} stamp+${Math.round(p.stamp - 1_000_000)} ${trusted ? "trusted" : "untrusted"} → ${m ? "own" : "counted"} (reference ${f ? "own" : "counted"})`);
        if (p.owner !== null) reported.add(`${p.owner} ${p.key} ${p.down}`);
        // From a stamp not trusted to the end of its run of sends, the module is c922a3e's rule exactly.
        if (!trusted) byArrival = true;
        if (byArrival) {
          if (m !== f) failures.push(`seed ${seed} (${trust}), by arrival:\n  ${log.join("\n  ")}`);
          else byArrivalEvents++;
        } else if (p.owner === null && m && !f) {
          // Allowed: a trusted stamp inside the window of a send whose own event of this kind and direction is not yet
          // reported (it comes later, or never). The key stands in for that event, which is counted when it comes.
          const open = trusted && sends.some((s, i) => {
            if (reported.has(`${i} ${p.key} ${p.down}`)) return false;
            const since = tickSince(p.stamp, s.tick);
            return since >= -EXCEPTION_BEFORE_MS && since <= OWN_KEYS_MS;
          });
          if (open) allowed++;
          else failures.push(`seed ${seed} (${trust}):\n  ${log.join("\n  ")}`);
        }
      }
    }
    expect(failures).toEqual([]);
    // The allowed case and the runs by arrival do come up, so the checks are not empty.
    expect(allowed).toBeGreaterThan(0);
    expect(byArrivalEvents).toBeGreaterThan(1000);
  });
});

// Third re-review, Minor 2 and its out-of-scope note: the property again, over how the system's stamps and the tick
// read at a send may relate on a real PC. The app reads GetTickCount64 (os.uptime() * 1000); the hook's stamp is the
// 32-bit tick. Each model is a pair of clocks:
// - A: one counter, in steps of 15.625 ms (what the app expects).
// - A2: as A, the read through uptime() / 1000 * 1000, with its rounding error.
// - B: two such counters, in different phase.
// - C: the read to the millisecond, the stamps in steps (stamps 0-16 ms behind).
// - D: the read in steps, the stamps to the millisecond, in another phase (stamps up to 16 ms either side).
// - E: stamps behind the read by a fixed 5-200 ms.
// - F: stamps ahead of the read by a fixed 5-200 ms.
// Sessions of 1-8 clips (a paste, an Undo, or Type it's Undo and paste 113 ms apart), gaps up to past the 60 s hold,
// the tick starting just after boot or just before the 32-bit count goes round; the person's single keys, chords and
// clicks, some just around a send; reports in the order pressed, late by 0-6000 ms; no drops, one own event dropped,
// or the hook removed from some moment on.
type ClockModel = "A" | "A2" | "B" | "C" | "D" | "E" | "F";
const CLOCK_MODELS: readonly ClockModel[] = ["A", "A2", "B", "C", "D", "E", "F"];
const STEP = 15.625;
/** The window the stated exception allows: a stamp up to 50 ms before a send's tick read, or 500 ms after. */
const EXCEPTION_BEFORE_MS = 50;

function clockPair(model: ClockModel, r: ReturnType<typeof random>) {
  const base = r.pick([1_000_000, 2 ** 32 - r.int(0, 100_000), 3 * 2 ** 32 - r.int(0, 100_000)]);
  const ph1 = r.next() * STEP;
  const ph2 = r.next() * STEP;
  const offset = r.int(5, 200);
  const coarse = (t: number, ph: number) => base + Math.floor(Math.floor((t + ph) / STEP) * STEP);
  const fine = (t: number, ph: number) => base + Math.floor(t + ph);
  const pair: Record<ClockModel, { read(t: number): number; stamp(t: number): number }> = {
    A: { read: (t) => coarse(t, ph1), stamp: (t) => coarse(t, ph1) },
    A2: { read: (t) => (coarse(t, ph1) / 1000) * 1000, stamp: (t) => coarse(t, ph1) },
    B: { read: (t) => coarse(t, ph1), stamp: (t) => coarse(t, ph2) },
    C: { read: (t) => fine(t, ph1), stamp: (t) => coarse(t, ph1) },
    D: { read: (t) => coarse(t, ph1), stamp: (t) => fine(t, ph2) },
    E: { read: (t) => coarse(t, ph1), stamp: (t) => coarse(t, ph1) - offset },
    F: { read: (t) => coarse(t, ph1), stamp: (t) => coarse(t, ph1) + offset },
  };
  const p = pair[model];
  return { read: p.read, stamp: (t: number) => ((p.stamp(t) % WRAP) + WRAP) % WRAP };
}

type Drops = "none" | "one" | "removed";
interface Input {
  at: number;
  key: string;
  down: boolean;
  owner: number | null;
}

interface SessionCounts {
  sessions: number;
  events: number;
  /** A key of the person's that c922a3e counts, taken for the app's own, outside the stated exception. */
  outside: number;
  /** Of those, with no own event dropped. */
  outsideNoDrops: number;
  /** The stated exception at work. */
  inException: number;
  /** From the module saying "by arrival" to the end of that run (or of the session), events where it is not c922a3e. */
  byArrivalDiffer: number;
  byArrivalEvents: number;
  /** An Undo that would go over a key of the person's, where c922a3e refused it. */
  undoOver: number;
  undoOverNoDrops: number;
  /**
   * Of those with no drops, the Undo comes while an own event of the paste, pressed already, is still on its way: the
   * person's key, reported first, stood in for it (the gap ruled before: an Undo between the two reports).
   */
  undoOverInFlight: number;
  /** Why the stamps went off, and how often. */
  offWhy: Record<string, number>;
  /** Of those, at one of the app's own keys. */
  offByOwn: number;
  /**
   * Sessions whose stamps first went off at one of the app's own keys, with no key of the person's taken for the app's
   * own before (which takes an own key's entry, and so its window).
   */
  firstOffByOwn: number;
  /** Times the module said its stamps were off. */
  off: number;
  first?: string;
}

/** Runs `sessions` made-up sessions on one clock model, against `make` (the module, or an older one). */
function runModel(
  model: ClockModel,
  sessions: number,
  make: (now: () => number, o: { sysNow: () => number; off?: (e: { for: string; why: string }) => void }) => { expect(e: typeof PASTE_EVENTS): void; isOwn(e: KeyEvent): boolean; heard(): { reported: boolean } | null },
  firstSeed = 1,
): SessionCounts {
  const c: SessionCounts = { sessions, events: 0, outside: 0, outsideNoDrops: 0, inException: 0, byArrivalDiffer: 0, byArrivalEvents: 0, undoOver: 0, undoOverNoDrops: 0, undoOverInFlight: 0, off: 0, offWhy: {}, offByOwn: 0, firstOffByOwn: 0 };
  for (let seed = firstSeed; seed < firstSeed + sessions; seed++) {
    const r = random(seed * 7919 + CLOCK_MODELS.indexOf(model));
    const clock = clockPair(model, r);
    // The sends, clip by clip; a decision on an Undo comes before each clip, and at the end.
    const sends: { at: number }[] = [];
    const decisions: number[] = [];
    let t = r.int(0, 300);
    const clips = r.int(1, 8);
    for (let i = 0; i < clips; i++) {
      decisions.push(t);
      const kind = r.pick(["paste", "undo", "typeIt"] as const);
      sends.push({ at: t });
      if (kind === "typeIt") sends.push({ at: (t += 113) });
      t += r.pick([113, 499, 500, 501, 505, 510, 516, r.int(450, 550), r.int(0, 600), r.int(600, 3000), r.int(3000, 20_000), r.int(55_000, 65_000)]);
    }
    const end = t + r.int(0, 3000);
    decisions.push(end);
    // What is pressed: the app's own four for each send, just after its tick read; the person's keys.
    const inputs: Input[] = [];
    sends.forEach((s, i) => {
      const injected = s.at + r.next() * 2;
      PASTE_EVENTS.forEach((e, k) => inputs.push({ at: injected + k * 0.01, key: e.key, down: e.down, owner: i }));
    });
    const persons = r.int(0, 8);
    for (let i = 0; i < persons; i++) {
      const at = r.next() < 0.6 ? r.pick(sends).at + r.int(-60, 600) : r.int(0, end);
      const shape = r.pick(["single", "chord", "click"] as const);
      if (shape === "single") inputs.push({ at, key: r.pick(["Modifier", "Other", "Mouse"]), down: r.next() < 0.5, owner: null });
      else if (shape === "click") inputs.push({ at, key: "Mouse", down: true, owner: null }, { at: at + r.int(50, 150), key: "Mouse", down: false, owner: null });
      else {
        let x = at;
        for (const e of PASTE_EVENTS) inputs.push({ at: (x += r.int(5, 40)), key: e.key, down: e.down, owner: null });
      }
    }
    inputs.sort((x, y) => x.at - y.at);
    const drops: Drops = r.pick(["none", "none", "one", "removed"] as const);
    const ownIndexes = inputs.flatMap((x, i) => (x.owner === null ? [] : [i]));
    const dropOne = drops === "one" ? r.pick(ownIndexes) : -1;
    const removedFrom = drops === "removed" ? r.int(0, end) : Number.POSITIVE_INFINITY;
    // Reported in the order pressed, each late by its own lag, never before the one before it.
    type Step = { at: number; send?: number; input?: Input; decision?: true };
    const steps: Step[] = sends.map((s, i) => ({ at: s.at, send: i }));
    for (const d of decisions) steps.push({ at: d, decision: true });
    let reportedBy = 0;
    inputs.forEach((x, i) => {
      if (i === dropOne || x.at >= removedFrom) return;
      reportedBy = Math.max(reportedBy, x.at + r.pick([r.int(0, 5), r.int(0, 30), r.int(400, 700), r.int(800, 6000), r.int(0, 600)]));
      steps.push({ at: reportedBy, input: x });
    });
    const order = (s: Step) => (s.decision ? 0 : s.send !== undefined ? 1 : 2);
    steps.sort((x, y) => x.at - y.at || order(x) - order(y));

    let now = 0;
    let byArrival: "run" | "session" | null = null;
    let runUntil = Number.NEGATIVE_INFINITY;
    // The module says when its stamps are off: for the rest of the run of sends, or of the session.
    const off = (o: { for: string; why?: string }) => {
      c.off++;
      c.offWhy[o.why ?? "?"] = (c.offWhy[o.why ?? "?"] ?? 0) + 1;
      if (byArrival !== "session") byArrival = o.for === "session" ? "session" : "run";
    };
    const mod = make(() => now, { sysNow: () => clock.read(now), off });
    const ref = referenceOwnKeys(() => now);
    const reads: number[] = [];
    const reported = new Set<string>();
    const reportedInputs = new Set<Input>();
    let wentOff = false;
    let personTaken = false; // a key of the person's taken for the app's own
    let latest = -1;
    let modCounted = 0;
    let refCounted = 0;
    const log: string[] = [];
    for (const s of steps) {
      now = s.at;
      if (s.decision) {
        if (latest >= 0 && refCounted > 0 && modCounted === 0 && mod.heard()?.reported) {
          c.undoOver++;
          const inFlight = inputs.some((x, i) => x.owner === latest && x.at <= now && i !== dropOne && x.at < removedFrom && !reportedInputs.has(x));
          if (drops === "none") c.undoOverNoDrops++;
          if (drops === "none" && inFlight) c.undoOverInFlight++;
          else if (drops === "none" && !c.first) c.first = `model ${model} seed ${seed}, Undo at ${Math.round(now)}:\n  ${log.join("\n  ")}`;
        }
        continue;
      }
      if (s.send !== undefined) {
        if (s.at > runUntil && byArrival === "run") byArrival = null;
        runUntil = s.at + OWN_KEYS_MS;
        reads[s.send] = clock.read(now);
        mod.expect(PASTE_EVENTS);
        ref.expect(PASTE_EVENTS);
        latest = s.send;
        modCounted = 0;
        refCounted = 0;
        log.push(`${Math.round(now)}: send ${s.send}, read ${Math.round(reads[s.send]! % WRAP)}`);
        continue;
      }
      const x = s.input!;
      const stamp = clock.stamp(x.at);
      const e: KeyEvent = { tMs: now, key: x.key, down: x.down, sysMs: stamp, lagMs: Math.round(tickSince(clock.read(now), stamp)) };
      const before = byArrival;
      const offBefore = c.off;
      const m = mod.isOwn(e);
      const f = ref.isOwn(e);
      c.events++;
      if (x.owner !== null) reported.add(`${x.owner} ${x.key} ${x.down}`);
      reportedInputs.add(x);
      if (x.key !== "Mouse") {
        if (!m) modCounted++;
        // c922a3e refused for a key of the person's (its refusals for the app's own keys reported late are what the
        // stamps are for).
        if (!f && x.owner === null) refCounted++;
      }
      log.push(`${Math.round(now)}: ${x.owner === null ? "person" : `own ${x.owner}`} ${x.key}${x.down ? "↓" : "↑"} stamp ${stamp} lag ${e.lagMs} → ${m ? "own" : "counted"} (c922a3e ${f ? "own" : "counted"})${c.off > offBefore ? " [stamps off]" : ""}`);
      if (x.owner === null && m) personTaken = true;
      if (c.off > offBefore && x.owner !== null) {
        c.offByOwn++;
        if (!wentOff && !personTaken) c.firstOffByOwn++;
      }
      if (c.off > offBefore) wentOff = true;
      if (before !== null || c.off > offBefore) {
        c.byArrivalEvents++;
        if (m !== f) c.byArrivalDiffer++;
        continue;
      }
      if (x.owner === null && m && !f) {
        const trusted = e.lagMs! >= -EXCEPTION_BEFORE_MS && e.lagMs! <= OWN_HOLD_MS;
        const open =
          trusted &&
          reads.some((read, i) => {
            if (reported.has(`${i} ${x.key} ${x.down}`)) return false;
            const since = tickSince(stamp, Math.round(read));
            return since >= -EXCEPTION_BEFORE_MS && since <= OWN_KEYS_MS;
          });
        if (open) c.inException++;
        else {
          c.outside++;
          if (drops === "none") c.outsideNoDrops++;
          if (!c.first) c.first = `model ${model} seed ${seed} (drops: ${drops}):\n  ${log.join("\n  ")}`;
        }
      }
    }
  }
  return c;
}

describe("never more than c922a3e, on every way the stamps and the tick read may relate", () => {
  const SESSIONS = Number(process.env.OWN_KEYS_SESSIONS ?? 6000);
  const counts = Object.fromEntries(CLOCK_MODELS.map((m) => [m, runModel(m, SESSIONS, createOwnKeys)]));
  // For the report: the counts, written where asked.
  if (process.env.OWN_KEYS_COUNTS) writeFileSync(process.env.OWN_KEYS_COUNTS, JSON.stringify(Object.fromEntries(Object.entries(counts).map(([m, k]) => [m, { ...k, first: k.first?.slice(0, 4000) }])), null, 1));
  test.each(CLOCK_MODELS)("model %s: no key of the person's taken for the app's own outside the exception, own events dropped or not", (m) => {
    const k = counts[m]!;
    expect(k.first ?? "").toBe("");
    expect(k.outside).toBe(0);
  });
  test.each(CLOCK_MODELS)("model %s: with no own event dropped, no Undo over a key of the person's c922a3e refused for, but while an own event of the paste is on its way", (m) => {
    const k = counts[m]!;
    expect(k.undoOverNoDrops - k.undoOverInFlight).toBe(0);
  });
  // On one clock the app's own keys are told by their stamps, so a busy machine's late reports (run 28) do not put the
  // stamps off: only a key of the person's does. Just before a send, for that run (and then, perhaps, the next, at the
  // run's own keys reported late); or one taken for the app's own, using an own key's entry, which then finds none.
  test.each(["A", "A2"] as const)("model %s: the stamps first go off at a key of the person's, never at the app's own", (m) => {
    expect(counts[m]!.firstOffByOwn).toBe(0);
    expect(Object.keys(counts[m]!.offWhy)).toEqual(["stamp before its send"]);
  });
  test.each(CLOCK_MODELS)("model %s: from the stamps going off, c922a3e's rule exactly", (m) => {
    expect(counts[m]!.byArrivalDiffer).toBe(0);
  });
});
