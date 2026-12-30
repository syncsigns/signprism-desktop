// Which type of video this browser can record. Our server accepts video/mp4 and video/webm, with or without codecs.
//
// Sign-Speak accepted three of these when measured on 2026-12-16: MP4 with H.264, WebM with
// H.264 and WebM with VP9, each a copy made on a computer from a camera file. No phone's own recording has been sent
// to it, and what phones record has not been checked here. The expectation is that Safari on an iPhone records MP4,
// the first type asked for, and Chrome on Android MP4 or WebM, with the codec inside the phone's to choose. A real
// phone of each is not yet checked.
import { SIGNSPEAK } from "../signspeak/settings";

export interface RecorderMime { mimeType: string; extension: "mp4" | "webm" }

/**
 * Tried in order after the preferred type. Firefox records no MP4. H.264 first, as it kept a sentence VP9 lost when
 * measured with Sign-Speak; VP9 next; VP8 as the floor. No type names an audio codec: no sound is recorded.
 */
const FALLBACKS = ["video/webm;codecs=h264", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];

const ACCEPTED = /^video\/(mp4|webm)(;|$)/;

export function pickRecorderMime(preferred: string): RecorderMime | null {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder) return null;
  for (const mimeType of [preferred, ...FALLBACKS]) {
    const container = ACCEPTED.exec(mimeType)?.[1] as RecorderMime["extension"] | undefined;
    if (container && MediaRecorder.isTypeSupported(mimeType)) return { mimeType, extension: container };
  }
  return null;
}

/**
 * Whether this browser can make a recording our server takes, asking first for the type the recorder asks for
 * (SIGNSPEAK.mimeType). Where it cannot, every take would end as recorder_unsupported: on a phone the page says so
 * before any take, in place of the panels.
 */
export function canRecordTakes(preferred: string = SIGNSPEAK.mimeType): boolean {
  return pickRecorderMime(preferred) !== null;
}
