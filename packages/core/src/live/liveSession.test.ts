import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Mock } from "vitest";
import { createHostedBackend } from "../backend/hosted";
import { BackendError } from "../errors";
import type { Backend, LiveCallAnswer, LiveCallRequest, LiveGrant } from "../types";
import { DELAY } from "./delayLine";
import type { CameraFrames } from "./delayLine";
import { createLiveSession, LIVE, START_FROM_MAX_MS, STOP_WORST_MS } from "./liveSession";
import type { LiveDeps, LiveSession } from "./liveSession";

// A fake peer connection, data channel, camera and backend. Times are performance.now()'s, faked. Every event Sign-Speak
// sends here is made up, of the shape its guide gives.

class FakeChannel extends EventTarget {
  readyState: RTCDataChannelState = "connecting";
  sent: Record<string, unknown>[] = [];
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onopen: (() => void) | null = null;
  constructor(public label: string) {
    super();
  }
  send(text: string) {
    if (this.readyState !== "open") throw new Error("not open");
    this.sent.push(JSON.parse(text) as Record<string, unknown>);
  }
  close() {
    this.readyState = "closed";
  }
  open() {
    this.readyState = "open";
    this.onopen?.();
  }
  /** Sign-Speak sends an event. */
  emit(event: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify({ event_id: "evt_x", ...event }) });
  }
  types() {
    return this.sent.map((e) => e.type);
  }
}

interface FakeSender {
  track: unknown;
  params: { degradationPreference?: string; encodings: unknown[] };
  replaceTrack: (t: unknown) => Promise<void>;
  getParameters: () => FakeSender["params"];
  setParameters: (p: FakeSender["params"]) => Promise<void>;
}

class FakePeer {
  calls: string[] = [];
  transceivers: { kind: string; mid: string; sender: FakeSender; receiver: { track: { kind: string } } }[] = [];
  channel: FakeChannel | null = null;
  localDescription: { type: string; sdp: string } | null = null;
  remote: { type: string; sdp: string } | null = null;
  connectionState: RTCPeerConnectionState = "new";
  onicecandidate: ((e: { candidate: { candidate: string; sdpMid: string } | null }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  closed = false;
  constructor(public config: RTCConfiguration) {}
  addTransceiver(kind: string, init?: unknown) {
    this.calls.push(`addTransceiver ${kind}${init ? " with init" : ""}`);
    const t = {
      kind,
      mid: String(this.transceivers.length),
      sender: {
        track: null as unknown,
        params: { encodings: [{}] } as FakeSender["params"],
        replaceTrack: async (track: unknown) => { t.sender.track = track; },
        getParameters: () => ({ ...t.sender.params }),
        setParameters: async (p: FakeSender["params"]) => {
          if (!this.remote) throw new Error("InvalidStateError");
          t.sender.params = p;
        },
      },
      receiver: { track: { kind } },
    };
    this.transceivers.push(t);
    return t;
  }
  addTrack() {
    throw new Error("addTrack is never used");
  }
  getTransceivers() {
    return this.transceivers;
  }
  createDataChannel(label: string) {
    this.calls.push(`createDataChannel ${label}`);
    this.channel = new FakeChannel(label);
    return this.channel;
  }
  async createOffer() {
    return { type: "offer", sdp: `v=0\r\n${this.transceivers.map((t) => `m=${t.kind} 9 UDP/TLS/RTP/SAVPF 96\r\n`).join("")}${this.channel ? "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n" : ""}` };
  }
  async setLocalDescription(d: { type: string; sdp: string }) {
    this.localDescription = d;
  }
  async setRemoteDescription(d: { type: string; sdp: string }) {
    this.remote = d;
  }
  close() {
    this.closed = true;
    this.channel?.close();
  }
  /** The connection comes up: the channel opens. */
  connect() {
    this.connectionState = "connected";
    this.onconnectionstatechange?.();
    this.channel!.open();
  }
  drop() {
    this.connectionState = "failed";
    this.onconnectionstatechange?.();
  }
}

class FakeTrack extends EventTarget {
  kind = "video";
  readyState: MediaStreamTrackState = "live";
  muted = false;
  end() {
    this.readyState = "ended";
    this.dispatchEvent(new Event("ended"));
  }
  mute() {
    this.muted = true;
    this.dispatchEvent(new Event("mute"));
  }
}
const cameraOf = (track = new FakeTrack()) => ({ track, stream: { getVideoTracks: () => [track] } as unknown as MediaStream });

class FakeDoc extends EventTarget {
  hidden = false;
  hide() {
    this.hidden = true;
    this.dispatchEvent(new Event("visibilitychange"));
  }
}

const LIVE_ID = "4a0e7c1b-2d3f-4e5a-8b6c-7d8e9f0a1b2c";
const TAKE = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const TAKE_2 = "7a1d2e3f-4b5c-4d6e-8f70-8192a3b4c5d6";
const GRANT: LiveGrant = { liveId: LIVE_ID, iceServers: [{ urls: ["stun:stun.example.test:3478"] }], callsUrl: `/api/live/${LIVE_ID}/call` };

let peer: FakePeer;
let doc: FakeDoc;
let win: EventTarget;
let shownFrames: { frame: number; sentBefore: number }[];
/** Every frame put on the track: a held picture, or the last one again. */
let trackFrames: { frame: number; again: boolean; sentBefore: number }[];
let frames: CameraFrames & { closed: boolean; grabbed(): number };
type Live = Pick<Backend, "openLive" | "markLive" | "liveCall">;
let backend: { openLive: Mock<Live["openLive"]>; markLive: Mock<Live["markLive"]>; liveCall: Mock<Live["liveCall"]> };
/** Each request to the backend in order, as one line. */
let log: string[];
let session: LiveSession;

function makeFrames() {
  let n = 0;
  const f = {
    closed: false,
    grabbed: () => n,
    io: {
      grab: () => Promise.resolve(++n as unknown as Blob),
      show: async (frame: Promise<Blob | null>) => {
        const f = { frame: (await frame) as unknown as number, sentBefore: peer.channel?.sent.length ?? 0 };
        shownFrames.push(f);
        trackFrames.push({ ...f, again: false });
      },
      again: () => {
        const last = trackFrames.at(-1);
        if (last) trackFrames.push({ frame: last.frame, again: true, sentBefore: peer.channel?.sent.length ?? 0 });
      },
    },
    encoder: () => "canvas" as const,
    track: { kind: "video", id: "delayed" } as unknown as MediaStreamTrack,
    useCamera: vi.fn(),
    close: () => { f.closed = true; },
  };
  return f;
}

beforeEach(() => {
  vi.useFakeTimers();
  log = [];
  shownFrames = [];
  trackFrames = [];
  doc = new FakeDoc();
  win = new EventTarget();
  frames = makeFrames();
  backend = {
    openLive: vi.fn<Live["openLive"]>(async () => { log.push("openLive"); return GRANT; }),
    markLive: vi.fn<Live["markLive"]>(async ({ at }) => { log.push(`markLive ${at}`); return { ok: true }; }),
    liveCall: vi.fn<Live["liveCall"]>(async (_grant: LiveGrant, request: LiveCallRequest) => {
      log.push(`liveCall ${Object.keys(request)[0]}`);
      return "offer" in request ? { ok: true, answer: "v=0\r\nanswer\r\n" } : { ok: true };
    }),
  };
});
afterEach(() => {
  session?.close();
  vi.useRealTimers();
});

function open(over: Partial<LiveDeps> = {}): LiveSession {
  session = createLiveSession({
    backend,
    takeId: TAKE,
    now: () => performance.now(),
    peer: (config) => {
      peer = new FakePeer(config);
      return peer as unknown as RTCPeerConnection;
    },
    frames: () => frames,
    doc: doc as unknown as Document,
    win: win as unknown as Window,
    uuid: () => `id_${Math.random().toString(36).slice(2)}`,
    ...over,
  });
  return session;
}

const sent = () => peer.channel!.types();
const flush = () => vi.advanceTimersByTimeAsync(0);
const admit = () => peer.channel!.emit({ type: "session.admitted", session: { id: "call_x" } });
const delta = (text: string, end: number, item = "item_a") => peer.channel!.emit({ type: "slr.transcript.delta", item_id: item, text, segments: [{ id: "seg_d", start: 0, end, text }] });
const done = (text: string, item = "item_a", confidence = 0.74) =>
  peer.channel!.emit({ type: "slr.transcript.done", item_id: item, text, confidence, segments: [{ id: "seg_1", start: 1.25, end: 2.5, text }] });

/** Opened, connected and admitted, with a camera and a take started. */
async function ready(over: Partial<LiveDeps> = {}) {
  const s = open(over);
  const camera = cameraOf();
  s.useCamera(camera.stream);
  s.start(TAKE);
  await flush();
  peer.connect();
  admit();
  // The camera runs a while before the hands rise.
  await vi.advanceTimersByTimeAsync(2000);
  return { s, camera };
}

/** Waits until slr.stop has been sent: the delay line has played out what it held. */
async function untilStopSent() {
  for (let i = 0; i < 1000 && sent().at(-1) !== "slr.stop"; i++) await vi.advanceTimersByTimeAsync(10);
  expect(sent().at(-1)).toBe("slr.stop");
}

/** Signs for `ms` from a rise now, and gives the slr.start time. */
async function sign(s: LiveSession, ms = 2000) {
  s.handsRose(performance.now() - 200);
  await flush();
  await vi.advanceTimersByTimeAsync(ms);
}

describe("opening", () => {
  test("the session opens before the camera is ready: the video section has no track until the camera comes", async () => {
    const s = open();
    await flush();
    expect(log).toEqual(["openLive", "liveCall offer"]);
    expect(peer.transceivers[1]!.sender.track).toBeNull();
    const camera = cameraOf();
    s.useCamera(camera.stream);
    await flush();
    expect(peer.transceivers[1]!.sender.track).toBe(frames.track);
    expect(frames.useCamera).toHaveBeenCalledWith(camera.stream);
  });

  test("the offer has an audio section before the video and no audio track", async () => {
    open();
    await flush();
    expect(peer.calls).toEqual(["addTransceiver audio", "addTransceiver video", "createDataChannel sign-speak-events"]);
    expect(peer.transceivers[0]!.sender.track).toBeNull();
    const sdp = (backend.liveCall.mock.calls[0]![1] as { offer: string }).offer;
    expect(sdp.split("\r\n").filter((l) => l.startsWith("m=")).map((l) => l.split(" ")[0])).toEqual(["m=audio", "m=video", "m=application"]);
    expect(peer.config).toMatchObject({ iceServers: GRANT.iceServers, bundlePolicy: "max-bundle" });
    expect(peer.remote).toEqual({ type: "answer", sdp: "v=0\r\nanswer\r\n" });
  });

  test("the offer, the candidates and the hang-up go only through the backend, the candidates after the answer", async () => {
    const s = open();
    await flush();
    peer.onicecandidate!({ candidate: { candidate: "candidate:1 1 udp 2113937151 192.0.2.1 50000 typ host", sdpMid: "0" } });
    // Firefox marks the end of a section's candidates with an empty one, then gives null: one end is sent.
    peer.onicecandidate!({ candidate: { candidate: "", sdpMid: "0" } });
    peer.onicecandidate!({ candidate: null });
    await flush();
    // One request at a time: the first candidate went at once, the end of them in the next.
    const fragments = backend.liveCall.mock.calls.slice(1).map((c) => (c[1] as { candidates: string }).candidates);
    expect(fragments).toEqual([
      "m=audio 9 UDP/TLS/RTP/SAVPF 0\r\na=mid:0\r\na=candidate:1 1 udp 2113937151 192.0.2.1 50000 typ host\r\n",
      "m=audio 9 UDP/TLS/RTP/SAVPF 0\r\na=mid:0\r\na=end-of-candidates\r\n",
    ]);
    s.close();
    expect(log).toEqual(["openLive", "liveCall offer", "liveCall candidates", "liveCall candidates", "liveCall hangUp"]);
  });

  test("candidates found before the answer wait for it; many are sent in batches", async () => {
    let answer!: (v: LiveCallAnswer) => void;
    backend.liveCall.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    open();
    await flush();
    for (let i = 0; i < 100; i++) peer.onicecandidate!({ candidate: { candidate: `candidate:${i} 1 udp 1 192.0.2.1 ${50000 + i} typ host`, sdpMid: "0" } });
    await flush();
    expect(backend.liveCall).toHaveBeenCalledTimes(1);
    answer({ ok: true, answer: "v=0\r\n" });
    await flush();
    const batches = backend.liveCall.mock.calls.slice(1).map((c) => (c[1] as { candidates: string }).candidates);
    expect(batches.length).toBeGreaterThan(1);
    for (const b of batches) {
      expect(b.split("\r\n").filter(Boolean).length).toBeLessThanOrEqual(64);
      expect(b.length).toBeLessThanOrEqual(8 * 1024);
    }
    expect(batches.join("").match(/a=candidate:/g)).toHaveLength(100);
  });

  test("a call that is gone when its candidates are sent has failed", async () => {
    const s = open();
    await flush();
    backend.liveCall.mockResolvedValueOnce({ ok: false, why: "gone" });
    peer.onicecandidate!({ candidate: { candidate: "candidate:1 1 udp 1 192.0.2.1 5 typ host", sdpMid: "0" } });
    await flush();
    expect([s.phase(), s.why()]).toEqual(["failed", "connection"]);
  });

  test("no live session, a refused one, or an offer not taken: failed with its reason, never thrown", async () => {
    backend.openLive.mockResolvedValueOnce(null);
    let s = open();
    await flush();
    expect([s.phase(), s.why()]).toEqual(["failed", "unavailable"]);
    backend.openLive.mockRejectedValueOnce(new BackendError("allowance_spent", "x"));
    s = open();
    await flush();
    expect(s.why()).toBe("allowance_spent");
    backend.openLive.mockRejectedValueOnce(new BackendError("invitation_needed", "x"));
    s = open();
    await flush();
    expect(s.why()).toBe("invitation_needed");
    backend.liveCall.mockResolvedValueOnce({ ok: false, why: "failed" });
    s = open();
    await flush();
    expect([s.phase(), s.why()]).toEqual(["failed", "refused"]);
    expect(peer.closed).toBe(true);
    expect(await s.stop()).toBeNull();
  });

  test("phases: connecting, ready on admission, signing with a take, finishing, then ready again", async () => {
    const phases: string[] = [];
    const s = open();
    s.onPhase((p) => phases.push(p));
    expect(s.phase()).toBe("connecting");
    await flush();
    peer.connect();
    peer.channel!.emit({ type: "session.waiting", queue_position: 1 });
    admit();
    expect(s.phase()).toBe("ready");
    s.useCamera(cameraOf().stream);
    s.start(TAKE);
    expect(s.phase()).toBe("signing");
    await sign(s);
    const stopped = s.stop();
    expect(s.phase()).toBe("finishing");
    expect(phases.at(-1)).toBe("finishing");
    await vi.advanceTimersByTimeAsync(3000);
    done("Yes.");
    await stopped;
    expect(s.phase()).toBe("ready");
    expect(phases).toEqual(["ready", "signing", "finishing", "ready"]);
  });
});

describe("a take", () => {
  test("slr.start is never sent before session.admitted", async () => {
    const s = open();
    s.useCamera(cameraOf().stream);
    s.start(TAKE);
    await flush();
    peer.connect();
    s.handsRose(performance.now());
    await vi.advanceTimersByTimeAsync(3000);
    expect(sent()).toEqual([]);
    expect(backend.markLive).not.toHaveBeenCalled();
    admit();
    await flush();
    expect(sent()).toEqual(["slr.start"]);
  });

  test("slr.start waits for the hands to rise, and for started to be ok", async () => {
    const { s } = await ready();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual([]);
    let ok!: (v: { ok: boolean }) => void;
    backend.markLive.mockImplementationOnce(() => new Promise((r) => { ok = r; }));
    s.handsRose(performance.now() - 200);
    await flush();
    expect(backend.markLive).toHaveBeenCalledWith({ liveId: LIVE_ID, takeId: TAKE, at: "started" });
    expect(sent()).toEqual([]);
    ok({ ok: true });
    await flush();
    expect(sent()).toEqual(["slr.start"]);
    expect(peer.channel!.sent[0]!.event_id).toEqual(expect.any(String));
  });

  test("started not ok: no slr.start, the take is not live, and finished is never sent", async () => {
    const { s } = await ready();
    backend.markLive.mockResolvedValueOnce({ ok: false });
    await sign(s);
    expect(sent()).toEqual([]);
    expect(await s.stop()).toBeNull();
    expect(s.why()).toBe("not_started");
    expect(backend.markLive.mock.calls.map((c) => (c[0] as { at: string }).at)).toEqual(["started"]);
    expect(log.at(-1)).toBe("liveCall hangUp");
  });

  test("started with no answer in time: not live", async () => {
    const { s } = await ready();
    backend.markLive.mockImplementationOnce(() => new Promise(() => {}));
    await sign(s, LIVE.startedMs + 100);
    expect(sent()).toEqual([]);
    expect(s.why()).toBe("not_started");
  });

  test("only the final is ever handed on for typing, never a draft", async () => {
    const { s } = await ready();
    const shown: string[] = [];
    s.onText((t) => shown.push(`${t.settled}|${t.forming}`));
    await sign(s, 3000);
    delta("we can", 1.6);
    delta("we can meet Friday", 2.4);
    const stopped = s.stop();
    await vi.advanceTimersByTimeAsync(3000);
    expect(sent().at(-1)).toBe("slr.stop");
    done("We can meet on Friday.");
    const result = await stopped;
    expect(shown).toContain("we can|meet Friday");
    expect(result!.raw).toBe("We can meet on Friday.");
    expect(result!.confidence).toBe(0.74);
    expect(result!.drafts).toEqual(["we can", "we can meet Friday"]);
  });

  test("text for time before the hands rise is never shown", async () => {
    const { s } = await ready();
    const shown: string[] = [];
    s.onText((t) => shown.push(`${t.settled}|${t.forming}`.trim()));
    await sign(s, 3000);
    // The first half second sent is from before the rise: 15 frames, 0.5 of Sign-Speak's seconds, though they were
    // played at catchUp speed. A draft is shown only once it reaches the frame that shows the camera half a second
    // past the rise, about a second in.
    delta("I don't know", 0.7);
    delta("I don't know what", 0.93);
    delta("Hello", 1.5);
    expect(shown.filter((t) => t !== "|")).toEqual(["|Hello"]);
  });

  test("the result is a recognition like a recording's: phrases in milliseconds of camera time from the first frame sent", async () => {
    const { s } = await ready();
    await sign(s, 4000);
    const stopped = s.stop();
    await untilStopSent();
    done("Hi there.");
    const result = (await stopped)!;
    // Sign-Speak's seconds are frame numbers over 30, and 30 frames went on the track for each second of the camera,
    // also while catching up: 1.25 s and 2.5 s into what was sent are 1.25 s and 2.5 s of the camera, within half a
    // frame.
    expect(Math.abs(result.phrases[0]!.startMs - 1250)).toBeLessThanOrEqual(17);
    expect(Math.abs(result.phrases[0]!.endMs - 2500)).toBeLessThanOrEqual(17);
    expect(result).toMatchObject({ raw: "Hi there.", confidence: 0.74 });
    expect(result.fromMs).toBeGreaterThan(0);
  });

  test("Sign-Speak's clock is the frames sent: 30 for each second of the camera, inputSeconds is their count over 30, and phrase times map through them", async () => {
    const { s } = await ready();
    await sign(s, 3000);
    const stopped = s.stop();
    await untilStopSent();
    // Every frame between slr.start and slr.stop; each held picture is drawn twice.
    const frames = trackFrames.filter((f) => f.sentBefore === 1);
    expect(frames).toHaveLength(trackFrames.length);
    expect(frames.filter((f) => f.again).length).toBeGreaterThanOrEqual(shownFrames.length - 3);
    // The camera's time sent: from the first picture to the last, plus the last one's own frame.
    const grabs = shownFrames.length;
    const cameraSeconds = (grabs * 1000) / DELAY.fps / 1000;
    expect(Math.abs(frames.length / DELAY.trackFps - cameraSeconds)).toBeLessThanOrEqual(2 / DELAY.trackFps);
    // A phrase that ends at the last frame sent ends at the camera time of the last picture sent.
    peer.channel!.emit({
      type: "slr.transcript.done", item_id: "item_a", text: "To the end.", confidence: 0.7,
      segments: [{ id: "seg_1", start: 0, end: (frames.length - 1) / DELAY.trackFps, text: "To the end." }],
    });
    const result = (await stopped)!;
    expect(result.inputSeconds).toBeCloseTo(frames.length / DELAY.trackFps, 6);
    expect(Math.abs(result.phrases[0]!.endMs - ((grabs - 1) * 1000) / DELAY.fps)).toBeLessThanOrEqual(1000 / DELAY.trackFps / 2 + 1);
  });

  test("started reserves 5 seconds and the signing runs to 9: the owner is told the 5, and what is sent stops at 5 seconds of Sign-Speak's clock", async () => {
    const { s } = await ready();
    const told: number[] = [];
    s.onReserved((seconds) => told.push(seconds));
    backend.markLive.mockImplementationOnce(async ({ at }) => { log.push(`markLive ${at}`); return { ok: true, reservedSeconds: 5 }; });
    await sign(s, 9000);
    expect(told).toEqual([5]);
    const stopped = s.stop();
    await untilStopSent();
    const between = trackFrames.filter((f) => f.sentBefore === 1);
    expect(between).toHaveLength(trackFrames.length);
    expect(trackFrames).toHaveLength(5 * DELAY.trackFps);
    done("Up to the reservation.");
    const result = (await stopped)!;
    expect(result.inputSeconds).toBe(5);
    expect(backend.markLive).toHaveBeenLastCalledWith({ liveId: LIVE_ID, takeId: TAKE, at: "finished", inputSeconds: 5 });
  });

  test("the browser's path: our server answers started with 4 reserved seconds over fetch, through the hosted backend; the take sends 4 seconds", async () => {
    const answers: unknown[] = [{ ok: true, remainingSeconds: 0, reservedSeconds: 4 }, { ok: true, remainingSeconds: 0 }];
    const posted: unknown[] = [];
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      posted.push(JSON.parse(String(init?.body)));
      return Response.json(answers.shift());
    }) as unknown as typeof globalThis.fetch;
    backend.markLive.mockImplementation(createHostedBackend({ baseUrl: "", fetch }).markLive);
    const { s } = await ready();
    const told: number[] = [];
    s.onReserved((seconds) => told.push(seconds));
    await sign(s, 9000);
    expect(told).toEqual([4]);
    const stopped = s.stop();
    await untilStopSent();
    expect(trackFrames).toHaveLength(4 * DELAY.trackFps);
    done("Four seconds.");
    expect((await stopped)!.inputSeconds).toBe(4);
    await flush();
    expect(posted).toEqual([{ liveId: LIVE_ID, takeId: TAKE, at: "started" }, { liveId: LIVE_ID, takeId: TAKE, at: "finished", inputSeconds: 4 }]);
  });

  test("started with no number (an older server): nothing is told, and the take runs as long as it is signed", async () => {
    const { s } = await ready();
    const told: number[] = [];
    s.onReserved((seconds) => told.push(seconds));
    await sign(s, 9000);
    const stopped = s.stop();
    await untilStopSent();
    expect(told).toEqual([]);
    expect(trackFrames.length).toBeGreaterThan(9 * DELAY.trackFps);
    done("All of it.");
    expect((await stopped)!.inputSeconds).toBeGreaterThan(9);
  });

  test("the video keeps its frame rate: once answered, the sender prefers frame rate to resolution", async () => {
    open();
    await flush();
    expect(peer.remote).not.toBeNull();
    expect(peer.transceivers[1]!.sender.params.degradationPreference).toBe("maintain-framerate");
    // The audio section, which never has a track, is left as it is.
    expect(peer.transceivers[0]!.sender.params.degradationPreference).toBeUndefined();
  });

  test("stop() sends what the delay line still holds before slr.stop, so the last sign is whole", async () => {
    const { s } = await ready();
    await sign(s, 1000);
    const last = frames.grabbed();
    const stopped = s.stop();
    await flush();
    expect(sent()).toEqual(["slr.start"]);
    await untilStopSent();
    // Every frame up to the stop was shown, in order, before slr.stop, and nothing after the stop.
    const shown = shownFrames.map((f) => f.frame);
    expect(shown).toEqual(Array.from({ length: shown.length }, (_, i) => shown[0]! + i));
    expect(shown.at(-1)).toBe(last);
    expect(shownFrames.every((f) => f.sentBefore === 1)).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(shownFrames.at(-1)!.frame).toBe(last);
    done("Yes.");
    await stopped;
  });

  test("finished is sent after the final is in hand, never at slr.stop", async () => {
    const { s } = await ready();
    await sign(s);
    const stopped = s.stop();
    await vi.advanceTimersByTimeAsync(3000);
    expect(sent().at(-1)).toBe("slr.stop");
    expect(log.filter((l) => l === "markLive finished")).toEqual([]);
    done("Yes.");
    const result = await stopped;
    expect(log.filter((l) => l.startsWith("markLive"))).toEqual(["markLive started", "markLive finished"]);
    // With the camera's seconds sent, which Sign-Speak bills: the server settles to the larger of that and its clock.
    expect(result!.inputSeconds).toBeGreaterThan(0);
    expect(backend.markLive).toHaveBeenLastCalledWith({ liveId: LIVE_ID, takeId: TAKE, at: "finished", inputSeconds: result!.inputSeconds });
  });

  test("no final text within 4 seconds: stop() resolves null", async () => {
    const { s } = await ready();
    await sign(s);
    const stopped = s.stop();
    await untilStopSent();
    await vi.advanceTimersByTimeAsync(LIVE.finalMs - 50);
    delta("almost", 2);
    let result: unknown = "pending";
    void stopped.then((r) => { result = r; });
    await flush();
    expect(result).toBe("pending");
    await vi.advanceTimersByTimeAsync(100);
    expect(result).toBeNull();
    expect(s.why()).toBe("no_final");
    expect(log).not.toContain("markLive finished");
    expect(log.at(-1)).toBe("liveCall hangUp");
  });

  test("never admitted: stop() resolves null and nothing is billed", async () => {
    const s = open();
    s.useCamera(cameraOf().stream);
    s.start(TAKE);
    await flush();
    peer.connect();
    await vi.advanceTimersByTimeAsync(1000);
    s.handsRose(performance.now() - 200);
    const stopped = s.stop();
    await vi.advanceTimersByTimeAsync(LIVE.admitMs + 100);
    expect(await stopped).toBeNull();
    expect(s.why()).toBe("not_admitted");
    expect(backend.markLive).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
    expect(log.at(-1)).toBe("liveCall hangUp");
  });

  test("admitted 4.7 seconds after the rise, after a stop, the take is still live", async () => {
    const s = open();
    s.useCamera(cameraOf().stream);
    s.start(TAKE);
    await flush();
    peer.connect();
    s.handsRose(performance.now() - 200);
    await vi.advanceTimersByTimeAsync(1500);
    const stopped = s.stop();
    await vi.advanceTimersByTimeAsync(3000);
    admit();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual(["slr.start", "slr.stop"]);
    done("Yes.");
    expect((await stopped)!.raw).toBe("Yes.");
  });

  // A Firefox signer who starts at once, on a day the call's offer took 3 s to answer: admitted about 7 s after the
  // rise. The recording would take 20 s or more; live, a few.
  test("admitted 7.5 seconds after the rise (0.2 + 1.5 + 5.8), after a stop, the take is still live", async () => {
    const s = open();
    s.useCamera(cameraOf().stream);
    s.start(TAKE);
    await flush();
    peer.connect();
    s.handsRose(performance.now() - 200);
    await vi.advanceTimersByTimeAsync(1500);
    const stopped = s.stop();
    await vi.advanceTimersByTimeAsync(5800);
    expect(s.why()).toBeNull();
    admit();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual(["slr.start", "slr.stop"]);
    done("Yes.");
    expect((await stopped)!.raw).toBe("Yes.");
  });

  // A frame is still being encoded and sent for a while after it is drawn, and the events on the channel are not: a
  // blank frame drawn just before slr.start would reach Sign-Speak after it, counted in the take, and the last held
  // frames drawn just before slr.stop would come after it, left out.
  test("slr.start goes LIVE.quietMs after the last blank frame, even when \"started\" is answered at once; slr.stop LIVE.quietMs after the last frame", async () => {
    const drawn: { at: number; blank: boolean }[] = [];
    const io = frames.io;
    frames.io = {
      ...io,
      blank: () => void drawn.push({ at: performance.now(), blank: true }),
      show: async (frame: Promise<Blob | null>) => {
        await io.show(frame);
        drawn.push({ at: performance.now(), blank: false });
      },
      again: () => {
        io.again();
        drawn.push({ at: performance.now(), blank: false });
      },
    };
    const { s } = await ready();
    const at: Record<string, number> = {};
    const channel = peer.channel!;
    const send = channel.send.bind(channel);
    channel.send = (text: string) => {
      send(text);
      at[(JSON.parse(text) as { type: string }).type] = performance.now();
    };
    await sign(s, 1500);
    expect(sent()).toEqual(["slr.start"]);
    const blanks = drawn.filter((d) => d.blank);
    expect(blanks.length).toBeGreaterThan(0);
    expect(at["slr.start"]! - blanks.at(-1)!.at).toBeGreaterThanOrEqual(LIVE.quietMs);
    // Nothing on the track in that time, and no blank frame after it.
    expect(drawn.filter((d) => d.at > blanks.at(-1)!.at && d.at < at["slr.start"]!)).toEqual([]);
    expect(drawn.filter((d) => d.blank && d.at >= at["slr.start"]!)).toEqual([]);
    const stopped = s.stop();
    await untilStopSent();
    const last = drawn.filter((d) => d.at <= at["slr.stop"]!).at(-1)!;
    expect(last.blank).toBe(false);
    expect(at["slr.stop"]! - last.at).toBeGreaterThanOrEqual(LIVE.quietMs);
    expect(at["slr.stop"]! - last.at).toBeLessThanOrEqual(LIVE.quietMs + 1000 / DELAY.trackFps);
    done("Yes.");
    expect((await stopped)!.raw).toBe("Yes.");
  });

  // An admitted call is never left without video longer than quietMs: a slow "started" (a cold server, up to
  // startedMs) is waited out with the blank frames still going, and they stop only once it is answered.
  test("\"started\" answered in 2.5 s: the blank frames go on through it, and stop only LIVE.quietMs before slr.start", async () => {
    const blanks: number[] = [];
    frames.io = { ...frames.io, blank: () => void blanks.push(performance.now()) };
    backend.markLive.mockImplementationOnce(() => new Promise((r) => setTimeout(() => r({ ok: true }), 2500)));
    const { s } = await ready();
    let startAt = 0;
    const channel = peer.channel!;
    const send = channel.send.bind(channel);
    channel.send = (text: string) => {
      send(text);
      if ((JSON.parse(text) as { type: string }).type === "slr.start") startAt = performance.now();
    };
    const asked = performance.now();
    await sign(s, 3000);
    expect(sent()).toEqual(["slr.start"]);
    expect(startAt - asked).toBeGreaterThanOrEqual(2500);
    // While "started" was asked for: about 30 blank frames a second, with no gap longer than a frame.
    const during = blanks.filter((b) => b >= asked && b <= asked + 2500);
    expect(during.length).toBeGreaterThanOrEqual(2.5 * DELAY.trackFps - 2);
    for (let i = 1; i < during.length; i++) expect(during[i]! - during[i - 1]!).toBeLessThanOrEqual(1000 / DELAY.trackFps + 1);
    // Then still for quietMs, and no more than that and a frame.
    const last = blanks.filter((b) => b < startAt).at(-1)!;
    expect(startAt - last).toBeGreaterThanOrEqual(LIVE.quietMs);
    expect(startAt - last).toBeLessThanOrEqual(LIVE.quietMs + 1000 / DELAY.trackFps + 1);
    expect(blanks.filter((b) => b >= startAt)).toEqual([]);
    s.close();
  });

  test("no rise known, 3 s after the camera opened (the tracker was loading, and the hands were up at its first look): the take is sent from the camera's first frame", async () => {
    const s = open();
    const opened = performance.now();
    s.useCamera(cameraOf().stream);
    s.start(TAKE);
    await flush();
    peer.connect();
    admit();
    await vi.advanceTimersByTimeAsync(3000);
    s.startFrom(opened);
    // Told the tracker is looking only after the take has its start: too late to trim what the take holds.
    s.tracking();
    await vi.advanceTimersByTimeAsync(2000);
    const stopped = s.stop();
    await untilStopSent();
    done("Yes.");
    const result = (await stopped)!;
    expect(shownFrames[0]!.frame).toBe(1);
    expect(result.fromMs - opened).toBeLessThanOrEqual(1000 / DELAY.fps + 1);
    // Every second of the camera from its start went: 5 of them, 30 frames each.
    expect(result.inputSeconds).toBeGreaterThanOrEqual(5 - 2 / DELAY.fps);
  });

  test("no rise known, with the tracker's first look later than the line can hold: not live, rather than cut; nothing is sent", async () => {
    const s = open();
    const opened = performance.now();
    s.useCamera(cameraOf().stream);
    s.start(TAKE);
    await flush();
    peer.connect();
    admit();
    await vi.advanceTimersByTimeAsync(DELAY.maxHeldMs + 1000);
    s.startFrom(opened);
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.why()).toBe("behind");
    expect(await s.stop()).toBeNull();
    expect(sent()).not.toContain("slr.start");
  });

  test("once told the tracker is looking with the hands down, the line keeps only the moments before a rise", async () => {
    const s = open();
    const opened = performance.now();
    s.useCamera(cameraOf().stream);
    s.start(TAKE);
    await flush();
    peer.connect();
    admit();
    await vi.advanceTimersByTimeAsync(100);
    s.tracking();
    await vi.advanceTimersByTimeAsync(2900);
    s.startFrom(opened);
    await vi.advanceTimersByTimeAsync(1000);
    const stopped = s.stop();
    await untilStopSent();
    done("Yes.");
    const result = (await stopped)!;
    expect(result.fromMs - opened).toBeGreaterThanOrEqual(3000 - DELAY.watchMs - 1000 / DELAY.fps - 1);
  });

  test("no tracker: the take starts on admission, from where it was told to", async () => {
    const s = open();
    s.useCamera(cameraOf().stream);
    s.start(TAKE);
    await vi.advanceTimersByTimeAsync(1000);
    s.startFrom(performance.now() - 500);
    peer.connect();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent()).toEqual([]);
    admit();
    await flush();
    expect(sent()).toEqual(["slr.start"]);
    const stopped = s.stop();
    await vi.advanceTimersByTimeAsync(3000);
    done("Yes.");
    expect((await stopped)!.raw).toBe("Yes.");
  });

  test.each([
    ["the page is hidden", "hidden", () => doc.hide()],
    ["the camera ends", "camera", (c: ReturnType<typeof cameraOf>) => c.track.end()],
    ["the connection is lost", "connection", () => peer.drop()],
    ["Sign-Speak ends the session", "ended", () => peer.channel!.emit({ type: "session.ended", reason: "hung_up" })],
    ["a fatal error comes", "error", () => peer.channel!.emit({ type: "error", error: { code: "internal_error", fatal: true } })],
  ] as const)("%s during a take: no live result, stop() resolves null, and the reason is kept", async (_, why, act) => {
    const { s, camera } = await ready();
    await sign(s);
    act(camera);
    await flush();
    expect(s.why()).toBe(why);
    expect(s.phase()).toBe("failed");
    expect(await s.stop()).toBeNull();
    expect(log).not.toContain("markLive finished");
    expect(log.filter((l) => l === "liveCall hangUp")).toHaveLength(1);
    expect(frames.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("a camera muted for a second during a take ends it", async () => {
    const { s, camera } = await ready();
    await sign(s);
    camera.track.mute();
    await vi.advanceTimersByTimeAsync(900);
    expect(s.why()).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    expect(s.why()).toBe("camera");
  });

  // The line holds what a take still being signed may need before slr.start: from beforeRiseMs before the rise, the
  // wait for admission, the wait for "started", and quietMs with the track still before slr.start.
  test("still signing, admitted and started each just in time: held under the delay line's limit, and live", async () => {
    expect(DELAY.maxHeldMs).toBe(DELAY.beforeRiseMs + LIVE.admitMs + LIVE.startedMs + LIVE.quietMs);
    const s = open();
    s.useCamera(cameraOf().stream);
    s.start(TAKE);
    await flush();
    peer.connect();
    await vi.advanceTimersByTimeAsync(2000);
    s.handsRose(performance.now());
    await vi.advanceTimersByTimeAsync(LIVE.admitMs - 50);
    backend.markLive.mockImplementationOnce(() => new Promise((r) => setTimeout(() => r({ ok: true }), LIVE.startedMs - 50)));
    admit();
    await vi.advanceTimersByTimeAsync(LIVE.startedMs + 1000);
    expect(s.why()).toBeNull();
    expect(sent()).toEqual(["slr.start"]);
  });

  test("held past the delay line's limit: not live", async () => {
    // Not reached before slr.start at the default settings (above): a smaller limit is.
    const s = open({ delay: { maxHeldMs: 4000 } });
    s.useCamera(cameraOf().stream);
    s.start(TAKE);
    await flush();
    peer.connect();
    await vi.advanceTimersByTimeAsync(2000);
    s.handsRose(performance.now());
    // Held from beforeRiseMs before the rise: the limit is passed maxHeldMs after that.
    await vi.advanceTimersByTimeAsync(4000 - DELAY.beforeRiseMs - 200);
    expect(s.why()).toBeNull();
    await vi.advanceTimersByTimeAsync(400);
    expect(s.why()).toBe("behind");
    expect(sent()).toEqual([]);
  });

  test("errors that are not fatal change nothing", async () => {
    const { s } = await ready();
    await sign(s);
    peer.channel!.emit({ type: "error", error: { code: "invalid_event" } });
    expect(s.why()).toBeNull();
  });
});

describe("between takes", () => {
  test("a second take in the same session: its own started, after the first take's finished, and the text starts empty", async () => {
    const { s } = await ready();
    await sign(s);
    let first = s.stop();
    await vi.advanceTimersByTimeAsync(3000);
    let finishedOk!: (v: { ok: boolean }) => void;
    backend.markLive.mockImplementationOnce(() => new Promise((r) => { finishedOk = r; }));
    delta("one", 2);
    done("One.");
    expect((await first)!.raw).toBe("One.");
    const texts: string[] = [];
    s.onText((t) => texts.push(`${t.settled}|${t.forming}`));
    expect(s.start(TAKE_2)).toBe(true);
    expect(texts).toEqual(["|"]);
    await sign(s);
    // The second take's started waits for the first take's finished.
    expect(backend.markLive).toHaveBeenCalledTimes(2);
    finishedOk({ ok: true });
    await flush();
    expect(backend.markLive).toHaveBeenLastCalledWith({ liveId: LIVE_ID, takeId: TAKE_2, at: "started" });
    // A late event for the first take shows nothing.
    delta("one more", 3);
    expect(texts).toEqual(["|"]);
    first = s.stop();
    await vi.advanceTimersByTimeAsync(4000);
    done("Two.", "item_b");
    expect((await first)!.raw).toBe("Two.");
    expect(sent()).toEqual(["slr.start", "slr.stop", "slr.start", "slr.stop"]);
  });

  test("the session closes 60 seconds after the last take, and at once when the panel closes by cancel", async () => {
    const { s } = await ready();
    await sign(s);
    const stopped = s.stop();
    await vi.advanceTimersByTimeAsync(3000);
    done("Yes.");
    await stopped;
    await vi.advanceTimersByTimeAsync(LIVE.idleMs - 100);
    expect(s.phase()).toBe("ready");
    await vi.advanceTimersByTimeAsync(200);
    expect([s.phase(), s.why()]).toEqual(["ended", "idle"]);
    expect(log.at(-1)).toBe("liveCall hangUp");
    expect(vi.getTimerCount()).toBe(0);

    log.length = 0;
    const again = open();
    again.useCamera(cameraOf().stream);
    again.start(TAKE);
    await flush();
    again.close();
    expect([again.phase(), again.why()]).toEqual(["ended", "closed"]);
    expect(log.at(-1)).toBe("liveCall hangUp");
    expect(peer.closed).toBe(true);
    expect(frames.closed).toBe(true);
  });

  test("a call has 150 seconds from the mint: a next take only with 45 left, and it closes when they are up", async () => {
    const { s } = await ready();
    await sign(s);
    const stopped = s.stop();
    await vi.advanceTimersByTimeAsync(3000);
    done("Yes.");
    await stopped;
    // Mint at 0; now about 5 seconds in. Kept busy past the idle limit by takes stopped before a rise.
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(24_000);
      expect(s.canTake()).toBe(true);
      expect(s.start(TAKE_2)).toBe(true);
      expect(await s.stop()).toBeNull();
    }
    await vi.advanceTimersByTimeAsync(LIVE.callMs - LIVE.reuseMs - performance.now() + 1);
    expect(s.canTake()).toBe(false);
    expect(s.start(TAKE_2)).toBe(false);
    await vi.advanceTimersByTimeAsync(LIVE.reuseMs);
    expect([s.phase(), s.why()]).toEqual(["ended", "expired"]);
  });

  test("Sign-Speak ending the session between takes ends it, without failing a take", async () => {
    const { s } = await ready();
    await sign(s);
    const stopped = s.stop();
    await vi.advanceTimersByTimeAsync(3000);
    done("Yes.");
    await stopped;
    peer.channel!.emit({ type: "session.ended", reason: "hung_up" });
    expect([s.phase(), s.why()]).toEqual(["ended", "ended"]);
    expect(s.canTake()).toBe(false);
  });

  test("the hang-up goes out as the page unloads", async () => {
    const s = open();
    await flush();
    win.dispatchEvent(new Event("pagehide"));
    expect(log.at(-1)).toBe("liveCall hangUp");
    expect(s.phase()).toBe("ended");
  });
});

describe("one owner per call", () => {
  test("two quick taps: a second start while a take is open is refused, and a stop at once ends cleanly", async () => {
    const { s } = await ready();
    expect(s.start(TAKE_2)).toBe(false);
    expect(await s.stop()).toBeNull();
    expect(await s.stop()).toBeNull();
    expect(backend.markLive).not.toHaveBeenCalled();
    // Nothing was started, so the call serves the next take.
    expect(s.phase()).toBe("ready");
    expect(s.start(TAKE_2)).toBe(true);
  });

  test("cancel while connecting: the grant that comes after is hung up, and no offer is sent", async () => {
    let grant!: (g: LiveGrant) => void;
    backend.openLive.mockImplementationOnce(() => new Promise((r) => { grant = r; }));
    const s = open();
    s.close();
    grant(GRANT);
    await flush();
    expect(log).toEqual(["liveCall hangUp"]);
    expect(vi.getTimerCount()).toBe(0);
    expect(s.why()).toBe("closed");
  });

  test("cancel while the offer is out: hung up once, and the answer is not used", async () => {
    let answer!: (v: LiveCallAnswer) => void;
    backend.liveCall.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    const s = open();
    await flush();
    s.close();
    answer({ ok: true, answer: "v=0\r\n" });
    await flush();
    expect(peer.remote).toBeNull();
    expect(log.filter((l) => l === "liveCall hangUp")).toHaveLength(1);
  });

  test("a stop before the rise: null at once, nothing billed, and the call serves the next take", async () => {
    const { s } = await ready();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await s.stop()).toBeNull();
    expect(backend.markLive).not.toHaveBeenCalled();
    expect(s.phase()).toBe("ready");
    expect(s.canTake()).toBe(true);
  });

  test("a close while started is out: no slr.start after the close", async () => {
    const { s } = await ready();
    let ok!: (v: { ok: boolean }) => void;
    backend.markLive.mockImplementationOnce(() => new Promise((r) => { ok = r; }));
    s.handsRose(performance.now());
    await flush();
    s.close();
    ok({ ok: true });
    await flush();
    expect(sent()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("a close during stop(): null, no finished, nothing left running", async () => {
    const { s } = await ready();
    await sign(s);
    const stopped = s.stop();
    await vi.advanceTimersByTimeAsync(2000);
    s.close();
    done("Yes.");
    expect(await stopped).toBeNull();
    expect(log).not.toContain("markLive finished");
    expect(log.filter((l) => l === "liveCall hangUp")).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(frames.closed).toBe(true);
    s.close();
    expect(log.filter((l) => l === "liveCall hangUp")).toHaveLength(1);
  });

  test("closing is idempotent, and a closed session takes no take", async () => {
    const s = open();
    await flush();
    s.close();
    s.close();
    expect(log.filter((l) => l === "liveCall hangUp")).toHaveLength(1);
    expect(s.start(TAKE)).toBe(false);
    expect(await s.stop()).toBeNull();
  });
});

describe("a take with no usable live result says why", () => {
  test("a rise told before the camera comes is kept: the take plays from it, and its text is shown", async () => {
    const s = open();
    s.start(TAKE);
    await flush();
    peer.connect();
    admit();
    s.handsRose(performance.now());
    await vi.advanceTimersByTimeAsync(300);
    s.useCamera(cameraOf().stream);
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent()).toEqual(["slr.start"]);
    expect(shownFrames[0]!.frame).toBe(1);
    const stopped = s.stop();
    await untilStopSent();
    done("Yes.");
    expect((await stopped)!.raw).toBe("Yes.");
  });

  test("no frames come: slr.start is never sent, nothing is billed, and stop() resolves null with no_frames", async () => {
    frames.io.grab = () => null;
    const s = open();
    s.useCamera(cameraOf().stream);
    s.start(TAKE);
    await flush();
    peer.connect();
    admit();
    s.handsRose(performance.now());
    await vi.advanceTimersByTimeAsync(LIVE.framesMs - 100);
    expect(s.why()).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    expect(s.why()).toBe("no_frames");
    expect(await s.stop()).toBeNull();
    expect(s.takeWhy()).toBe("no_frames");
    expect(backend.markLive).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("stopped before any frame came and before admission: null at once with no_frames, nothing billed", async () => {
    frames.io.grab = () => null;
    const s = open();
    s.useCamera(cameraOf().stream);
    s.start(TAKE);
    await flush();
    peer.connect();
    s.handsRose(performance.now());
    await vi.advanceTimersByTimeAsync(200);
    expect(await s.stop()).toBeNull();
    expect(s.takeWhy()).toBe("no_frames");
    expect(backend.markLive).not.toHaveBeenCalled();
  });

  test("stopped with no frame at or after the rise: the rise cannot be placed, so null with unanchored, and nothing finished", async () => {
    const { s } = await ready();
    s.handsRose(performance.now() + 1);
    expect(await s.stop()).toBeNull();
    expect(s.takeWhy()).toBe("unanchored");
    expect(sent()).not.toContain("slr.stop");
    expect(log).not.toContain("markLive finished");
  });

  test("an empty final: null with empty, and finished is never sent", async () => {
    const { s } = await ready();
    await sign(s);
    const stopped = s.stop();
    await untilStopSent();
    peer.channel!.emit({ type: "slr.transcript.done", item_id: "item_a", text: "", segments: [] });
    expect(await stopped).toBeNull();
    expect(s.takeWhy()).toBe("empty");
    expect(log).not.toContain("markLive finished");
  });

  test("the camera's frames cannot be made in this browser: failed with no_frames at once, never thrown, no call opened", async () => {
    const s = open({ frames: () => { throw new Error("captureStream is not supported"); } });
    await flush();
    expect([s.phase(), s.why()]).toEqual(["failed", "no_frames"]);
    expect(backend.openLive).not.toHaveBeenCalled();
    expect(s.start(TAKE)).toBe(false);
    s.useCamera(cameraOf().stream);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("a stop before the rise: takeWhy is no_rise, and a take with a result has none", async () => {
    const { s } = await ready();
    expect(s.takeWhy()).toBeNull();
    expect(await s.stop()).toBeNull();
    expect(s.takeWhy()).toBe("no_rise");
    s.start(TAKE_2);
    await sign(s);
    const stopped = s.stop();
    await untilStopSent();
    done("Yes.");
    expect(await stopped).not.toBeNull();
    expect(s.takeWhy()).toBeNull();
  });
});

describe("stop() is bounded", () => {
  test("the last take's finished is waited for at most LIVE.startedMs from when it was sent", async () => {
    const { s } = await ready();
    await sign(s);
    const first = s.stop();
    await untilStopSent();
    backend.markLive.mockImplementationOnce(() => new Promise(() => {}));
    done("One.");
    await first;
    const sentAt = performance.now();
    s.start(TAKE_2);
    s.handsRose(performance.now());
    await vi.advanceTimersByTimeAsync(LIVE.startedMs - 100);
    expect(backend.markLive).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(200);
    expect(backend.markLive).toHaveBeenCalledTimes(3);
    expect(backend.markLive).toHaveBeenLastCalledWith({ liveId: LIVE_ID, takeId: TAKE_2, at: "started" });
    expect(performance.now() - sentAt).toBeLessThan(LIVE.startedMs + 150);
  });

  test("a drain that does not finish in what is held over catchUp, plus LIVE.drainMarginMs, fails the take as behind", async () => {
    const { s } = await ready();
    await sign(s, 1000);
    frames.io.show = () => new Promise(() => {});
    await vi.advanceTimersByTimeAsync(200);
    const from = performance.now();
    let result: unknown = "pending";
    let at = 0;
    void s.stop().then((r) => { result = r; at = performance.now(); });
    await vi.advanceTimersByTimeAsync(LIVE.drainMarginMs + 1000);
    expect(result).toBeNull();
    expect(s.takeWhy()).toBe("behind");
    expect(sent()).toEqual(["slr.start"]);
    // Under a second is held here: the bound is reached between drainMarginMs and a second more.
    expect(at - from).toBeGreaterThan(LIVE.drainMarginMs);
    expect(at - from).toBeLessThan(LIVE.drainMarginMs + 1000);
  });

  test(`stop() resolves within STOP_WORST_MS (${STOP_WORST_MS} ms) on its slowest path`, async () => {
    expect(STOP_WORST_MS).toBe(16_600);
    expect(STOP_WORST_MS).toBe(LIVE.admitMs + LIVE.startedMs + LIVE.quietMs + DELAY.beforeRiseMs / DELAY.catchUp + LIVE.drainMarginMs + LIVE.quietMs + LIVE.finalMs);
    // Stopped as the hands rise, before admission; admitted, started and drained each just in time; no final.
    const s = open();
    s.useCamera(cameraOf().stream);
    s.start(TAKE);
    await flush();
    peer.connect();
    await vi.advanceTimersByTimeAsync(2000);
    const show = frames.io.show;
    frames.io.show = async (frame) => {
      await new Promise((r) => setTimeout(r, 90));
      await show(frame);
    };
    backend.markLive.mockImplementationOnce(() => new Promise((r) => setTimeout(() => r({ ok: true }), LIVE.startedMs - 50)));
    s.handsRose(performance.now() - 100);
    const from = performance.now();
    let result: unknown = "pending";
    let at = 0;
    void s.stop().then((r) => { result = r; at = performance.now(); });
    await vi.advanceTimersByTimeAsync(LIVE.admitMs - 100 - 50);
    admit();
    await vi.advanceTimersByTimeAsync(STOP_WORST_MS);
    expect(result).toBeNull();
    expect(s.why()).toBe("no_final");
    expect(at - from).toBeGreaterThan(STOP_WORST_MS - 1000);
    expect(at - from).toBeLessThanOrEqual(STOP_WORST_MS);
  });

  /**
   * The rise not known, the call admitted long before: the tracker's first look comes `lookMs` after the camera's start
   * with the hands up, and Done right after it. "started" answered just in time, the held frames played out just in time
   * (the last one slow to show), and no final.
   */
  async function lateLook(lookMs: number) {
    const s = open();
    const opened = performance.now();
    s.useCamera(cameraOf().stream);
    s.start(TAKE);
    await flush();
    peer.connect();
    admit();
    await vi.advanceTimersByTimeAsync(lookMs);
    backend.markLive.mockImplementationOnce(() => new Promise((r) => setTimeout(() => r({ ok: true }), LIVE.startedMs - 50)));
    s.startFrom(opened);
    const from = performance.now();
    const last = frames.grabbed();
    const show = frames.io.show;
    frames.io.show = async (frame) => {
      if (((await frame) as unknown as number) === last) await new Promise((r) => setTimeout(r, LIVE.drainMarginMs - 100));
      await show(frame);
    };
    let result: unknown = "pending";
    let at = 0;
    void s.stop().then((r) => { result = r; at = performance.now(); });
    await vi.advanceTimersByTimeAsync(STOP_WORST_MS + 2000);
    return { s, result, tookMs: at - from };
  }

  test("the rise not known, the first look 11.4 s after the camera with the call admitted: stop() still resolves within STOP_WORST_MS", async () => {
    const { result, tookMs } = await lateLook(11_400);
    expect(result).not.toBe("pending");
    expect(tookMs).toBeLessThanOrEqual(STOP_WORST_MS);
  });

  test(`the rise not known: live up to START_FROM_MAX_MS (${START_FROM_MAX_MS} ms) after the camera, its stop within STOP_WORST_MS on its slowest path; later, not live`, async () => {
    expect(START_FROM_MAX_MS).toBe(10_500);
    expect(START_FROM_MAX_MS).toBe((STOP_WORST_MS - LIVE.startedMs - 2 * LIVE.quietMs - LIVE.drainMarginMs - LIVE.finalMs) * DELAY.catchUp);
    const atLimit = await lateLook(START_FROM_MAX_MS);
    expect(sent()).toEqual(["slr.start", "slr.stop"]);
    expect(atLimit.s.why()).toBe("no_final");
    expect(atLimit.tookMs).toBeGreaterThan(STOP_WORST_MS - 1000);
    expect(atLimit.tookMs).toBeLessThanOrEqual(STOP_WORST_MS);
    atLimit.s.close();
    const later = await lateLook(START_FROM_MAX_MS + 100);
    expect(later.s.why()).toBe("behind");
    expect(later.result).toBeNull();
    expect(later.tookMs).toBeLessThan(100);
    expect(sent()).toEqual([]);
  });
});

describe("small things that spoil a take", () => {
  test("finished is sent again once when it fails", async () => {
    const { s } = await ready();
    await sign(s);
    const stopped = s.stop();
    await untilStopSent();
    backend.markLive.mockImplementation(async ({ at }) => { log.push(`markLive ${at}`); return { ok: false }; });
    done("Yes.");
    await stopped;
    await flush();
    expect(log.filter((l) => l === "markLive finished")).toHaveLength(2);
  });

  test("hands that rise with under 45 seconds left on the call: not live, the session ends as expired, nothing sent", async () => {
    const s = open();
    s.useCamera(cameraOf().stream);
    await flush();
    peer.connect();
    admit();
    // Kept busy past the idle limit by takes stopped before a rise; the last take starts with 46 seconds left.
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(24_000);
      s.start(TAKE_2);
      await s.stop();
    }
    await vi.advanceTimersByTimeAsync(LIVE.callMs - LIVE.reuseMs - 1000 - performance.now());
    expect(s.start(TAKE)).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    s.handsRose(performance.now());
    expect([s.phase(), s.why()]).toEqual(["ended", "expired"]);
    expect(await s.stop()).toBeNull();
    expect(s.takeWhy()).toBe("expired");
    expect(sent()).toEqual([]);
    expect(backend.markLive).not.toHaveBeenCalled();
  });

  test("a camera given after the session is over is not used", async () => {
    const s = open();
    await flush();
    s.close();
    s.useCamera(cameraOf().stream);
    expect(frames.useCamera).not.toHaveBeenCalled();
  });
});
