// The app's own keystrokes (the paste and the undo shortcuts) come back through its own key listener, as every key
// does. They must not count as keys the person pressed since the paste, nor take part in a tap of the sign key. So
// before sending them the app says which events to expect, and each one that arrives soon after is let pass unseen.
// The listener names keys only by kind: Command and Control are "Modifier", V and Z are "Other".
import type { KeyEvent } from "./taps";
import { tickSince } from "./tick";

/**
 * How long after its send an event of a keystroke the app sent may be its own. Without the system's stamp (a Mac), the
 * time it reaches the app is what counts, and an event that has not arrived by then is forgotten.
 */
export const OWN_KEYS_MS = 500;
/**
 * On Windows each event carries the system's stamp: when the key went down or up, or the app's keystroke was sent.
 * That stamp, not when the hook reports it, tells the app's own events (run 50411820135: the paste's own Control was
 * reported 4.2 s late on a busy runner and counted as the person's). An own event still not reported this long after
 * its send is forgotten.
 */
export const OWN_HOLD_MS = 60_000;
/**
 * The stamps are trusted only while they keep to what one clock gives (third re-review): the system stamps the app's
 * own keys at or after the tick read just before they are sent, and no stamp is ahead of the tick read when it is
 * reported. A stamp that breaks either is a clock that disagrees, or (before its send) perhaps the person's key just
 * before it; either way the app's own keys are then told by c922a3e's rule, when they arrive, and the record says so.
 */
export type StampsOff = (
  | { why: "stamp ahead of the tick"; for: "session" }
  | { why: "stamp too far behind the tick"; for: "session" }
  | { why: "stamp before its send"; for: "run"; sinceMs: number }
  | { why: "no stamp"; for: "run" }
) & {
  /**
   * The event that put them off: its kind as the listener names it (never which key) and direction, and how late it
   * was reported. A real key just before a send, reported late, shows a large lagMs and a small negative sinceMs;
   * clocks that disagree, a small lagMs, at the app's own first key (fourth re-review).
   */
  kind: string;
  down: boolean;
  lagMs?: number;
};

type Expected = Pick<KeyEvent, "key" | "down">;

/** Command (Mac) or Control (Windows) down, the letter down and up, the modifier up: a paste or an undo. */
export const PASTE_EVENTS: readonly Expected[] = [
  { key: "Modifier", down: true },
  { key: "Other", down: true },
  { key: "Other", down: false },
  { key: "Modifier", down: false },
];

export interface OwnKeys {
  /** The app is about to send these key events. */
  expect(events: readonly Expected[]): void;
  /** True when this event is one of the app's own, which is then used up. */
  isOwn(e: KeyEvent): boolean;
  /**
   * The last keystroke the app sent: whether all its events have been reported, how many events the listener gave
   * since it was sent, and, when stamped, how far the first one's stamp was from the tick read at the send. Null before
   * the app has sent any.
   */
  heard(): Heard | null;
}

export interface Heard {
  reported: boolean;
  events: number;
  stampFromSendMs?: number;
}

export interface OwnKeysOptions {
  /** The system's tick now, in milliseconds (Windows): the clock of KeyEvent.sysMs. */
  sysNow?(): number;
  /** For the record: an own event told by its stamp that reached the app later than OWN_KEYS_MS after its send. */
  late?(e: { key: string; down: boolean; msAfterSend: number }): void;
  /** For the record: the stamps are off, for the rest of the run of sends or of the session, and why. */
  off?(e: StampsOff): void;
}

/** An event the app is about to send: which send, and when on the app's clock. */
interface Sent extends Expected {
  send: number;
  at: number;
}

/** The same, with the system's tick read at the send. */
interface Stamped extends Sent {
  sys: number;
}

export function createOwnKeys(now: () => number, o: OwnKeysOptions = {}): OwnKeys {
  let sends = 0;
  /**
   * c922a3e's rule, kept on every event whatever rule decides: every event expected is waited for until half a second
   * after the latest send, and an event matches the first of its kind and direction. Type it's Undo and its paste
   * 113 ms later are reported together, and all eight are the app's own (review of 327760e, Important 1).
   */
  let byArrival: Sent[] = [];
  let until = Number.NEGATIVE_INFINITY;
  /** Each send's events with its tick, held for their stamps (Windows). */
  let stamped: Stamped[] = [];
  /**
   * The run of sends now (each within half a second of the one before) goes by c922a3e's rule alone: there are no
   * stamps, or one in it could not be told. A new run starts with stamps again, unless they are off for the session.
   */
  let byArrivalOnly = !o.sysNow;
  let offForSession = !o.sysNow;
  const stampsOff = (why: StampsOff) => {
    byArrivalOnly = true;
    if (why.for === "session") offForSession = true;
    stamped = [];
    o.off?.(why);
  };
  let last: { send: number; left: number; events: number; stampFromSendMs?: number } | null = null;
  return {
    expect(events) {
      const at = now();
      const send = ++sends;
      if (at > until) byArrivalOnly = offForSession;
      // Whole milliseconds, as the stamps are: uptime() * 1000 is off by a hair (third re-review, Minor 1).
      const sys = byArrivalOnly || !o.sysNow ? null : Math.round(o.sysNow());
      byArrival.push(...events.map((e) => ({ key: e.key, down: e.down, send, at })));
      if (sys !== null) stamped.push(...events.map((e) => ({ key: e.key, down: e.down, send, at, sys })));
      until = at + OWN_KEYS_MS;
      last = { send, left: events.length, events: 0 };
    },
    isOwn(e) {
      const t = now();
      if (last) last.events++;
      const same = (p: Expected) => p.key === e.key && p.down === e.down;
      if (t > until) byArrival = [];
      const j = byArrival.findIndex(same);
      const arrived = j < 0 ? null : byArrival.splice(j, 1)[0]!;
      stamped = stamped.filter((p) => t - p.at <= OWN_HOLD_MS);
      let p: Sent | null = null;
      const which = { kind: e.key, down: e.down, ...(e.lagMs === undefined ? {} : { lagMs: e.lagMs }) };
      // Stamps off: from this event the shadow answers, so it is never more than c922a3e's. Not the earlier takes'
      // leftovers held for their stamps (re-review of 108a9ba, Important I), nor entries the stamps left that c922a3e
      // had used up (second re-review, Important). A stamp ahead of the tick when reported, or more than OWN_HOLD_MS
      // behind it, can only be a clock that disagrees: off for the session. No stamp: off for the run.
      if (!byArrivalOnly) {
        const lag = e.lagMs ?? 0;
        if (e.sysMs === undefined) stampsOff({ why: "no stamp", for: "run", ...which });
        else if (lag < 0) stampsOff({ why: "stamp ahead of the tick", for: "session", ...which });
        else if (lag > OWN_HOLD_MS) stampsOff({ why: "stamp too far behind the tick", for: "session", ...which });
      }
      if (byArrivalOnly) p = arrived;
      else {
        // A stamp at or up to 500 ms after a send's tick read, by the system's tick, may be that send's. Of those, the
        // send nearest before it: never simply the first in order, which could be an earlier run's leftover, leaving
        // the stamp's own send's entry for a key of the person's (second re-review, Important).
        const stamp = Math.round(e.sysMs!);
        let i = -1;
        let best = Number.POSITIVE_INFINITY;
        let before: number | null = null;
        stamped.forEach((q, k) => {
          if (!same(q)) return;
          const since = tickSince(stamp, q.sys);
          if (since < 0) before = Math.max(before ?? since, since);
          else if (since <= OWN_KEYS_MS && since < best) [i, best] = [k, since];
        });
        if (i >= 0) {
          const q = stamped.splice(i, 1)[0]!;
          if (last && q.send === last.send && last.stampFromSendMs === undefined) last.stampFromSendMs = tickSince(stamp, q.sys);
          p = q;
        } else if (before !== null) {
          // Before the tick read of a send still waiting for its event of this kind, and no send's own by its stamp:
          // the person's key just before the send, or the app's own on a clock behind the tick (third re-review). The
          // stamps cannot tell: the rest of the run goes by arrival.
          stampsOff({ why: "stamp before its send", for: "run", sinceMs: before, ...which });
          p = arrived;
        }
      }
      if (!p) return false;
      if (last && p.send === last.send) last.left--;
      if (t - p.at > OWN_KEYS_MS) o.late?.({ key: e.key, down: e.down, msAfterSend: Math.round(t - p.at) });
      return true;
    },
    heard() {
      if (!last) return null;
      return { reported: last.left === 0, events: last.events, ...(last.stampFromSendMs === undefined ? {} : { stampFromSendMs: last.stampFromSendMs }) };
    },
  };
}

/**
 * How long an Undo waits for the app's last keystroke to be reported before the key listener is taken for silent.
 * Only an Undo waits, never the typing itself. A listener alive reports the keystroke within milliseconds; one behind
 * on a busy machine was seen 4.2 s late (run 50411820135), but an Undo comes seconds after the paste (the person
 * reads the note, or checks and edits), so by then such a listener has caught up. Two seconds more is long enough for
 * a slow machine and short enough that an Undo refused is told at once.
 */
export const OWN_KEYS_WAIT_MS = 2000;
export const HEARD_POLL_MS = 50;

/**
 * Waits up to OWN_KEYS_WAIT_MS for the app's last keystroke to be reported. Not ok: the listener has given none of it
 * (Windows removes a key hook that is too slow to answer, with nothing said), so keys the person typed since may not
 * have been seen either, and no Undo may go.
 */
export async function waitHeard(
  own: Pick<OwnKeys, "heard">,
  d: { now(): number; sleep(ms: number): Promise<void> },
  /** The key listener runs now. When it is known not to (it could not start, or no tap key is set), no wait. */
  running: () => boolean = () => true,
): Promise<{ ok: boolean; waitedMs: number; notRunning?: true } & Omit<Heard, "reported">> {
  const start = d.now();
  // Bounded by passes too, so a clock that does not move cannot hold the Undo (second re-review, Minor 1).
  for (let pass = 0; ; pass++) {
    const h = own.heard();
    const waitedMs = Math.round(d.now() - start);
    const rest = h ? { events: h.events, ...(h.stampFromSendMs === undefined ? {} : { stampFromSendMs: h.stampFromSendMs }) } : { events: 0 };
    if (!running()) return { ok: false, waitedMs, notRunning: true, ...rest };
    if (h === null || h.reported) return { ok: true, waitedMs, ...rest };
    if (waitedMs >= OWN_KEYS_WAIT_MS || pass >= OWN_KEYS_WAIT_MS / HEARD_POLL_MS) return { ok: false, waitedMs, ...rest };
    await d.sleep(HEARD_POLL_MS);
  }
}
