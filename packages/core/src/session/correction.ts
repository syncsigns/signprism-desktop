// A correction for Sign-Speak, from a take the person edited: only when the option is on (the caller's to check), the
// English was edited, and the take's English came as one segment with an id, so the corrected segment is known. The
// English as recognized is Sign-Speak's own; what goes is the English as the person corrected it. Never the video.
import { FEEDBACK_MAX } from "../signspeak/client";
import { finalEnglish } from "./machine";
import type { SessionState } from "./machine";
import type { Correction } from "../types";

const SEGMENT_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function correctionFor(s: SessionState): Correction | null {
  if (s.edited === null || s.takes.length !== 1) return null;
  const { translation } = s.takes[0]!;
  if (translation.practice || translation.phrases.length !== 1) return null;
  const segment = translation.phrases[0]!;
  const correction = finalEnglish(s).trim();
  if (!SEGMENT_ID.test(segment.id) || !correction || correction.length > FEEDBACK_MAX) return null;
  if (correction === segment.text.trim()) return null;
  return { segmentId: segment.id, rating: "bad", correction };
}
