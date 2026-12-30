// The session's clocks, camera and network. The machine decides; this hook does what each stage needs and reports
// back as events. The camera is on only while the camera panel shows, and every way out stops its tracks: a take
// ended, cancel, an error, unmount, and React's development double mount.
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { RefObject } from "react";
import { BackendError } from "../errors";
import type { LiveText } from "../live/events";
import type { LiveResult, LiveSession } from "../live/liveSession";
import { buildHint, namesForShaping } from "../names/hint";
import { signsForShaping } from "../names/signs";
import { CameraError, openCamera } from "../recorder/camera";
import { initialHandActivity, reduceHandActivity } from "../recorder/handActivity";
import type { HandActivity } from "../recorder/handActivity";
import type { HandTracker } from "../recorder/handTracker";
import { createTakeRecorder, MAX_TAKE_MS } from "../recorder/takeRecorder";
import type { Interruption, TakeRecorder, TakeRecorderOptions, TakeResult } from "../recorder/takeRecorder";
import { unshaped } from "../shape/shape";
import type { AfterSigning, AudioFileActions, Backend, Destination, Language, MySign, Prepared, Preset, SpokenOutcome, Take, Translation } from "../types";
import { doubtfulIn, draftsForQuestion, finalEnglish, initialSession, mayType, prepareAheadFor, reduceSession, sendsRecording, sentText, shapingDrafts, shapingTakes } from "./machine";
import type { Pending, SessionErrorCode, SessionEvent, SessionState } from "./machine";

/**
 * With a working tracker and no hands risen this long, a second recording starts beside the first, and starts over
 * this often, so a take carries little waiting. The first is never thrown away before the hands rise.
 */
export const RESTART_MS = 5000;
/** How often the tracker looks at the camera, until the hands rise. */
const LOOK_MS = 66;
/** The second recording is the take only if it began at least this long before the rise, so the first sign is whole. */
export const SPARE_LEAD_MS = 1000;
/** A send still going after this long is marked slow. */
export const SLOW_SEND_MS = 10_000;
/** A tracker that has worked, then gives no usable look for this long before any rise, counts as no tracker. */
export const TRACKER_LOST_MS = 2000;
/** Less time left than this for a take, and there is no signing: too short for a sign and its English. */
export const MIN_SIGNING_MS = 3000;
/** How long a refused recording is held in translating (holdRefused) before its error shows. */
export const HOLD_REFUSED_MS = 4000;

/**
 * Sends refused in a way that sending again would meet again: the code's own error card shows, with no Try again. The
 * browser version closed, the invitation revoked or gone, and none left to give are among them.
 */
const NO_RETRY = new Set<string>(["messages_spent", "spoken_too_long", "spoken_spent", "browser_closed", "invitation_needed", "invitations_gone"]);

/** The longest a take may be: the time left, when there is a limit, and never over MAX_TAKE_MS. */
export const takeCap = (maxTakeMs: number | undefined) => Math.min(MAX_TAKE_MS, Math.max(0, maxTakeMs ?? MAX_TAKE_MS));

/** A new take id. A browser with no crypto.randomUUID still gets one, so a take is never stuck for want of an id. */
function newId(): string {
  try {
    if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch { /* falls through */ }
  return `take-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface SessionDevices {
  openCamera(): Promise<MediaStream>;
  createRecorder(stream: MediaStream, opts: TakeRecorderOptions): TakeRecorder;
  /** Gives the page's one hand tracker. Called when a camera panel opens; the tracker is kept, never closed here. */
  handTracker: (() => Promise<HandTracker>) | null;
  now(): number;
  /**
   * Makes a live session, for English while the person signs; null when there is none (the default), and every take
   * is translated from its recording. `now` is the frames' clock: the same as the tracker's.
   */
  createLive: ((o: { backend: Backend; takeId: string; now: () => number }) => LiveSession) | null;
}

/** What a send did, when it did not do quite what was asked: nothing (void) means it did. */
/**
 * `spoken`: a message link's spoken version, when one was asked for: what will become of it. The send is done without
 * it (the link exists); the done panel says it is being made, then how it went. `audioFile`: what the done panel offers
 * for its file once it is made (Save audio file, and Share on a Mac). `notSent`: nothing went out, by the person's own
 * choice (a phone's share sheet closed with nothing chosen): the check panel shows again as it was, with no error.
 */
export type SendOutcome = void | { onClipboard?: boolean; firstKept?: boolean; firstRemoved?: boolean; spoken?: Promise<SpokenOutcome>; audioFile?: AudioFileActions; notSent?: boolean };

export interface SessionDeps {
  backend: Backend;
  names: string[];
  /** The person's own signs (My signs), for shaping; none when not given. */
  signs?: MySign[];
  initialPreset: Preset;
  noticeSeen: boolean;
  /** For the next open: the context's after-signing setting, and where a take goes unless the signer picks another. */
  after: AfterSigning;
  intent: Destination;
  /** For the next open: the context's language; English when not given. */
  language?: Language;
  /**
   * Resolves `{ onClipboard: true }` when the text could not be typed and was left on the clipboard instead. `text` is
   * what goes: the result in another language, or the English (always the English for a video message).
   */
  onSend(destination: Destination, text: string, s: SessionState): Promise<SendOutcome>;
  onNoticeSeen?(): void;
  devices?: Partial<SessionDevices>;
  /**
   * The time left for takes, in ms, when there is a limit (an invitation's seconds). Read when each recording starts;
   * under MIN_SIGNING_MS there is no signing at all.
   */
  maxTakeMs?: number;
  /**
   * A recording refused for the invitation's time or access is held in translating, for HOLD_REFUSED_MS at most, so the
   * page may send it once more on another backend (resend) with no error shown between; then its error shows. Read when
   * the refusal comes. The desktop app, while a person's own Sign-Speak key is saved.
   */
  holdRefused?: boolean;
  /**
   * The destinations the panel offers, and when to ask the model ahead about the message (a subject, perhaps one
   * question): as soon as the check panel shows, so a click on Email, Post or Video Message has the answer already.
   * "lead" (the default): when the destination the panel leads with asks. "offered": whenever one that asks is offered.
   * Type and Copy never ask. Once for each English the message has; the answer is kept in the session (`held`).
   */
  destinations?: Destination[];
  prepareAhead?: "lead" | "offered";
  /**
   * False when the English is not shaped at all: it goes to the check as translated, with no call (adding a sign, where
   * the words that came back are what the person chooses from). True by default.
   */
  shaping?: boolean;
}

/** What the panels show that is not the session's state: the camera, the clocks, the hands. */
export interface SessionView {
  stream: MediaStream | null;
  videoRef: RefObject<HTMLVideoElement | null>;
  /** "watching" until the hands rise; "none" when there is no tracker or it failed to load. */
  hands: "loading" | "watching" | "none";
  /** No hands seen for 5 seconds by a working tracker. */
  handsHint: boolean;
  /** The recording has started: until then the main button is off. */
  recording: boolean;
  /** Since the hands rose, or since the recording started when there is no tracker. */
  signingMs: number;
  /** What this take can hold, counted like signingMs: the cap less the waiting already in the recording. */
  totalMs: number;
  /** Since translating began. */
  waitingMs: number;
  /** The take is being stopped. */
  ending: boolean;
  /** There is time for a take: Sign, Sign again and Sign more are offered. */
  canSign: boolean;
  /**
   * English while the person signs, when a live session serves this panel's take; null when none does. `off`: it
   * stopped for this take, which then goes by its recording.
   */
  live: { text: LiveText; off: boolean } | null;
  /**
   * The take is done and its live English is being finished, or shaped to be typed: the camera panel stays, its
   * English where it was, until the English is handed on or the check panel opens.
   */
  finishing: boolean;
  /** The take's recording is being translated where English usually forms while signing: it says this one is slow. */
  slowTake: boolean;
}

export interface Session {
  state: SessionState;
  send(e: SessionEvent): void;
  /** What the key does, and Enter or a click on the camera panel's main button: open the panel, or end the take. */
  tap(): void;
  /**
   * The camera panel is open and waiting for the hands (nothing signed yet): its take is let go, and true. Otherwise
   * (the hands have risen, even if the panel has not drawn it yet, or any other stage) nothing happens, and false.
   */
  letGoIfWaiting(): boolean;
  /**
   * The take being recorded may run to MAX_TAKE_MS from its start, whatever cap it started with: the desktop app, when a
   * person's own key takes over during the take (its recording goes to the key, where no invitation's seconds count).
   * Never past MAX_TAKE_MS; nothing happens once the take has ended or with no recording.
   */
  liftCap(): void;
  view: SessionView;
}

/** Wraps a tracker maker so a page makes one tracker and keeps it; a failure lets the next call try again. */
export function oneTracker(make: () => Promise<HandTracker>): () => Promise<HandTracker> {
  let made: Promise<HandTracker> | null = null;
  return () => {
    made ??= make().catch((e: unknown) => {
      made = null;
      throw e;
    });
    return made;
  };
}

const CAMERA_CODES = { refused: "camera_refused", missing: "camera_missing", busy: "camera_busy" } as const;

/** Why there is no take, in the error panel's words. A camera another app held from the start is busy, not a short take. */
function failureCode(result: Exclude<TakeResult, { status: "take" }>, why: Interruption | null): SessionErrorCode | null {
  if (why === "cameraMuted" && result.status !== "failed") return "camera_busy";
  if (why === "cameraLost" && result.status !== "failed") return "camera_lost";
  if (result.status === "cancelled") return result.reason === "cancelled" ? null : "take_empty";
  switch (result.code) {
    case "tooLarge": return "take_too_large";
    case "stalled": return "take_stalled";
    case "empty": return why === "cameraMuted" ? "camera_busy" : "take_empty";
    case "recorder_failed": return "recorder_failed";
    case "cameraLost": return "camera_lost";
    case "unsupported": return "recorder_unsupported";
  }
}

/** A recording, when it started on the session's clock, and its cap. */
interface Running { r: TakeRecorder; at: number; maxMs: number }

/** The take of the camera panel that is open: its id, made as the panel opened, and the live session serving it. */
/** The camera panel's take. `rose`: its session was told where the take starts (the hands rose, or no tracker). */
interface OpenTake { id: string; session: LiveSession | null; stopped: boolean; rose: boolean }

const NO_TEXT: LiveText = { settled: "", forming: "" };

/** A live result as a recording's translation, its phrases counted from the recording's start. */
function liveTranslation(takeId: string, result: LiveResult, recordedFrom: number): Translation {
  const shift = result.fromMs - recordedFrom;
  return {
    takeId,
    phrases: result.phrases.map((p) => ({ ...p, startMs: Math.max(0, p.startMs + shift), endMs: Math.max(0, p.endMs + shift) })),
    raw: result.raw,
    confidence: result.confidence,
    drafts: result.drafts,
  };
}

const stopTracks = (stream: MediaStream | null) => stream?.getTracks().forEach((t) => t.stop());

export function useSession(deps: SessionDeps): Session {
  const devices: SessionDevices = {
    openCamera,
    createRecorder: createTakeRecorder,
    handTracker: null,
    now: () => performance.now(),
    createLive: null,
    ...deps.devices,
  };
  const [state, dispatch] = useReducer(reduceSession, { preset: deps.initialPreset, noticeSeen: deps.noticeSeen }, initialSession);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [hands, setHandsView] = useState<SessionView["hands"]>("none");
  /** The hands state now, for callbacks that run before the next render. */
  const handsNow = useRef<SessionView["hands"]>("none");
  const setHands = useCallback((h: SessionView["hands"]) => {
    handsNow.current = h;
    setHandsView(h);
  }, []);
  const [handsHint, setHandsHint] = useState(false);
  const [recording, setRecording] = useState(false);
  const [ending, setEnding] = useState(false);
  const [now, setNow] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // The latest of everything, for callbacks that outlive a render.
  const live = useRef({ deps, devices, state });
  live.current = { deps, devices, state };
  /** The recording that will be the take: the first one until the hands rise, then the one chosen at the rise. */
  const recorder = useRef<Running | null>(null);
  /** The recording beside the first, started over while no hands have risen. */
  const spare = useRef<Running | null>(null);
  /** When the timer the signer sees started: the rise, or the recording's start when there is no tracker. */
  const clockFrom = useRef<number | null>(null);
  const [waitingFrom, setWaitingFrom] = useState<{ pending: Pending | null; at: number } | null>(null);
  const ended = useRef(false);

  // ------------------------------------------------------------------ the live session
  /** The live session, kept between takes; at most one, ever, for this panel. */
  const liveSession = useRef<{ session: LiveSession; off(): void } | null>(null);
  const openTake = useRef<OpenTake | null>(null);
  const [liveText, setLiveText] = useState<LiveText>(NO_TEXT);
  /** Whether live serves the panel's take (null: no live session at all), and whether it stopped for it. */
  const [liveFor, setLiveFor] = useState<{ off: boolean } | null>(null);
  /** The last take's English came from its live session. */
  const [cameLive, setCameLive] = useState(false);
  /** The timer as it stood at Done, for the panel while it finishes. */
  const [finalClock, setFinalClock] = useState({ signingMs: 0, totalMs: 0 });

  /** Hangs the live session up, at once. */
  const closeLive = useCallback(() => {
    const held = liveSession.current;
    liveSession.current = null;
    held?.off();
    held?.session.close();
  }, []);

  /**
   * Our server reserved `ms` for the take being signed (its live session's "started" answer): the take's recording
   * may run no longer, from its own start, and ends at once if it already has. The one way a running recording's cap
   * goes down: from the reservation, an exact figure, never from a read of the time left.
   */
  const capAtReserved = (ms: number) => {
    if (ended.current) return;
    for (const running of [recorder.current, spare.current]) {
      if (!running || running.maxMs <= ms) continue;
      running.maxMs = ms;
      running.r.capAt(ms);
    }
    setNow(live.current.devices.now());
  };

  /**
   * The take for a camera panel that opens: a new id, and its live session, before the camera. The session is kept
   * between takes and used again while it can take one; otherwise it is closed and a new one made. The same panel
   * opened twice in a row (React's development double mount) keeps its take and session.
   */
  const beginTake = (): OpenTake => {
    if (openTake.current && !openTake.current.stopped) return openTake.current;
    const dev = live.current.devices;
    const id = newId();
    let session: LiveSession | null = null;
    if (dev.createLive) {
      const kept = liveSession.current?.session;
      if (kept && kept.canTake() && kept.start(id)) session = kept;
      else {
        closeLive();
        try {
          session = dev.createLive({ backend: live.current.deps.backend, takeId: id, now: dev.now });
        } catch {
          session = null;
        }
        if (session) {
          const made = session;
          // Text for the panel's take, while it is signed and while it is finished: the last words settle in place.
          const offText = made.onText((t) => { if (openTake.current?.session === made) setLiveText(t); });
          const offPhase = made.onPhase((p) => {
            // It stopped for the take being signed: the words go, and the take will go by its recording.
            if ((p === "failed" || p === "ended") && openTake.current?.session === made && !openTake.current.stopped) {
              setLiveText(NO_TEXT);
              setLiveFor({ off: true });
            }
          });
          // What our server reserved for the take being signed is the most it may run: its recording is capped there.
          const offReserved = made.onReserved((seconds) => {
            if (openTake.current?.session === made && !openTake.current.stopped) capAtReserved(seconds * 1000);
          });
          liveSession.current = { session: made, off: () => { offText(); offPhase(); offReserved(); } };
          if (!made.start(id)) session = null;
        }
      }
    }
    setLiveText(NO_TEXT);
    setCameLive(false);
    setLiveFor(dev.createLive ? { off: !session } : null);
    openTake.current = { id, session, stopped: false, rose: false };
    return openTake.current;
  };

  // Unmounting hangs up. React's development double mount unmounts and mounts again at once: the hang-up waits for
  // that, so the session is not lost and a second one never made.
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (closing.current) clearTimeout(closing.current);
    closing.current = null;
    return () => {
      closing.current = setTimeout(() => {
        closing.current = null;
        openTake.current = null;
        closeLive();
      }, 0);
    };
  }, [closeLive]);

  const canSign = takeCap(deps.maxTakeMs) >= MIN_SIGNING_MS;
  // A recording's cap is the time left as known when it starts. A later answer never shortens one that is running: a
  // read of the time left during a live clip is short by what our server holds for that clip, so it says nothing about
  // the clip itself. Our server refuses a recording longer than what is left. The one thing that shortens a running
  // clip is what our server reserved for it, the most a live clip may run (capAtReserved).
  const capNow = takeCap(deps.maxTakeMs);
  const send = useCallback((e: SessionEvent) => {
    // With too little time left nothing opens the camera, from any panel.
    const signs = e.type === "open" || e.type === "signAgain" || e.type === "signMore" || e.type === "nextClip";
    if (signs && takeCap(live.current.deps.maxTakeMs) < MIN_SIGNING_MS) return;
    if (e.type === "noticeAccepted" && live.current.state.stage === "notice") live.current.deps.onNoticeSeen?.();
    // A camera panel that opens shows nothing from the last take, from its first drawing on: its own take begins only
    // once it is drawn.
    if (signs || e.type === "noticeAccepted") {
      setLiveText(NO_TEXT);
      setCameLive(false);
      setLiveFor(live.current.devices.createLive ? { off: false } : null);
    }
    // Cancel hangs the live session up at once; a take it was serving is let go.
    if (e.type === "cancel") {
      openTake.current = null;
      closeLive();
      setLiveText(NO_TEXT);
    }
    dispatch(e);
  }, [closeLive]);

  const dropSpare = () => {
    spare.current?.r.cancel();
    spare.current = null;
  };

  /**
   * Stops the take's recording and turns its result into an event. `why` is what ended it, when it ended by itself.
   * Before the hands rise, with a working tracker, the result is held on the no-hands card instead of being sent.
   */
  const finish = useCallback(async (why: Interruption | null) => {
    const running = recorder.current;
    if (!running || ended.current) return;
    ended.current = true;
    setEnding(true);
    const dev = live.current.devices;
    const unseen = live.current.state.stage === "camera" && handsNow.current === "watching";
    dropSpare();
    // The take's id, made when the panel opened; the recording goes under it too.
    const open = openTake.current;
    const takeId = open?.id ?? newId();
    if (open) open.stopped = true;
    // Live English is awaited only for a take its session is still serving, whose hands were seen to rise.
    const session = open?.session ?? null;
    const fromLive = session ? session.stop() : Promise.resolve(null);
    const from = clockFrom.current;
    const cap = running.maxMs;
    const totalMs = from !== null ? Math.max(0, cap - Math.max(0, from - running.at)) : cap;
    setFinalClock({ signingMs: from !== null ? Math.min(totalMs, Math.max(0, dev.now() - from)) : 0, totalMs });
    let result: TakeResult;
    try {
      result = await running.r.stop();
    } catch {
      result = { status: "failed", code: "recorder_failed" };
    }
    if (recorder.current !== running) return; // the panel closed meanwhile
    // A take whose session was never told where it starts (Done while the tracker was still loading) has no live
    // English to wait for: its stop answers at once, and takeWhy() says no_rise. It goes by its recording.
    if (session && open && !open.rose && !unseen) await fromLive;
    if (recorder.current !== running) return;
    const missed = session && open && !open.rose ? session.takeWhy() : null;
    const byLive = session !== null && session.why() === null && !unseen && missed === null;
    if (!byLive) setLiveText(NO_TEXT);
    if (result.status === "take") {
      const cut = result.endedBy === "stopped" || result.endedBy === "maxReached" ? null : result.endedBy;
      const take = { ...result.take, id: takeId };
      if (unseen) return dispatch({ type: "noHandsSeen", take, cut });
      dispatch({ type: "takeEnded", take, cut, live: byLive });
    } else {
      const code = failureCode(result, why);
      if (!code) return;
      if (!byLive) return dispatch({ type: "failed", code });
      // The recording failed, but live may still have the English: the take goes on with no clip, or the error shows.
      const kept: Take = result.status === "failed" && result.code === "tooLarge"
        ? { ...result.take, id: takeId }
        : { id: takeId, blob: new Blob([]), mimeType: "", durationMs: Math.max(0, dev.now() - running.at) };
      const cut = why === "failed" || why === null ? null : why;
      dispatch({ type: "takeEnded", take: kept, cut, live: true, noRecording: code });
    }
    if (!byLive) return;
    const english = await fromLive;
    if (english) {
      setCameLive(true);
      dispatch({ type: "translated", by: "live", translation: liveTranslation(takeId, english, running.at) });
    } else {
      setLiveText(NO_TEXT);
      dispatch({ type: "liveMissed", takeId });
    }
  }, []);

  const tap = useCallback(() => {
    const { stage } = live.current.state;
    const { deps: d } = live.current;
    if (stage === "idle" || stage === "done") send({ type: "open", after: d.after, intent: d.intent, preset: d.initialPreset, language: d.language ?? "en" });
    else if (stage === "camera" || stage === "signing") void finish(null);
  }, [finish, send]);

  // ------------------------------------------------------------------ the camera, the recordings and the hands
  const cameraWanted = state.stage === "camera" || state.stage === "signing";
  useEffect(() => {
    if (!cameraWanted) return;
    const dev = live.current.devices;
    let gone = false;
    let opened: MediaStream | null = null;
    let looking: ReturnType<typeof setInterval> | undefined;
    let spareFailed = false;
    ended.current = false;
    clockFrom.current = null;
    // The take and its live session, before the camera: admission takes about two seconds.
    const take = beginTake();
    setHands(dev.handTracker ? "loading" : "none");
    setEnding(false);
    setHandsHint(false);
    setRecording(false);

    /** Starts a recording on the camera. Its cap and interruptions end the take only while it is the take's. */
    const record = (s: MediaStream): Running => {
      // The time left as it is known now: an answer that comes later changes the next recording, not this one.
      const maxMs = takeCap(live.current.deps.maxTakeMs);
      const running: Running = { r: null as unknown as TakeRecorder, at: dev.now(), maxMs };
      running.r = dev.createRecorder(s, {
        maxMs,
        onMaxReached: () => { if (recorder.current === running) void finish(null); },
        onInterrupted: (why) => {
          if (recorder.current === running) void finish(why);
          else if (spare.current === running) {
            // A second recording that fails is let go; the first carries on alone.
            spareFailed = true;
            dropSpare();
          }
        },
      });
      running.r.start();
      return running;
    };

    /** Starts the second recording, or starts it over. If it cannot be made, the first carries on alone. */
    const recordSpare = (s: MediaStream) => {
      dropSpare();
      try {
        spare.current = record(s);
      } catch {
        spareFailed = true;
      }
    };

    /**
     * Keeps one recording for a take that starts at `at`: the second if it began at least SPARE_LEAD_MS before then,
     * else the first; the other is dropped.
     */
    const keepFor = (at: number) => {
      const choice = spare.current && spare.current.at <= at - SPARE_LEAD_MS ? spare.current : recorder.current;
      if (choice !== recorder.current) recorder.current?.r.cancel();
      if (choice !== spare.current) spare.current?.r.cancel();
      recorder.current = choice;
      spare.current = null;
    };

    /**
     * The hands rose at `riseAt`; null when that is not known, as they were already up at the tracker's first look
     * (its files were still loading as the person began): the take then starts with the camera, so nothing signed
     * before the look is cut, from the recording or the live take.
     */
    const rose = (riseAt: number | null) => {
      const from = riseAt ?? recorder.current?.at ?? dev.now();
      keepFor(from);
      clockFrom.current = from;
      if (riseAt === null) take.session?.startFrom(from);
      else take.session?.handsRose(riseAt);
      take.rose = true;
      dispatch({ type: "handsRose" });
    };

    /**
     * The tracker counts as working, and "no hands" can be said, only from its first usable look. One that gives no
     * usable look for as long as the hint waits, or that stops giving them for TRACKER_LOST_MS before any rise, is no
     * tracker: the take then runs as if there were none.
     */
    const watch = (tracker: HandTracker) => {
      // The camera's start: the longer the tracker was blind since, the longer the hands must be seen down before a
      // rise counts as known (handActivity.ts, downSeen).
      let activity: HandActivity = { ...initialHandActivity, cameraAtMs: recorder.current?.at ?? null };
      let lastUsable: number | null = null;
      const from = dev.now();
      looking = setInterval(() => {
        const video = videoRef.current;
        if (!video || !opened) return;
        const t = dev.now();
        const frame = tracker.detect(video, t);
        if (live.current.state.stage !== "camera" || ended.current) return clearInterval(looking);
        if (frame.unusable) {
          if (lastUsable === null ? t - from >= RESTART_MS : t - lastUsable >= TRACKER_LOST_MS) {
            clearInterval(looking);
            // A hand coming up when the tracker was lost may be the first sign: keep from before it began to rise.
            if (lastUsable !== null) keepFor(activity.sinceMs ?? lastUsable);
            noTracker();
          }
          return;
        }
        if (lastUsable === null) setHands("watching");
        lastUsable = t;
        const downBefore = activity.downSeen;
        activity = reduceHandActivity(activity, frame);
        setHandsHint(activity.hint);
        if (!downBefore && activity.downSeen) {
          // The hands are known to be down: a rise from now is seen as it happens. The timer waits for it (until now it
          // ran from the camera's start), and the live line keeps only the moments before it.
          clockFrom.current = null;
          take.session?.tracking();
        }
        if (activity.phase === "signing") {
          clearInterval(looking);
          return rose(activity.riseAtMs);
        }
        // Never start over while a hand is coming up: that recording may be the take.
        if (activity.sinceMs !== null || spareFailed) return;
        const since = spare.current?.at ?? activity.startMs ?? t;
        if (t - since >= RESTART_MS) recordSpare(opened);
      }, LOOK_MS);
    };

    /** No tracker, or none that works: the take is the whole first recording, and the timer runs from its start. */
    const noTracker = () => {
      setHands("none");
      setHandsHint(false);
      clockFrom.current = recorder.current?.at ?? dev.now();
      if (live.current.state.stage === "camera") {
        take.session?.startFrom(clockFrom.current);
        take.rose = true;
        dispatch({ type: "handsRose" });
      }
    };

    dev.openCamera().then(
      (s) => {
        if (gone) return stopTracks(s);
        opened = s;
        setStream(s);
        take.session?.useCamera(s);
        recorder.current = record(s);
        setRecording(true);
        if (!dev.handTracker) return noTracker();
        setHands("loading");
        clockFrom.current = recorder.current.at;
        dev.handTracker().then(
          (tracker) => { if (!gone && live.current.state.stage === "camera" && !ended.current) watch(tracker); },
          () => { if (!gone && !ended.current) noTracker(); },
        );
      },
      (e: unknown) => {
        if (gone) return;
        dispatch({ type: "failed", code: e instanceof CameraError ? CAMERA_CODES[e.code] : "camera_busy", retry: null });
      },
    );

    return () => {
      gone = true;
      clearInterval(looking);
      dropSpare();
      recorder.current?.r.cancel();
      recorder.current = null;
      stopTracks(opened);
      setStream(null);
      setRecording(false);
      // A panel left with no Done (its camera failed, then Back, or another way out) lets its take go, so the session
      // is free for the next one; the same panel drawn again at once (React's development double mount) keeps it.
      setTimeout(() => {
        if (openTake.current !== take || take.stopped) return;
        const { stage } = live.current.state;
        if (stage === "camera" || stage === "signing") return;
        take.stopped = true;
        openTake.current = null;
        void take.session?.stop();
        setLiveText(NO_TEXT);
      }, 0);
    };
  }, [cameraWanted, finish, setHands]);

  // ------------------------------------------------------------------ the clocks
  // Shaping that may end in typing shows the translating panel, whose clock runs on.
  const waiting = state.stage === "translating" || (state.stage === "shaping" && mayType(state));
  const ticking = cameraWanted || waiting;
  useEffect(() => {
    // Any stage between two sends that is not a wait (an error card, Try again on it among them): the next send's
    // clock starts from 0.
    if (!waiting) return setWaitingFrom(null);
    if (state.stage !== "translating") return;
    // A recording held after a refusal, and then sent once more from there, straight from translating: one wait, so
    // its clock runs on. Any other new send starts it from 0.
    const pending = state.pending;
    const sameWait = (w: { pending: Pending | null } | null) => w?.pending && pending && w.pending.take === pending.take && (w.pending.refused || pending.refused);
    setWaitingFrom((w) => (w && sameWait(w) ? { ...w, pending } : { pending, at: live.current.devices.now() }));
  }, [waiting, state.stage, state.pending]);
  // A refused recording held for another backend: if none takes it in time, its error shows.
  const heldRefusal = state.stage === "translating" && state.pending?.refused !== undefined;
  useEffect(() => {
    if (!heldRefusal) return;
    const timer = setTimeout(() => dispatch({ type: "release" }), HOLD_REFUSED_MS);
    return () => clearTimeout(timer);
  }, [heldRefusal]);
  useEffect(() => {
    if (!ticking) return;
    setNow(live.current.devices.now());
    const timer = setInterval(() => setNow(live.current.devices.now()), 250);
    return () => clearInterval(timer);
  }, [ticking]);

  // ------------------------------------------------------------------ the network
  // Each call is made once for the state that asked for it: React's development double mount runs effects twice, and
  // a second translate would be billed twice.
  // `sending` is the stage and send number last asked for: a change to the state while it waits (a slow mark) never
  // sends it again.
  const asked = useRef<{ pending: unknown; seq: number; sending: string | null; language: number; back: number }>({ pending: null, seq: 0, sending: null, language: 0, back: 0 });

  useEffect(() => {
    const pending = state.pending;
    // Only a take that goes by its recording is sent: a live take waits for its English, and is sent only if none comes.
    if (!sendsRecording(state) || !pending || asked.current.pending === pending) return;
    asked.current.pending = pending;
    const { backend, names } = live.current.deps;
    backend.translate(pending.take, { hint: buildHint(names) }).then(
      (translation) => dispatch({ type: "translated", translation }),
      (e: unknown) => {
        const code = e instanceof BackendError ? e.code : "network";
        // After a timeout the server's job is gone, so a retry is a new take.
        const retry = code === "timeout" ? { type: "takeEnded" as const, take: { ...pending.take, id: newId() }, cut: pending.cut } : undefined;
        const hold = live.current.deps.holdRefused === true;
        if (live.current.state.pending === pending) dispatch({ type: "failed", code, ...(retry ? { retry } : {}), ...(hold ? { hold } : {}) });
      },
    );
  }, [state.stage, state.pending]);

  useEffect(() => {
    if (state.stage !== "shaping" || asked.current.seq === state.shapeSeq) return;
    const seq = (asked.current.seq = state.shapeSeq);
    const { backend, names, signs } = live.current.deps;
    // Only the takes after English the person already edited are shaped.
    const takes = shapingTakes(state);
    const confidences = takes.map((t) => t.translation.confidence).filter((c): c is number => c !== null);
    const hints = signsForShaping(signs ?? []);
    const input = {
      phrases: takes.flatMap((t) => t.translation.phrases),
      confidence: confidences.length ? Math.min(...confidences) : null,
      drafts: shapingDrafts(takes),
      preset: state.preset,
      names: namesForShaping(names),
      // Sent only when there are some, so an app with none works with a server from before My signs.
      ...(hints.length ? { signs: hints } : {}),
    };
    // Not shaped at all (adding a sign): the English as translated, at once, with no call.
    if (live.current.deps.shaping === false) return dispatch({ type: "shaped", shaped: unshaped(input), seq });
    // Shaping never loses the English: if it fails, the English as translated is kept.
    backend.shape(input).then(
      (shaped) => dispatch({ type: "shaped", shaped, seq }),
      () => dispatch({ type: "shaped", shaped: unshaped(input), seq }),
    );
  }, [state]);

  // Another language, made from the English as it stands, once for each request. The translation back is asked with
  // it only when the check panel shows: never before typing right away.
  useEffect(() => {
    const other = state.other;
    if (!other || other.result !== "making" || asked.current.language === other.seq) return;
    if (state.stage !== "check" && state.stage !== "shaping") return;
    const seq = (asked.current.language = other.seq);
    const withBack = state.stage === "check";
    const { backend, names } = live.current.deps;
    backend.translateTo({ english: other.english, language: other.language, names: namesForShaping(names), withBack }).then(
      (result) => dispatch({ type: "inLanguage", seq, result, withBack }),
      () => dispatch({ type: "inLanguage", seq, result: null, withBack }),
    );
  }, [state]);

  useEffect(() => {
    const other = state.other;
    if (state.stage !== "check" || !other || other.back !== "asking" || typeof other.result !== "object" || asked.current.back === other.seq) return;
    const seq = (asked.current.back = other.seq);
    live.current.deps.backend.translateBack({ text: other.result.text, language: other.language }).then(
      (back) => dispatch({ type: "backMade", seq, back }),
      () => dispatch({ type: "backMade", seq, back: null }),
    );
  }, [state]);

  // The model's answer about the message (a subject, perhaps one question) is asked for ahead, once for each English the
  // message has, as the check panel shows, so a click on a destination that asks has it already. A call is kept until
  // the English changes, and the click that comes before it is back waits on that same call: never a second for the
  // same English. Type and Copy never ask.
  // The answer is kept with its key once it is in: if it came while the panel was elsewhere (the camera, the done panel)
  // and so was not taken, it is taken when the check panel is back (a quick Sign more then Escape, the note's Check).
  const ahead = useRef<{ key: string; promise: Promise<Prepared>; value: Prepared | null } | null>(null);
  const askNow = (english: string, destination: Destination, s: SessionState) => {
    const call = live.current.deps.backend.prepare({ english, doubtful: doubtfulIn(s), drafts: draftsForQuestion(s), destination, ...(s.asked ? { asked: true } : {}) });
    return Promise.resolve(call).catch((): Prepared => ({ question: null, subject: null }));
  };
  const messageKey = (s: SessionState) => `${s.takes[0]?.take.id ?? ""}\u0000${finalEnglish(s)}`;
  useEffect(() => {
    if (state.stage !== "check" || state.question) return;
    const { destinations, prepareAhead } = live.current.deps;
    const destination = destinations ? prepareAheadFor(state, destinations, prepareAhead ?? "lead") : null;
    const english = finalEnglish(state);
    if (!destination || !english.trim() || state.held?.english === english) return;
    const key = messageKey(state);
    const kept = ahead.current;
    if (kept?.key === key) {
      // Asked already for this English: not again. Its answer, if it is in, is taken now.
      if (kept.value) dispatch({ type: "held", english, prepared: kept.value });
      return;
    }
    const promise = askNow(english, destination, state);
    const entry = { key, promise, value: null as Prepared | null };
    ahead.current = entry;
    void promise.then((prepared) => {
      entry.value = prepared;
      dispatch({ type: "held", english, prepared });
    });
  }, [state]);

  useEffect(() => {
    if (state.stage !== "preparing" || !state.destination || asked.current.sending === `preparing:${state.sendSeq}`) return;
    asked.current.sending = `preparing:${state.sendSeq}`;
    const seq = state.sendSeq;
    const key = messageKey(state);
    const promise = ahead.current?.key === key ? ahead.current.promise : askNow(finalEnglish(state), state.destination, state);
    void promise.then((prepared) => dispatch({ type: "prepared", prepared, seq }));
  }, [state]);

  useEffect(() => {
    if (state.stage !== "sending" || !state.destination || asked.current.sending === `sending:${state.sendSeq}`) return;
    asked.current.sending = `sending:${state.sendSeq}`;
    const seq = state.sendSeq;
    live.current.deps.onSend(state.destination, sentText(state, state.destination), state).then(
      (outcome) => {
        if (outcome?.notSent) return dispatch({ type: "notSent", seq });
        dispatch({ type: "sent", seq, onClipboard: outcome?.onClipboard === true, firstKept: outcome?.firstKept === true, firstRemoved: outcome?.firstRemoved === true, spoken: outcome?.spoken ? "making" : null });
        outcome?.spoken?.then(
          (made) => dispatch({ type: "spokenKnown", seq, outcome: made }),
          () => dispatch({ type: "spokenKnown", seq, outcome: "failed" }),
        );
      },
      (error: unknown) => {
        if (live.current.state.stage !== "sending" || live.current.state.sendSeq !== seq) return;
        // An invitation with no video messages left, a link without video whose spoken version cannot be made now, or
        // an invitation or browser version no longer open: sending again would be refused again, so no Try again.
        if (error instanceof BackendError && NO_RETRY.has(error.code)) dispatch({ type: "failed", code: error.code, retry: null });
        else dispatch({ type: "failed", code: "send_failed" });
      },
    );
  }, [state]);

  // A send that goes on past SLOW_SEND_MS is marked slow, so the panel can offer the way back. Never a failure, and
  // never a second try: what went out may have arrived.
  useEffect(() => {
    if (state.stage !== "sending") return;
    const seq = state.sendSeq;
    const timer = setTimeout(() => dispatch({ type: "sendSlow", seq }), SLOW_SEND_MS);
    return () => clearTimeout(timer);
  }, [state.stage, state.sendSeq]);

  const from = cameraWanted ? clockFrom.current : null;
  const cap = cameraWanted && recorder.current ? recorder.current.maxMs : capNow;
  const totalMs = from !== null && recorder.current ? Math.max(0, cap - Math.max(0, from - recorder.current.at)) : cap;
  const signingMs = from !== null ? Math.min(totalMs, Math.max(0, now - from)) : 0;
  // In translating, a clock left from an earlier take is not used; shaping runs on from the take just translated.
  const fresh = state.stage === "translating" ? waitingFrom?.pending === state.pending : waiting;
  const waitingMs = fresh && waitingFrom ? Math.max(0, now - waitingFrom.at) : 0;
  // After Done the camera panel stays while the live English is finished, and while it is shaped to be typed.
  const finishing = (state.stage === "translating" && state.pending?.by === "live") || (state.stage === "shaping" && mayType(state) && cameLive);
  const slowTake = liveFor !== null && ((state.stage === "translating" && state.pending?.by === "recording") || (state.stage === "shaping" && mayType(state) && !cameLive));
  const liveView = liveFor && (cameraWanted || finishing) ? { text: liveFor.off ? NO_TEXT : liveText, off: liveFor.off } : null;
  const view: SessionView = {
    stream, videoRef, hands, handsHint, recording, signingMs, totalMs, waitingMs, ending, canSign,
    live: liveView, finishing, slowTake,
    ...(finishing ? { ...finalClock, recording: false, ending: true } : {}),
  };
  const liftCap = useCallback(() => {
    const running = recorder.current;
    if (!running || ended.current || running.maxMs >= MAX_TAKE_MS) return;
    running.maxMs = MAX_TAKE_MS;
    running.r.liftCap();
    setNow(live.current.devices.now());
  }, []);
  const letGoIfWaiting = useCallback(() => {
    if (live.current.state.stage !== "camera" || openTake.current?.rose) return false;
    send({ type: "cancel" });
    return true;
  }, [send]);
  return { state, send, tap, letGoIfWaiting, liftCap, view };
}
