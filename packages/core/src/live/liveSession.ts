// One live call to Sign-Speak, and the takes it serves: English forms while the signer signs. The call is opened the
// moment the panel opens, before the camera is ready, and every request to it goes through our own server
// (Backend.liveCall), which holds the client secret. The camera goes through the delay line, so signing done while the
// call waits for admission is played in afterwards, in order.
//
// Nothing here throws at the app. A take with no usable live result resolves stop() with null, and takeWhy() says
// why; the recording, which always runs too, is then sent with the same takeId. Any failure ends the call: the next take
// needs a new session. A session ends by itself 60 seconds after its last take, or when its 150 seconds are up.
import { BackendError } from "../errors";
import { MUTED_MS } from "../recorder/takeRecorder";
import type { Recognized } from "../signspeak/parse";
import type { Backend, LiveGrant } from "../types";
import { createCameraFrames, createDelayLine, DELAY } from "./delayLine";
import type { CameraFrames, DelaySettings } from "./delayLine";
import { initialLiveState, reduceLive, SHOW_DRAFT, takeFinal } from "./events";
import type { LiveState, LiveText } from "./events";

export const LIVE = {
  /** Our server hangs a call up this long after its secret was minted. */
  callMs: 150_000,
  /** A take starts on a call only with this much of it left: a take of 30 s, its play-out and its final fit. */
  reuseMs: 45_000,
  /** Between takes the call stays open this long; connected time is not billed. */
  idleMs: 60_000,
  /**
   * Not admitted this long after the hands rose: the take is not live. Admission came within 0.4 s of the session
   * being made in every saved run with video, but on the live site (2026-12-17) the call took up to 5 s from the
   * camera to open (an offer answered in 3 s), and Firefox 2.2 s longer than Chromium: a signer who starts at once
   * would then be admitted about 7 s after the rise. Waiting 2 s more costs a take that is never admitted 2 s on top
   * of its recording's 20 s or more; one admitted in that time gets its English in a few seconds, charged once.
   */
  admitMs: 8_000,
  /** Our server's answer to "started" within this long, or the take is not live. */
  startedMs: 3_000,
  /**
   * The track still this long before slr.start and before slr.stop: a frame is encoded and sent for a while after it
   * is drawn (here up to 25 ms, 2026-12-17; more on a slow uplink), and an event on the channel is not. So no blank
   * frame drawn while holding comes after slr.start, counted in the take, and the last held frames are not left out
   * by slr.stop. The blank frames stop once "started" is answered, so slr.start comes this much later, and an admitted
   * call is never without video for longer than this.
   */
  quietMs: 100,
  /** The final within this long of slr.stop, or the take is not live. */
  finalMs: 4_000,
  /** Once the hands rose, a frame within this long, or the take is not live: no slr.start is sent for a take with none. */
  framesMs: 1_000,
  /** At a stop, what is held plays out in its span over catchUp, plus this, or the take is not live (behind). */
  drainMarginMs: 1_000,
};

/**
 * The longest stop() can take, at the default settings: stopped as the hands rise before admission, admitted just in
 * time (admitMs), "started" answered just in time (startedMs), the track still before slr.start (quietMs), the
 * beforeRiseMs held drained just in time, the track still before slr.stop (quietMs), and no final (finalMs). 16.6
 * seconds. Any other path is shorter: the last take's "finished" (bounded by startedMs from when it
 * was sent) and the wait for a first frame (framesMs) overlap these.
 */
export const STOP_WORST_MS = LIVE.admitMs + LIVE.startedMs + LIVE.quietMs + DELAY.beforeRiseMs / DELAY.catchUp + LIVE.drainMarginMs + LIVE.quietMs + LIVE.finalMs;

/**
 * A take whose rise is not known (startFrom) holds from the camera's start. With the call admitted before it was told,
 * stopped at once, its stop waits for "started" (startedMs), the track still (quietMs), all it held played out at
 * catchUp with drainMarginMs to spare, the track still again (quietMs) and the final (finalMs). Held longer than this,
 * that passes STOP_WORST_MS, so such a take is not live and goes by its recording. 10.5 seconds. Not yet admitted, the
 * wait for admission counts from the same start, so the bound holds there too.
 */
export const START_FROM_MAX_MS = (STOP_WORST_MS - LIVE.startedMs - LIVE.quietMs - LIVE.drainMarginMs - LIVE.quietMs - LIVE.finalMs) * DELAY.catchUp;

export type LivePhase = "connecting" | "ready" | "signing" | "finishing" | "ended" | "failed";

/**
 * Why a session ended or failed. Ended (no harm done): closed, idle, expired, and ended when Sign-Speak ends the call
 * between takes. Every other is failed. no_frames: no frame reached the line (the camera's picture could not be read,
 * or the browser cannot make the track); unanchored: no frame at or after the rise was taken, so where the signing
 * starts is not known; empty: the final has no text.
 */
export type LiveEnd =
  | "unavailable" | "invitation_needed" | "allowance_spent" | "refused"
  | "not_admitted" | "not_started" | "behind" | "connection" | "ended" | "error" | "no_final" | "hidden" | "camera"
  | "no_frames" | "unanchored" | "empty"
  | "closed" | "idle" | "expired";

/** Why a take had no live result: the session's reason, or no_rise when it was stopped before the hands rose. */
export type LiveMiss = LiveEnd | "no_rise";

/** A take's live result, like a recording's, with the drafts isUnsure compares the final with. */
export interface LiveResult extends Recognized {
  /** The last two drafts shown, oldest first. */
  drafts: string[];
  /** When the first frame sent was taken, on the frames' clock: phrase times count from it. */
  fromMs: number;
}

export interface LiveDeps {
  backend: Pick<Backend, "openLive" | "markLive" | "liveCall">;
  /** The first take's id: the server is asked for the session with it. */
  takeId: string;
  /** The frames' clock: the same as the hand tracker's. */
  now?: () => number;
  peer?: (config: RTCConfiguration) => RTCPeerConnection;
  frames?: () => CameraFrames;
  /**
   * Where the app serves FRAME_ENCODER_SOURCE from its own origin (the hosted app: /api/live/frame-encoder), so held
   * frames are encoded in a worker. Without it they are encoded on the page, which can stall in Chromium.
   */
  encoderUrl?: string;
  delay?: Partial<DelaySettings>;
  doc?: Document;
  win?: Window;
  uuid?: () => string;
}

export interface LiveSession {
  phase(): LivePhase;
  /** Why the session ended or failed; null while it runs. */
  why(): LiveEnd | null;
  /** The camera to send from; again with a new stream when the camera is opened again. */
  useCamera(stream: MediaStream | null): void;
  /** Begins a take; false when one is open, the call has under 45 seconds left, or the session is over. */
  start(takeId: string): boolean;
  /**
   * The hands rose at `atMs` on the frames' clock: slr.start is sent once admitted, from beforeRiseMs before it. With
   * under 45 seconds left on the call by now, the take is not live and the session ends (expired).
   */
  handsRose(atMs: number): void;
  /**
   * When the hands rose is not known: there is no working tracker, or the hands were already up at its first look.
   * The take starts on admission, from `fromMs` (the camera's start), or the oldest frame held. Told more than
   * START_FROM_MAX_MS after `fromMs`, the take is not live (behind) and the session ends.
   */
  startFrom(fromMs: number): void;
  /**
   * The tracker is looking and saw the hands down: a rise is told as it happens, so the line keeps only the moments
   * before one. Until then it keeps every frame from the camera's start, up to maxHeldMs, for startFrom.
   */
  tracking(): void;
  /** Ends the take: its result, or null when it has no usable live result (takeWhy() says why). Never rejects. */
  stop(): Promise<LiveResult | null>;
  /** Why the last take stopped had no live result; null after one with a result, and before any. */
  takeWhy(): LiveMiss | null;
  /** Hangs up. Safe to call again. */
  close(): void;
  /** Whether a next take may start on this call. */
  canTake(): boolean;
  /** The text to show while the take forms; told again with each change. Gives a way to stop being told. */
  onText(cb: (text: LiveText) => void): () => void;
  onPhase(cb: (phase: LivePhase) => void): () => void;
  /**
   * The seconds our server reserved for the take being signed, told once, at its "started" answer: the most it may
   * run. The line sends no more than that, and the owner caps the take's recording there. Never told when the answer
   * carries no number (an older server, or own keys, which reserve nothing).
   */
  onReserved(cb: (seconds: number) => void): () => void;
}

/** At most this many lines and bytes in one batch of trickled candidates (our server's limits). */
const FRAGMENT_LINES = 60;
const FRAGMENT_BYTES = 7 * 1024;

interface Take {
  id: string;
  riseAt: number | null;
  /** slr.start has been sent. */
  sent: boolean;
  starting: boolean;
  stopping: Promise<LiveResult | null> | null;
  /** Resolves true once slr.start is sent, false if it never will be. */
  begun: Deferred<boolean>;
  final: Deferred<boolean>;
  stopSentAt: number | null;
  /** A frame by then, once the hands rose, or no_frames. */
  framesBy: number;
}

interface Deferred<T> { promise: Promise<T>; resolve(value: T): void }

/** Frames for a browser that cannot make them: no frame ever comes, so the session fails with no_frames. */
const NO_FRAMES: CameraFrames = {
  io: { grab: () => null, show() {}, again() {} },
  encoder: () => "canvas",
  track: null as unknown as MediaStreamTrack,
  useCamera() {},
  close() {},
};
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

export function createLiveSession(deps: LiveDeps): LiveSession {
  const now = deps.now ?? (() => performance.now());
  const doc = deps.doc ?? document;
  const win = deps.win ?? window;
  const uuid = deps.uuid ?? (() => crypto.randomUUID());
  const { backend } = deps;
  const cfg = { ...DELAY, ...deps.delay };
  let frames = NO_FRAMES;
  try {
    frames = (deps.frames ?? (() => createCameraFrames(doc, { encoderUrl: deps.encoderUrl })))();
  } catch {
    // The browser cannot make the track (no canvas captureStream): failed below, before any call is opened.
  }
  const mintedBy = now() + LIVE.callMs;

  let state: LiveState = initialLiveState;
  let over: { why: LiveEnd; failed: boolean } | null = null;
  let grant: LiveGrant | null = null;
  let pc: RTCPeerConnection | null = null;
  let channel: RTCDataChannel | null = null;
  let video: RTCRtpSender | null = null;
  let camera: MediaStream | null = null;
  let take: Take | null = null;
  /** The last take's "finished": the next take's "started" waits for it, until finishedBy at most. */
  let finished: Promise<unknown> = Promise.resolve();
  let finishedBy = 0;
  let missed: LiveMiss | null = null;
  let lastPhase: LivePhase = "connecting";
  const textWatchers = new Set<(t: LiveText) => void>();
  const phaseWatchers = new Set<(p: LivePhase) => void>();
  const reservedWatchers = new Set<(seconds: number) => void>();
  const timers = {
    idle: undefined as Timer, expiry: undefined as Timer, admit: undefined as Timer, final: undefined as Timer, muted: undefined as Timer,
  };
  type Timer = ReturnType<typeof setTimeout> | undefined;
  const clear = (name: keyof typeof timers) => {
    clearTimeout(timers[name]);
    timers[name] = undefined;
  };

  /** Waits still running: each gives its fallback when the session ends. */
  const waits = new Set<() => void>();
  /** `promise`'s value, or `fallback` after `ms`, or when the session ends. */
  function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
    return new Promise<T>((resolve) => {
      if (over) return resolve(fallback);
      const settle = (value: T) => {
        clearTimeout(timer);
        waits.delete(giveUp);
        resolve(value);
      };
      const giveUp = () => settle(fallback);
      const timer = setTimeout(giveUp, Math.max(0, ms));
      waits.add(giveUp);
      promise.then(settle, giveUp);
    });
  }

  /** Resolves true at the next frame the line takes. */
  let frameWaiter: Deferred<boolean> | null = null;
  const nextFrame = () => (frameWaiter ??= deferred<boolean>()).promise;

  const line = createDelayLine(frames.io, {
    now,
    settings: cfg,
    onOverflow: () => fail("behind"),
    onFrame() {
      const waiter = frameWaiter;
      frameWaiter = null;
      waiter?.resolve(true);
    },
    onShow(atMs, seconds) {
      const t = take;
      if (!t || t.riseAt === null) return;
      // Where the rise falls in what was sent, by the frame that shows it: drafts and phrases for time before it are
      // never shown, nor a draft of the first utterance before the frame that shows the camera pastRiseMs past it.
      if (state.take.rise === null && atMs >= t.riseAt) dispatch({ type: "take.rise", atSeconds: seconds });
      if (state.take.pastRise === null && atMs >= t.riseAt + SHOW_DRAFT.pastRiseMs) dispatch({ type: "take.pastRise", atSeconds: seconds });
    },
  });

  function phase(): LivePhase {
    if (over) return over.failed ? "failed" : "ended";
    if (state.server !== "admitted") return "connecting";
    if (!take) return "ready";
    return take.stopping ? "finishing" : "signing";
  }
  function tellPhase() {
    const p = phase();
    if (p === lastPhase) return;
    lastPhase = p;
    for (const cb of phaseWatchers) cb(p);
  }

  function dispatch(event: unknown) {
    const before = state;
    state = reduceLive(state, event);
    if (state === before) return;
    if (state.text !== before.text && take) for (const cb of textWatchers) cb(state.text);
    if (state.fatal !== null && before.fatal === null) return fail("error");
    if (state.server === "ended" && before.server !== "ended") return take?.sent || take?.starting ? fail("ended") : end("ended", false);
    if (state.server === "admitted" && before.server !== "admitted") {
      clear("admit");
      void begin();
    }
    if (take && take.stopSentAt !== null && takeFinal(state, line.cameraAt)) take.final.resolve(true);
    tellPhase();
  }

  // Ending. Every path ends here once: timers, listeners, the delay line, the track, the call.

  function end(why: LiveEnd, failed: boolean) {
    if (over) return;
    over = { why, failed };
    for (const name of Object.keys(timers) as (keyof typeof timers)[]) clear(name);
    for (const giveUp of [...waits]) giveUp();
    win.removeEventListener("pagehide", onPageHide);
    unwatchTake();
    line.close();
    frames.close();
    if (grant) void backend.liveCall(grant, { hangUp: true });
    if (channel) channel.onclose = null;
    if (pc) pc.onconnectionstatechange = null;
    channel?.close();
    pc?.close();
    take?.begun.resolve(false);
    take?.final.resolve(false);
    tellPhase();
  }
  const fail = (why: LiveEnd) => end(why, true);
  const onPageHide = () => end("closed", false);

  // Watching a take: a hidden page or a lost camera ends it, as they end the recording.

  const onVisibility = () => { if (doc.hidden) fail("hidden"); };
  const onTrackEnded = () => fail("camera");
  const onMute = () => {
    clear("muted");
    timers.muted = setTimeout(() => fail("camera"), MUTED_MS);
  };
  const onUnmute = () => clear("muted");
  let watched: MediaStreamTrack[] = [];
  function watchTake() {
    unwatchTake();
    doc.addEventListener("visibilitychange", onVisibility);
    watched = camera?.getVideoTracks() ?? [];
    for (const t of watched) {
      t.addEventListener("ended", onTrackEnded);
      t.addEventListener("mute", onMute);
      t.addEventListener("unmute", onUnmute);
      if (t.muted) onMute();
    }
    line.watch();
  }
  function unwatchTake() {
    clear("muted");
    doc.removeEventListener("visibilitychange", onVisibility);
    for (const t of watched) {
      t.removeEventListener("ended", onTrackEnded);
      t.removeEventListener("mute", onMute);
      t.removeEventListener("unmute", onUnmute);
    }
    watched = [];
  }

  function idle() {
    clear("idle");
    timers.idle = setTimeout(() => end("idle", false), LIVE.idleMs);
  }

  /** The take is over: the call serves the next one. */
  function release(t: Take) {
    if (take !== t) return;
    take = null;
    unwatchTake();
    line.reset();
    clear("admit");
    clear("final");
    t.begun.resolve(false);
    t.final.resolve(false);
    if (!over) idle();
    tellPhase();
  }

  // The call.

  function send(type: string): boolean {
    if (channel?.readyState !== "open") {
      fail("connection");
      return false;
    }
    try {
      channel.send(JSON.stringify({ event_id: uuid(), type }));
      return true;
    } catch {
      fail("connection");
      return false;
    }
  }

  function useTrack() {
    if (video && camera && !video.track && frames.track) void video.replaceTrack(frames.track).catch(() => {});
  }

  const pending: (RTCIceCandidate | null)[] = [];
  let answered = false;
  let trickling = false;
  /** The media section the last candidate was under: the end of candidates goes under it too. */
  let lastMid = "0";
  /** Sends the candidates found so far as RFC 8840 fragments, in batches our server takes, one request at a time. */
  async function trickle() {
    if (!answered || trickling || !grant || !pc) return;
    trickling = true;
    while (pending.length > 0 && !over) {
      const lines: string[] = [];
      let mid: string | null = null;
      let bytes = 0;
      while (pending.length > 0) {
        const c = pending[0];
        const m = c ? (c.sdpMid ?? "0") : lastMid;
        const add: string[] = [];
        if (m !== mid) {
          const kind = pc.getTransceivers().find((t) => t.mid === m)?.receiver.track.kind;
          add.push(kind ? `m=${kind} 9 UDP/TLS/RTP/SAVPF 0` : "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", `a=mid:${m}`);
        }
        add.push(c ? `a=${c.candidate}` : "a=end-of-candidates");
        const size = add.reduce((n, l) => n + l.length + 2, 0);
        if (lines.length > 0 && (lines.length + add.length > FRAGMENT_LINES || bytes + size > FRAGMENT_BYTES)) break;
        pending.shift();
        lines.push(...add);
        bytes += size;
        mid = lastMid = m;
      }
      const sent = await backend.liveCall(grant, { candidates: `${lines.join("\r\n")}\r\n` });
      // Not passed on this time: carry on. Gone: Sign-Speak ended the call, or our server closed it.
      if (!sent.ok && sent.why === "gone") fail("connection");
    }
    trickling = false;
  }

  async function open() {
    let g: LiveGrant | null;
    try {
      g = await backend.openLive({ takeId: deps.takeId });
    } catch (e) {
      const code = e instanceof BackendError ? e.code : null;
      return fail(code === "invitation_needed" || code === "allowance_spent" ? code : "unavailable");
    }
    if (!g) return fail("unavailable");
    if (over) {
      void backend.liveCall(g, { hangUp: true });
      return;
    }
    grant = g;
    try {
      const peer = (deps.peer ?? ((c) => new RTCPeerConnection(c)))({ iceServers: g.iceServers, bundlePolicy: "max-bundle" });
      pc = peer;
      // Audio first, with no track: Sign-Speak reads the first media section as audio and the second as video. There
      // is never a microphone. The video has no track until the camera comes (useTrack).
      peer.addTransceiver("audio");
      video = peer.addTransceiver("video").sender;
      useTrack();
      const events = peer.createDataChannel("sign-speak-events");
      channel = events;
      events.onmessage = (m: MessageEvent) => {
        let event: unknown;
        try {
          event = JSON.parse(String(m.data));
        } catch {
          return;
        }
        dispatch(event);
      };
      events.onclose = () => fail("connection");
      peer.onconnectionstatechange = () => {
        if (peer.connectionState === "failed" || peer.connectionState === "closed") fail("connection");
      };
      peer.onicecandidate = (e) => {
        // An empty candidate is Firefox's end of one section's candidates; the null after it ends them all.
        if (e.candidate && !e.candidate.candidate) return;
        pending.push(e.candidate);
        void trickle();
      };
      await peer.setLocalDescription(await peer.createOffer());
      if (over) return;
      const offered = await backend.liveCall(g, { offer: peer.localDescription!.sdp });
      if (over) return;
      if (!offered.ok || !offered.answer) return fail("refused");
      await peer.setRemoteDescription({ type: "answer", sdp: offered.answer });
    } catch {
      return fail("refused");
    }
    if (over) return;
    answered = true;
    void trickle();
    void keepFrameRate();
  }

  /**
   * Sign-Speak's clock counts the frames it receives, so the encoder must not drop frames to save bits: when it must
   * give, it gives resolution. (The track is marked as motion too, in createCameraFrames.) Not every browser takes it.
   */
  async function keepFrameRate() {
    try {
      const params = video!.getParameters();
      if (params.degradationPreference !== "maintain-framerate") await video!.setParameters({ ...params, degradationPreference: "maintain-framerate" });
    } catch {
      // Left to the browser's own preference.
    }
  }

  // A take.

  /**
   * Once admitted and the hands have risen: the last take's "finished" (until finishedBy), a frame held (until
   * framesBy), "started", then slr.start, then the held frames play.
   */
  async function begin() {
    const t = take;
    if (!t || t.riseAt === null || t.starting || t.sent || over || state.server !== "admitted") return;
    t.starting = true;
    clear("admit");
    await within(finished, finishedBy - now(), null);
    if (take !== t || over) return;
    if (line.held() === 0 && !(await within(nextFrame(), t.framesBy - now(), false))) {
      if (take === t && !over) fail("no_frames");
      return;
    }
    if (take !== t || over) return;
    const started = await within(backend.markLive({ liveId: grant!.liveId, takeId: t.id, at: "started" }), LIVE.startedMs, { ok: false });
    if (take !== t || over) return;
    if (!started.ok) return fail("not_started");
    // What our server reserved is the most this take may run: Sign-Speak bills every frame sent, and our meter never
    // charges past the reservation. The line sends no more frames than that, and the owner ends the take there.
    if (started.reservedSeconds !== undefined) {
      line.limit(started.reservedSeconds * cfg.trackFps);
      for (const cb of reservedWatchers) cb(started.reservedSeconds);
      if (take !== t || over) return;
    }
    // The blank frames go on while "started" is asked for, so the admitted call is never left without video for
    // longer than quietMs; they stop now, and none may come after slr.start.
    line.quiet();
    await still();
    if (take !== t || over) return;
    if (!send("slr.start")) return;
    t.sent = true;
    t.starting = false;
    dispatch({ type: "sent slr.start" });
    line.play();
    t.begun.resolve(true);
  }

  /** Until nothing has gone on the track for LIVE.quietMs: what was drawn has been encoded and sent. */
  async function still() {
    const last = line.lastFrameAt();
    const wait = last === null ? 0 : LIVE.quietMs - (now() - last);
    if (wait > 0) await within(new Promise<void>(() => {}), wait, undefined);
  }

  function rose(atMs: number, fromMs: number, known: boolean) {
    const t = take;
    if (!t || t.riseAt !== null || t.stopping || over) return;
    // Signing that begins this late could run into the hang-up at callMs: not live. Nothing has been sent or billed.
    if (now() > mintedBy - LIVE.reuseMs) return end("expired", false);
    // From further back than a stop can play out in time: not live, the recording carries it. Nothing sent or billed.
    if (!known && now() - fromMs > START_FROM_MAX_MS) return fail("behind");
    t.riseAt = atMs;
    t.framesBy = now() + LIVE.framesMs;
    line.hold(fromMs);
    if (over) return; // more than the line can hold: behind
    if (state.server !== "admitted") {
      timers.admit = setTimeout(() => fail("not_admitted"), Math.max(0, LIVE.admitMs - (now() - atMs)));
    }
    void begin();
  }

  async function finish(t: Take): Promise<LiveResult | null> {
    if (t.riseAt === null) {
      release(t);
      return null;
    }
    // Nothing taken after the stop; what is held still plays out, before slr.stop, so the last sign is whole.
    const drained = line.drain();
    // With no frame, or none at or after the rise, the take cannot be live: known now, before slr.start if it is
    // not sent yet.
    const newest = line.newestAt();
    if (newest === null || newest < t.riseAt) {
      fail(newest === null ? "no_frames" : "unanchored");
      return null;
    }
    if (!(await t.begun.promise)) {
      release(t);
      return null;
    }
    const playedOut = await within(drained.then(() => true), line.pendingMs() / cfg.catchUp + LIVE.drainMarginMs, false);
    if (take !== t || over) return null;
    if (!playedOut) {
      fail("behind");
      return null;
    }
    // The last frames drawn reach Sign-Speak before slr.stop does.
    await still();
    if (take !== t || over) return null;
    if (!send("slr.stop")) return null;
    t.stopSentAt = now();
    timers.final = setTimeout(() => fail("no_final"), LIVE.finalMs);
    if (takeFinal(state, line.cameraAt)) t.final.resolve(true);
    if (!(await t.final.promise) || take !== t || over) return null;
    const final = takeFinal(state, line.cameraAt)!;
    if (final.raw.trim() === "") {
      fail("empty");
      return null;
    }
    const result: LiveResult = {
      ...final,
      // Sign-Speak's own clock: the frames sent over 30, which is the camera's time sent.
      inputSeconds: line.sent() / cfg.trackFps,
      fromMs: line.firstShownAt() ?? t.riseAt,
    };
    // "finished" means the take ended with a live result: only now, never at slr.stop. Sent again once if it fails.
    // It carries the camera's seconds sent, which Sign-Speak bills: while catching up, more than the time passed.
    const liveId = grant!.liveId;
    const mark = () => backend.markLive({ liveId, takeId: t.id, at: "finished", inputSeconds: result.inputSeconds }).catch(() => ({ ok: false }));
    finished = mark().then((first) => (first.ok ? first : mark()));
    finishedBy = now() + LIVE.startedMs;
    release(t);
    return result;
  }

  if (frames === NO_FRAMES) {
    fail("no_frames");
  } else {
    win.addEventListener("pagehide", onPageHide);
    idle();
    timers.expiry = setTimeout(() => (take ? fail("expired") : end("expired", false)), mintedBy - now());
    void open();
  }

  return {
    phase,
    why: () => over?.why ?? null,
    useCamera(stream) {
      if (over) return;
      camera = stream;
      frames.useCamera(stream);
      useTrack();
      if (take && !take.stopping && !over) watchTake();
    },
    start(takeId) {
      if (over || take || now() > mintedBy - LIVE.reuseMs) return false;
      clear("idle");
      take = { id: takeId, riseAt: null, sent: false, starting: false, stopping: null, begun: deferred(), final: deferred(), stopSentAt: null, framesBy: 0 };
      dispatch({ type: "take.begin" });
      if (camera) watchTake();
      tellPhase();
      return true;
    },
    handsRose: (atMs) => rose(atMs, atMs - cfg.beforeRiseMs, true),
    startFrom: (fromMs) => rose(fromMs, fromMs, false),
    tracking() {
      if (take && take.riseAt === null && !over) line.keepRecent();
    },
    stop() {
      const t = take;
      if (!t || over) {
        if (over) missed = over.why;
        return Promise.resolve(null);
      }
      if (!t.stopping) {
        t.stopping = finish(t)
          .catch(() => null)
          .then((result) => {
            missed = result ? null : (over?.why ?? "no_rise");
            return result;
          });
        tellPhase();
      }
      return t.stopping;
    },
    takeWhy: () => missed,
    close: () => end("closed", false),
    canTake: () => !over && !take && now() <= mintedBy - LIVE.reuseMs,
    onText(cb) {
      textWatchers.add(cb);
      return () => textWatchers.delete(cb);
    },
    onPhase(cb) {
      phaseWatchers.add(cb);
      return () => phaseWatchers.delete(cb);
    },
    onReserved(cb) {
      reservedWatchers.add(cb);
      return () => reservedWatchers.delete(cb);
    },
  };
}
