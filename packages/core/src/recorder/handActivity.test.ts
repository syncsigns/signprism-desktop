import { expect, test } from "vitest";
import { HAND_DEFAULTS, initialHandActivity, reduceHandActivity } from "./handActivity";
import type { HandActivity, HandFrame } from "./handActivity";

const UP = 0.4; // a wrist in the signing space
const LOW = 0.95; // a wrist low in the frame, as when signing at the chest with the camera close
const BELOW = 1.2; // a hand at the bottom edge with its wrist out of the frame
const NONE = null; // no hand seen: hands at rest out of the frame, or the tracker blind

/** Frames every `stepMs`, one segment after another: each segment holds one wrist height, or no hand, for `ms`. */
function frames(segments: [ms: number, wristY: number | null][], stepMs = 50): HandFrame[] {
  const out: HandFrame[] = [];
  let t = 0;
  for (const [ms, y] of segments) {
    for (const end = t + ms; t < end; t += stepMs) out.push({ tMs: t, hands: y === null ? [] : [{ wristY: y }] });
  }
  return out;
}

function run(fs: HandFrame[], start: HandActivity = initialHandActivity): { end: HandActivity; log: { tMs: number; s: HandActivity }[] } {
  let s = start;
  const log: { tMs: number; s: HandActivity }[] = [];
  for (const f of fs) {
    s = reduceHandActivity(s, f);
    log.push({ tMs: f.tMs, s });
  }
  return { end: s, log };
}

const phaseAt = (log: { tMs: number; s: HandActivity }[], tMs: number) => log.find((l) => l.tMs === tMs)?.s.phase;

test("HAND_DEFAULTS, as set from the saved takes on 2026-12-16", () => {
  expect(HAND_DEFAULTS).toEqual({ upY: 1.1, riseMs: 150, restMs: 1500, noHandsHintMs: 5000 });
});

test("a hand up for 150 ms starts signing; 100 ms does not", () => {
  // Up from 1000: frames at 1000, 1050, 1100 make 100 ms; 1150 makes 150 ms.
  const { log } = run(frames([[1000, NONE], [400, UP]]));
  expect(phaseAt(log, 1100)).toBe("waiting");
  expect(phaseAt(log, 1150)).toBe("signing");
  expect(log.find((l) => l.tMs === 1150)?.s.riseAtMs).toBe(1000); // the rise is when the hand went up

  const short = run(frames([[1000, NONE], [150, UP], [1000, NONE]]));
  expect(short.end.phase).toBe("waiting"); // up for 100 ms only (1000 to 1100), then gone
});

test("hands already up at the first usable look: when they rose is not known, so riseAtMs is null", () => {
  // The tracker began looking at 3000 (its files were loading till then); the hands were up from its first look.
  const late = frames([[3000, UP]]).map((f) => ({ ...f, tMs: f.tMs + 3000 }));
  const { log, end } = run(late, { ...initialHandActivity, cameraAtMs: 0 });
  expect(phaseAt(log, 3150)).toBe("signing");
  expect(end.riseAtMs).toBeNull();
});

/** Frames from `fromMs` on, for a tracker that first looked then, the camera having started at 0. */
const lateFrames = (fromMs: number, segments: [ms: number, wristY: number | null][], stepMs = 1000 / 15) =>
  frames(segments, stepMs).map((f) => ({ ...f, tMs: f.tMs + fromMs }));
const fromCamera = { ...initialHandActivity, cameraAtMs: 0 };

test("the hands count as down only once seen down without a break for as long as the tracker was blind, from riseMs to restMs", () => {
  // One missed look as the tracker first looks, 3 s late, then the hands up: when they rose is still not known.
  const missed = run(lateFrames(3000, [[1000 / 15, NONE], [500, UP]]), fromCamera);
  expect(missed.end.phase).toBe("signing");
  expect(missed.end.riseAtMs).toBeNull();
  expect(missed.end.downSeen).toBe(false);
  // Down for 1.2 s at a first look 5 s late, then up: 1.2 s is short of the 1.5 s the hands must be seen down for.
  const pause = run(lateFrames(5000, [[1200, NONE], [500, UP]]), fromCamera);
  expect(pause.end.riseAtMs).toBeNull();
  // Down for 1.6 s at a first look 5 s late: down is known, and a rise after it is a rise.
  const rested = run(lateFrames(5000, [[1600, NONE], [500, UP]]), fromCamera);
  expect(rested.end.downSeen).toBe(true);
  expect(rested.end.riseAtMs).toBe(rested.log.find((l) => l.s.sinceMs !== null)!.tMs);
  // Down from an early first look (0.3 s), then a rise: known as before, once down for 0.3 s.
  const early = run(lateFrames(300, [[1000, NONE], [500, UP]]), fromCamera);
  expect(early.end.riseAtMs).toBe(early.log.find((l) => l.s.sinceMs !== null)!.tMs);
  const at = early.log.find((l) => l.s.downSeen)!;
  expect(at.tMs - 300).toBeGreaterThanOrEqual(300);
  expect(at.tMs - 300).toBeLessThan(300 + 1000 / 15);
  // With no camera start given, never less than riseMs: one look down is not enough, 150 ms is.
  expect(run(frames([[50, NONE], [400, UP]])).end.riseAtMs).toBeNull();
  expect(run(frames([[200, NONE], [400, UP]])).end.riseAtMs).toBe(200);
  // Up at the first look, down for a moment, then up again: still not known.
  expect(run(frames([[100, UP], [100, NONE], [400, UP]])).end.riseAtMs).toBeNull();
});

test("1500 ms with no hand up ends it; 1400 does not", () => {
  // Signing from 0; the hands drop out of view at 3000.
  const { log } = run(frames([[3000, UP], [2000, NONE]]));
  expect(phaseAt(log, 4400)).toBe("signing");
  expect(phaseAt(log, 4500)).toBe("rested");
  const rested = log.find((l) => l.tMs === 4500)?.s;
  expect(rested?.restAtMs).toBe(3000); // the rest is when the hands came down
  expect(rested?.riseAtMs).toBeNull(); // up from the first look: not known when they rose
});

test("hands up and still for 10 seconds do not end it", () => {
  const { end } = run(frames([[10_000, UP]]));
  expect(end.phase).toBe("signing");
  expect(end.restAtMs).toBeNull();
});

test("a hand that dips for 300 ms and returns does not end it", () => {
  const { end } = run(frames([[2000, UP], [300, NONE], [2000, UP]]));
  expect(end.phase).toBe("signing");
});

test("no hands for 5000 ms in waiting sets hint, and the phase stays waiting", () => {
  const { log, end } = run(frames([[6000, NONE]]));
  expect(log.find((l) => l.tMs === 4950)?.s.hint).toBe(false);
  expect(log.find((l) => l.tMs === 5000)?.s.hint).toBe(true);
  expect(end.phase).toBe("waiting");
  expect(end.hint).toBe(true);
});

test("the hint goes once signing starts", () => {
  const { end } = run(frames([[6000, NONE], [500, UP]]));
  expect(end.phase).toBe("signing");
  expect(end.hint).toBe(false);
});

test("frames with no hands at all (tracker blind) never start a take", () => {
  const { end } = run(frames([[30_000, NONE]]));
  expect(end.phase).toBe("waiting");
  expect(end.riseAtMs).toBeNull();
});

test("signing low in the frame counts as up: a close camera puts the signing space at the bottom", () => {
  // Measured on a saved take: wrists at 0.68 to 1.05 of the frame while signing at the chest.
  const { log, end } = run(frames([[1000, NONE], [10_000, LOW]]));
  expect(phaseAt(log, 1150)).toBe("signing");
  expect(end.phase).toBe("signing");
});

test("a hand only at the bottom edge, its wrist out of the frame, is not up", () => {
  const { end } = run(frames([[10_000, BELOW]]));
  expect(end.phase).toBe("waiting");
});

test("a hand is up when its wrist is above upY, and either hand will do", () => {
  const f = (tMs: number, ys: number[]): HandFrame => ({ tMs, hands: ys.map((wristY) => ({ wristY })) });
  let s = initialHandActivity;
  for (const t of [0, 50, 100, 150]) s = reduceHandActivity(s, f(t, [1.09, 1.3]));
  expect(s.phase).toBe("signing");
  s = initialHandActivity;
  for (const t of [0, 50, 100, 150]) s = reduceHandActivity(s, f(t, [1.1]));
  expect(s.phase).toBe("waiting"); // exactly at upY is not up
});

test("settings can be passed in place of the defaults", () => {
  const cfg = { ...HAND_DEFAULTS, upY: 0.8, restMs: 900 };
  let s = initialHandActivity;
  for (const f of frames([[2000, UP], [1000, LOW]])) s = reduceHandActivity(s, f, cfg);
  expect(s.phase).toBe("rested");
});

test("rested is final: hands that rise again do not reopen the take", () => {
  const { end } = run(frames([[2000, UP], [2000, NONE], [2000, UP]]));
  expect(end.phase).toBe("rested");
  expect(end.restAtMs).toBe(2000);
});

test("a tracker that loses the hands for 5 frames at 15 a second during fast signing does not end it", () => {
  const step = 1000 / 15;
  const { end } = run(frames([[2000, UP], [5 * step, NONE], [2000, UP]], step));
  expect(end.phase).toBe("signing");
});

test("a pause in the middle with the hands out of view: 600, 800, 1000 and 1300 ms carry on; 1600 ms ends the take", () => {
  // A saved take has three such pauses, of 1.1 to 1.3 s; a pause of restMs or more ends the take early.
  for (const [pause, phase] of [[600, "signing"], [800, "signing"], [1000, "signing"], [1300, "signing"], [1600, "rested"]] as const) {
    const { end } = run(frames([[3000, UP], [pause, NONE], [3000, UP]], 1000 / 15));
    expect(end.phase, `${pause} ms`).toBe(phase);
  }
});

test("hands resting in view never end the take, high on a desk or at the chest; only the 30-second cap or a tap does", () => {
  // Made up: hands at rest high on a desk, and at the chest, are as high as while signing.
  for (const y of [0.7, 0.9]) {
    const { end } = run(frames([[3000, UP], [20_000, y]]));
    expect(end.phase, String(y)).toBe("signing");
  }
});

test("a hand that touches the face for 400 ms before signing starts the take, and a 1.5-second wait then ends it", () => {
  // Documents the limit: a take can end before the first sign.
  const { log } = run(frames([[1000, NONE], [400, 0.3], [1000, NONE], [3000, UP]]));
  expect(phaseAt(log, 1150)).toBe("signing");
  expect(log.at(-1)?.s.phase).toBe("signing"); // a 1-second wait does not end it
  const longer = run(frames([[1000, NONE], [400, 0.3], [1600, NONE], [3000, UP]]));
  expect(longer.end.phase).toBe("rested");
  expect(longer.end.restAtMs).toBe(1400);
});

test("reduceHandActivity does not change the state it is given", () => {
  const s = { ...initialHandActivity };
  const copy = { ...s };
  reduceHandActivity(s, { tMs: 0, hands: [{ wristY: UP }] });
  expect(s).toEqual(copy);
});
