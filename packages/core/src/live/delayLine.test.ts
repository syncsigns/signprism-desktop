import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createDelayLine, DELAY } from "./delayLine";
import { LIVE } from "./liveSession";

// Frames are numbers: the camera's n-th picture. Times are performance.now()'s, faked. `shown` is every frame put on
// the track since the line was told to play: held pictures shown, a picture drawn again, and the camera drawn as it is.
let n = 0;
let tick = -1;
/** The camera gives a new picture at most this often; 0: a new one whenever it is read at a new time. */
let cameraEvery = 0;
let playing = false;
let shown: { frame: number; at: number; live?: true; again?: true }[] = [];
/** When the camera gave each picture. */
const taken = new Map<number, number>();
const camera = () => {
  const t = performance.now();
  if (t !== tick && (n === 0 || t - taken.get(n)! >= cameraEvery)) {
    tick = t;
    n++;
    taken.set(n, t);
  }
  return n;
};
const io = {
  grab: vi.fn(() => camera()),
  show: (frame: number) => void shown.push({ frame, at: performance.now() }),
  again: vi.fn(() => {
    const last = shown.at(-1);
    if (playing && last) shown.push({ frame: last.frame, at: performance.now(), again: true });
  }),
  prepare: vi.fn(),
  forget: vi.fn(),
  live: vi.fn(() => {
    const frame = camera();
    if (playing) shown.push({ frame, at: performance.now(), live: true });
  }),
  blank: vi.fn(),
};
const FRAME_MS = 1000 / DELAY.fps;
/** One frame of the track: a thirtieth of a second of the camera, Sign-Speak's clock. */
const SLOT = 1000 / DELAY.trackFps;

beforeEach(() => {
  vi.useFakeTimers();
  n = 0;
  tick = -1;
  cameraEvery = 0;
  playing = false;
  shown = [];
  taken.clear();
  io.live.mockClear();
  io.grab.mockClear();
  io.again.mockClear();
  io.prepare.mockClear();
  io.forget.mockClear();
  io.blank.mockClear();
});
afterEach(() => vi.useRealTimers());

const line = (over: Omit<Parameters<typeof createDelayLine>[1], "now"> = {}, frameIo: Parameters<typeof createDelayLine<number>>[0] = io) => {
  const d = createDelayLine<number>(frameIo, { ...over, now: () => performance.now() });
  const play = d.play.bind(d);
  d.play = () => {
    playing = true;
    play();
  };
  return d;
};
/** The pictures on the track, each once: held ones shown and the camera drawn straight, not those drawn again. */
const pictures = (list = shown) => list.filter((s) => !s.again);
const held = () => shown.filter((s) => !s.live && !s.again);
const gaps = (list = shown) => list.slice(1).map((s, i) => s.at - list[i]!.at);
/** Every picture the camera gave, in order: those taken to be held (grabbed), and those drawn straight. */
const given = () => [...new Set([...(io.grab.mock.results.map((r) => r.value as number)), ...shown.filter((s) => s.live).map((s) => s.frame)])].sort((a, b) => a - b);
/** Each picture on the track once, in order, and none of those the line took left out, from the first shown on. */
function expectEveryPicture(list = shown, grabbed = given()) {
  const frames = pictures(list).map((s) => s.frame);
  const from = grabbed.indexOf(frames[0]!);
  expect(from).toBeGreaterThanOrEqual(0);
  expect(frames).toEqual(grabbed.slice(from, from + frames.length));
}

/**
 * The line's limits, on what went on the track. Every picture once, in order, and a frame drawn again is the picture
 * before it. No two frames closer than minGapMs, nor two pictures closer than half the camera's spacing between them.
 * Over any one second, at most catchUp seconds of the camera: of Sign-Speak's clock (trackFps frames a second of it),
 * and of the pictures' own times (within half a frame). One millisecond of slack, as fake timers wait whole milliseconds.
 */
function expectLimits(list = shown, settings: { catchUp?: number } = {}) {
  const catchUp = settings.catchUp ?? DELAY.catchUp;
  expectEveryPicture(list);
  list.forEach((s, j) => {
    if (s.again) expect(s.frame).toBe(list[j - 1]!.frame);
  });
  for (let j = 1; j < list.length; j++) expect(list[j]!.at - list[j - 1]!.at).toBeGreaterThanOrEqual(DELAY.minGapMs - 1);
  const p = pictures(list);
  for (let j = 1; j < p.length; j++) {
    const spacing = taken.get(p[j]!.frame)! - taken.get(p[j - 1]!.frame)!;
    expect(p[j]!.at - p[j - 1]!.at).toBeGreaterThanOrEqual(spacing / 2 - 1);
    for (let i = j - 1; i >= 0 && p[j]!.at - p[i]!.at < 1000; i--) {
      expect(taken.get(p[j]!.frame)! - taken.get(p[i]!.frame)!).toBeLessThanOrEqual(1000 * catchUp + SLOT / 2 + 1);
    }
  }
  for (let j = 1; j < list.length; j++) {
    for (let i = j - 1; i >= 0 && list[j]!.at - list[i]!.at < 1000; i--) expect((j - i) * SLOT).toBeLessThanOrEqual(1000 * catchUp + 1);
  }
}

/**
 * For each new picture on the track, how far its camera time is from where Sign-Speak's clock puts it: the first frame
 * stands for the camera at its picture's time, and each frame after it for a trackFps-th of a second later.
 */
const clockError = (list = shown) =>
  list.flatMap((s, j) => (j > 0 && s.frame === list[j - 1]!.frame ? [] : [taken.get(s.frame)! - (taken.get(list[0]!.frame)! + j * SLOT)]));

/** The page's main thread stops for `ms`: the next timer the line sets fires that much late. */
function stallNext(ms: number) {
  const fake = globalThis.setTimeout;
  return vi.spyOn(globalThis, "setTimeout").mockImplementationOnce(((fn: () => void, wait?: number) => fake(fn, (wait ?? 0) + ms)) as typeof setTimeout);
}

/** A line played from a hold until it is level: the camera drawn straight. */
async function levelLine(over: Omit<Parameters<typeof createDelayLine>[1], "now"> = {}) {
  const d = line(over);
  d.watch();
  await vi.advanceTimersByTimeAsync(2000);
  d.hold(performance.now() - DELAY.beforeRiseMs);
  await vi.advanceTimersByTimeAsync(1000);
  d.play();
  await vi.advanceTimersByTimeAsync(8000);
  expect(shown.at(-1)!.live).toBe(true);
  return d;
}

test("delayLine plays every held picture in order, each drawn trackFps / fps times, then catches up to the camera", async () => {
  const d = line();
  d.watch();
  await vi.advanceTimersByTimeAsync(3000);
  const rise = performance.now() - 200; // told 200 ms after the hands rose
  d.hold(rise - DELAY.beforeRiseMs);
  await vi.advanceTimersByTimeAsync(2000); // waiting for admission: nothing held is shown
  expect(shown).toEqual([]);
  d.play();
  await vi.advanceTimersByTimeAsync(20_000);
  // Every picture from beforeRiseMs before the rise, in order, none missing, none twice; the newest is the camera's.
  const frames = pictures().map((s) => s.frame);
  expectEveryPicture();
  expect(frames.at(-1)).toBe(n);
  const first = taken.get(frames[0]!)!;
  expect(first).toBeGreaterThanOrEqual(rise - DELAY.beforeRiseMs);
  expect(first).toBeLessThan(rise - DELAY.beforeRiseMs + FRAME_MS + 1);
  // Each held picture is drawn twice, the second time evenly between it and the next.
  const firstLive = shown.findIndex((s) => s.live);
  const heldPart = shown.slice(0, firstLive);
  const again = heldPart.filter((s) => s.again).length;
  expect(again).toBeGreaterThanOrEqual(held().length - 3);
  expect(again).toBeLessThanOrEqual(held().length);
  for (let j = 1; j + 1 < firstLive; j++) {
    if (heldPart[j]!.again) expect(Math.abs(heldPart[j]!.at - heldPart[j - 1]!.at - (heldPart[j + 1]!.at - heldPart[j]!.at))).toBeLessThanOrEqual(2);
  }
  // Caught up, at the track's rate.
  expect(gaps().slice(-20).every((g) => Math.abs(g - SLOT) <= 1)).toBe(true);
  expectLimits();
  expect(d.heldMs()).toBeLessThan(FRAME_MS + 1);
  d.close();
});

test("one second of the camera is trackFps frames on the track: sent in 1 / catchUp of a second while catching up, in a second once level", async () => {
  const d = line();
  d.watch();
  await vi.advanceTimersByTimeAsync(2000);
  d.hold(performance.now() - 2500);
  await vi.advanceTimersByTimeAsync(500);
  d.play();
  await vi.advanceTimersByTimeAsync(20_000);
  const firstLive = shown.findIndex((s) => s.live);
  expect(firstLive).toBeGreaterThan(0);
  // Sign-Speak's clock (frames / trackFps) keeps to the camera's, within a frame, the whole take.
  for (const e of clockError()) expect(Math.abs(e)).toBeLessThanOrEqual(SLOT / 2 + 1);
  // Catching up: trackFps * catchUp frames a second; level: trackFps.
  const catching = shown.slice(0, firstLive);
  const rate = (list: typeof shown) => ((list.length - 1) * 1000) / (list.at(-1)!.at - list[0]!.at);
  expect(rate(catching)).toBeGreaterThan(DELAY.trackFps * DELAY.catchUp * 0.98);
  expect(rate(catching)).toBeLessThanOrEqual(DELAY.trackFps * DELAY.catchUp * 1.01);
  const level = shown.slice(firstLive);
  expect(level.length).toBeGreaterThan(200);
  expect(Math.abs(rate(level) - DELAY.trackFps)).toBeLessThan(0.1);
  expectLimits();
  d.close();
});

test("delayLine at catchUp 1 plays every picture at camera speed and stays behind by what it held", async () => {
  const d = line({ settings: { catchUp: 1 } });
  d.watch();
  await vi.advanceTimersByTimeAsync(2000);
  d.hold(performance.now() - 1000);
  await vi.advanceTimersByTimeAsync(1000);
  d.play();
  await vi.advanceTimersByTimeAsync(5000);
  expectEveryPicture();
  expect(gaps().every((g) => Math.abs(g - SLOT) <= 1)).toBe(true);
  // Two seconds behind, less the picture held next, which is up to a picture and half a frame ahead of the clock.
  expect(d.heldMs()).toBeGreaterThan(2000 - FRAME_MS - FRAME_MS - SLOT / 2);
  expectLimits(shown, { catchUp: 1 });
  d.close();
});

test("until the tracker is looking, watching keeps every frame from the camera's start: a hold from there 3 s later has them all", async () => {
  const onOverflow = vi.fn();
  const d = line({ onOverflow });
  const start = performance.now();
  d.watch();
  await vi.advanceTimersByTimeAsync(3000);
  expect(d.heldMs()).toBeGreaterThan(3000 - FRAME_MS - 1);
  d.hold(start);
  // Told the tracker is looking once holding: what is held is kept.
  d.keepRecent();
  d.play();
  await vi.advanceTimersByTimeAsync(1);
  // The first picture the camera gave is the first shown.
  expect(held()[0]!.frame).toBe(io.grab.mock.results[0]!.value);
  expect(d.firstShownAt()! - start).toBeLessThanOrEqual(FRAME_MS + 1);
  expect(onOverflow).not.toHaveBeenCalled();
  d.close();
});

test("watching with the tracker not yet looking keeps no more than maxHeldMs, and tells no overflow", async () => {
  const onOverflow = vi.fn();
  const d = line({ onOverflow });
  d.watch();
  await vi.advanceTimersByTimeAsync(DELAY.maxHeldMs + 5000);
  expect(d.heldMs()).toBeLessThanOrEqual(DELAY.maxHeldMs + FRAME_MS);
  expect(d.heldMs()).toBeGreaterThan(DELAY.maxHeldMs - FRAME_MS - 1);
  expect(onOverflow).not.toHaveBeenCalled();
  // Told the tracker is looking: only the last watchMs from then on, at once.
  d.keepRecent();
  expect(d.heldMs()).toBeLessThanOrEqual(DELAY.watchMs + FRAME_MS);
  d.close();
});

test("a hold from a time whose frames were let go past maxHeldMs overflows at once, rather than start late", async () => {
  const onOverflow = vi.fn();
  const d = line({ onOverflow });
  const start = performance.now();
  d.watch();
  await vi.advanceTimersByTimeAsync(DELAY.maxHeldMs + 1000);
  d.hold(start);
  expect(onOverflow).toHaveBeenCalledTimes(1);
  d.close();
  // From a time still held, it holds as before.
  const fine = vi.fn();
  const e = line({ onOverflow: fine });
  e.watch();
  await vi.advanceTimersByTimeAsync(DELAY.maxHeldMs + 1000);
  e.hold(performance.now() - 5000);
  await vi.advanceTimersByTimeAsync(FRAME_MS * 2);
  expect(fine).not.toHaveBeenCalled();
  e.close();
});

test("once the tracker is looking, watching keeps only the last watchMs, and draws the live camera trackFps times a second", async () => {
  const d = line();
  d.watch();
  d.keepRecent();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(d.heldMs()).toBeLessThanOrEqual(DELAY.watchMs + FRAME_MS);
  expect(d.heldMs()).toBeGreaterThan(DELAY.watchMs - FRAME_MS - 1);
  expect(io.live.mock.calls.length).toBeGreaterThanOrEqual(10 * DELAY.trackFps - 1);
  expect(io.live.mock.calls.length).toBeLessThanOrEqual(10 * DELAY.trackFps + 1);
  // Pictures are kept fps times a second, not trackFps.
  expect(io.grab.mock.calls.length).toBeLessThanOrEqual(10 * DELAY.fps + 1);
  d.hold(0); // from before the oldest frame kept: from the oldest
  d.play();
  await vi.advanceTimersByTimeAsync(1);
  const kept = Math.round(DELAY.watchMs / FRAME_MS);
  expect(d.held() + 1).toBeGreaterThanOrEqual(kept - 1);
  expect(d.held() + 1).toBeLessThanOrEqual(kept + 1);
  d.close();
});

test("drain shows what is held at catchUp speed, takes nothing after it is called, and says when it is done", async () => {
  const d = line();
  d.watch();
  await vi.advanceTimersByTimeAsync(1000);
  d.hold(performance.now() - 1000);
  await vi.advanceTimersByTimeAsync(4000);
  d.play();
  await vi.advanceTimersByTimeAsync(1000);
  const behind = d.heldMs();
  const last = io.grab.mock.results.at(-1)!.value as number;
  const from = performance.now();
  let drained = 0;
  void d.drain().then(() => { drained = performance.now(); });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(pictures().at(-1)!.frame).toBe(last);
  expect(drained - from).toBeGreaterThan(behind / DELAY.catchUp - 2 * FRAME_MS);
  expect(drained - from).toBeLessThan(behind / DELAY.catchUp + 2 * FRAME_MS);
  expect(d.heldMs()).toBe(0);
  // Nothing goes on the track after the drain.
  const count = shown.length;
  await vi.advanceTimersByTimeAsync(1000);
  expect(shown.length).toBe(count);
  expectLimits();
  d.close();
  expect(vi.getTimerCount()).toBe(0);
});

test("limit: no more frames on the track than it allows, while catching up; what is held past it is dropped, and a drain is done at once", async () => {
  const d = line();
  d.watch();
  await vi.advanceTimersByTimeAsync(2000);
  d.hold(performance.now() - 2500);
  await vi.advanceTimersByTimeAsync(500);
  d.limit(3 * DELAY.trackFps);
  d.play();
  await vi.advanceTimersByTimeAsync(20_000);
  // Sign-Speak's clock, frames over trackFps: 3 seconds, and not one frame more.
  expect(shown).toHaveLength(3 * DELAY.trackFps);
  expect(shown.some((s) => s.live)).toBe(false);
  expect(d.held()).toBe(0);
  const grabs = io.grab.mock.calls.length;
  let drained = false;
  void d.drain().then(() => { drained = true; });
  await vi.advanceTimersByTimeAsync(0);
  expect(drained).toBe(true);
  await vi.advanceTimersByTimeAsync(2000);
  expect(shown).toHaveLength(3 * DELAY.trackFps);
  expect(io.grab.mock.calls.length).toBe(grabs);
  expectLimits();
  d.close();
  expect(vi.getTimerCount()).toBe(0);
});

test("limit: reached once level, with the camera drawn straight, nothing more goes on; reset lifts it", async () => {
  const d = await levelLine();
  const sentSoFar = shown.length;
  d.limit(sentSoFar + 2 * DELAY.trackFps);
  await vi.advanceTimersByTimeAsync(5000);
  expect(shown).toHaveLength(sentSoFar + 2 * DELAY.trackFps);
  // A limit already passed stops the track at once.
  d.limit(10);
  await vi.advanceTimersByTimeAsync(1000);
  expect(shown).toHaveLength(sentSoFar + 2 * DELAY.trackFps);
  d.reset();
  shown = [];
  d.watch();
  await vi.advanceTimersByTimeAsync(1000);
  d.hold(performance.now() - DELAY.beforeRiseMs);
  d.play();
  await vi.advanceTimersByTimeAsync(5000);
  expect(shown.length).toBeGreaterThan(4 * DELAY.trackFps);
  d.close();
});

test("held past maxHeldMs: told once, and nothing more is taken", async () => {
  const onOverflow = vi.fn();
  const d = line({ onOverflow });
  d.watch();
  d.hold(performance.now());
  await vi.advanceTimersByTimeAsync(DELAY.maxHeldMs + 2000);
  expect(onOverflow).toHaveBeenCalledTimes(1);
  expect(d.heldMs()).toBeLessThanOrEqual(DELAY.maxHeldMs + 2000);
  const count = n;
  await vi.advanceTimersByTimeAsync(2000);
  expect(n).toBe(count);
  d.close();
});

test("timers that fire late are made up: the line keeps to catchUp times the camera, within its limits", async () => {
  // Every timer the line sets fires 0 to 6 ms late, as a browser's do on a busy page. No two frames may come closer
  // than minGapMs, which leaves (1000 / trackFps) / catchUp - minGapMs a frame to make up in.
  const fake = globalThis.setTimeout;
  let k = 0;
  const late = vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => fake(fn, (ms ?? 0) + (k++ % 4) * 2)) as typeof setTimeout);
  const d = line();
  d.watch();
  await vi.advanceTimersByTimeAsync(1000);
  d.hold(performance.now() - DELAY.beforeRiseMs);
  await vi.advanceTimersByTimeAsync(2500);
  d.play();
  await vi.advanceTimersByTimeAsync(4000);
  late.mockRestore();
  const list = held();
  expect(list.length).toBeGreaterThan(40);
  expect(shown.some((s) => s.live)).toBe(false);
  // Still behind: every picture shown is held. Camera time over wall time, first to last.
  const rate = (taken.get(list.at(-1)!.frame)! - taken.get(list[0]!.frame)!) / (list.at(-1)!.at - list[0]!.at);
  expect(rate).toBeGreaterThan(DELAY.catchUp - 0.03);
  expect(rate).toBeLessThanOrEqual(DELAY.catchUp + 0.01);
  for (const e of clockError()) expect(Math.abs(e)).toBeLessThanOrEqual(SLOT / 2 + 1);
  expectLimits();
  d.close();
});

test("timers that fire 0 to 15 ms late, as coarse ones do: the line still catches up, and a drain ends within its bound", async () => {
  // Windows' timers are coarse (about 15.6 ms unless a page asks for finer): every timer here fires 0 to 15 ms late.
  const fake = globalThis.setTimeout;
  let k = 0;
  const late = vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => fake(fn, (ms ?? 0) + (k++ % 16))) as typeof setTimeout);
  const d = line();
  d.watch();
  await vi.advanceTimersByTimeAsync(1000);
  d.hold(performance.now() - DELAY.beforeRiseMs);
  await vi.advanceTimersByTimeAsync(2500);
  d.play();
  await vi.advanceTimersByTimeAsync(4000);
  const list = held();
  expect(list.length).toBeGreaterThan(40);
  expect(shown.some((s) => s.live)).toBe(false);
  const rate = (taken.get(list.at(-1)!.frame)! - taken.get(list[0]!.frame)!) / (list.at(-1)!.at - list[0]!.at);
  console.log(`timers 0 to 15 ms late: catch-up ${rate.toFixed(3)} times the camera`);
  expect(rate).toBeGreaterThan(1);
  for (const e of clockError()) expect(Math.abs(e)).toBeLessThanOrEqual(SLOT / 2 + 1);
  expectLimits();
  // The drain the session allows: what is held over catchUp, and drainMarginMs.
  const bound = d.pendingMs() / DELAY.catchUp + LIVE.drainMarginMs;
  const from = performance.now();
  let drained = 0;
  void d.drain().then(() => { drained = performance.now(); });
  await vi.advanceTimersByTimeAsync(15_000);
  late.mockRestore();
  expect(drained).toBeGreaterThan(0);
  console.log(`timers 0 to 15 ms late: drain ${Math.round(drained - from)} ms of a ${Math.round(bound)} ms bound`);
  expect(drained - from).toBeLessThanOrEqual(bound);
  d.close();
});

test("one picture that takes 2 s to show: the frames behind it wait for it and no longer, none lost or reordered, and no rush after", async () => {
  let stall = -1;
  const d = line({}, {
    ...io,
    show: async (frame) => {
      if (frame === stall) await new Promise((r) => setTimeout(r, 2000));
      shown.push({ frame, at: performance.now() });
    },
  });
  d.watch();
  await vi.advanceTimersByTimeAsync(1000);
  d.hold(performance.now() - DELAY.beforeRiseMs);
  await vi.advanceTimersByTimeAsync(1500);
  d.play();
  await vi.advanceTimersByTimeAsync(300);
  const g = given();
  stall = g[g.indexOf(pictures().at(-1)!.frame) + 2]!;
  await vi.advanceTimersByTimeAsync(6000);
  const at = shown.findIndex((s) => s.frame === stall);
  expect(at).toBeGreaterThan(0);
  expect(shown[at]!.at - shown[at - 1]!.at).toBeGreaterThanOrEqual(2000);
  // The next frame follows at the track's spacing over catchUp, not at once, and the line goes on at catchUp.
  const after = gaps(shown.slice(at, at + 20));
  expect(Math.min(...after)).toBeGreaterThanOrEqual(SLOT / DELAY.catchUp - 1);
  expect(Math.max(...after)).toBeLessThanOrEqual(SLOT / DELAY.catchUp + 1);
  // Nothing was drawn in the stall: Sign-Speak's clock stopped with the pictures, and still keeps to the camera.
  for (const e of clockError()) expect(Math.abs(e)).toBeLessThanOrEqual(SLOT / 2 + 1);
  expectLimits();
  d.close();
});

test("cameraAt takes Sign-Speak's seconds as frame numbers (seconds times trackFps), and gives the camera time of that frame from the first", async () => {
  const onShow = vi.fn();
  const d = line({ onShow });
  d.watch();
  await vi.advanceTimersByTimeAsync(1000);
  d.hold(performance.now() - 1000);
  await vi.advanceTimersByTimeAsync(2000);
  d.play();
  await vi.advanceTimersByTimeAsync(15_000);
  expect(shown.some((s) => s.live)).toBe(true);
  const t0 = taken.get(shown[0]!.frame)!;
  expect(d.cameraAt(0)).toBe(0);
  // Every frame number of a new picture, held or straight, maps to the camera time of that picture; a frame that drew a
  // picture again, to a time between it and the next.
  shown.forEach((s, j) => {
    const at = d.cameraAt(j / DELAY.trackFps);
    if (!s.again) expect(at).toBeCloseTo(taken.get(s.frame)! - t0, 6);
    else {
      expect(at).toBeGreaterThan(taken.get(s.frame)! - t0);
      expect(at).toBeLessThan(taken.get(shown[j + 1]!.frame)! - t0);
    }
  });
  // One second of Sign-Speak's clock is one second of the camera, while catching up as once level.
  expect(Math.abs(d.cameraAt(1) - 1000)).toBeLessThanOrEqual(SLOT / 2 + 1);
  // onShow tells each frame: the camera time it shows, and its frame number in Sign-Speak's seconds.
  expect(onShow).toHaveBeenCalledTimes(shown.length);
  const [atMs, seconds] = onShow.mock.calls[10] as [number, number];
  expect(seconds).toBeCloseTo(10 / DELAY.trackFps, 6);
  expect(atMs).toBe(taken.get(shown[10]!.frame));
  expect(d.firstShownAt()).toBe(t0);
  expect(d.sent()).toBe(shown.length);
  d.close();
});

test("reset drops everything and stops; close leaves no timer", async () => {
  const d = line();
  d.watch();
  d.hold(performance.now());
  await vi.advanceTimersByTimeAsync(1000);
  d.play();
  const drained = d.drain();
  d.reset();
  await drained;
  expect(d.heldMs()).toBe(0);
  expect(d.sent()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  d.watch();
  d.close();
  expect(vi.getTimerCount()).toBe(0);
});

test("drain while holding takes nothing more, and resolves once play has shown what was held", async () => {
  const d = line();
  d.watch();
  d.hold(performance.now());
  await vi.advanceTimersByTimeAsync(1000);
  let done = false;
  void d.drain().then(() => { done = true; });
  const last = n;
  await vi.advanceTimersByTimeAsync(1000);
  expect(n).toBe(last);
  expect(done).toBe(false);
  d.play();
  await vi.advanceTimersByTimeAsync(1000);
  expect(done).toBe(true);
  expect(pictures().at(-1)!.frame).toBe(last);
  d.close();
});

test("caught up with nothing held, the camera is drawn straight and nothing more is encoded; no picture is lost, repeated or reordered at the change-over", async () => {
  const onShow = vi.fn();
  const d = line({ onShow });
  d.watch();
  await vi.advanceTimersByTimeAsync(2000);
  d.hold(performance.now() - DELAY.beforeRiseMs);
  await vi.advanceTimersByTimeAsync(1500);
  d.play();
  await vi.advanceTimersByTimeAsync(10_000);
  const firstLive = shown.findIndex((s) => s.live);
  expect(firstLive).toBeGreaterThan(0);
  // Held pictures, then the camera as it is: each picture once, in order.
  expect(shown.slice(firstLive).every((s) => s.live)).toBe(true);
  const frames = pictures().map((s) => s.frame);
  expectEveryPicture();
  expect(frames.at(-1)).toBe(n);
  expectLimits();
  // Encoding stopped at the change-over; every frame on the track was told of, so the rise can be placed.
  const grabs = io.grab.mock.calls.length;
  expect(grabs).toBeLessThanOrEqual(shown[firstLive]!.frame);
  await vi.advanceTimersByTimeAsync(2000);
  expect(io.grab.mock.calls.length).toBe(grabs);
  expect(onShow).toHaveBeenCalledTimes(shown.length);
  expect(d.heldMs()).toBe(0);
  // Nothing is held: a drain is done at once.
  let drained = false;
  void d.drain().then(() => { drained = true; });
  await flushOnce();
  expect(drained).toBe(true);
  d.close();
});

test("a camera slower than the track once level: its last picture is drawn again, so the track still carries trackFps frames a second", async () => {
  cameraEvery = 1000 / 15;
  const d = line();
  d.watch();
  await vi.advanceTimersByTimeAsync(2000);
  d.hold(performance.now() - DELAY.beforeRiseMs);
  await vi.advanceTimersByTimeAsync(1000);
  d.play();
  await vi.advanceTimersByTimeAsync(12_000);
  const level = shown.filter((s) => s.live);
  expect(level.length).toBeGreaterThan(100);
  const seconds = (level.at(-1)!.at - level[0]!.at) / 1000;
  expect(Math.abs((level.length - 1) / seconds - DELAY.trackFps)).toBeLessThan(0.1);
  // Each of the camera's pictures is on the track twice, and Sign-Speak's clock keeps to the camera's.
  const distinct = new Set(level.map((s) => s.frame)).size;
  expect(level.length / distinct).toBeGreaterThan(1.9);
  for (const e of clockError()) expect(Math.abs(e)).toBeLessThanOrEqual(1000 / 15 + 1);
  d.close();
});

test("timers throttled once level: the take is told it is behind, and the track never goes on quietly at a lower rate", async () => {
  const onOverflow = vi.fn();
  const d = line({ onOverflow });
  d.watch();
  await vi.advanceTimersByTimeAsync(2000);
  d.hold(performance.now() - DELAY.beforeRiseMs);
  await vi.advanceTimersByTimeAsync(1000);
  d.play();
  await vi.advanceTimersByTimeAsync(8000);
  expect(shown.at(-1)!.live).toBe(true);
  expect(onOverflow).not.toHaveBeenCalled();
  // From now every timer fires 250 ms late, as a throttled page's do: the track would carry 4 frames a second.
  const fake = globalThis.setTimeout;
  const late = vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => fake(fn, (ms ?? 0) + 250)) as typeof setTimeout);
  await vi.advanceTimersByTimeAsync(DELAY.maxSlipMs + 1000);
  late.mockRestore();
  expect(onOverflow).toHaveBeenCalledTimes(1);
  d.close();
});

test("five 300 ms stalls once level: the slots they cost are made up with the camera as it is, at catchUp, and the take is not told it is behind", async () => {
  const onOverflow = vi.fn();
  const d = await levelLine({ onOverflow });
  const stalls: number[] = [];
  for (let i = 0; i < 5; i++) {
    const from = shown.length;
    const spy = stallNext(300);
    await vi.advanceTimersByTimeAsync(4000);
    spy.mockRestore();
    // The frame the stalled timer drew: the first after a gap of the stall or more.
    const after = shown.slice(from - 1);
    const at = after.findIndex((s, k) => k > 0 && s.at - after[k - 1]!.at >= 300);
    expect(at, `stall ${i + 1}`).toBeGreaterThan(0);
    stalls.push(from - 1 + at);
  }
  expect(onOverflow).not.toHaveBeenCalled();
  const t0 = taken.get(shown[0]!.frame)!;
  /** How far Sign-Speak's clock is behind the camera at frame j: the picture's time less the time the slot stands for. */
  const behind = (j: number) => taken.get(shown[j]!.frame)! - (t0 + j * SLOT);
  for (const j of stalls) {
    // Every frame after the stall is the camera as it is when it goes on: a new picture, none drawn again.
    const next = shown.slice(j, j + 60);
    for (const s of next) {
      expect(s.live).toBe(true);
      expect(taken.get(s.frame)).toBe(s.at);
    }
    // Made up at catchUp times the track's rate, no faster: about 0.3 s of slots in about 1.2 s.
    expect(behind(j)).toBeGreaterThan(250);
    const level = shown.findIndex((s, k) => k > j && behind(k) <= SLOT / 2 + 1);
    expect(level).toBeGreaterThan(j);
    const took = shown[level]!.at - shown[j]!.at;
    expect(took).toBeGreaterThan(300 / (DELAY.catchUp - 1) - 200);
    expect(took).toBeLessThan(300 / (DELAY.catchUp - 1) + 200);
    // Level again: trackFps frames for each second of the camera, until the next stall.
    const end = stalls.find((k) => k > j) ?? shown.length;
    const steady = shown.slice(level, end);
    expect(steady.length).toBeGreaterThan(60);
    for (let k = level; k < end; k++) expect(Math.abs(behind(k))).toBeLessThanOrEqual(SLOT / 2 + 1);
    const seconds = (steady.at(-1)!.at - steady[0]!.at) / 1000;
    expect(Math.abs((steady.length - 1) / seconds - DELAY.trackFps)).toBeLessThan(0.2);
  }
  // Each picture once, in order; never more than catchUp seconds of the camera's slots in any one second.
  expectLimits();
  // A phrase's time is its picture's: frame numbers map to the camera time of the picture each frame showed.
  for (const j of stalls) expect(d.cameraAt(j / DELAY.trackFps)).toBeCloseTo(taken.get(shown[j]!.frame)! - t0, 6);
  d.close();
});

test("a drain in the middle of a make-up ends at once: the last frame is the camera as it was then, and no slot owed is sent", async () => {
  const d = await levelLine();
  const spy = stallNext(300);
  await vi.advanceTimersByTimeAsync(700);
  spy.mockRestore();
  // Making up: frames at catchUp times the track's rate since the stall.
  const recent = gaps(shown.slice(-10));
  for (const g of recent) expect(Math.abs(g - SLOT / DELAY.catchUp)).toBeLessThanOrEqual(1);
  const from = performance.now();
  let drained = -1;
  void d.drain().then(() => { drained = performance.now(); });
  await flushOnce();
  expect(drained).toBe(from);
  const count = shown.length;
  await vi.advanceTimersByTimeAsync(1000);
  expect(shown.length).toBe(count);
  // Nothing of the camera up to the stop is left out: the last frame shows it as it was within a frame of the drain.
  expect(taken.get(shown.at(-1)!.frame)).toBeGreaterThan(from - SLOT / DELAY.catchUp - 1);
  d.close();
  expect(vi.getTimerCount()).toBe(0);
});

test("reset and close tell the frames to forget a picture made ready and not shown", async () => {
  const d = line();
  d.watch();
  d.hold(performance.now());
  await vi.advanceTimersByTimeAsync(1000);
  d.play();
  await vi.advanceTimersByTimeAsync(100);
  expect(io.prepare).toHaveBeenCalled();
  d.reset();
  expect(io.forget).toHaveBeenCalledTimes(1);
  d.close();
  expect(io.forget).toHaveBeenCalledTimes(2);
});

test("the next held picture is made ready while the one before it is on the track", async () => {
  const order: string[] = [];
  const d = line({}, {
    ...io,
    prepare: (frame: number) => void order.push(`prepare ${frame}`),
    show: (frame: number) => {
      order.push(`show ${frame}`);
      io.show(frame);
    },
    again: () => {
      order.push("again");
      io.again();
    },
  });
  d.watch();
  await vi.advanceTimersByTimeAsync(1000);
  d.hold(performance.now() - DELAY.beforeRiseMs);
  await vi.advanceTimersByTimeAsync(1500);
  d.play();
  await vi.advanceTimersByTimeAsync(2000);
  const shows = order.filter((o) => o.startsWith("show"));
  expect(shows.length).toBeGreaterThan(10);
  // Each picture after the first is made ready before the frame that comes before it: while that one is on the track.
  for (const s of shows.slice(1)) {
    const at = order.indexOf(s);
    const prepared = order.indexOf(`prepare ${s.slice(5)}`);
    expect(order[at - 1]).toBe("again");
    expect(prepared).toBeGreaterThanOrEqual(0);
    expect(prepared).toBeLessThan(at - 1);
  }
  d.close();
});

test("the track's clock never runs ahead of the camera: no frame goes on before the time it stands for", async () => {
  const d = line();
  d.watch();
  await vi.advanceTimersByTimeAsync(2000);
  d.hold(performance.now() - DELAY.beforeRiseMs);
  await vi.advanceTimersByTimeAsync(300);
  d.play();
  await vi.advanceTimersByTimeAsync(6000);
  const t0 = taken.get(shown[0]!.frame)!;
  shown.forEach((s, j) => expect(s.at).toBeGreaterThanOrEqual(t0 + j * SLOT - 1));
  d.close();
});

test("while holding, the camera as it is is never drawn, so no newer picture goes before the first held one", async () => {
  const d = line();
  d.watch();
  await vi.advanceTimersByTimeAsync(1000);
  expect(io.live).toHaveBeenCalled();
  d.hold(performance.now() - DELAY.beforeRiseMs);
  io.live.mockClear();
  await vi.advanceTimersByTimeAsync(2000);
  expect(io.live).not.toHaveBeenCalled();
  expect(io.again).not.toHaveBeenCalled();
  d.play();
  await vi.advanceTimersByTimeAsync(1);
  expect(shown[0]!.live).toBeUndefined();
  d.close();
});

// While the line holds the track carries blank frames, and none once playing. (Added on 2026-12-17 on a guess that a call
// is admitted only once video comes; Sign-Speak said on 2026-12-22 that admission does not wait for video.)
test("while holding, until play, the track still carries trackFps blank frames a second, after a drain too; none once playing", async () => {
  const d = line();
  d.watch();
  await vi.advanceTimersByTimeAsync(500);
  expect(io.blank).not.toHaveBeenCalled();
  d.hold(performance.now() - DELAY.beforeRiseMs);
  await vi.advanceTimersByTimeAsync(1000);
  expect(io.blank.mock.calls.length).toBeGreaterThanOrEqual(DELAY.trackFps - 1);
  expect(io.blank.mock.calls.length).toBeLessThanOrEqual(DELAY.trackFps + 1);
  // Done before slr.start: nothing more is taken, and the track is still fed until the held frames play.
  const drained = d.drain();
  io.blank.mockClear();
  await vi.advanceTimersByTimeAsync(1000);
  expect(io.blank.mock.calls.length).toBeGreaterThanOrEqual(DELAY.trackFps - 1);
  const heldNow = d.held();
  d.play();
  io.blank.mockClear();
  await vi.advanceTimersByTimeAsync(5000);
  await drained;
  expect(io.blank).not.toHaveBeenCalled();
  // Blank frames are not Sign-Speak's clock: it starts at the first held picture.
  expect(held().length).toBe(heldNow);
  expect(d.sent()).toBe(shown.length);
  expect(shown[0]!.again).toBeUndefined();
  d.close();
  expect(vi.getTimerCount()).toBe(0);
});

// A blank frame drawn just before slr.start is still being encoded and sent after it, and Sign-Speak would count it
// in the take: the blank frames stop (quiet) before slr.start, and lastFrameAt tells how long the track has been still.
test("quiet stops the blank frames until play; lastFrameAt is when a frame last went on the track, blank or not", async () => {
  const d = line();
  expect(d.lastFrameAt()).toBeNull();
  d.watch();
  await vi.advanceTimersByTimeAsync(300);
  // Watching: the camera, as it is.
  expect(d.lastFrameAt()).toBeGreaterThan(performance.now() - 1000 / DELAY.trackFps - 1);
  d.hold(performance.now() - DELAY.beforeRiseMs);
  await vi.advanceTimersByTimeAsync(500);
  expect(io.blank).toHaveBeenCalled();
  const lastBlank = d.lastFrameAt()!;
  expect(performance.now() - lastBlank).toBeLessThan(1000 / DELAY.trackFps + 1);
  d.quiet();
  io.blank.mockClear();
  await vi.advanceTimersByTimeAsync(1000);
  expect(io.blank).not.toHaveBeenCalled();
  expect(d.lastFrameAt()).toBe(lastBlank);
  // Still holding, and taking pictures: they play.
  expect(d.held()).toBeGreaterThan(20);
  d.play();
  await vi.advanceTimersByTimeAsync(1);
  expect(shown).toHaveLength(1);
  expect(d.lastFrameAt()).toBeGreaterThanOrEqual(performance.now() - 1);
  d.reset();
  expect(d.lastFrameAt()).toBeNull();
  d.close();
  expect(vi.getTimerCount()).toBe(0);
});

test("a hold before the line watches feeds the track from the hold; reset stops it", async () => {
  const d = line();
  d.hold(performance.now());
  await vi.advanceTimersByTimeAsync(500);
  expect(io.blank.mock.calls.length).toBeGreaterThanOrEqual(DELAY.trackFps / 2 - 1);
  d.reset();
  io.blank.mockClear();
  await vi.advanceTimersByTimeAsync(500);
  expect(io.blank).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test("a hold that comes before the line watches is kept, and applied once it watches", async () => {
  const d = line();
  const rise = performance.now();
  d.hold(rise - DELAY.beforeRiseMs);
  expect(io.grab).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(300);
  d.watch();
  await vi.advanceTimersByTimeAsync(1000);
  expect(io.live).not.toHaveBeenCalled();
  expect(d.held()).toBeGreaterThan(10);
  d.play();
  await vi.advanceTimersByTimeAsync(1);
  expect(shown[0]!.frame).toBe(1);
  d.close();
});

test("what is held: how many frames, their span, and the newest frame's time", async () => {
  const d = line();
  expect(d.newestAt()).toBeNull();
  d.watch();
  await vi.advanceTimersByTimeAsync(1000);
  d.hold(performance.now() - 500);
  await vi.advanceTimersByTimeAsync(1000);
  expect(d.held()).toBeGreaterThanOrEqual(Math.floor(1500 / FRAME_MS) - 1);
  expect(d.pendingMs()).toBeGreaterThan(1500 - 2 * FRAME_MS);
  expect(d.pendingMs()).toBeLessThanOrEqual(1500);
  expect(d.newestAt()).toBeGreaterThan(performance.now() - FRAME_MS - 1);
  void d.drain();
  const newest = d.newestAt();
  d.play();
  await vi.advanceTimersByTimeAsync(5000);
  expect(d.held()).toBe(0);
  expect(d.pendingMs()).toBe(0);
  expect(d.newestAt()).toBe(newest);
  d.close();
});

async function flushOnce() {
  await vi.advanceTimersByTimeAsync(0);
}
