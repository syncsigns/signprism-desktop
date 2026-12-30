import { describe, expect, test } from "vitest";
import { strings } from "../copy/strings";
import { scan } from "../copy/guard";
import { isVoiceId, offeredVoices, VOICE_IDS, voiceGroup, voiceGroups } from "./voices";

const SOUND_WORDS = ["pitch", "pace", "tone", "accent", "deep", "loud", "soft", "husky", "voice quality", "high", "low", "raspy", "smooth", "warm", "breathy", "nasal"];

describe("the voices' words", () => {
  test("no voice description or label uses a word about sound: pitch, pace, tone, accent, deep, loud, soft, husky, voice quality", () => {
    for (const id of VOICE_IDS) {
      const { label, description } = strings.spoken.voices[id];
      for (const word of SOUND_WORDS) {
        expect(new RegExp(`\\b${word}\\b`, "i").test(label), `${id} label: ${word}`).toBe(false);
        expect(new RegExp(`\\b${word}\\b`, "i").test(description), `${id} description: ${word}`).toBe(false);
      }
    }
  });

  test("each line says who the voice sounds like, then how that person comes across; labels are numbers, never names", () => {
    for (const id of VOICE_IDS) {
      const { label, description } = strings.spoken.voices[id];
      expect(description).toMatch(/^Sounds like (a woman in her|a man in his|someone in their) \d0s\b/);
      expect(description.split(". ").length).toBe(2);
      expect(label).toMatch(/^(Woman|Man|Neutral) Voice \d$/);
    }
    // The provider's names for them never show.
    const all = JSON.stringify(strings.spoken);
    for (const name of ["Jessica", "Sarah", "Bella", "Matilda", "Liam", "Will ", "Chris", "Brian", "Bill", "River"]) expect(all).not.toContain(name);
  });

  test("break no copy rule", () => {
    expect(scan({ spoken: strings.spoken })).toEqual([]);
  });

  test("ten voices, Woman Voice 5 not yet among them", () => {
    expect(VOICE_IDS).toEqual(["woman-1", "woman-2", "woman-3", "woman-4", "man-1", "man-2", "man-3", "man-4", "man-5", "neutral-1"]);
    expect(VOICE_IDS.map(voiceGroup)).toEqual(["woman", "woman", "woman", "woman", "man", "man", "man", "man", "man", "either"]);
  });
});

describe("the voices offered", () => {
  test("only ids this app knows, once each, in the step's order; none from an older server", () => {
    expect(offeredVoices(["neutral-1", "man-1", "woman-2", "man-1", "robot-9", "__proto__"])).toEqual(["woman-2", "man-1", "neutral-1"]);
    expect(offeredVoices(undefined)).toEqual([]);
    expect(isVoiceId("woman-1")).toBe(true);
    expect(isVoiceId("toString")).toBe(false);
  });

  test("grouped Woman, Man, Either, leaving out a group with none", () => {
    expect(voiceGroups(["woman-1", "neutral-1"])).toEqual([
      { group: "woman", voices: ["woman-1"] },
      { group: "either", voices: ["neutral-1"] },
    ]);
  });
});
