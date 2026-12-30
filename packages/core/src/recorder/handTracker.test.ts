import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const createFromOptions = vi.fn();
vi.mock("@mediapipe/tasks-vision", () => ({ HandLandmarker: { createFromOptions } }));

const { createHandTracker, softwareGraphics } = await import("./handTracker");

const OPTS = { wasmBaseUrl: "/mediapipe", modelUrl: "/mediapipe/hand_landmarker.task" };
const wrist = (y: number) => [{ x: 0.5, y, z: 0 }, ...Array.from({ length: 20 }, () => ({ x: 0.1, y: 0.1, z: 0 }))];
const readyVideo = { readyState: 4, videoWidth: 1280, videoHeight: 720 } as HTMLVideoElement;

function landmarker(result = { landmarks: [wrist(0.4), wrist(0.9)], worldLandmarks: [], handedness: [] }) {
  return { detectForVideo: vi.fn(() => result), close: vi.fn() };
}

beforeEach(() => {
  createFromOptions.mockReset();
  vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0 }) });
});
afterEach(() => vi.unstubAllGlobals());

test("the model and wasm come from the URLs given, never anywhere else", async () => {
  createFromOptions.mockResolvedValue(landmarker());
  await createHandTracker(OPTS);
  const [fileset, options] = createFromOptions.mock.calls[0]!;
  expect(fileset).toEqual({ wasmLoaderPath: "/mediapipe/vision_wasm_internal.js", wasmBinaryPath: "/mediapipe/vision_wasm_internal.wasm" });
  expect(options).toMatchObject({ baseOptions: { modelAssetPath: OPTS.modelUrl, delegate: "GPU" }, runningMode: "VIDEO", numHands: 2 });
});

test("when the graphics path cannot start, it falls back to the CPU path", async () => {
  const cpu = landmarker();
  createFromOptions.mockRejectedValueOnce(new Error("no WebGL2")).mockResolvedValueOnce(cpu);
  const tracker = await createHandTracker(OPTS);
  expect(createFromOptions.mock.calls.map(([, o]) => o.baseOptions.delegate)).toEqual(["GPU", "CPU"]);
  expect(tracker.delegate).toBe("CPU");
  expect(tracker.detect(readyVideo, 10).hands).toHaveLength(2);
});

test("the slow first look is taken when the tracker is made, before any take", async () => {
  const l = landmarker();
  createFromOptions.mockResolvedValue(l);
  await createHandTracker(OPTS);
  expect(l.detectForVideo).toHaveBeenCalledOnce();
});

/** A page whose WebGL names this renderer; `caveat` gives a context only when failIfMajorPerformanceCaveat is not asked. */
function graphics(renderer: string | null, { caveat = false, debugInfo = true } = {}) {
  const getContext = vi.fn((_kind: string, attrs?: WebGLContextAttributes) => {
    if (renderer === null || (caveat && attrs?.failIfMajorPerformanceCaveat)) return null;
    return {
      RENDERER: 0x1f01,
      getExtension: (name: string) => (name === "WEBGL_debug_renderer_info" && debugInfo ? { UNMASKED_RENDERER_WEBGL: 0x9246 } : name === "WEBGL_lose_context" ? { loseContext: () => {} } : null),
      getParameter: (p: number) => (p === 0x9246 ? renderer : "WebKit WebGL"),
    };
  });
  vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext }) });
  return getContext;
}

test("software graphics are known by the renderer's name, or by a context given only with a performance caveat", () => {
  for (const name of [
    "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
    "llvmpipe (LLVM 15.0.7, 256 bits)",
    "ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)",
    "Mesa OffScreen",
    "Apple Software Renderer",
  ]) {
    graphics(name);
    expect(softwareGraphics(), name).toBe(true);
  }
  graphics("ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)", { caveat: true });
  expect(softwareGraphics()).toBe(true);
  graphics("ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)");
  expect(softwareGraphics()).toBe(false);
  graphics("ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)", { debugInfo: false });
  expect(softwareGraphics()).toBe(false);
  // No WebGL at all: the graphics path could not start either.
  graphics(null);
  expect(softwareGraphics()).toBe(true);
});

test("on software graphics the tracker goes straight to the CPU path", async () => {
  graphics("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)");
  createFromOptions.mockResolvedValue(landmarker());
  const tracker = await createHandTracker(OPTS);
  expect(createFromOptions.mock.calls.map(([, o]) => o.baseOptions.delegate)).toEqual(["CPU"]);
  expect(tracker.delegate).toBe("CPU");
});

test("on a graphics card the tracker tries the graphics path first", async () => {
  graphics("ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)");
  createFromOptions.mockResolvedValue(landmarker());
  await createHandTracker(OPTS);
  expect(createFromOptions.mock.calls.map(([, o]) => o.baseOptions.delegate)).toEqual(["GPU"]);
});

test("delegate CPU uses the CPU path only", async () => {
  createFromOptions.mockResolvedValue(landmarker());
  const tracker = await createHandTracker({ ...OPTS, delegate: "CPU" });
  expect(createFromOptions.mock.calls.map(([, o]) => o.baseOptions.delegate)).toEqual(["CPU"]);
  expect(tracker.delegate).toBe("CPU");
});

test("detect keeps only each wrist's height: no landmark or picture leaves it", async () => {
  createFromOptions.mockResolvedValue(landmarker());
  const tracker = await createHandTracker(OPTS);
  expect(tracker.detect(readyVideo, 100)).toEqual({ tMs: 100, hands: [{ wristY: 0.4 }, { wristY: 0.9 }] });
});

test("detect gives the tracker strictly rising times, as it requires, and the frame carries the same time", async () => {
  const l = landmarker();
  createFromOptions.mockResolvedValue(l);
  const tracker = await createHandTracker(OPTS);
  const frames = [tracker.detect(readyVideo, 100), tracker.detect(readyVideo, 100), tracker.detect(readyVideo, 50)];
  const times = l.detectForVideo.mock.calls.slice(1).map((c) => (c as unknown[])[1] as number); // after the warm-up
  expect(times[1]).toBeGreaterThan(times[0]!);
  expect(times[2]).toBeGreaterThan(times[1]!);
  expect(frames.map((f) => f.tMs)).toEqual(times);
});

test("a frame's time never goes backwards, even when the tracker gives no hands", async () => {
  const l = landmarker();
  createFromOptions.mockResolvedValue(l);
  const tracker = await createHandTracker(OPTS);
  tracker.detect(readyVideo, 100);
  l.detectForVideo.mockImplementationOnce(() => { throw new Error("graph failed"); });
  expect(tracker.detect(readyVideo, 40).tMs).toBeGreaterThan(100);
  expect(tracker.detect({ readyState: 1, videoWidth: 0, videoHeight: 0 } as HTMLVideoElement, 60).tMs).toBeGreaterThan(101);
});

test("two trackers asked for at once are made one after the other", async () => {
  const order: string[] = [];
  let release!: () => void;
  createFromOptions
    .mockImplementationOnce(async () => {
      order.push("first begins");
      await new Promise<void>((r) => { release = r; });
      order.push("first ends");
      return landmarker();
    })
    .mockImplementationOnce(async () => {
      order.push("second begins");
      return landmarker();
    });
  const first = createHandTracker(OPTS);
  const second = createHandTracker(OPTS);
  await new Promise((r) => setTimeout(r, 10));
  expect(order).toEqual(["first begins"]);
  release();
  await Promise.all([first, second]);
  expect(order).toEqual(["first begins", "first ends", "second begins"]);
});

test("a tracker that fails to be made does not hold up the next", async () => {
  createFromOptions.mockRejectedValueOnce(new Error("no model")).mockRejectedValueOnce(new Error("no model"));
  await expect(createHandTracker(OPTS)).rejects.toThrow("no model");
  createFromOptions.mockResolvedValueOnce(landmarker());
  await expect(createHandTracker(OPTS)).resolves.toBeTruthy();
});

test("a video with no frame yet, a tracker error, and a closed tracker all give no hands, marked unusable, and never throw", async () => {
  const l = landmarker();
  createFromOptions.mockResolvedValue(l);
  const tracker = await createHandTracker(OPTS);
  expect(tracker.detect({ readyState: 1, videoWidth: 0, videoHeight: 0 } as HTMLVideoElement, 1)).toMatchObject({ hands: [], unusable: true });
  l.detectForVideo.mockImplementationOnce(() => { throw new Error("graph failed"); });
  expect(tracker.detect(readyVideo, 2)).toMatchObject({ hands: [], unusable: true });
  tracker.close();
  tracker.close();
  expect(l.close).toHaveBeenCalledOnce();
  expect(tracker.detect(readyVideo, 3)).toMatchObject({ hands: [], unusable: true });
});

test("the pinned hand library has no code that reports to Google (added in 1.0.0)", () => {
  // Versions from 1.0.0 post usage metrics to odml.pa.googleapis.com every minute. The tracker must send nothing.
  const require = createRequire(import.meta.url);
  const dir = path.dirname(require.resolve("@mediapipe/tasks-vision"));
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")) as { version: string };
  expect(pkg.version).toBe("0.10.35");
  for (const file of ["vision_bundle.mjs", "vision_bundle.cjs", "wasm/vision_wasm_internal.js"]) {
    expect(fs.readFileSync(path.join(dir, file), "utf8"), file).not.toMatch(/odml\.pa\.|https?:\/\/[a-z0-9.-]*google/);
  }
});

test("the wasm served from assets/mediapipe is the pinned library's own", () => {
  const require = createRequire(import.meta.url);
  const dir = path.dirname(require.resolve("@mediapipe/tasks-vision"));
  const assets = path.join(import.meta.dirname, "../../assets/mediapipe");
  for (const file of ["vision_wasm_internal.js", "vision_wasm_internal.wasm"]) {
    expect(fs.readFileSync(path.join(assets, file)).equals(fs.readFileSync(path.join(dir, "wasm", file))), file).toBe(true);
  }
});
