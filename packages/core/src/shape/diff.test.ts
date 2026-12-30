import { expect, test } from "vitest";
import { diffWords } from "./diff";

test("diffWords marks added and removed words", () => {
  expect(diffWords("i want food now", "I want more food.")).toEqual([
    { text: "I want", kind: "same" },
    { text: "more", kind: "added" },
    { text: "food.", kind: "same" },
    { text: "now", kind: "removed" },
  ]);
});

test("case and punctuation alone are not changes; the after text is shown", () => {
  expect(diffWords("meet friday", "Meet Friday!")).toEqual([{ text: "Meet Friday!", kind: "same" }]);
});

test("a changed word is removed then added", () => {
  expect(diffWords("I need 3 boxes", "I need 4 boxes")).toEqual([
    { text: "I need", kind: "same" },
    { text: "3", kind: "removed" },
    { text: "4", kind: "added" },
    { text: "boxes", kind: "same" },
  ]);
});

test("empty sides", () => {
  expect(diffWords("", "")).toEqual([]);
  expect(diffWords("", "Hello there")).toEqual([{ text: "Hello there", kind: "added" }]);
  expect(diffWords("hello", "  ")).toEqual([{ text: "hello", kind: "removed" }]);
});
