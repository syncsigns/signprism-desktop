// The voices a spoken version of a video message can be made in, as the app knows them: our own ids, never the
// provider's, each with its label and line in strings.spoken.voices. Our server says which of them are offered (those
// its hearing checkers have confirmed); the step lists those, grouped Woman, Man, Either, and by age within each.
import { strings } from "../copy/strings";

export type VoiceId = keyof typeof strings.spoken.voices;
export type VoiceGroup = keyof typeof strings.spoken.groups;

/** Every voice, in the order the step lists them: by group, then by age. */
export const VOICE_IDS = Object.keys(strings.spoken.voices) as VoiceId[];

/** Each voice's group, from its id. */
export function voiceGroup(id: VoiceId): VoiceGroup {
  return id.startsWith("woman-") ? "woman" : id.startsWith("man-") ? "man" : "either";
}

export const isVoiceId = (id: unknown): id is VoiceId => typeof id === "string" && Object.hasOwn(strings.spoken.voices, id);

/** The voices offered, in the step's order: only ids this app knows, each once. Any other (from a newer server) is left out. */
export function offeredVoices(ids: readonly string[] | undefined): VoiceId[] {
  const offered = new Set(ids ?? []);
  return VOICE_IDS.filter((id) => offered.has(id));
}

/** The voices offered, in groups, in the step's order; a group with none is left out. */
export function voiceGroups(ids: readonly VoiceId[]): { group: VoiceGroup; voices: VoiceId[] }[] {
  return (Object.keys(strings.spoken.groups) as VoiceGroup[])
    .map((group) => ({ group, voices: ids.filter((id) => voiceGroup(id) === group) }))
    .filter((g) => g.voices.length > 0);
}

/**
 * What became of a spoken version asked for: made; none left for now under the limits; the English too long for one;
 * or it could not be made, and can be asked for again.
 */
export type SpokenOutcome = "added" | "spent" | "too_long" | "failed";

/** A spoken version's state as a message shows it: being made, or how it went. */
export type SpokenState = "making" | SpokenOutcome;

/** Whether asking again can work: only after a failure (none left, or too long, stays so). */
export const spokenMayRetry = (state: SpokenState | null | undefined): boolean => state === "failed";
