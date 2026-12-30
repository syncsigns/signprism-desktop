import { expect, test } from "vitest";
import { extractMarkers, withMarkers } from "./markers";

test("withMarkers wraps each span", () => {
  expect(withMarkers("I want more food.", [{ start: 2, end: 6 }, { start: 12, end: 16 }])).toBe("I ⟦want⟧ more ⟦food⟧.");
});

test("withMarkers then extractMarkers returns the same text and spans", () => {
  const raw = "Bring the red box to the office tomorrow.";
  const spans = [{ start: 10, end: 17 }, { start: 32, end: 40 }];
  expect(extractMarkers(withMarkers(raw, spans))).toEqual({ english: raw, doubtful: spans, lost: false });
});

test("spans out of order are put in order, and overlapping ones joined", () => {
  const raw = "one two three four";
  expect(withMarkers(raw, [{ start: 8, end: 13 }, { start: 0, end: 3 }, { start: 2, end: 7 }])).toBe("⟦one two⟧ ⟦three⟧ four");
});

test("text without markers has no spans", () => {
  expect(extractMarkers("Plain text.")).toEqual({ english: "Plain text.", doubtful: [], lost: false });
});

test("an empty pair is dropped", () => {
  expect(extractMarkers("Plain ⟦⟧text.")).toEqual({ english: "Plain text.", doubtful: [], lost: false });
});

test("unbalanced or nested markers are lost: all are stripped and no span is kept", () => {
  for (const text of ["Bring ⟦the box.", "Bring the⟧ box.", "⟦Bring ⟦the⟧ box⟧.", "Bring ⟧the⟦ box."]) {
    const result = extractMarkers(text);
    expect(result.lost, text).toBe(true);
    expect(result.doubtful).toEqual([]);
    expect(result.english).not.toMatch(/[⟦⟧]/);
  }
  expect(extractMarkers("Bring ⟦the box.").english).toBe("Bring the box.");
});
