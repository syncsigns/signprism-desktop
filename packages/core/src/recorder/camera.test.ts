import { afterEach, expect, test, vi } from "vitest";
import { CAMERA_CONSTRAINTS, CameraError, fileCamera, openCamera } from "./camera";

afterEach(() => vi.unstubAllGlobals());

function getUserMediaFails(name: string) {
  const err = Object.assign(new Error(name), { name });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn().mockRejectedValue(err) } });
}

test("CAMERA_CONSTRAINTS never asks for audio", () => expect(CAMERA_CONSTRAINTS.audio).toBe(false));

test("CAMERA_CONSTRAINTS asks for 1280x720 at 30 frames a second", () => {
  expect(CAMERA_CONSTRAINTS.video).toMatchObject({ width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } });
});

test("openCamera maps NotAllowedError to refused, NotFoundError to missing, NotReadableError to busy", async () => {
  for (const [name, code] of [
    ["NotAllowedError", "refused"],
    ["SecurityError", "refused"],
    ["NotFoundError", "missing"],
    ["OverconstrainedError", "missing"],
    ["NotReadableError", "busy"],
    ["AbortError", "busy"],
  ] as const) {
    getUserMediaFails(name);
    const err = await openCamera().catch((e: unknown) => e);
    expect(err, name).toBeInstanceOf(CameraError);
    expect((err as CameraError).code, name).toBe(code);
  }
});

test("a page with no camera access at all (no mediaDevices) gives missing", async () => {
  vi.stubGlobal("navigator", {});
  await expect(openCamera()).rejects.toMatchObject({ code: "missing" });
});

test("openCamera asks with CAMERA_CONSTRAINTS, so never for audio, and returns the stream", async () => {
  const stream = { id: "s" };
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  await expect(openCamera()).resolves.toBe(stream);
  expect(getUserMedia).toHaveBeenCalledWith(CAMERA_CONSTRAINTS);
  expect(getUserMedia.mock.calls[0]?.[0]).toMatchObject({ audio: false });
});

test("fileCamera stops its drawing, its track and its video when play() is refused", async () => {
  vi.useFakeTimers();
  try {
    const track = { readyState: "live", stop: vi.fn() };
    const video = Object.assign(new EventTarget(), {
      muted: false, playsInline: false, crossOrigin: "", src: "", videoWidth: 640, videoHeight: 360,
      play: vi.fn().mockRejectedValue(Object.assign(new Error("not allowed"), { name: "NotAllowedError" })),
      pause: vi.fn(), load: vi.fn(), removeAttribute: vi.fn(),
    });
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }), captureStream: () => ({ getVideoTracks: () => [track] }) };
    vi.stubGlobal("document", { createElement: (tag: string) => (tag === "video" ? video : canvas) });
    const opened = fileCamera("/take.webm");
    video.dispatchEvent(new Event("canplay"));
    await expect(opened).rejects.toThrow("not allowed");
    expect(vi.getTimerCount()).toBe(0);
    expect(track.stop).toHaveBeenCalled();
    expect(video.pause).toHaveBeenCalled();
    expect(video.removeAttribute).toHaveBeenCalledWith("src");
  } finally {
    vi.useRealTimers();
  }
});
