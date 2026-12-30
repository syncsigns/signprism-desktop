import { expect, test } from "vitest";
import { takeNumbers } from "./takeNumbers";

test("numbers from a page loaded again later never repeat those of the page before: Check replaces only its own take", () => {
  const first = takeNumbers(1_800_000_000_000);
  const a = [first(), first(), first()];
  // The page reloads (after a crash) a moment later and numbers its takes again.
  const second = takeNumbers(1_800_000_000_001);
  const b = [second(), second()];
  expect(new Set([...a, ...b]).size).toBe(5);
  expect(Math.min(...b)).toBeGreaterThan(Math.max(...a));
});

test("each number is a safe integer, one more than the last", () => {
  const next = takeNumbers(Date.now());
  const one = next();
  expect(Number.isSafeInteger(one)).toBe(true);
  expect(next()).toBe(one + 1);
});
