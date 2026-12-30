// Fakes for the panels' tests: a camera, a recorder and a hand tracker that run in jsdom, under the test's control.
import { vi } from "vitest";
import type { LiveText } from "../live/events";
import type { LiveEnd, LiveMiss, LivePhase, LiveResult, LiveSession } from "../live/liveSession";
import type { HandTracker } from "../recorder/handTracker";
import { MAX_TAKE_MS } from "../recorder/takeRecorder";
import type { TakeRecorder, TakeRecorderOptions, TakeResult } from "../recorder/takeRecorder";
import type { SessionDevices } from "../session/useSession";
import type { Shaped, Take, Translation } from "../types";

export interface FakeTrack {
  kind: "video";
  readyState: "live" | "ended";
  stop: ReturnType<typeof vi.fn>;
}

export function fakeStream(): MediaStream & { track: FakeTrack } {
  const track: FakeTrack = { kind: "video", readyState: "live", stop: vi.fn(() => { track.readyState = "ended"; }) };
  return { track, getTracks: () => [track], getVideoTracks: () => [track], getAudioTracks: () => [] } as unknown as MediaStream & { track: FakeTrack };
}

let n = 0;
export const fakeTake = (id = `take-${++n}`): Take => ({ id, blob: new Blob(["x"], { type: "video/mp4" }), mimeType: "video/mp4", durationMs: 7000 });

export interface FakeRecorder extends TakeRecorder {
  opts: TakeRecorderOptions;
  /** What stop() gives unless the test set `control.result`. */
  take: Take;
  /** The fake clock when it was made. */
  madeAt: number;
  started: boolean;
  cancelled: boolean;
  stopped: boolean;
  /** How often liftCap() was called. */
  lifted: number;
  /**
   * Each capAt(ms), in order. As the real recorder, a cap lower than the one it has ends the take at that many
   * milliseconds from start() (on the fake timers' clock), or at once if that has passed; liftCap() undoes it.
   */
  capped: number[];
}

/**
 * Devices the test drives. `streams` holds every camera opened; `recorders` every recorder made. `result` is what the
 * next stop() gives (the recorder's own take by default); `hands` is what the tracker sees; `cannotMake` lists the
 * recorders (by their order) that throw when made.
 */
export function fakeDevices(over: { camera?: () => Promise<MediaStream>; tracker?: boolean | "fails" } = {}) {
  const streams: (MediaStream & { track: FakeTrack })[] = [];
  const recorders: FakeRecorder[] = [];
  const control = {
    result: null as TakeResult | null,
    hands: [] as { wristY: number }[],
    makeTracker: vi.fn<() => Promise<HandTracker>>(),
    closeTracker: vi.fn(),
    cannotMake: [] as number[],
    made: 0,
  };
  const tracker: HandTracker = {
    delegate: "CPU",
    detect: (_video, tMs) => ({ tMs, hands: control.hands }),
    close: control.closeTracker,
  };
  control.makeTracker.mockImplementation(() => (over.tracker === "fails" ? Promise.reject(new Error("no model")) : Promise.resolve(tracker)));
  const devices: Partial<SessionDevices> = {
    openCamera:
      over.camera ??
      (async () => {
        const s = fakeStream();
        streams.push(s);
        return s;
      }),
    createRecorder: (_stream, opts) => {
      if (control.cannotMake.includes(control.made++)) throw new Error("no recorder");
      const r: FakeRecorder = {
        opts,
        take: fakeTake(),
        madeAt: Date.now(),
        started: false,
        cancelled: false,
        stopped: false,
        lifted: 0,
        capped: [],
        start() {
          r.started = true;
          startedAt = Date.now();
        },
        stop: async () => {
          r.stopped = true;
          return control.result ?? { status: "take", take: r.take, endedBy: "stopped" };
        },
        cancel() { r.cancelled = true; },
        elapsedMs: () => 0,
        liftCap() {
          r.lifted++;
          clearTimeout(capTimer);
          maxMs = opts.maxMs ?? MAX_TAKE_MS;
        },
        capAt(ms) {
          r.capped.push(ms);
          if (ms >= maxMs || r.stopped || r.cancelled) return;
          maxMs = ms;
          clearTimeout(capTimer);
          capTimer = setTimeout(() => { if (!r.stopped && !r.cancelled) r.opts.onMaxReached?.(); }, Math.max(0, ms - (Date.now() - startedAt)));
        },
      };
      let startedAt = Date.now();
      let maxMs = opts.maxMs ?? MAX_TAKE_MS;
      let capTimer: ReturnType<typeof setTimeout> | undefined;
      recorders.push(r);
      return r;
    },
    handTracker: over.tracker === false || over.tracker === undefined ? null : control.makeTracker,
    now: () => Date.now(),
  };
  return { devices, streams, recorders, control, tracker };
}

export const translationOf = (text: string, confidence: number | null = 0.9): Translation => ({
  takeId: "replaced-by-replay",
  phrases: [{ id: "seg-1", text, startMs: 0, endMs: 3000 }],
  raw: text,
  confidence,
});

export const shapedOf = (english: string, over: Partial<Shaped> = {}): Shaped => ({
  english,
  doubtful: [],
  markersLost: false,
  keptAsTranslated: false,
  ...over,
});

/** jsdom has no object URLs for a Blob, and plays no video. */
export function stubMedia() {
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:clip");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
}

/** A live session the test drives: what it was told, and what its stop() gives when the test says. */
export interface FakeLive extends LiveSession {
  /** The id it was made with, and each take started on it. */
  madeWith: string;
  started: string[];
  cameras: (MediaStream | null)[];
  rose: number[];
  startedFrom: number[];
  /** How many times it was told the tracker is looking with the hands down. */
  trackingTold: number;
  stops: number;
  closed: boolean;
  /** Tells the panel new text, as the engine does while a take is open. */
  text(settled: string, forming?: string): void;
  /** Ends the open stop() with this result; null with `why` for no live result. */
  finish(result: LiveResult | null, why?: LiveMiss): void;
  /** The session fails, as the engine's own failures do. */
  fail(why: LiveEnd): void;
  /** Our server's "started" answer reserved this many seconds for the open take, as the engine tells it. */
  reserve(seconds: number): void;
}

/** A live result, as the engine gives it, with made-up English. */
export const liveResult = (raw: string, over: Partial<LiveResult> = {}): LiveResult => ({
  phrases: [{ id: "live-1", text: raw, startMs: 400, endMs: 2400 }],
  raw,
  confidence: 0.9,
  inputSeconds: 3,
  drafts: [],
  fromMs: 0,
  ...over,
});

/**
 * Live sessions for the panels' tests: `createLive` makes one, `sessions` holds every one made. A session is not
 * admitted or connected; it holds what it was told, and its stop() waits for the test's finish().
 */
export function fakeLive() {
  const sessions: FakeLive[] = [];
  const createLive = vi.fn((o: { takeId: string }) => {
    let phase: LivePhase = "connecting";
    let why: LiveEnd | null = null;
    let missed: LiveMiss | null = null;
    let open: string | null = null;
    /** Whether the open take was told its start (a rise, or where it starts when no rise is known): as the engine, a take with none is no_rise. */
    let riseTold = false;
    let stopping: { resolve(r: LiveResult | null): void; promise: Promise<LiveResult | null> } | null = null;
    const texts = new Set<(t: LiveText) => void>();
    const phases = new Set<(p: LivePhase) => void>();
    const reserved = new Set<(seconds: number) => void>();
    const tell = (p: LivePhase) => {
      phase = p;
      for (const cb of phases) cb(p);
    };
    const end = (w: LiveEnd, failed: boolean) => {
      if (why) return;
      why = w;
      tell(failed ? "failed" : "ended");
      stopping?.resolve(null);
    };
    const s: FakeLive = {
      madeWith: o.takeId,
      started: [],
      cameras: [],
      rose: [],
      startedFrom: [],
      trackingTold: 0,
      stops: 0,
      closed: false,
      phase: () => phase,
      why: () => why,
      useCamera: (stream) => void s.cameras.push(stream),
      start(takeId) {
        if (why || open) return false;
        open = takeId;
        riseTold = false;
        s.started.push(takeId);
        tell("signing");
        for (const cb of texts) cb({ settled: "", forming: "" });
        return true;
      },
      handsRose: (at) => {
        riseTold = true;
        s.rose.push(at);
      },
      startFrom: (from) => {
        riseTold = true;
        s.startedFrom.push(from);
      },
      tracking: () => void s.trackingTold++,
      stop() {
        s.stops++;
        if (!open || why) {
          if (why) missed = why;
          return Promise.resolve(null);
        }
        if (!riseTold) {
          // Nothing was started, so there is nothing to wait for; the answer still comes a moment later, after the
          // page has drawn, so a panel that waits for it would show.
          open = null;
          return new Promise<void>((r) => setTimeout(r, 0)).then(() => {
            missed = "no_rise";
            tell("ready");
            return null;
          });
        }
        if (!stopping) {
          let resolve!: (r: LiveResult | null) => void;
          const promise = new Promise<LiveResult | null>((r) => { resolve = r; });
          stopping = { resolve, promise };
          tell("finishing");
        }
        return stopping.promise;
      },
      takeWhy: () => missed,
      close() {
        s.closed = true;
        end("closed", false);
      },
      canTake: () => !why && !open,
      onText(cb) {
        texts.add(cb);
        return () => texts.delete(cb);
      },
      onPhase(cb) {
        phases.add(cb);
        return () => phases.delete(cb);
      },
      onReserved(cb) {
        reserved.add(cb);
        return () => reserved.delete(cb);
      },
      reserve(seconds) {
        if (open && !why) for (const cb of reserved) cb(seconds);
      },
      text(settled, forming = "") {
        if (open) for (const cb of texts) cb({ settled, forming });
      },
      finish(result, w) {
        const done = stopping;
        stopping = null;
        open = null;
        missed = result ? null : (w ?? "no_final");
        if (!result && w && w !== "no_rise") end(w, true);
        else if (!why) tell("ready");
        done?.resolve(result);
      },
      fail: (w) => end(w, true),
    };
    sessions.push(s);
    return s;
  });
  return { createLive, sessions };
}
