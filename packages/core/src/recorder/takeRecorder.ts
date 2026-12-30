// Records one take from the camera: video only, in 250 ms slices, at most 30 seconds.
//
// A take is never lost quietly. What can go wrong, and what then: a hidden tab starves the encoder, so the take ends
// where the tab was hidden; a lost camera, a camera muted for a second (another app took it; the take ends where the
// mute began), an error from MediaRecorder, or a recorder that stops by itself each end it, and what was recorded is
// kept if it holds media; durationMs is never over maxMs; a take under 300 ms is a tap, not a take, and is cancelled;
// a stop that is never answered is waited on for STOP_WAIT_MS, then the data already handed over is used, if it holds
// media; a take over MAX_TAKE_BYTES is handed back marked tooLarge. Whether data holds media is read from the file's structure (container.ts): in Chromium an MP4
// arrives as a 731-byte header near 5 s and everything else only at the stop, whatever the slice length.
//
// The recorder never stops the camera's tracks: whoever opened the camera does.
import { MAX_TAKE_BYTES, SIGNSPEAK } from "../signspeak/settings";
import type { Take } from "../types";
import { holdsMedia } from "./container";
import { pickRecorderMime } from "./mime";

export const SLICE_MS = 250;
export const MAX_TAKE_MS = 30_000;
export const MIN_TAKE_MS = 300;
export const STOP_WAIT_MS = 2000;
/** How long the camera may stay muted before the take ends. */
export const MUTED_MS = 1000;

/** What ended a take. `failed`: an error from MediaRecorder, or a stop nobody asked for. */
export type TakeEnd = "stopped" | "maxReached" | "hidden" | "cameraLost" | "cameraMuted" | "failed";
export type Interruption = "hidden" | "cameraLost" | "cameraMuted" | "failed";
/**
 * Why there is nothing to send. `stalled`: the stop was never answered and no media had come; `empty`: it was
 * answered with no media; `recorder_failed`: MediaRecorder would not start, or failed with no media; `cameraLost`:
 * the camera had ended before the take began; `unsupported`: this browser records no type our server takes.
 */
export type RecorderFailure = "unsupported" | "recorder_failed" | "cameraLost" | "empty" | "stalled";

/**
 * How a take came out. `take`: something to send, with what ended it (a take cut short is kept, so the signer can
 * choose). `cancelled`: cancel() was called first, or it was under MIN_TAKE_MS; nothing to send and nothing to say.
 * `failed`: nothing to send, with a code to show; `tooLarge` keeps the take, which the server would refuse.
 */
export type TakeResult =
  | { status: "take"; take: Take; endedBy: TakeEnd }
  | { status: "cancelled"; reason: "cancelled" | "tooShort" }
  | { status: "failed"; code: RecorderFailure }
  | { status: "failed"; code: "tooLarge"; take: Take; endedBy: TakeEnd };

export interface TakeRecorderOptions {
  maxMs?: number;
  /** The take reached maxMs and stopped itself; stop() gives it. */
  onMaxReached?: () => void;
  /** The take ended by itself for another reason; stop() gives the result. */
  onInterrupted?: (why: Interruption) => void;
}

export interface TakeRecorder {
  start(): void;
  /**
   * The first of stop() and cancel() decides the result; calling either again changes nothing. `cutTailMs` drops a
   * WebM's slices from the last moments; it is ignored for MP4, whose media all arrives in one piece at the stop.
   */
  stop(opts?: { cutTailMs?: number }): Promise<TakeResult>;
  cancel(): void;
  elapsedMs(): number;
  /**
   * The cap set at the start no longer applies (the desktop app: the take's recording now goes to the person's own
   * key, where no invitation's seconds count): the take may run to MAX_TAKE_MS from its start() call. Never lowers a
   * cap, and never past MAX_TAKE_MS; after the end it changes nothing.
   */
  liftCap(): void;
  /**
   * Our server reserved this much for the take (its live session's "started" answer): the take may run no longer,
   * from its start() call, and ends at once if it already has. The one way a running take's cap goes down: from what
   * was reserved for it, never from a read of the time left. Never raises a cap; after the end it changes nothing.
   */
  capAt(ms: number): void;
}

export function createTakeRecorder(stream: MediaStream, opts: TakeRecorderOptions = {}): TakeRecorder {
  let maxMs = opts.maxMs ?? MAX_TAKE_MS;
  const videoTracks = stream.getVideoTracks();
  // All times come from performance.now(), which never jumps with the wall clock.
  const now = () => performance.now();

  let state: "idle" | "recording" | "ended" = "idle";
  let recorder: MediaRecorder | null = null;
  let mimeType = "";
  let extension: "mp4" | "webm" = "mp4";
  let startedAt = 0; // the recorder's start event, or the start() call until it comes
  let begun = false; // the start event came
  let endedAt = 0;
  let endedBy: TakeEnd = "stopped";
  let startFailure: RecorderFailure | null = null;
  let cancelled = false;
  let recorderStopped = false;
  let stopAnswered = false;
  const parts: { blob: Blob; at: number }[] = [];
  let stopped: Promise<void> = Promise.resolve();
  let result: Promise<TakeResult> | null = null;
  let capTimer: ReturnType<typeof setTimeout> | undefined;
  /** When start() was called: the cap counts from here. */
  let armedAt = 0;
  const armCap = (ms: number) => {
    clearTimeout(capTimer);
    capTimer = setTimeout(() => { if (end("maxReached")) opts.onMaxReached?.(); }, ms);
  };
  let mutedTimer: ReturnType<typeof setTimeout> | undefined;

  const onVisibility = () => { if (document.hidden) interrupt("hidden"); };
  const onTrackEnded = () => interrupt("cameraLost");
  // No frames come while the camera is muted, so a take ended by it ends where the mute began (in Chromium: muted
  // 2.0 s in, ended at 3.0 s, a file of 1.96 s).
  const onMute = () => {
    clearTimeout(mutedTimer);
    const mutedAt = now();
    mutedTimer = setTimeout(() => interrupt("cameraMuted", mutedAt), MUTED_MS);
  };
  const onUnmute = () => clearTimeout(mutedTimer);
  const onError = () => interrupt("failed");
  const onStop = () => {
    recorderStopped = true;
    // A recorder that stops without being asked lost its tracks, or broke.
    if (state === "recording") interrupt(videoTracks.some((t) => t.readyState === "ended") ? "cameraLost" : "failed");
  };
  // durationMs runs from the start event, which marks the first frame: with a first frame 1 s late, Chromium made a
  // 2.97 s file that was 4.01 s from the call and 2.95 s from the event. The cap does not move with it (see start()).
  // When the page itself is busy the event comes late too (850 ms behind a page busy for 800 ms), and durationMs then
  // undercounts the file by as much.
  const onStart = () => {
    if (state !== "recording" || begun) return;
    begun = true;
    startedAt = now();
  };
  const onData = (e: BlobEvent) => { if (e.data.size > 0) parts.push({ blob: e.data, at: now() }); };

  function detach() {
    clearTimeout(capTimer);
    clearTimeout(mutedTimer);
    document.removeEventListener("visibilitychange", onVisibility);
    for (const t of videoTracks) {
      t.removeEventListener("ended", onTrackEnded);
      t.removeEventListener("mute", onMute);
      t.removeEventListener("unmute", onUnmute);
    }
  }

  /** Ends the recording once; false if it had already ended. */
  function end(why: TakeEnd, at = now()): boolean {
    if (state !== "recording") return false;
    state = "ended";
    endedAt = Math.max(at, startedAt);
    endedBy = why;
    detach();
    const r = recorder!;
    stopped = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, STOP_WAIT_MS);
      const answered = () => { stopAnswered = true; clearTimeout(timer); resolve(); };
      if (recorderStopped) return answered();
      r.addEventListener("stop", answered, { once: true });
      // After an error the recorder is already inactive, and its last data and stop event are still to come.
      if (r.state !== "inactive") {
        try { r.stop(); } catch { answered(); }
      }
    });
    return true;
  }

  function interrupt(why: Interruption, at?: number) {
    if (end(why, at)) opts.onInterrupted?.(why);
  }

  function failToStart(code: RecorderFailure, why: Interruption) {
    state = "ended";
    startFailure = code;
    queueMicrotask(() => opts.onInterrupted?.(why));
  }

  async function settle(cutTailMs: number): Promise<TakeResult> {
    await stopped;
    if (cancelled) {
      parts.length = 0;
      return { status: "cancelled", reason: "cancelled" };
    }
    if (startFailure) return { status: "failed", code: startFailure };
    // A stop that was never answered: the encoder stalled, and the file covers only what was handed over.
    let until = stopAnswered ? endedAt : Math.min(endedAt, parts.at(-1)?.at ?? startedAt);
    let kept = parts;
    if (cutTailMs > 0 && extension === "webm") {
      kept = parts.filter((p, i) => i === 0 || p.at <= until - cutTailMs); // the first slice holds the file's header
      until = Math.min(until, kept.at(-1)?.at ?? startedAt);
    }
    const blob = new Blob(kept.map((p) => p.blob), { type: mimeType });
    const media = holdsMedia(new Uint8Array(await blob.arrayBuffer()), extension);
    if (!media && !stopAnswered) return { status: "failed", code: "stalled" };
    // Never over maxMs: the cap's timer fires a few milliseconds late every time (3001 to 3003 ms for a 3000 ms cap in
    // Chromium), and the server refuses a durationMs over 30,000. A timer held up by a busy page can still leave the
    // file slightly longer than durationMs; the server charges by what Sign-Speak bills, not by durationMs.
    const durationMs = Math.min(Math.round(until - startedAt), maxMs);
    if (durationMs < MIN_TAKE_MS) return { status: "cancelled", reason: "tooShort" };
    if (!media) return { status: "failed", code: endedBy === "failed" ? "recorder_failed" : "empty" };
    const take: Take = { id: crypto.randomUUID(), blob, mimeType, durationMs };
    if (blob.size > MAX_TAKE_BYTES) return { status: "failed", code: "tooLarge", take, endedBy };
    return { status: "take", take, endedBy };
  }

  return {
    start() {
      if (state !== "idle") return;
      if (!videoTracks.some((t) => t.readyState === "live")) return failToStart("cameraLost", "cameraLost");
      const picked = pickRecorderMime(SIGNSPEAK.mimeType);
      if (!picked) return failToStart("unsupported", "failed");
      ({ mimeType, extension } = picked);
      try {
        // Only the video tracks: no sound is recorded, whatever the stream holds.
        recorder = new MediaRecorder(new MediaStream(videoTracks), { mimeType, videoBitsPerSecond: SIGNSPEAK.bitsPerSecond });
        recorder.addEventListener("dataavailable", onData);
        recorder.addEventListener("error", onError);
        recorder.addEventListener("stop", onStop);
        recorder.addEventListener("start", onStart, { once: true });
        startedAt = now();
        recorder.start(SLICE_MS);
      } catch {
        return failToStart("recorder_failed", "failed");
      }
      state = "recording";
      document.addEventListener("visibilitychange", onVisibility);
      for (const t of videoTracks) {
        t.addEventListener("ended", onTrackEnded);
        t.addEventListener("mute", onMute);
        t.addEventListener("unmute", onUnmute);
        if (t.muted) onMute();
      }
      // Armed once, from the call: the file cannot begin before it, so a late start event never lets the file run
      // past maxMs. A late first frame makes the longest take a little shorter.
      armedAt = now();
      armCap(maxMs);
    },

    stop(o) {
      if (!result) {
        if (state === "idle") {
          state = "ended";
          result = Promise.resolve({ status: "cancelled", reason: "tooShort" });
        } else {
          end("stopped");
          result = settle(o?.cutTailMs ?? 0);
        }
      }
      return result;
    },

    cancel() {
      if (result) return;
      cancelled = true;
      if (state === "idle") state = "ended";
      end("stopped");
      result = settle(0);
    },

    liftCap() {
      if (maxMs >= MAX_TAKE_MS || state === "ended" || result) return;
      maxMs = MAX_TAKE_MS;
      if (state === "idle") return;
      armCap(Math.max(0, MAX_TAKE_MS - (now() - armedAt)));
    },

    capAt(ms) {
      if (!(ms < maxMs) || state === "ended" || result) return;
      maxMs = Math.max(0, ms);
      if (state === "idle") return;
      armCap(Math.max(0, maxMs - (now() - armedAt)));
    },

    elapsedMs() {
      if (!begun) return 0;
      const ms = (state === "recording" ? now() : endedAt) - startedAt;
      return Math.max(0, Math.min(ms, maxMs));
    },
  };
}
