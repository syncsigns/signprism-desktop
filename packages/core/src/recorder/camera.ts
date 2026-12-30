// Opening the camera, or a video file that stands in for one.
//
// Whoever opens a camera releases it: the caller of openCamera or fileCamera stops the stream's tracks when the
// panel closes. The recorder and the hand tracker only read from the stream and never stop a track.

/** The camera, never the microphone. */
export const CAMERA_CONSTRAINTS: MediaStreamConstraints = {
  video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: "user" },
  audio: false,
};

export type CameraErrorCode = "refused" | "missing" | "busy";

/** Carries a code only; the words shown for it live in the strings file. */
export class CameraError extends Error {
  constructor(public code: CameraErrorCode, options?: { cause?: unknown }) {
    super(code, options);
    this.name = "CameraError";
  }
}

const CODES: Record<string, CameraErrorCode> = {
  NotAllowedError: "refused",
  SecurityError: "refused",
  NotFoundError: "missing",
  OverconstrainedError: "missing",
  NotReadableError: "busy",
  AbortError: "busy",
};

export async function openCamera(): Promise<MediaStream> {
  // No mediaDevices: a page that is not https, or a browser with no camera support.
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError("missing");
  try {
    return await navigator.mediaDevices.getUserMedia(CAMERA_CONSTRAINTS);
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    // Anything else means the camera is there but could not be started, as when another app holds it.
    throw new CameraError(CODES[name] ?? "busy", { cause: e });
  }
}

/**
 * A video file played as a camera, for tests and measurements. Plays once, with no sound, then holds its last
 * frame. The picture is redrawn onto a canvas, since in headless Chromium a video's own captureStream() gives a track
 * that carries no frames. Stopping the stream's track stops the playback.
 */
export async function fileCamera(url: string): Promise<MediaStream> {
  const FPS = 30;
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.crossOrigin = "anonymous";
  video.src = url;
  await new Promise<void>((resolve, reject) => {
    video.addEventListener("canplay", () => resolve(), { once: true });
    video.addEventListener("error", () => reject(new CameraError("missing")), { once: true });
  });
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new CameraError("busy");
  context.drawImage(video, 0, 0);
  const stream = canvas.captureStream(FPS);
  const track = stream.getVideoTracks()[0];
  if (!track) throw new CameraError("busy");
  const tearDown = () => {
    clearInterval(drawing);
    video.pause();
    video.removeAttribute("src");
    video.load();
  };
  const drawing = setInterval(() => {
    if (track.readyState === "ended") return tearDown();
    context.drawImage(video, 0, 0);
  }, 1000 / FPS);
  try {
    await video.play();
  } catch (e) {
    track.stop();
    tearDown();
    throw e;
  }
  return stream;
}
