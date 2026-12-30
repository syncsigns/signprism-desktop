// @vitest-environment jsdom
// The browser half of the delay line, with the browser's parts made up: a canvas that encodes on the page, a video
// that always has a picture, and a frame encoder worker whose answers the test gives.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createCameraFrames } from "./delayLine";

type Sent = { id: number; bitmap?: FakeBitmap; quality?: number };
interface FakeBitmap { width: number; height: number; close: ReturnType<typeof vi.fn>; from: string }

let workers: FakeWorker[] = [];
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  sent: Sent[] = [];
  terminated = false;
  constructor(public url: string) {
    workers.push(this);
  }
  postMessage(m: Sent) {
    this.sent.push(m);
  }
  terminate() {
    this.terminated = true;
  }
  answer(data: unknown) {
    this.onmessage?.({ data });
  }
}

const pageBlobs: Blob[] = [];
let bitmaps: FakeBitmap[] = [];
const drawn: unknown[] = [];

beforeEach(() => {
  workers = [];
  bitmaps = [];
  pageBlobs.length = 0;
  drawn.length = 0;
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("createImageBitmap", async () => {
    const b: FakeBitmap = { width: 1280, height: 720, close: vi.fn(), from: "grab" };
    bitmaps.push(b);
    return b;
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => ({ drawImage: (what: unknown) => void drawn.push(what), fillRect: () => void drawn.push("black") }) as unknown as CanvasRenderingContext2D,
  );
  (HTMLCanvasElement.prototype as unknown as { captureStream: () => MediaStream }).captureStream = () =>
    ({ getVideoTracks: () => [{ stop: () => {}, contentHint: "" }] }) as unknown as MediaStream;
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done: BlobCallback, type?: string) => {
    const blob = new Blob(["made on the page"], { type });
    pageBlobs.push(blob);
    done(blob);
  });
  vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4);
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockReturnValue(false);
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(1280);
  vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(720);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (HTMLCanvasElement.prototype as unknown as { captureStream?: unknown }).captureStream;
});

/** Frames from a worker that has answered its ping. */
function withWorker() {
  const frames = createCameraFrames(document, { encoderUrl: "/api/live/frame-encoder" });
  const worker = workers[0]!;
  expect(worker.sent).toEqual([{ id: 0 }]);
  worker.answer({ id: 0, ready: true });
  expect(frames.encoder()).toBe("worker");
  return { frames, worker };
}

const grab = async (frames: ReturnType<typeof createCameraFrames>, worker: FakeWorker) => {
  const before = worker.sent.length;
  const frame = frames.io.grab()!;
  await vi.waitFor(() => expect(worker.sent.length).toBeGreaterThan(before));
  return { frame, sent: worker.sent.at(-1)! };
};

test("a frame the worker could not encode is encoded on the page from the picture it hands back, and the worker is dropped", async () => {
  const { frames, worker } = withWorker();
  const { frame, sent } = await grab(frames, worker);
  worker.answer({ id: sent.id, blob: null, bitmap: sent.bitmap });
  const blob = await frame;
  expect(blob).toBe(pageBlobs.at(-1));
  expect(drawn).toContain(sent.bitmap);
  expect(sent.bitmap!.close).toHaveBeenCalled();
  // A worker that failed once is not trusted again: the next frames are encoded on the page.
  expect(worker.terminated).toBe(true);
  expect(frames.encoder()).toBe("canvas");
  expect(await frames.io.grab()).toBe(pageBlobs.at(-1));
  frames.close();
});

test("a worker whose test encode failed is never used", async () => {
  const frames = createCameraFrames(document, { encoderUrl: "/api/live/frame-encoder" });
  workers[0]!.answer({ id: 0, ready: false });
  expect(frames.encoder()).toBe("canvas");
  expect(await frames.io.grab()).toBe(pageBlobs.at(-1));
  expect(workers[0]!.sent).toEqual([{ id: 0 }]);
  frames.close();
});

test("when one frame fails in the worker, the frames already sent to it still come back from it; it gets no new ones, and goes once none is waiting", async () => {
  const { frames, worker } = withWorker();
  const first = await grab(frames, worker);
  const second = await grab(frames, worker);
  worker.answer({ id: first.sent.id, blob: null, bitmap: first.sent.bitmap });
  expect(await first.frame).toBe(pageBlobs.at(-1));
  // No new frame goes to it, but it is kept for the one still out.
  expect(frames.encoder()).toBe("canvas");
  expect(worker.terminated).toBe(false);
  const sentBefore = worker.sent.length;
  expect(await frames.io.grab()).toBe(pageBlobs.at(-1));
  expect(worker.sent.length).toBe(sentBefore);
  const fromWorker = new Blob(["made in the worker"], { type: "image/jpeg" });
  worker.answer({ id: second.sent.id, blob: fromWorker });
  expect(await second.frame).toBe(fromWorker);
  expect(worker.terminated).toBe(true);
  frames.close();
});

test("a worker that dies loses only the frames it held, and close ends a worker kept for frames still out", async () => {
  const { frames, worker } = withWorker();
  const first = await grab(frames, worker);
  const second = await grab(frames, worker);
  worker.answer({ id: first.sent.id, blob: null, bitmap: first.sent.bitmap });
  await first.frame;
  frames.close();
  expect(worker.terminated).toBe(true);
  expect(await second.frame).toBeNull();
});

test("the track is marked as motion, so the encoder keeps its frame rate", () => {
  const frames = createCameraFrames(document);
  expect(frames.track.contentHint).toBe("motion");
  frames.close();
});

test("a first held picture that cannot be decoded is a black frame, never the canvas as it was, which may show the camera from after it", async () => {
  vi.stubGlobal("createImageBitmap", async () => { throw new Error("cannot decode"); });
  const frames = createCameraFrames(document);
  frames.io.live!();
  const count = drawn.length;
  await frames.io.show(Promise.resolve(new Blob(["broken"])));
  expect(drawn.slice(count)).toEqual(["black"]);
  frames.close();
});

test("a held picture is decoded once, ahead when it is prepared; drawn again it is a new frame of the same picture; one that cannot be decoded draws the last again", async () => {
  const decoded: unknown[] = [];
  vi.stubGlobal("createImageBitmap", async (from: unknown) => {
    const b: FakeBitmap = { width: 1280, height: 720, close: vi.fn(), from: String(decoded.length) };
    decoded.push(from);
    bitmaps.push(b);
    if (from instanceof Blob && (await from.text()) === "broken") throw new Error("cannot decode");
    return b;
  });
  const frames = createCameraFrames(document);
  const one = Promise.resolve(new Blob(["one"]));
  const two = Promise.resolve(new Blob(["two"]));
  frames.io.prepare!(one);
  await vi.waitFor(() => expect(decoded).toHaveLength(1));
  await frames.io.show(one);
  // Decoded once, ahead; drawn on the track.
  expect(decoded).toHaveLength(1);
  expect(drawn.at(-1)).toBe(bitmaps[0]);
  frames.io.prepare!(two);
  // Drawn again while the next is decoded: the same picture, a new frame.
  frames.io.again();
  expect(drawn.at(-1)).toBe(bitmaps[0]);
  expect(drawn.filter((d) => d === bitmaps[0])).toHaveLength(2);
  await frames.io.show(two);
  expect(decoded).toHaveLength(2);
  expect(drawn.at(-1)).toBe(bitmaps[1]);
  // The picture before is let go once the next is on the track.
  expect(bitmaps[0]!.close).toHaveBeenCalled();
  expect(bitmaps[1]!.close).not.toHaveBeenCalled();
  // A picture that cannot be decoded: the last one is drawn again, so the track still gets its frame.
  const count = drawn.length;
  await frames.io.show(Promise.resolve(new Blob(["broken"])));
  expect(drawn).toHaveLength(count + 1);
  expect(drawn.at(-1)).toBe(bitmaps[1]);
  // Straight from the camera, the held picture is let go.
  frames.io.live!();
  expect(bitmaps[1]!.close).toHaveBeenCalled();
  frames.close();
});

/** A held picture whose JPEG comes when the test says. */
function later() {
  let give: (blob: Blob | null) => void = () => {};
  const frame = new Promise<Blob | null>((resolve) => { give = resolve; });
  return { frame, give: (text: string) => give(new Blob([text])) };
}

test("a picture made ready and never shown is let go when the line forgets it, and when the frames close, even one still decoding", async () => {
  const frames = createCameraFrames(document);
  const one = Promise.resolve(new Blob(["one"]));
  frames.io.prepare!(one);
  await vi.waitFor(() => expect(bitmaps).toHaveLength(1));
  frames.io.forget!();
  await vi.waitFor(() => expect(bitmaps[0]!.close).toHaveBeenCalled());
  const two = Promise.resolve(new Blob(["two"]));
  frames.io.prepare!(two);
  await vi.waitFor(() => expect(bitmaps).toHaveLength(2));
  const three = later();
  frames.io.prepare!(three.frame);
  frames.close();
  await vi.waitFor(() => expect(bitmaps[1]!.close).toHaveBeenCalled());
  three.give("three");
  await vi.waitFor(() => expect(bitmaps).toHaveLength(3));
  await vi.waitFor(() => expect(bitmaps[2]!.close).toHaveBeenCalled());
  expect(drawn.filter((d) => bitmaps.includes(d as FakeBitmap))).toEqual([]);
});

test("a show still decoding when the frames close draws nothing, and lets its picture go", async () => {
  const frames = createCameraFrames(document);
  const one = later();
  const showing = frames.io.show(one.frame);
  frames.close();
  one.give("one");
  await showing;
  expect(bitmaps).toHaveLength(1);
  expect(bitmaps[0]!.close).toHaveBeenCalled();
  expect(drawn).toEqual([]);
});
