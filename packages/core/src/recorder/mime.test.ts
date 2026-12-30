import { afterEach, expect, test, vi } from "vitest";
import { SIGNSPEAK } from "../signspeak/settings";
import { canRecordTakes, pickRecorderMime } from "./mime";

function supports(types: string[]) {
  vi.stubGlobal("MediaRecorder", { isTypeSupported: (t: string) => types.includes(t) });
}

afterEach(() => vi.unstubAllGlobals());

test("pickRecorderMime returns the preferred type when supported, else the first supported, else null", () => {
  supports(["video/mp4", "video/webm;codecs=h264", "video/webm;codecs=vp9"]);
  expect(pickRecorderMime("video/mp4")).toEqual({ mimeType: "video/mp4", extension: "mp4" });

  supports(["video/webm;codecs=vp8", "video/webm;codecs=h264", "video/webm"]);
  expect(pickRecorderMime("video/mp4")).toEqual({ mimeType: "video/webm;codecs=h264", extension: "webm" });

  supports([]);
  expect(pickRecorderMime("video/mp4")).toBeNull();
});

test("the fallbacks are WebM: H.264 first, then VP9, then VP8, then plain WebM (Firefox records no MP4)", () => {
  supports(["video/webm;codecs=vp8", "video/webm;codecs=vp9", "video/webm"]);
  expect(pickRecorderMime("video/mp4")?.mimeType).toBe("video/webm;codecs=vp9");
  supports(["video/webm;codecs=vp8", "video/webm"]);
  expect(pickRecorderMime("video/mp4")?.mimeType).toBe("video/webm;codecs=vp8");
  supports(["video/webm"]);
  expect(pickRecorderMime("video/mp4")).toEqual({ mimeType: "video/webm", extension: "webm" });
});

test("only types our server accepts are ever picked: video/mp4 or video/webm, with or without codecs", () => {
  supports(["video/x-matroska;codecs=avc1", "video/quicktime", "video/webm;codecs=vp8"]);
  expect(pickRecorderMime("video/x-matroska;codecs=avc1")?.mimeType).toBe("video/webm;codecs=vp8");
  supports(["video/x-matroska;codecs=avc1", "video/quicktime"]);
  expect(pickRecorderMime("video/quicktime")).toBeNull();
});

test("no type names an audio codec", () => {
  const seen: string[] = [];
  vi.stubGlobal("MediaRecorder", { isTypeSupported: (t: string) => (seen.push(t), false) });
  pickRecorderMime("video/mp4");
  expect(seen.length).toBeGreaterThan(0);
  for (const t of seen) expect(t).not.toMatch(/opus|vorbis|mp4a|aac/);
});

test("a browser with no MediaRecorder gives null", () => {
  vi.stubGlobal("MediaRecorder", undefined);
  expect(pickRecorderMime("video/mp4")).toBeNull();
});

// Lists of the types a phone's browser might say it can record. They are expectations, from memory of the browsers'
// release notes, not read from a real phone nor checked against those notes (not yet checked on a real phone): an
// iPhone's Safari offering MP4 alone, or MP4 and WebM in later versions; Chrome on Android offering WebM with VP8 and
// VP9, and in some versions WebM with H.264 and MP4. Each case shows only what pickRecorderMime does with such a list.
const MP4_ONLY = ["video/mp4", "video/mp4;codecs=avc1"];
const MP4_AND_WEBM = [...MP4_ONLY, "video/webm", "video/webm;codecs=vp8", "video/webm;codecs=vp9"];
const WEBM_VP8_VP9 = ["video/webm", "video/webm;codecs=vp8", "video/webm;codecs=vp9"];
const WEBM_H264_AND_MP4 = [...WEBM_VP8_VP9, "video/webm;codecs=h264", "video/mp4"];

test("a browser offering MP4 alone, or MP4 and WebM (as an iPhone's Safari is expected to), is asked for MP4 first", () => {
  expect(SIGNSPEAK.mimeType).toBe("video/mp4");
  supports(MP4_ONLY);
  expect(pickRecorderMime(SIGNSPEAK.mimeType)).toEqual({ mimeType: "video/mp4", extension: "mp4" });
  supports(MP4_AND_WEBM);
  expect(pickRecorderMime(SIGNSPEAK.mimeType)).toEqual({ mimeType: "video/mp4", extension: "mp4" });
});

test("a browser offering WebM, with or without H.264 and MP4 (as Chrome on Android is expected to): MP4, else WebM with H.264, else WebM with VP9", () => {
  supports(WEBM_H264_AND_MP4);
  expect(pickRecorderMime(SIGNSPEAK.mimeType)?.mimeType).toBe("video/mp4");
  supports(WEBM_H264_AND_MP4.filter((t) => t !== "video/mp4"));
  expect(pickRecorderMime(SIGNSPEAK.mimeType)?.mimeType).toBe("video/webm;codecs=h264");
  supports(WEBM_VP8_VP9);
  expect(pickRecorderMime(SIGNSPEAK.mimeType)?.mimeType).toBe("video/webm;codecs=vp9");
});

test("canRecordTakes: true where a type our server takes can be recorded; false with no recorder or only other types", () => {
  supports(MP4_ONLY);
  expect(canRecordTakes()).toBe(true);
  supports(WEBM_VP8_VP9);
  expect(canRecordTakes()).toBe(true);
  supports(["video/quicktime", "video/x-matroska;codecs=avc1"]);
  expect(canRecordTakes()).toBe(false);
  supports([]);
  expect(canRecordTakes()).toBe(false);
  vi.stubGlobal("MediaRecorder", undefined);
  expect(canRecordTakes()).toBe(false);
});
