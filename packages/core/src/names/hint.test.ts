import { describe, expect, test } from "vitest";
import { buildHint, HINT_MAX, namesForShaping, namesFromEdit } from "./hint";

describe("buildHint", () => {
  test("buildHint drops blanks and duplicates and stops at 500 characters", () => {
    expect(buildHint(["  Jahn ", "", "   ", "Okonkwo", "jahn", "Okonkwo", "Saoirse"])).toBe("Jahn, Okonkwo, Saoirse");
    const many = Array.from({ length: 100 }, (_, i) => `Name${String(i).padStart(3, "0")}`);
    const hint = buildHint(many);
    expect([...hint].length).toBeLessThanOrEqual(HINT_MAX);
    expect(HINT_MAX).toBe(500);
    // Whole names only: never one cut short.
    for (const part of hint.split(", ")) expect(many).toContain(part);
    expect(hint.split(", ").length).toBe(Math.floor((HINT_MAX + 2) / "Name000, ".length));
  });

  test("characters are counted as characters, not UTF-16 units, as the server counts them", () => {
    const wide = "𝒜".repeat(200); // 200 characters, 400 units
    expect(buildHint([wide, wide])).toBe(wide);
    expect(buildHint([wide, "Bo"])).toBe(`${wide}, Bo`);
  });

  test("no names, no hint", () => {
    expect(buildHint([])).toBe("");
  });

  test("a name longer than the whole hint is left out, and the rest still go", () => {
    expect(buildHint(["x".repeat(501), "Jahn"])).toBe("Jahn");
  });
});

describe("namesFromEdit", () => {
  test("namesFromEdit('meet jon friday', 'Meet Jahn Friday') returns ['Jahn']", () => {
    expect(namesFromEdit("meet jon friday", "Meet Jahn Friday")).toEqual(["Jahn"]);
  });

  test("each new name once, without the punctuation around it, in the order typed", () => {
    expect(namesFromEdit("I saw jon and ana.", "I saw Jahn and Anna. Jahn's dog too, Anna!")).toEqual(["Jahn", "Anna"]);
  });

  test("words already there, lower-case words and single letters are not names", () => {
    expect(namesFromEdit("Call Jahn at noon", "Call Jahn at noon please A")).toEqual([]);
    expect(namesFromEdit("see you", "see you soon")).toEqual([]);
  });

  test("names with accents, hyphens and inner capitals", () => {
    expect(namesFromEdit("thanks", "Thanks Zoë and Jean-Luc and McKenna")).toEqual(["Zoë", "Jean-Luc", "McKenna"]);
  });
});

describe("namesForShaping", () => {
  test("each trimmed, blanks, repeats in any case and names over 100 characters left out, and at most 100", () => {
    expect(namesForShaping([" Jahn ", "", "jahn", "Mariel", "x".repeat(101), "x".repeat(100)])).toEqual(["Jahn", "Mariel", "x".repeat(100)]);
    const many = Array.from({ length: 150 }, (_, i) => `Name${i}`);
    expect(namesForShaping(many)).toEqual(many.slice(0, 100));
  });
});
