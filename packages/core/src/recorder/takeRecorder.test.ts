import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { concat, mp4Header, mp4Media, webmCluster, webmHeader } from "../../test/fixtures/containers";
import { MAX_TAKE_BYTES, SIGNSPEAK } from "../signspeak/settings";
import { holdsMedia } from "./container";
import { createTakeRecorder, MAX_TAKE_MS, MUTED_MS, STOP_WAIT_MS } from "./takeRecorder";
import type { TakeResult } from "./takeRecorder";

// A MediaRecorder that hands over data the way Chromium's does, on the (fake) clock:
// - MP4 ignores the timeslice: a 731-byte header 5 seconds in, and all the media at stop(), then an empty part.
// - WebM hands over a cluster every timeslice, the first with the header.
// `bytesPerMs` sets how much media a moment makes. `stalled` stops the encoder: no more data, and stop() is never
// answered. fail() fires an error, then hands over what it holds (unless `dataOnError` is false) and stops.
class FakeRecorder extends EventTarget {
  static supported = ["video/mp4", "video/webm;codecs=h264"];
  static isTypeSupported = (t: string) => FakeRecorder.supported.includes(t);
  static last: FakeRecorder | null = null;
  static failOnStart = false;
  state: "inactive" | "recording" = "inactive";
  timeslice: number | undefined;
  bytesPerMs = 4;
  handed = 0;
  stalled = false;
  dataOnError = true;
  /** How long after start() the start event comes: the first frame is late, or the page is busy. */
  static startDelayMs = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private headerSent = false;
  private heldFrom = 0; // when the media not yet handed over began
  constructor(public stream: { getTracks(): FakeTrack[] }, public options: MediaRecorderOptions) {
    super();
    FakeRecorder.last = this;
  }
  get mp4() { return this.options.mimeType?.startsWith("video/mp4") ?? false; }
  start(timeslice?: number) {
    if (FakeRecorder.failOnStart) throw Object.assign(new Error("cannot encode"), { name: "NotSupportedError" });
    this.state = "recording";
    this.timeslice = timeslice;
    this.heldFrom = performance.now();
    const started = () => this.dispatchEvent(new Event("start"));
    if (FakeRecorder.startDelayMs > 0) this.timers.push(setTimeout(started, FakeRecorder.startDelayMs));
    else queueMicrotask(started);
    if (this.mp4) {
      this.timers.push(setTimeout(() => { if (!this.stalled) this.hand(mp4Header(), true); }, 5000));
    } else {
      this.timers.push(setInterval(() => { if (!this.stalled) this.hand(this.held()); }, timeslice));
    }
  }
  /** The media made since the last hand-over, with the header if it has not gone yet. */
  held(): Uint8Array {
    const now = performance.now();
    const size = Math.round((now - this.heldFrom) * this.bytesPerMs);
    this.heldFrom = now;
    const media = size > 0 ? (this.mp4 ? mp4Media(size) : webmCluster(size)) : new Uint8Array();
    const out = this.headerSent ? media : concat(this.mp4 ? mp4Header() : webmHeader(), media);
    this.headerSent = true;
    return out;
  }
  hand(bytes: Uint8Array, header = false) {
    if (header) this.headerSent = true;
    this.handed += bytes.length;
    this.dispatchEvent(Object.assign(new Event("dataavailable"), { data: new Blob([bytes as BlobPart]) }));
  }
  private finish(withData = true) {
    this.state = "inactive";
    for (const t of this.timers) clearTimeout(t);
    queueMicrotask(() => {
      if (withData) {
        this.hand(this.held());
        if (this.mp4) this.hand(new Uint8Array());
      }
      this.dispatchEvent(new Event("stop"));
    });
  }
  stop() {
    if (this.state === "inactive") throw Object.assign(new Error("inactive"), { name: "InvalidStateError" });
    if (this.stalled) {
      this.state = "inactive";
      return;
    }
    this.finish();
  }
  fail() {
    this.state = "inactive"; // as the spec has it: inactive first, then error, then the data and stop
    this.dispatchEvent(new Event("error"));
    this.finish(this.dataOnError);
  }
  /** Stops without being asked, as when its tracks end. */
  selfStop() { this.finish(); }
}

/** A track that counts its listeners, so a test can see none are left behind. */
class FakeTrack extends EventTarget {
  readyState: "live" | "ended" = "live";
  muted = false;
  listeners = 0;
  stop = vi.fn(() => { this.readyState = "ended"; });
  constructor(public kind: "video" | "audio") { super(); }
  override addEventListener(...a: Parameters<EventTarget["addEventListener"]>) { this.listeners++; super.addEventListener(...a); }
  override removeEventListener(...a: Parameters<EventTarget["removeEventListener"]>) { this.listeners--; super.removeEventListener(...a); }
}

class FakeStream {
  constructor(private tracks: FakeTrack[]) {}
  getTracks() { return this.tracks; }
  getVideoTracks() { return this.tracks.filter((t) => t.kind === "video"); }
  getAudioTracks() { return this.tracks.filter((t) => t.kind === "audio"); }
}

class FakeDocument extends EventTarget {
  hidden = false;
  listeners = 0;
  override addEventListener(...a: Parameters<EventTarget["addEventListener"]>) { this.listeners++; super.addEventListener(...a); }
  override removeEventListener(...a: Parameters<EventTarget["removeEventListener"]>) { this.listeners--; super.removeEventListener(...a); }
}

let doc: FakeDocument;
let video: FakeTrack;
let audio: FakeTrack;
let camera: MediaStream;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
  FakeRecorder.supported = ["video/mp4", "video/webm;codecs=h264"];
  FakeRecorder.failOnStart = false;
  FakeRecorder.startDelayMs = 0;
  FakeRecorder.last = null;
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal("MediaStream", FakeStream);
  doc = new FakeDocument();
  vi.stubGlobal("document", doc);
  video = new FakeTrack("video");
  audio = new FakeTrack("audio");
  camera = new FakeStream([video, audio]) as unknown as MediaStream;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const webmOnly = () => { FakeRecorder.supported = ["video/webm;codecs=h264"]; };
const recorder = () => FakeRecorder.last!;
const asTake = (r: TakeResult) => {
  if (r.status !== "take") throw new Error(`expected a take, got ${JSON.stringify(r)}`);
  return r;
};
const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
/** Lets the stop() wait run out while letting microtasks through. */
const waitOutStop = () => vi.advanceTimersByTimeAsync(STOP_WAIT_MS + 1);

test("at 30,000 ms the recorder stops itself, calls onMaxReached, and stop() resolves with that take", async () => {
  const onMaxReached = vi.fn();
  const r = createTakeRecorder(camera, { onMaxReached });
  r.start();
  await vi.advanceTimersByTimeAsync(MAX_TAKE_MS - 1);
  expect(onMaxReached).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(onMaxReached).toHaveBeenCalledOnce();
  expect(recorder().state).toBe("inactive");
  await vi.advanceTimersByTimeAsync(5000); // stop() comes later; the take does not grow
  const { take, endedBy } = asTake(await r.stop());
  expect(endedBy).toBe("maxReached");
  expect(take.durationMs).toBe(30_000);
  expect(take.mimeType).toBe("video/mp4");
  expect(take.blob.size).toBe(recorder().handed);
  expect(holdsMedia(await bytesOf(take.blob), "mp4")).toBe(true);
  expect(take.id).toMatch(/^[0-9a-f-]{36}$/);
});

test("a lifted cap lets the take run to 30 seconds from its own start, never past", async () => {
  const onMaxReached = vi.fn();
  const r = createTakeRecorder(camera, { maxMs: 3000, onMaxReached });
  r.start();
  await vi.advanceTimersByTimeAsync(2000);
  r.liftCap();
  await vi.advanceTimersByTimeAsync(MAX_TAKE_MS - 2000 - 1);
  expect(onMaxReached).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(onMaxReached).toHaveBeenCalledOnce();
  const { take, endedBy } = asTake(await r.stop());
  expect(endedBy).toBe("maxReached");
  expect(take.durationMs).toBe(MAX_TAKE_MS);
});

test("lifting changes nothing after the end, or for a take already at 30 seconds", async () => {
  const onMaxReached = vi.fn();
  const r = createTakeRecorder(camera, { maxMs: 10_000, onMaxReached });
  r.start();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(onMaxReached).toHaveBeenCalledOnce();
  r.liftCap();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(onMaxReached).toHaveBeenCalledOnce();
  expect(asTake(await r.stop()).take.durationMs).toBe(10_000);
  const full = createTakeRecorder(camera, { onMaxReached });
  full.start();
  full.liftCap();
  await vi.advanceTimersByTimeAsync(MAX_TAKE_MS);
  expect(onMaxReached).toHaveBeenCalledTimes(2);
});

test("capAt: our server reserved 15 seconds for a take started with 30: it ends at 15 from its own start, never past", async () => {
  const onMaxReached = vi.fn();
  const r = createTakeRecorder(camera, { onMaxReached });
  r.start();
  await vi.advanceTimersByTimeAsync(4000);
  r.capAt(15_000);
  await vi.advanceTimersByTimeAsync(11_000 - 1);
  expect(onMaxReached).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(onMaxReached).toHaveBeenCalledOnce();
  const { take, endedBy } = asTake(await r.stop());
  expect(endedBy).toBe("maxReached");
  expect(take.durationMs).toBe(15_000);
});

test("capAt never raises a cap, ends a take already past it at once, and changes nothing after the end", async () => {
  const onMaxReached = vi.fn();
  const r = createTakeRecorder(camera, { maxMs: 10_000, onMaxReached });
  r.start();
  r.capAt(20_000);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(onMaxReached).toHaveBeenCalledOnce();
  r.capAt(3000);
  expect(asTake(await r.stop()).take.durationMs).toBe(10_000);
  const late = createTakeRecorder(camera, { onMaxReached });
  late.start();
  await vi.advanceTimersByTimeAsync(5000);
  late.capAt(3000);
  await vi.advanceTimersByTimeAsync(0);
  expect(onMaxReached).toHaveBeenCalledTimes(2);
  expect(asTake(await late.stop()).take.durationMs).toBe(3000);
});

test("a start event 1 s late does not move the cap, which counts from the start() call; elapsedMs is 0 until it", async () => {
  FakeRecorder.startDelayMs = 1000;
  const onMaxReached = vi.fn();
  const r = createTakeRecorder(camera, { onMaxReached });
  r.start();
  await vi.advanceTimersByTimeAsync(500);
  expect(r.elapsedMs()).toBe(0);
  await vi.advanceTimersByTimeAsync(MAX_TAKE_MS - 500 - 1);
  expect(onMaxReached).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(onMaxReached).toHaveBeenCalledOnce();
  // durationMs runs from the start event: the file began with the first frame, 1 s after the call
  expect(asTake(await r.stop()).take.durationMs).toBe(MAX_TAKE_MS - 1000);
});

test("a stop before a late start event: durationMs counts from the start() call", async () => {
  FakeRecorder.startDelayMs = 5000;
  const r = createTakeRecorder(camera);
  r.start();
  await vi.advanceTimersByTimeAsync(2000);
  const { take } = asTake(await r.stop());
  expect(take.durationMs).toBe(2000);
});

test("a cap timer a few milliseconds late still gives exactly 30,000, so the server accepts it", async () => {
  const r = createTakeRecorder(camera);
  r.start();
  await vi.advanceTimersByTimeAsync(MAX_TAKE_MS - 1);
  const now = performance.now.bind(performance);
  vi.spyOn(performance, "now").mockImplementation(() => now() + 3); // the timer fires 3 ms late, as in Chromium
  await vi.advanceTimersByTimeAsync(1);
  expect(asTake(await r.stop()).take.durationMs).toBe(MAX_TAKE_MS);
});

test("a cap timer 800 ms late (a busy page) still gives 30,000", async () => {
  const r = createTakeRecorder(camera);
  r.start();
  await vi.advanceTimersByTimeAsync(MAX_TAKE_MS - 1);
  const now = performance.now.bind(performance);
  vi.spyOn(performance, "now").mockImplementation(() => now() + 800);
  await vi.advanceTimersByTimeAsync(1);
  expect(asTake(await r.stop()).take.durationMs).toBe(MAX_TAKE_MS);
});

test("a take under 300 ms resolves as cancelled, not as an empty take", async () => {
  const r = createTakeRecorder(camera);
  r.start();
  await vi.advanceTimersByTimeAsync(299);
  expect(await r.stop()).toEqual({ status: "cancelled", reason: "tooShort" });
});

test("a take of 300 ms is kept", async () => {
  const r = createTakeRecorder(camera);
  r.start();
  await vi.advanceTimersByTimeAsync(300);
  expect(asTake(await r.stop()).take.durationMs).toBe(300);
});

test("it records with SIGNSPEAK's type and bitrate, in 250 ms slices", () => {
  createTakeRecorder(camera).start();
  expect(recorder().options).toMatchObject({ mimeType: SIGNSPEAK.mimeType, videoBitsPerSecond: SIGNSPEAK.bitsPerSecond });
  expect(recorder().timeslice).toBe(250);
});

test("a browser that records no MP4 records WebM, and the take says so", async () => {
  webmOnly();
  const r = createTakeRecorder(camera);
  r.start();
  await vi.advanceTimersByTimeAsync(1000);
  const { take } = asTake(await r.stop());
  expect(take.mimeType).toBe("video/webm;codecs=h264");
  expect(take.blob.type).toBe("video/webm;codecs=h264");
  expect(holdsMedia(await bytesOf(take.blob), "webm")).toBe(true);
});

test("no sound is ever recorded: the recorder gets the camera's video tracks only", () => {
  createTakeRecorder(camera).start();
  expect(recorder().stream.getTracks()).toEqual([video]);
});

test("durationMs runs on the monotonic clock from the recorder's start event to the stop", async () => {
  const r = createTakeRecorder(camera);
  r.start();
  await vi.advanceTimersByTimeAsync(2000);
  vi.setSystemTime(Date.now() + 3_600_000); // the wall clock jumps an hour
  await vi.advanceTimersByTimeAsync(2200);
  expect(r.elapsedMs()).toBe(4200);
  expect(asTake(await r.stop()).take.durationMs).toBe(4200);
});

test("a hidden tab ends the take where it was hidden, and says so", async () => {
  const onInterrupted = vi.fn();
  const r = createTakeRecorder(camera, { onInterrupted });
  r.start();
  await vi.advanceTimersByTimeAsync(3000);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(onInterrupted).toHaveBeenCalledWith("hidden");
  await vi.advanceTimersByTimeAsync(60_000); // the person comes back a minute later
  const { take, endedBy } = asTake(await r.stop());
  expect(endedBy).toBe("hidden");
  expect(take.durationMs).toBe(3000);
});

test("a stalled WebM encoder: durationMs covers only what was handed over, and stop() still resolves", async () => {
  webmOnly();
  const r = createTakeRecorder(camera);
  r.start();
  await vi.advanceTimersByTimeAsync(2000);
  recorder().stalled = true;
  await vi.advanceTimersByTimeAsync(3000);
  const result = r.stop();
  await waitOutStop();
  const { take } = asTake(await result);
  expect(take.durationMs).toBe(2000);
  expect(take.blob.size).toBe(recorder().handed);
});

test("a stalled MP4 encoder that handed over only its header fails as stalled, not as a take or as too short", async () => {
  for (const [stallAt, stopAt] of [[6000, 8000], [1000, 4000]] as const) {
    const r = createTakeRecorder(camera);
    r.start();
    await vi.advanceTimersByTimeAsync(stallAt);
    recorder().stalled = true;
    await vi.advanceTimersByTimeAsync(stopAt - stallAt);
    const result = r.stop();
    await waitOutStop();
    expect(await result, `stalled at ${stallAt}`).toEqual({ status: "failed", code: "stalled" });
  }
});

test("a lost camera track ends the take, says so, and keeps what was recorded", async () => {
  const onInterrupted = vi.fn();
  const r = createTakeRecorder(camera, { onInterrupted });
  r.start();
  await vi.advanceTimersByTimeAsync(2500);
  video.readyState = "ended";
  video.dispatchEvent(new Event("ended"));
  expect(onInterrupted).toHaveBeenCalledWith("cameraLost");
  const { take, endedBy } = asTake(await r.stop());
  expect(endedBy).toBe("cameraLost");
  expect(take.durationMs).toBe(2500);
});

test("a recorder that stops by itself after its track was stopped here (no ended event) is a lost camera", async () => {
  const onInterrupted = vi.fn();
  const r = createTakeRecorder(camera, { onInterrupted });
  r.start();
  await vi.advanceTimersByTimeAsync(2000);
  video.readyState = "ended";
  recorder().selfStop();
  await vi.advanceTimersByTimeAsync(0);
  expect(onInterrupted).toHaveBeenCalledWith("cameraLost");
  const { endedBy, take } = asTake(await r.stop());
  expect(endedBy).toBe("cameraLost");
  expect(holdsMedia(await bytesOf(take.blob), "mp4")).toBe(true);
});

test("an error from MediaRecorder keeps the media already recorded, as a take ended by failure", async () => {
  const onInterrupted = vi.fn();
  const r = createTakeRecorder(camera, { onInterrupted });
  r.start();
  await vi.advanceTimersByTimeAsync(2000);
  recorder().fail();
  expect(onInterrupted).toHaveBeenCalledWith("failed");
  const { endedBy, take } = asTake(await r.stop());
  expect(endedBy).toBe("failed");
  expect(take.durationMs).toBe(2000);
  expect(holdsMedia(await bytesOf(take.blob), "mp4")).toBe(true);
});

test("an error that leaves no media fails the take with a code", async () => {
  const r = createTakeRecorder(camera);
  r.start();
  await vi.advanceTimersByTimeAsync(2000);
  recorder().dataOnError = false;
  recorder().fail();
  expect(await r.stop()).toEqual({ status: "failed", code: "recorder_failed" });
});

test("a recorder that stops by itself with its tracks live keeps its media, as a take ended by failure", async () => {
  webmOnly();
  const r = createTakeRecorder(camera);
  r.start();
  await vi.advanceTimersByTimeAsync(2000);
  recorder().selfStop();
  await vi.advanceTimersByTimeAsync(0);
  const { endedBy } = asTake(await r.stop());
  expect(endedBy).toBe("failed");
});

test("a recorder that will not start fails the take with a code", async () => {
  FakeRecorder.failOnStart = true;
  const onInterrupted = vi.fn();
  const r = createTakeRecorder(camera, { onInterrupted });
  expect(() => r.start()).not.toThrow();
  await vi.advanceTimersByTimeAsync(0);
  expect(onInterrupted).toHaveBeenCalledWith("failed");
  expect(await r.stop()).toEqual({ status: "failed", code: "recorder_failed" });
});

test("a browser that can record no type we send fails the take as unsupported", async () => {
  FakeRecorder.supported = [];
  const onInterrupted = vi.fn();
  const r = createTakeRecorder(camera, { onInterrupted });
  r.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(onInterrupted).toHaveBeenCalledWith("failed");
  expect(await r.stop()).toEqual({ status: "failed", code: "unsupported" });
});

test("starting on a camera that has already ended gives cameraLost, and elapsedMs stays 0", async () => {
  video.readyState = "ended";
  const onInterrupted = vi.fn();
  const r = createTakeRecorder(camera, { onInterrupted });
  r.start();
  await vi.advanceTimersByTimeAsync(1000);
  expect(onInterrupted).toHaveBeenCalledWith("cameraLost");
  expect(r.elapsedMs()).toBe(0);
  expect(await r.stop()).toEqual({ status: "failed", code: "cameraLost" });
});

test("a recording that answered its stop with no media fails as empty", async () => {
  const r = createTakeRecorder(camera);
  r.start();
  recorder().bytesPerMs = 0;
  await vi.advanceTimersByTimeAsync(2000);
  expect(await r.stop()).toEqual({ status: "failed", code: "empty" });
});

test("a take over MAX_TAKE_BYTES fails as tooLarge, and keeps the take", async () => {
  const r = createTakeRecorder(camera);
  r.start();
  recorder().bytesPerMs = 200; // 6 MB in 30 s
  await vi.advanceTimersByTimeAsync(25_000);
  const result = await r.stop();
  if (result.status !== "failed" || result.code !== "tooLarge") throw new Error(JSON.stringify(result));
  expect(result.take.blob.size).toBeGreaterThan(MAX_TAKE_BYTES);
  expect(result.take.durationMs).toBe(25_000);
  expect(result.endedBy).toBe("stopped");
});

test("a camera muted for 1 second (another app took it) ends the take where the mute began, with its own reason", async () => {
  const onInterrupted = vi.fn();
  const r = createTakeRecorder(camera, { onInterrupted });
  r.start();
  await vi.advanceTimersByTimeAsync(2000);
  video.muted = true;
  video.dispatchEvent(new Event("mute"));
  await vi.advanceTimersByTimeAsync(MUTED_MS - 1);
  expect(onInterrupted).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(onInterrupted).toHaveBeenCalledWith("cameraMuted");
  const { endedBy, take } = asTake(await r.stop());
  expect(endedBy).toBe("cameraMuted");
  expect(take.durationMs).toBe(2000); // no frames come while muted: the file ends where the mute began
});

test("a camera muted for less than a second carries on", async () => {
  const onInterrupted = vi.fn();
  const r = createTakeRecorder(camera, { onInterrupted });
  r.start();
  await vi.advanceTimersByTimeAsync(2000);
  video.muted = true;
  video.dispatchEvent(new Event("mute"));
  await vi.advanceTimersByTimeAsync(MUTED_MS - 100);
  video.muted = false;
  video.dispatchEvent(new Event("unmute"));
  await vi.advanceTimersByTimeAsync(5000);
  expect(onInterrupted).not.toHaveBeenCalled();
  expect(asTake(await r.stop()).endedBy).toBe("stopped");
});

test("cutTailMs drops a WebM's last slices, and durationMs with them", async () => {
  webmOnly();
  const r = createTakeRecorder(camera);
  r.start();
  await vi.advanceTimersByTimeAsync(3000);
  const { take } = asTake(await r.stop({ cutTailMs: 500 }));
  expect(take.durationMs).toBe(2500);
  expect(take.blob.size).toBeLessThan(recorder().handed);
  expect(holdsMedia(await bytesOf(take.blob), "webm")).toBe(true);
});

test("cutTailMs is ignored for MP4, whose media all comes at the stop", async () => {
  const r = createTakeRecorder(camera);
  r.start();
  await vi.advanceTimersByTimeAsync(3000);
  const { take } = asTake(await r.stop({ cutTailMs: 500 }));
  expect(take.durationMs).toBe(3000);
  expect(take.blob.size).toBe(recorder().handed);
});

test("stop() twice gives the same result; cancel() after it changes nothing", async () => {
  const r = createTakeRecorder(camera);
  r.start();
  await vi.advanceTimersByTimeAsync(1000);
  const first = r.stop();
  const second = r.stop();
  r.cancel();
  r.cancel();
  expect(await second).toBe(await first);
  expect((await first).status).toBe("take");
});

test("cancel() then stop() resolves as cancelled, and a later start() does nothing", async () => {
  const r = createTakeRecorder(camera);
  r.start();
  await vi.advanceTimersByTimeAsync(1000);
  r.cancel();
  expect(await r.stop()).toEqual({ status: "cancelled", reason: "cancelled" });
  const first = recorder();
  r.start();
  expect(recorder()).toBe(first);
});

test("stop() before start() resolves as too short, and records nothing", async () => {
  const r = createTakeRecorder(camera);
  expect(await r.stop()).toEqual({ status: "cancelled", reason: "tooShort" });
  r.start();
  expect(FakeRecorder.last).toBeNull();
});

test("cancelling a take and starting a new one on the same stream leaves no timer or listener behind", async () => {
  const first = createTakeRecorder(camera);
  first.start();
  await vi.advanceTimersByTimeAsync(1000);
  first.cancel();
  expect(await first.stop()).toEqual({ status: "cancelled", reason: "cancelled" });
  expect(vi.getTimerCount()).toBe(0);
  expect(video.listeners).toBe(0);
  expect(doc.listeners).toBe(0);

  const second = createTakeRecorder(camera);
  second.start();
  await vi.advanceTimersByTimeAsync(2000);
  expect(asTake(await second.stop()).take.durationMs).toBe(2000);
  expect(vi.getTimerCount()).toBe(0);
  expect(video.listeners).toBe(0);
  expect(doc.listeners).toBe(0);
});

test("the recorder never stops the camera's tracks: whoever opened the camera does", async () => {
  const r = createTakeRecorder(camera);
  r.start();
  await vi.advanceTimersByTimeAsync(1000);
  await r.stop();
  r.cancel();
  expect(video.stop).not.toHaveBeenCalled();
  expect(audio.stop).not.toHaveBeenCalled();
});

test("after the take ends, a hidden tab, a lost track or a muted one reports nothing more", async () => {
  const onInterrupted = vi.fn();
  const r = createTakeRecorder(camera, { onInterrupted });
  r.start();
  await vi.advanceTimersByTimeAsync(1000);
  await r.stop();
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  video.dispatchEvent(new Event("ended"));
  video.dispatchEvent(new Event("mute"));
  await vi.advanceTimersByTimeAsync(5000);
  expect(onInterrupted).not.toHaveBeenCalled();
});

test("elapsedMs counts while recording, never passes maxMs, and is never negative", async () => {
  const r = createTakeRecorder(camera, { maxMs: 5000 });
  expect(r.elapsedMs()).toBe(0);
  r.start();
  expect(r.elapsedMs()).toBe(0);
  await vi.advanceTimersByTimeAsync(1234);
  expect(r.elapsedMs()).toBe(1234);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(r.elapsedMs()).toBe(5000);
});
