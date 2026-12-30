import { describe, expect, test } from "vitest";
import { scan } from "../copy/guard";
import { strings } from "../copy/strings";
import { formatPhone, isMadeUpNumber, normalizePhone, reasonSentence, videophoneLine, VOICEMAIL_REASONS } from "./videophone";

describe("normalizePhone", () => {
  test("normalizePhone takes '(617) 555-0123' and '+1 617 555 0123', and refuses a short or overseas number", () => {
    expect(normalizePhone("(617) 555-0123")).toBe("6175550123");
    expect(normalizePhone("+1 617 555 0123")).toBe("6175550123");
    // The other ways a number is written in the US and Canada.
    for (const written of ["617-555-0123", "617.555.0123", "6175550123", "1 617 555 0123", "+16175550123", " 617 555 0123 ", "(416) 555-0142"]) {
      expect(normalizePhone(written), written).toMatch(/^\d{10}$/);
    }
    // Short, long, overseas, or not a number that can be dialed.
    for (const refused of ["555-0123", "617 555 012", "617 555 01234", "+44 20 7946 0958", "+33 1 23 45 67 89", "011 44 20 7946 0958", "2 617 555 0123", "+2 617 555 0123"]) {
      expect(normalizePhone(refused), refused).toBeNull();
    }
    // An area code or exchange cannot start with 0 or 1.
    expect(normalizePhone("017 555 0123")).toBeNull();
    expect(normalizePhone("617 155 0123")).toBeNull();
    // Letters, an extension, or anything else written in it.
    for (const refused of ["617-555-CALL", "617 555 0123 x12", "617/555/0123", "", "   ", "+", "1"]) {
      expect(normalizePhone(refused), refused).toBeNull();
    }
  });

  test("a number from 555-0100 to 555-0199, in any area code, is made up", () => {
    expect(isMadeUpNumber("6175550100")).toBe(true);
    expect(isMadeUpNumber("2125550199")).toBe(true);
    expect(isMadeUpNumber("6175550123")).toBe(true);
    // The three below are outside the reserved range on purpose, to test its edges: inputs to this check only, never
    // dialed, never sent anywhere, and in no picture.
    expect(isMadeUpNumber("6175550200")).toBe(false);
    expect(isMadeUpNumber("6175550099")).toBe(false);
    expect(isMadeUpNumber("6174440123")).toBe(false);
  });

  test("a number is shown as 617-555-0123", () => {
    expect(formatPhone("6175550123")).toBe("617-555-0123");
  });
});

describe("the videophone line", () => {
  test("the line on the card and the line in the audio come from the same words, and the audio gives the number twice", () => {
    const line = videophoneLine("6175550123");
    // As the design has it, word for word.
    expect(line.shown).toBe("You can call me back at 617-555-0123. That is my videophone number, so an interpreter will be on the call with us.");
    expect(line.shown).toBe(strings.voicemail.line.shown("617-555-0123"));
    // The same words, with the number one digit at a time, with pauses, twice.
    const digits = "6, 1, 7. 5, 5, 5. 0, 1, 2, 3";
    expect(line.spoken).toBe(strings.voicemail.line.spoken(digits));
    expect(line.spoken.split(digits)).toHaveLength(3);
    // Take the number out of each, and the words left are the same, in the same order.
    const words = (text: string) => text.replace(/[\d-]|, |\. (?=\d)/g, "").replace(/\s+/g, " ").match(/[A-Za-z]+/g);
    expect(words(line.spoken)).toEqual(words(line.shown));
    // The card tells the signer the number is given twice.
    expect(strings.voicemail.videophone.twice).toMatch(/twice/);
  });

  test("a number that is not 10 digits has no line", () => {
    expect(() => videophoneLine("617555012")).toThrow();
  });
});

describe("the provider's failure reasons", () => {
  test("each failure reason the provider documents has a plain sentence, and an unknown one a general sentence", () => {
    for (const reason of VOICEMAIL_REASONS) {
      const sentence = reasonSentence(reason);
      expect(sentence, reason).toBe(strings.voicemail.reasons[reason]);
      expect(sentence).toMatch(/^[A-Z].*\.$/);
      expect(sentence).not.toBe(strings.voicemail.reasons.unknown);
    }
    expect(reasonSentence(null)).toBe(strings.voicemail.reasons.unknown);
    expect(reasonSentence("something new" as never)).toBe(strings.voicemail.reasons.unknown);
    expect(scan({ voicemail: strings.voicemail })).toEqual([]);
  });
});
