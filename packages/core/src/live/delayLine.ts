// Holds the camera's frames from just before the hands rise until the live session can take them, then plays them
// into the session in order, catching up with the camera. Without it the signing done while the session waits for
// admission (about 2 seconds) is lost: Sign-Speak's preroll_frames did not recover it.
//
// Sign-Speak counts 30 received frames as one second. The line puts trackFps (30) frames on the track for
// every second of the camera, whatever
// the camera gives: a held picture (taken fps, 15, times a second) is drawn twice, a slower camera's last picture is
// drawn again once level, and while catching up a second of the camera is still 30 frames, sent in 1 / catchUp of a
// second. Sign-Speak then sees the signing at its true speed, and its seconds times trackFps are the number of the frame
// sent, which the line maps back to the camera's time.
//
// While the line holds, waiting for slr.start, it still puts trackFps blank frames a second on the track: none shows a
// picture newer than the first held one, and Sign-Speak's clock, which starts at slr.start, never counts them. They were
// added on 2026-12-17, when a page that sent no frame was not admitted in time, on a guess that a call is admitted only
// once video comes. Sign-Speak said on 2026-12-22 that admission does not wait for video; they are kept, as they cost
// nothing.
//
// createDelayLine is the timing, over any kind of frame, so it can be tested with fake timers. createCameraFrames is
// the browser's half. It rests only on what Chromium, Firefox and Safari all have: a muted <video> playing the camera
// stream, canvas drawImage and toBlob (JPEG), createImageBitmap from a Blob, and canvas captureStream() for the track
// the session sends. Timers drive it, and a hidden tab throttles timers: the engine ends a take when the page is hidden,
// and the line tells it is behind when the frames it owes the track pass maxSlipMs.

export interface DelaySettings {
  /**
   * Played from this long before the rise, so the first sign is whole. Kept short: Sign-Speak makes up words for the
   * time before the signing, and the first draft shown must not be one of them (see SHOW_DRAFT in events.ts).
   */
  beforeRiseMs: number;
  /**
   * Kept while waiting for the rise, once the tracker is looking (keepRecent): it tells of a rise 150 to 300 ms after
   * it, so more than beforeRiseMs. Until then every frame from the camera's start is kept, up to maxHeldMs: a take
   * whose rise is not known (no tracker yet, or the hands already up at its first look) starts there.
   */
  watchMs: number;
  /**
   * Pictures taken a second to be held. Each is drawn on the track trackFps / fps times, evenly: Sign-Speak recognizes
   * at 15 a second unless the session asks for 30, so 30 distinct pictures would cost twice the memory and encoding
   * for nothing it sees.
   */
  fps: number;
  /** Frames on the track for each second of the camera: Sign-Speak's clock counts the frames it receives, 30 a second. */
  trackFps: number;
  /**
   * How much faster than the camera held frames are played: kept to on a schedule, and never more over any one second.
   * 1 plays them at camera speed.
   */
  catchUp: number;
  /**
   * A frame shown this far behind the schedule or less is made up (a late timer); further behind (a frame slow to
   * show), the schedule starts again from the last frame shown, so a stall is never made up in a rush.
   */
  makeUpMs: number;
  /**
   * No two frames go on the track closer than this, and late timers are made up only down to it. A merged frame is one
   * Sign-Speak does not count. Firefox's canvas capture merged frames drawn evenly closer than about 24 ms (none lost
   * at 40 a second, 1 of 420 at 42, 7 of 450 at 45); Chromium's merged none even at 60. At 25 the line has under 2 ms a
   * frame to make up late timers in, and Chromium caught up at only 1.10 times the camera on a live page; at 20 it
   * kept 1.25, and Firefox merged 0 to 3 frames of 400 while catching up (measured 2026-12-17).
   */
  minGapMs: number;
  /**
   * Once level, a timer that fires late leaves frames owed: Sign-Speak's clock behind the camera's until they are made
   * up. Owed past this much at once (a throttled page, not a stall), the take is told it is behind, rather than go on
   * quietly at a lower rate.
   */
  maxSlipMs: number;
  /**
   * The most that may be held behind the camera: what a take still being signed holds at slr.start at the latest, from
   * beforeRiseMs before the rise, LIVE.admitMs waiting for admission, LIVE.startedMs for our server to reserve the
   * take and LIVE.quietMs with the track still (0.5 + 8 + 3 + 0.1 seconds). Past it the take cannot be live, and
   * nothing more is taken. A take whose rise is not known holds from the camera's start: it is not live when told more
   * than START_FROM_MAX_MS (10.5 s, liveSession.ts) after it, so its stop stays within STOP_WORST_MS, and it can still
   * pass this while "started" is awaited, and then goes by its recording.
   */
  maxHeldMs: number;
}

export const DELAY: DelaySettings = {
  beforeRiseMs: 500, watchMs: 1600, fps: 15, trackFps: 30, catchUp: 1.25, makeUpMs: 200, minGapMs: 20, maxSlipMs: 1000, maxHeldMs: 11_600,
};

export interface FrameIO<F> {
  /** The camera's picture now, or null when there is none yet. */
  grab(): F | null;
  /** Puts a held picture on the track, as one frame. */
  show(frame: F): Promise<void> | void;
  /** Puts the last picture shown on the track again, as a new frame. */
  again(): void;
  /** The held picture shown next: it can be made ready (decoded) while the one before it is on the track. */
  prepare?(frame: F): void;
  /** Lets go of what prepare made ready and was not shown: the line was reset or closed. */
  forget?(): void;
  /**
   * The camera as it is, straight onto the track, as one frame. While watching, so the connection is warm when a take
   * starts; and once the line has caught up, so a frame is encoded only while it must be kept. Without it every frame
   * is held.
   */
  live?(): void;
  /**
   * A frame that shows no picture, while the line holds and slr.start is not yet sent, so that the track is not without
   * video while the call waits; no picture newer than the first held one may go before it. Without it nothing goes on
   * the track while holding.
   */
  blank?(): void;
}

export interface DelayLine {
  /**
   * Starts taking frames: every one from the start, up to maxHeldMs, until keepRecent; then the last watchMs; all of
   * them once holding.
   */
  watch(): void;
  /**
   * The tracker is looking and saw the hands down: a rise is told as it happens, so while watching only the last
   * watchMs are kept from now. Until reset.
   */
  keepRecent(): void;
  /**
   * Holds every frame from `fromMs` (the frames' clock) on, and every frame taken from now. Told before the line
   * watches, it holds from the first frame taken. Until play (or quiet), the track carries blank frames. From before the
   * last watchMs once the tracker is looking, from the oldest frame kept; from a time whose frames were let go past
   * maxHeldMs, it overflows.
   */
  hold(fromMs: number): void;
  /**
   * Plays the held frames in order, catching up with the camera; once caught up, the camera is drawn straight onto
   * the track and nothing more is encoded.
   */
  play(): void;
  /**
   * Stops the blank frames while holding, until play: called once slr.start may be sent (with LIVE.quietMs to wait),
   * as a frame drawn just before slr.start is still being encoded and
   * sent after it, and Sign-Speak would count it in the take, billed and shifting its clock off the camera's.
   */
  quiet(): void;
  /** When a frame last went on the track (the frames' clock), blank or not, since the last reset; null before any. */
  lastFrameAt(): number | null;
  /** Takes no more frames; resolves once every held frame has been shown, or the line is reset (at once when nothing is held). */
  drain(): Promise<void>;
  /**
   * At most `frames` frames go on the track from play, until reset: what our server reserved for the take, times
   * trackFps, as Sign-Speak bills the frames it receives. At the limit nothing more is drawn or taken, what is still
   * held is dropped, and a drain is done at once. Only ever lowered.
   */
  limit(frames: number): void;
  /** How far behind the camera the line is: from the oldest frame not yet shown to now. */
  heldMs(): number;
  /** How many frames are held, not yet shown. */
  held(): number;
  /** The span of what is held, from the oldest frame not yet shown to the newest: a drain plays it in this over catchUp. */
  pendingMs(): number;
  /** The time of the newest frame held or shown since the last reset, or null. */
  newestAt(): number | null;
  /** The frames' time of the first frame shown since the last reset, or null. */
  firstShownAt(): number | null;
  /** How many frames went on the track since play: Sign-Speak's clock is this over trackFps. */
  sent(): number;
  /**
   * Sign-Speak's seconds (seconds times trackFps is the number of the frame sent), as milliseconds of camera time from
   * the first frame shown: the camera time of the picture that frame showed.
   */
  cameraAt(seconds: number): number;
  /** Drops everything and stops taking frames. */
  reset(): void;
  close(): void;
}

interface Held<F> { at: number; frame: F }
/** A frame on the track: the camera time of the picture it shows, when it went on, and whether that picture is new. */
interface Sent { at: number; out: number; fresh: boolean }

export function createDelayLine<F>(
  io: FrameIO<F>,
  opts: {
    now: () => number;
    settings?: Partial<DelaySettings>;
    /**
     * Held past maxHeldMs, or, once level, more than maxSlipMs of frames owed at once (timers throttled, not one stall
     * made up); told once until reset.
     */
    onOverflow?: () => void;
    /** Each frame as it goes on the track: the camera time of its picture, and its number in Sign-Speak's seconds. */
    onShow?: (atMs: number, seconds: number) => void;
    /** Each frame taken to be kept. */
    onFrame?: () => void;
  },
): DelayLine {
  const cfg = { ...DELAY, ...opts.settings };
  const now = opts.now;
  /** One frame of the track: the camera time Sign-Speak's clock gives it. */
  const SLOT = 1000 / cfg.trackFps;
  let mode: "off" | "watching" | "holding" | "playing" = "off";
  let queue: Held<F>[] = [];
  let sampler: ReturnType<typeof setTimeout> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let overflowed = false;
  /** Caught up: the camera goes straight onto the track. */
  let straight = false;
  /** drain() was called: nothing more is taken until reset. */
  let ending = false;
  /** The most frames that may go on the track (limit), until reset. */
  let most = Infinity;
  /** quiet() was called while holding: no blank frames until play. */
  let quieted = false;
  /** keepRecent() was called: watching keeps only the last watchMs. */
  let recent = false;
  /** The newest frame let go while watching for want of room (past maxHeldMs, before keepRecent), or null. */
  let droppedAt: number | null = null;
  /** When a frame last went on the track. */
  let lastOut: number | null = null;
  /** Every frame on the track since play. Frame j stands for the camera at clock0 + j * SLOT: Sign-Speak's clock. */
  let sent: Sent[] = [];
  let clock0 = 0;
  /** Where the held frames' schedule counts from: a frame on the track, by number, and when it went on. */
  let anchor: { j: number; out: number } | null = null;
  /** Once level: how far Sign-Speak's clock was behind the camera's at the change-over, under half a slot. */
  let offset = 0;
  /**
   * Once level and behind (a timer fired late): where the make-up's schedule counts from, a frame by number and when it
   * went on. Null when level.
   */
  let makeUp: { j: number; out: number } | null = null;
  /** The last new picture on the track: its camera time, and when it went on. */
  let lastPicture: Sent | null = null;
  /** While watching or holding: when the next live or blank frame is due. */
  let watchDue = 0;
  /** When the next picture is taken: fps times a second, on a schedule, as a browser's setInterval keeps only whole milliseconds. */
  let sampleDue = 0;
  /** The held frame told to prepare. */
  let prepared: Held<F> | null = null;
  let drained: (() => void) | null = null;
  let draining: Promise<void> | null = null;

  const heldMs = () => (queue[0] ? Math.max(0, now() - queue[0].at) : 0);
  const clockAt = (j: number) => clock0 + j * SLOT;

  function put(at: number, out: number, fresh: boolean) {
    const j = sent.length;
    if (j === 0) clock0 = at;
    const frame = { at, out, fresh };
    sent.push(frame);
    lastOut = out;
    if (fresh) lastPicture = frame;
    anchor ??= { j, out };
    opts.onShow?.(at, j / cfg.trackFps);
  }

  function overflow() {
    if (overflowed) return;
    overflowed = true;
    opts.onOverflow?.();
  }

  /** When frame `j` goes on, on a schedule of catchUp times the track's rate counted from frame `a`. */
  const paced = (a: { j: number; out: number }, j: number) => a.out + ((j - a.j) * SLOT) / cfg.catchUp;

  /**
   * The limits every frame keeps: never within minGapMs of the last frame, and never so that any one second carries
   * more than catchUp seconds of Sign-Speak's clock (catchUp times trackFps frames).
   */
  function limits(j: number, due: number): number {
    due = Math.max(due, sent.at(-1)!.out + cfg.minGapMs);
    const c = clockAt(j);
    for (let i = j - 1; i >= 0; i--) {
      if (c - clockAt(i) > 1000 * cfg.catchUp) return Math.max(due, sent[i]!.out + 1000);
    }
    return due;
  }

  /**
   * When held frame number `j` may go on the track: on the schedule (catchUp times the camera from the anchor), never
   * before the camera time it stands for, and within the limits.
   */
  function heldDue(j: number, t: number, picture?: number): number {
    const last = sent.at(-1);
    if (!last || !anchor) return t;
    const c = clockAt(j);
    if (t - paced(anchor, j) > cfg.makeUpMs) anchor = { j: j - 1, out: last.out };
    let due = Math.max(paced(anchor, j), c);
    // A new picture never closer to the last one than half the camera's spacing between them.
    if (picture !== undefined && lastPicture) due = Math.max(due, lastPicture.out + (picture - lastPicture.at) / 2);
    return limits(j, due);
  }

  /**
   * Once level: frame `j` goes on when the camera reaches the time it stands for (later by the change-over's offset).
   * A timer that fires late leaves frames owed. They are made up, not dropped, so the track still carries trackFps
   * frames for each second of the camera: drawn at catchUp times the track's rate until the slots are level with the
   * camera again (0.3 s owed takes 1.2 s at 1.25), each the camera as it is when it goes on, within the limits. A
   * frame never goes on before the time its slot stands for; while frames are owed its picture is newer than that, by
   * what is still owed, and its own time is kept (put), so cameraAt, the rise and the phrase times stay the camera's.
   * Owed past maxSlipMs, the timers are throttled, not stalled: the take is told it is behind.
   */
  function liveDue(j: number, t: number): number {
    const level = clockAt(j) + offset;
    if (t - level > cfg.maxSlipMs) {
      overflow();
      return Infinity;
    }
    // Stalled again while making up: the schedule starts from this frame, so the stall is not made up in a rush.
    if (makeUp && t - paced(makeUp, j) > cfg.makeUpMs) makeUp = null;
    // Late by more than half a slot: frames are owed, and the make-up starts from this one, which goes on now.
    if (!makeUp && t - level > SLOT / 2) makeUp = { j, out: t };
    let due = level;
    if (makeUp) {
      const on = paced(makeUp, j);
      if (on <= level) makeUp = null;
      else due = on;
    }
    return limits(j, due);
  }

  function later(ms: number) {
    timer = setTimeout(pump, Math.max(0, Math.ceil(ms)));
  }

  function prepareHead() {
    const head = queue[0];
    if (!head || head === prepared) return;
    prepared = head;
    io.prepare?.(head.frame);
  }

  /** Level: nothing held, and the camera within half a slot of the clock (so the offset is under half a slot). */
  function goStraight(t: number, j: number) {
    straight = true;
    stopSampling();
    offset = Math.max(0, t - clockAt(j));
  }

  /** Puts the next frame on the track when it is due, and sets the timer for the one after. */
  function pump() {
    clearTimeout(timer);
    timer = undefined;
    if (busy) return;
    const t = now();
    if (mode === "watching" || mode === "holding") {
      // Watching, the camera as it is; holding, a blank frame, so the call is admitted and the connection kept warm,
      // until quiet.
      const draw = mode === "watching" ? io.live : quieted ? undefined : io.blank;
      if (!draw) return;
      if (t < watchDue) return later(watchDue - t);
      if (mode === "watching") io.live!();
      else io.blank!();
      lastOut = t;
      watchDue = t - watchDue > cfg.makeUpMs ? t + SLOT : watchDue + SLOT;
      return later(watchDue - t);
    }
    if (mode !== "playing" || overflowed) return;
    const j = sent.length;
    if (j >= most) {
      // The limit: nothing more on the track, so nothing more is taken or kept.
      stopSampling();
      queue = [];
      if (prepared) io.forget?.();
      prepared = null;
      if (ending) finishDrain();
      return;
    }
    const head = queue[0];
    if (straight) {
      // Stopped, even in a make-up: every frame drawn since the change-over was the camera as it went on, so the last
      // one already shows the camera at the stop and no picture is left out. Frames still owed would only add the
      // camera from after the stop, or repeats, billed and with nothing signed in them; Sign-Speak's clock ends short
      // of the camera by what was owed, and the phrase times still map by the pictures' own times.
      if (ending) return finishDrain();
      const due = liveDue(j, t);
      if (overflowed) return;
      if (due > t) return later(due - t);
      io.live!();
      put(t, t, true);
      return pump();
    }
    if (j === 0) {
      if (head) return showHeld(head);
      if (ending) finishDrain();
      return;
    }
    const c = clockAt(j);
    // The next picture, once Sign-Speak's clock is within half a frame of it; until then the last one again.
    if (head && head.at <= c + SLOT / 2) {
      const due = heldDue(j, t, head.at);
      return due > t ? later(due - t) : showHeld(head);
    }
    if (!head) {
      if (ending) return finishDrain();
      // Caught up: nothing held and the camera within half a frame of the clock. The camera goes straight on.
      if (io.live && t - c <= SLOT / 2 && heldDue(j, t, t) <= t) {
        goStraight(t, j);
        return pump();
      }
    }
    const due = heldDue(j, t);
    if (due > t) return later(due - t);
    io.again();
    put(sent.at(-1)!.at, t, false);
    prepareHead();
    pump();
  }

  /** Shows a held picture; the frames behind it wait for it, and only for it. */
  function showHeld(next: Held<F>) {
    queue.shift();
    busy = true;
    const done = () => {
      busy = false;
      if (mode !== "playing") return;
      put(next.at, now(), true);
      prepareHead();
      pump();
    };
    Promise.resolve()
      .then(() => io.show(next.frame))
      .then(done, done);
  }

  function startSampling() {
    sampleDue = now() + 1000 / cfg.fps;
    sampler = setTimeout(sample, Math.ceil(1000 / cfg.fps));
  }
  function stopSampling() {
    clearTimeout(sampler);
    sampler = undefined;
  }

  function sample() {
    const t = now();
    sampleDue = t - sampleDue > cfg.makeUpMs ? t + 1000 / cfg.fps : sampleDue + 1000 / cfg.fps;
    sampler = setTimeout(sample, Math.max(0, Math.ceil(sampleDue - t)));
    if (overflowed || straight) return;
    const frame = io.grab();
    if (frame === null) return;
    const at = now();
    queue.push({ at, frame });
    opts.onFrame?.();
    if (mode === "watching") {
      trimWatched(at);
    } else if (heldMs() > cfg.maxHeldMs) {
      overflow();
    }
    if (mode === "playing" && !busy) {
      prepareHead();
      pump();
    }
  }

  /** While watching: the last watchMs once the tracker is looking, else up to maxHeldMs. */
  function trimWatched(at: number) {
    const keep = recent ? cfg.watchMs : cfg.maxHeldMs;
    while (queue[0] && queue[0].at < at - keep) {
      const gone = queue.shift()!;
      if (!recent) droppedAt = gone.at;
    }
  }

  function finishDrain() {
    const resolve = drained;
    drained = null;
    draining = null;
    resolve?.();
  }

  function reset() {
    stopSampling();
    clearTimeout(timer);
    timer = undefined;
    mode = "off";
    queue = [];
    sent = [];
    clock0 = 0;
    anchor = null;
    lastPicture = null;
    offset = 0;
    makeUp = null;
    prepared = null;
    io.forget?.();
    overflowed = false;
    busy = false;
    straight = false;
    ending = false;
    most = Infinity;
    quieted = false;
    recent = false;
    droppedAt = null;
    lastOut = null;
    finishDrain();
  }

  return {
    watch() {
      if (sampler !== undefined || ending) return;
      if (mode === "off") mode = "watching";
      startSampling();
      if (mode === "watching") {
        watchDue = now();
        pump();
      }
    },
    keepRecent() {
      recent = true;
      if (mode === "watching") trimWatched(now());
    },
    hold(fromMs) {
      if (mode !== "watching" && mode !== "off") return;
      mode = "holding";
      clearTimeout(timer);
      timer = undefined;
      queue = queue.filter((held) => held.at >= fromMs);
      // Asked to hold from a time whose frames were let go for want of room: what is held would start late, so it is
      // more than the line can hold.
      if (droppedAt !== null && droppedAt >= fromMs) return overflow();
      watchDue = now();
      pump();
    },
    quiet() {
      if (mode !== "holding" || quieted) return;
      quieted = true;
      clearTimeout(timer);
      timer = undefined;
    },
    lastFrameAt: () => lastOut,
    play() {
      if (mode !== "holding") return;
      mode = "playing";
      prepareHead();
      pump();
    },
    drain() {
      if (mode !== "playing" && mode !== "holding") return Promise.resolve();
      stopSampling();
      ending = true;
      draining ??= new Promise<void>((resolve) => {
        drained = resolve;
      });
      const pending = draining;
      pump();
      return pending;
    },
    limit(frames) {
      most = Math.min(most, Math.max(0, Math.floor(frames)));
      if (mode === "playing" && !busy) pump();
    },
    heldMs,
    held: () => queue.length,
    pendingMs: () => (queue.length > 0 ? queue.at(-1)!.at - queue[0]!.at : 0),
    newestAt: () => queue.at(-1)?.at ?? sent.at(-1)?.at ?? null,
    firstShownAt: () => sent[0]?.at ?? null,
    sent: () => sent.length,
    cameraAt(seconds) {
      const first = sent[0];
      if (!first) return seconds * 1000;
      // Between two new pictures, the frames that drew the first again stand for the time between them.
      const j = seconds * cfg.trackFps;
      let a = 0;
      let b = -1;
      for (let i = 0; i < sent.length; i++) {
        if (!sent[i]!.fresh) continue;
        if (i <= j) a = i;
        else {
          b = i;
          break;
        }
      }
      const from = sent[a]!;
      const at = b >= 0 && j > a ? from.at + ((j - a) * (sent[b]!.at - from.at)) / (b - a) : from.at + (j - a) * SLOT;
      return Math.max(0, at - first.at);
    },
    reset,
    close: reset,
  };
}

/**
 * A held frame: the camera's picture at most this tall (never larger than the camera's own), as a JPEG of this
 * quality. Smaller pictures recognized slightly worse on three of three measured takes.
 */
export const HELD_FRAME = { height: 720, quality: 0.85 };

export interface CameraFrames {
  io: FrameIO<Promise<Blob | null>>;
  /** How held frames are being encoded: in the frame encoder worker once it answers, else with the canvas's toBlob. */
  encoder(): "worker" | "canvas";
  /** The track the session sends: what the line shows, drawn on a canvas. */
  track: MediaStreamTrack;
  /** The camera to take frames from; null when there is none. */
  useCamera(stream: MediaStream | null): void;
  close(): void;
}

/**
 * The browser's half of the line. Each frame taken is the camera's picture drawn at most HELD_FRAME.height tall and
 * kept as a JPEG, so a held frame costs its JPEG's bytes, not 4 bytes a pixel; it is decoded only as it is shown, one
 * at a time. Once the line has caught up, the camera is drawn straight onto the track (live), and nothing is encoded.
 *
 * The JPEG is made in the frame encoder worker (frameEncoder.ts) when the app serves it at `encoderUrl` from its own
 * origin: Chromium's encoders on the page wait for it to be idle and stalled up to 2.4 s on a busy page. Until the
 * worker answers, or when there is none, the canvas's toBlob encodes. Each answer carries its frame's id, so a slow
 * encode holds up no other; the line still shows frames in order, so the ones behind a slow one wait for it, and only
 * for it.
 *
 * The video and the canvases are on the page, out of sight, as a camera preview is: a browser may not paint a video
 * that is not on the page, nor send frames from a canvas that is not. Throws when the browser cannot make the track;
 * the session then fails with no_frames. If the video never gives a picture, no frame is taken: no_frames again.
 */
export function createCameraFrames(doc: Document = document, opts: { encoderUrl?: string } = {}): CameraFrames {
  const out = doc.createElement("canvas");
  if (typeof out.captureStream !== "function") throw new Error("canvas captureStream is not supported");
  out.width = 640;
  out.height = 360;
  const video = doc.createElement("video");
  video.muted = true;
  video.playsInline = true;
  const grabbed = doc.createElement("canvas");
  const box = doc.createElement("div");
  box.setAttribute("aria-hidden", "true");
  // Set through the style object, which a content security policy without 'unsafe-inline' allows.
  Object.assign(box.style, { position: "fixed", left: "0", top: "0", width: "1px", height: "1px", overflow: "hidden", opacity: "0", pointerEvents: "none", zIndex: "-1" });
  box.append(video, grabbed, out);
  (doc.body ?? doc.documentElement).append(box);
  const grabContext = grabbed.getContext("2d");
  const outContext = out.getContext("2d");
  // With no frame rate given, a frame is captured each time the canvas is drawn on: the line decides every frame.
  const track = out.captureStream().getVideoTracks()[0];
  if (!track) {
    box.remove();
    throw new Error("canvas captureStream gave no track");
  }
  // Signing is motion: an encoder that must give something gives resolution, not frames, which Sign-Speak counts.
  track.contentHint = "motion";

  const fit = (canvas: HTMLCanvasElement, width: number, height: number) => {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
  };
  // The worker: used once its test encode has worked; dropped, and toBlob used, if it fails. A picture it could not
  // encode comes back with its answer and is encoded here instead, so no held frame is lost to it. A worker that
  // failed once is retired: it gets no new frame, and goes once the frames already sent to it are back. Only a worker
  // that dies with pictures in flight loses those.
  let worker: Worker | null = null;
  let workerReady = false;
  /** A worker that failed a frame, kept until the frames sent to it are back. */
  let retired: Worker | null = null;
  let nextId = 0;
  const waiting = new Map<number, (blob: Blob | null) => void>();
  const dropWorker = () => {
    worker?.terminate();
    retired?.terminate();
    worker = null;
    retired = null;
    workerReady = false;
    for (const resolve of waiting.values()) resolve(null);
    waiting.clear();
  };
  const retire = (w: Worker) => {
    if (worker === w) {
      worker = null;
      workerReady = false;
      retired = w;
    }
    if (retired === w && waiting.size === 0) {
      w.terminate();
      retired = null;
    }
  };
  const onPage = doc.createElement("canvas");
  const onPageContext = onPage.getContext("2d");
  /** A picture the worker handed back, encoded here. */
  const encodeHere = (bitmap: ImageBitmap): Promise<Blob | null> => {
    if (!onPageContext) {
      bitmap.close();
      return Promise.resolve(null);
    }
    fit(onPage, bitmap.width, bitmap.height);
    onPageContext.drawImage(bitmap, 0, 0);
    bitmap.close();
    return new Promise<Blob | null>((resolve) => onPage.toBlob(resolve, "image/jpeg", HELD_FRAME.quality));
  };
  if (opts.encoderUrl && typeof Worker === "function" && typeof createImageBitmap === "function") {
    try {
      const w = new Worker(opts.encoderUrl);
      worker = w;
      w.onmessage = (e: MessageEvent<{ id: number; ready?: boolean; blob?: Blob | null; bitmap?: ImageBitmap }>) => {
        if (e.data.id === 0) {
          workerReady = e.data.ready === true;
          if (!workerReady) dropWorker();
          return;
        }
        const resolve = waiting.get(e.data.id);
        waiting.delete(e.data.id);
        if (e.data.blob) resolve?.(e.data.blob);
        else if (e.data.bitmap) {
          if (resolve) void encodeHere(e.data.bitmap).then(resolve, () => resolve(null));
          else e.data.bitmap.close();
        } else resolve?.(null);
        if (!e.data.blob || retired === w) retire(w);
      };
      w.onerror = dropWorker;
      w.postMessage({ id: 0 });
    } catch {
      dropWorker();
    }
  }
  const encode = (): Promise<Blob | null> => {
    const w = worker;
    if (w && workerReady) {
      const id = ++nextId;
      return createImageBitmap(grabbed).then(
        (bitmap) => new Promise<Blob | null>((resolve) => {
          if (worker !== w) return void encodeHere(bitmap).then(resolve, () => resolve(null));
          waiting.set(id, resolve);
          w.postMessage({ id, bitmap, quality: HELD_FRAME.quality }, [bitmap]);
        }),
        () => null,
      );
    }
    return new Promise<Blob | null>((resolve) => grabbed.toBlob(resolve, "image/jpeg", HELD_FRAME.quality));
  };

  const size = () => {
    const scale = Math.min(1, HELD_FRAME.height / video.videoHeight);
    return { width: Math.round(video.videoWidth * scale), height: Math.round(video.videoHeight * scale) };
  };
  // A video whose play() was refused stays paused on one picture: no frame is taken from it, so the take fails
  // with no_frames rather than sending a still.
  const ready = () => video.readyState >= 2 && video.videoWidth > 0 && !video.paused;

  // Held pictures decoded ahead (prepare), each once, until shown or let go (forget, close); the one on the track is
  // kept to be drawn again.
  const decodes = new Map<Promise<Blob | null>, Promise<ImageBitmap | null>>();
  let closed = false;
  const decode = (frame: Promise<Blob | null>) => {
    let bitmap = decodes.get(frame);
    if (!bitmap) {
      bitmap = frame.then((blob) => (blob ? createImageBitmap(blob) : null)).catch(() => null);
      decodes.set(frame, bitmap);
    }
    return bitmap;
  };
  /** Lets go of every picture made ready and not shown, those still decoding as soon as they are done. */
  const forget = () => {
    for (const bitmap of decodes.values()) void bitmap.then((b) => b?.close());
    decodes.clear();
  };
  let current: ImageBitmap | null = null;
  const drop = () => {
    current?.close();
    current = null;
  };
  /** The picture on the track, drawn again: a new frame. With none kept, the canvas as it is, drawn onto itself. */
  const again = () => {
    if (!outContext) return;
    if (current) outContext.drawImage(current, 0, 0);
    else outContext.drawImage(out, 0, 0);
  };
  /** A black frame: for a first held picture that cannot be shown, as the canvas may still show a newer one. */
  const blank = () => {
    if (!outContext) return;
    outContext.fillStyle = "#000";
    outContext.fillRect(0, 0, out.width, out.height);
  };

  return {
    io: {
      grab() {
        if (!ready() || !grabContext) return null;
        const { width, height } = size();
        fit(grabbed, width, height);
        grabContext.drawImage(video, 0, 0, width, height);
        // Both encoders copy the picture when called, so the canvas can be drawn on again at once.
        return encode();
      },
      prepare(frame) {
        if (!closed) void decode(frame);
      },
      forget,
      async show(frame) {
        // Taken from those made ready at once, so a forget while it decodes cannot let it go under the show.
        const decoding = decode(frame);
        decodes.delete(frame);
        const bitmap = await decoding;
        // Closed while it decoded: nothing is drawn, and the picture is let go.
        if (closed) return void bitmap?.close();
        // A picture that could not be kept or decoded: the last held one again, so the track still gets its frame;
        // black when there is none, since the canvas may show the camera from after the first held picture.
        if (!bitmap || !outContext) return current ? again() : blank();
        fit(out, bitmap.width, bitmap.height);
        outContext.drawImage(bitmap, 0, 0);
        drop();
        current = bitmap;
      },
      again,
      blank() {
        drop();
        // At the canvas's size as it is, which before the first held or live picture is the small one it starts at.
        // Drawn at the held pictures' size from the start, Chromium's encoder began at 320x180 and kept that through
        // a short take in 9 of 11 runs on our hosted page, all 5 on a quiet machine among them; starting small, it
        // sent the held pictures at 1280x720 from the first in 18 of 20 (the other two on a machine at load 96 and
        // 128), at the cost of a key frame as they start (2026-12-17).
        blank();
      },
      live() {
        if (!outContext) return;
        drop();
        // A camera with no picture yet: the track still gets its frame.
        if (!ready()) return again();
        const { width, height } = size();
        fit(out, width, height);
        outContext.drawImage(video, 0, 0, width, height);
      },
    },
    track,
    encoder: () => (worker && workerReady ? "worker" : "canvas"),
    useCamera(stream) {
      if (video.srcObject === stream) return;
      video.srcObject = stream;
      if (stream) void video.play().catch(() => {});
    },
    close() {
      closed = true;
      forget();
      dropWorker();
      drop();
      video.srcObject = null;
      track.stop();
      box.remove();
    },
  };
}
