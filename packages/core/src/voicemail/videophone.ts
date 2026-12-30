// Phone numbers for leaving a video message's spoken version as a voicemail, and the line a videophone number
// adds at its end. The card and our server both use these, so the number the signer sees checked is the number the
// server checks, and the line on the card is the line in the audio.
import { strings } from "../copy/strings";

/**
 * A US or Canadian number as its 10 digits, or null for anything else: too short or long, overseas, an area code or
 * exchange that starts with 0 or 1, letters, or an extension. Spaces, dashes, dots and brackets are allowed, and a
 * leading 1 or +1.
 */
export function normalizePhone(input: string): string | null {
  const text = input.trim();
  if (!/^\+?[\d\s().-]+$/.test(text)) return null;
  const plus = text.startsWith("+");
  let digits = text.replace(/\D/g, "");
  // A leading + is a country code: only 1 is the US's and Canada's.
  if (plus && !digits.startsWith("1")) return null;
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  else if (plus) return null;
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(digits) ? digits : null;
}

/** 555-0100 to 555-0199, in any area code: set aside for fiction, so nobody's. Never used as the caller. */
export const isMadeUpNumber = (digits: string): boolean => /^\d{3}55501\d{2}$/.test(digits);

/** 617-555-0123. */
export function formatPhone(digits: string): string {
  return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
}

/**
 * The line a videophone number adds at the end of the voicemail, from strings.voicemail.line. `shown` is on the card
 * before Send, word for word; `spoken` is the same words, with the number one digit at a time, with a pause between
 * its three parts, given twice. `number` is 10 digits (normalizePhone).
 */
export function videophoneLine(number: string): { shown: string; spoken: string } {
  if (!/^\d{10}$/.test(number)) throw new Error("A videophone number is 10 digits.");
  const parts = [number.slice(0, 3), number.slice(3, 6), number.slice(6)];
  const digits = parts.map((part) => part.split("").join(", ")).join(". ");
  return { shown: strings.voicemail.line.shown(formatPhone(number)), spoken: strings.voicemail.line.spoken(digits) };
}

/** Why a voicemail was not delivered: each reason the outside service documents, as our own word. */
export type VoicemailReason = Exclude<keyof typeof strings.voicemail.reasons, "unknown">;

export const VOICEMAIL_REASONS = Object.keys(strings.voicemail.reasons).filter((r) => r !== "unknown") as VoicemailReason[];

export const isVoicemailReason = (v: unknown): v is VoicemailReason => typeof v === "string" && (VOICEMAIL_REASONS as string[]).includes(v);

/** A reason's plain sentence; any reason this app does not know, or none, the general one. */
export function reasonSentence(reason: VoicemailReason | null): string {
  return isVoicemailReason(reason) ? strings.voicemail.reasons[reason] : strings.voicemail.reasons.unknown;
}
