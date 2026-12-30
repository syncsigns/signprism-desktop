import { describe, expect, test } from "vitest";
import { learn } from "./signs";
import { findReading, guessReading, readingsOf, refusedReading, signToTeach, wordsIn, wordsOf } from "./teach";

const at = (english: string, span: { start: number; end: number } | null) => (span ? english.slice(span.start, span.end) : null);

describe("the words of the English", () => {
  test("each word without the punctuation around it, with its place; punctuation alone is no word", () => {
    expect(wordsOf("Water, is coming - tomorrow.")).toEqual([
      { text: "Water", start: 0, end: 5 },
      { text: "is", start: 7, end: 9 },
      { text: "coming", start: 10, end: 16 },
      { text: "tomorrow", start: 19, end: 27 },
    ]);
  });

  test("each run of chosen words is one reading, as the English has it between its first and last word", () => {
    const english = "I saw the act me tools truck, then water.";
    const words = wordsOf(english);
    expect(readingsOf(english, words, [3, 2, 4, 5])).toEqual(["the act me tools"]);
    expect(readingsOf(english, words, [3, 4, 5, 8])).toEqual(["act me tools", "water"]);
    expect(readingsOf(english, words, [])).toEqual([]);
    expect(wordsIn(words, { start: 10, end: 22 })).toEqual([3, 4, 5]);
  });
});

describe("guessReading", () => {
  test("the words this sentence shares with the other sentences, since the sign is in each", () => {
    const third = "Water cooks dinner on Sunday.";
    expect(at(third, guessReading(third, ["Water is coming tomorrow.", "I love water."]))).toBe("Water");
    const second = "We drove to the act me tools store.";
    expect(at(second, guessReading(second, ["I start at act me tools today."]))).toBe("act me tools");
  });

  test("the longest run shared with any one of the others wins, small words at its ends left off", () => {
    const english = "The rose bush and the dinner were nice.";
    expect(at(english, guessReading(english, ["The rose bush is coming to dinner.", "I gave the rose bush a hug."]))).toBe("rose bush");
    // Shared with one sentence only, but longer than "grandmother", which both share.
    const third = "My grandmother visits the big garden.";
    expect(at(third, guessReading(third, ["My grandmother cooks.", "Grandmother loves the big garden."]))).toBe("big garden");
  });

  test("case and punctuation count as they do for learn: the same rule, from signs.ts", () => {
    // learn() takes "act me tools" and "ACT ME TOOLS" as one reading; so does the guess, word by word.
    expect(learn(learn([], "Acme Tools", "act me tools"), "Acme Tools", "ACT ME TOOLS")[0]!.readings).toHaveLength(1);
    expect(at("We went to “Act Me Tools”.", guessReading("We went to “Act Me Tools”.", ["I start at act me tools today."]))).toBe("Act Me Tools");
  });

  test("null when it cannot tell: the first video clip, nothing shared, only small words shared, or a tie", () => {
    expect(guessReading("Water is coming tomorrow.", [])).toBeNull();
    expect(guessReading("Water is coming tomorrow.", ["My cat sleeps."])).toBeNull();
    expect(guessReading("I am at the store.", ["She is at the park."])).toBeNull();
    // "water" and "dinner" are each in the other sentence once: two guesses as good as each other.
    expect(guessReading("Water made dinner.", ["Dinner was water."])).toBeNull();
  });

  test("never a number, a date or a negation, which a reading may not hold", () => {
    expect(guessReading("Not 3 apples.", ["Not 3 pears."])).toBeNull();
  });

  test("words already chosen for the sign are found again in a new sentence, in any case", () => {
    const english = "Then The Act Me Tools van came.";
    expect(at(english, findReading(english, "the act me tools"))).toBe("The Act Me Tools");
    expect(findReading(english, "water")).toBeNull();
  });
});

describe("the sign taught", () => {
  test("a reading that holds a number, a negation or another name cannot be kept; the meaning itself is not refused", () => {
    const names = ["Grandma Rose", "Jahn"];
    expect(refusedReading("water", "Grandma Rose", names)).toBe(false);
    expect(refusedReading("Grandma Rose", "Grandma Rose", names)).toBe(false);
    expect(refusedReading("not water", "Grandma Rose", names)).toBe(true);
    expect(refusedReading("3 roses", "Grandma Rose", names)).toBe(true);
    expect(refusedReading("Jahn", "Grandma Rose", names)).toBe(true);
    expect(refusedReading("one two three four five six seven", "Grandma Rose", names)).toBe(true);
  });

  test("a new meaning gets a sign with no readings yet, first; one already there keeps its id and readings", () => {
    const had = learn([], "Acme Tools", "the act me tools");
    const made = signToTeach(had, "Grandma Rose");
    expect(made.signs).toHaveLength(2);
    expect(made.signs[0]).toEqual({ id: made.id, meaning: "Grandma Rose", readings: [] });
    const again = signToTeach(made.signs, "acme tools");
    expect(again.id).toBe(had[0]!.id);
    expect(again.signs).toBe(made.signs);
  });
});
