// Finds the signer's wrists in the camera picture. Runs in the page; sends nothing anywhere. The model and wasm are
// served from the app's own origin (assets/mediapipe, see its README). Of each look it keeps the wrists' heights only:
// no picture or landmark is stored or logged.
import { HandLandmarker } from "@mediapipe/tasks-vision";
import type { HandFrame } from "./handActivity";

export interface HandTracker {
  /** Never throws: a video with no frame yet, an error or a closed tracker gives no hands, marked unusable. */
  detect(video: HTMLVideoElement, tMs: number): HandFrame;
  close(): void;
  /** Which path runs the model: the graphics card, or the CPU when graphics are drawn in software or could not start. */
  delegate: "GPU" | "CPU";
}

type TrackerOptions = { wasmBaseUrl: string; modelUrl: string; delegate?: "GPU" | "CPU" };

/** Renderers that draw on the CPU while calling themselves graphics: Chromium's, Mesa's, Windows' and Apple's. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen/i;

/**
 * Whether WebGL here is drawn in software. There the graphics path is the slowest of all (the first look held the page
 * for 5.6 s in headless Chromium, against 0.2 s on the CPU path). Known by the renderer's name, or by a context that
 * the browser gives only when told a major performance caveat is acceptable. Unknown counts as a graphics card.
 */
export function softwareGraphics(): boolean {
  try {
    const canvas = document.createElement("canvas");
    if (typeof canvas.getContext !== "function") return false;
    const gl = (canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: true }) ??
      canvas.getContext("webgl", { failIfMajorPerformanceCaveat: true })) as WebGLRenderingContext | null;
    if (!gl) return true;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return SOFTWARE.test(renderer);
  } catch {
    return false;
  }
}

// MediaPipe's wasm loader keeps its module in one global for the page, so two trackers made at the same moment can
// collide. They are made one after the other; a failure does not hold up the next.
let making: Promise<unknown> = Promise.resolve();

/**
 * `delegate` "CPU" skips the graphics card, for a machine where it is slower. By default the graphics path is tried
 * first, unless the graphics are drawn in software, where the CPU path is faster. A page
 * should make one tracker and keep it: each holds its own model, and each is slow to make.
 */
export function createHandTracker(opts: TrackerOptions): Promise<HandTracker> {
  const made = making.then(() => make(opts), () => make(opts));
  making = made.catch(() => undefined);
  return made;
}

async function make(opts: TrackerOptions): Promise<HandTracker> {
  const base = opts.wasmBaseUrl.replace(/\/$/, "");
  // Named outright, so nothing is fetched but these two files and the model.
  const fileset = { wasmLoaderPath: `${base}/vision_wasm_internal.js`, wasmBinaryPath: `${base}/vision_wasm_internal.wasm` };
  const load = (delegate: "GPU" | "CPU") =>
    HandLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: opts.modelUrl, delegate }, runningMode: "VIDEO", numHands: 2 });

  let delegate = opts.delegate ?? (softwareGraphics() ? "CPU" : "GPU");
  let landmarker: HandLandmarker;
  try {
    landmarker = await load(delegate);
  } catch (e) {
    if (delegate === "CPU") throw e;
    delegate = "CPU";
    landmarker = await load("CPU");
  }

  // The first look sets up the model and holds the page for seconds (5.6 to 6.6 s measured in headless Chromium).
  // It is taken here, on a blank picture, so it never falls inside a take.
  const blank = document.createElement("canvas");
  blank.width = blank.height = 64;
  try {
    landmarker.detectForVideo(blank, 0);
  } catch { /* a failed first look shows up again in detect() */ }

  let closed = false;
  let lastTime = 0;
  return {
    delegate,
    detect(video, at) {
      // The tracker refuses a time that is not later than the one before; the frame carries the same time, so the
      // reducer never sees time go backwards either.
      const tMs = (lastTime = Math.max(at, lastTime + 1));
      if (closed || video.readyState < 2 || video.videoWidth === 0) return { tMs, hands: [], unusable: true };
      try {
        const { landmarks } = landmarker.detectForVideo(video, tMs);
        return { tMs, hands: landmarks.flatMap((hand) => (hand[0] ? [{ wristY: hand[0].y }] : [])) };
      } catch {
        return { tMs, hands: [], unusable: true };
      }
    },
    close() {
      if (closed) return;
      closed = true;
      landmarker.close();
    },
  };
}
