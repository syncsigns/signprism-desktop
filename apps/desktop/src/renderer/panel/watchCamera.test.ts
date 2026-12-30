import { describe, expect, it, vi } from "vitest";
import { watchedCamera } from "./watchCamera";

function fakeStream(n = 1) {
  const tracks = Array.from({ length: n }, () => {
    const listeners: Array<() => void> = [];
    const t = {
      readyState: "live",
      stop: vi.fn(() => void (t.readyState = "ended")),
      addEventListener: (_: string, fn: () => void) => listeners.push(fn),
      end: () => {
        t.readyState = "ended";
        listeners.forEach((f) => f());
      },
    };
    return t;
  });
  return { tracks, stream: { getTracks: () => tracks } as unknown as MediaStream };
}

describe("the camera, as the menu shows it", () => {
  it("is on once a stream opens, and off when its tracks are stopped or end on their own", async () => {
    const tell = vi.fn();
    const { tracks, stream } = fakeStream(2);
    const stops = tracks.map((t) => t.stop);
    const open = watchedCamera(async () => stream, tell);
    expect(await open()).toBe(stream);
    expect(tell.mock.calls).toEqual([[true]]);
    tracks[0]!.stop();
    expect(tell.mock.calls).toEqual([[true]]);
    tracks[1]!.stop();
    expect(tell.mock.calls).toEqual([[true], [false]]);
    // The tracks really stop.
    expect(stops.map((f) => f.mock.calls.length)).toEqual([1, 1]);

    const again = fakeStream(1);
    const tell2 = vi.fn();
    await watchedCamera(async () => again.stream, tell2)();
    again.tracks[0]!.end();
    again.tracks[0]!.stop();
    expect(tell2.mock.calls).toEqual([[true], [false]]);
  });

  it("a camera that would not open stays off", async () => {
    const tell = vi.fn();
    await expect(watchedCamera(async () => Promise.reject(new Error("busy")), tell)()).rejects.toThrow("busy");
    expect(tell).not.toHaveBeenCalled();
  });
});
