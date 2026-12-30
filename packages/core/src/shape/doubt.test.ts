import { expect, test } from "vitest";
import { DOUBT_CONFIDENCE, isUnsure, missingFromFinal } from "./doubt";

test("DOUBT_CONFIDENCE is 0.6", () => expect(DOUBT_CONFIDENCE).toBe(0.6));

test("isUnsure with no drafts: 0.4 is, 0.8 is not, null is not", () => {
  const final = "I want more food.";
  expect(isUnsure({ confidence: 0.4, final, drafts: [] })).toBe(true);
  expect(isUnsure({ confidence: 0.8, final, drafts: [] })).toBe(false);
  expect(isUnsure({ confidence: null, final, drafts: [] })).toBe(false);
});

test("isUnsure: at 0.95, a final missing two content words that both last drafts had is unsure; one missing word, or a reworded article, is not", () => {
  const drafts = ["Meet me at the blue door after lunch.", "Meet me at the blue door after lunch today."];
  expect(isUnsure({ confidence: 0.95, final: "Meet me after lunch.", drafts })).toBe(true);
  expect(isUnsure({ confidence: 0.95, final: "Meet me at the door after lunch.", drafts })).toBe(false);
  expect(isUnsure({ confidence: 0.95, final: "Meet me at a blue door after lunch.", drafts })).toBe(false);
});

test("a word only the last draft had does not count: it must be in both", () => {
  const drafts = ["Meet me after lunch.", "Meet me at the blue door after lunch."];
  expect(isUnsure({ confidence: 0.95, final: "Meet me after lunch.", drafts })).toBe(false);
});

test("pronouns, forms of be and their contractions are not content words", () => {
  const drafts = ["I'm sure they are here and we were there.", "I am sure they're here and we were there."];
  expect(missingFromFinal("Sure, here and there.", drafts)).toEqual([]);
});

test("case and punctuation do not make a word missing", () => {
  const drafts = ["Blue door, after lunch!", "blue door after LUNCH"];
  expect(missingFromFinal("BLUE DOOR. After lunch.", drafts)).toEqual([]);
});

test("one draft cannot disagree: the rule needs the last two", () => {
  expect(isUnsure({ confidence: 0.95, final: "Hello.", drafts: ["Meet me at the blue door after lunch."] })).toBe(false);
});

test("a null confidence with a disagreeing final is unsure", () => {
  const drafts = ["Bring the red box tomorrow.", "Bring the red box tomorrow."];
  expect(isUnsure({ confidence: null, final: "Bring it.", drafts })).toBe(true);
});

test("only the last two drafts are read", () => {
  const drafts = ["Bring the red box tomorrow.", "Bring it.", "Bring it."];
  expect(isUnsure({ confidence: 0.95, final: "Bring it.", drafts })).toBe(false);
});

test("a word in another form is not missing: stems and irregular verbs, as the guard reads them", () => {
  expect(missingFromFinal("I needed the box tomorrow.", ["I need the boxes tomorrow", "I need the boxes tomorrow"])).toEqual([]);
  expect(missingFromFinal("She went to the meeting.", ["She is going to the meeting.", "She is going to the meetings."])).toEqual([]);
});

test("prepositions and the helpers of a bare number are not content words", () => {
  const drafts = ["Call me at 5 tomorrow, before the meeting", "Call me at 5 tomorrow before the meeting"];
  expect(missingFromFinal("Call me 5 tomorrow, the meeting.", drafts)).toEqual([]);
});

test("a dropped negation, number or date is missing", () => {
  const drafts = ["I don't want to go at 5 tomorrow", "I don't want to go at 5 tomorrow"];
  expect(missingFromFinal("I want to go.", drafts)).toEqual(["don't", "5", "tomorrow"]);
});

test.each([
  ["I cannot attend.", "I can attend."],
  ["Thursday", "Friday"],
  ["Meet at 9.", "Meet at 7."],
  ["Meet at 9 AM.", "Meet at 9 PM."],
  ["Before noon.", "After noon."],
])("a single stable critical detail warrants review: %s", (draft, final) => {
  expect(isUnsure({ confidence: 0.96, final, drafts: [draft, draft] })).toBe(true);
});
