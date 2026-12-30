import { describe, expect, test, vi } from "vitest";
import { fakeTake, shapedOf, translationOf } from "../ui/testkit";
import { correctionFor } from "./correction";
import type { SessionState } from "./machine";

const phrase = (id: string, text: string) => ({ id, text, startMs: 0, endMs: 1000 });
function state(o: { phrases: { id: string; text: string }[][]; edited: string | null; shaped?: string; practice?: boolean }) {
  return {
    takes: o.phrases.map((ps) => ({
      take: fakeTake(),
      translation: { ...translationOf(ps.map((p) => p.text).join(" ")), phrases: ps.map((p) => phrase(p.id, p.text)), ...(o.practice ? { practice: true } : {}) },
    })),
    edited: o.edited,
    prefix: null,
    shaped: shapedOf(o.shaped ?? o.phrases.flat().map((p) => p.text).join(" ")),
  } as unknown as SessionState;
}

describe("a correction for Sign-Speak", () => {
  test("one take of one segment, edited: its id, rated bad, with the English as corrected", () => {
    expect(correctionFor(state({ phrases: [[{ id: "seg_1", text: "I met John today" }]], edited: "I met Jahn today." }))).toEqual({
      segmentId: "seg_1",
      rating: "bad",
      correction: "I met Jahn today.",
    });
  });

  test("nothing when the English was not edited, or the edit gives back what was recognized", () => {
    expect(correctionFor(state({ phrases: [[{ id: "seg_1", text: "I met John today" }]], edited: null }))).toBeNull();
    expect(correctionFor(state({ phrases: [[{ id: "seg_1", text: "I met John today" }]], edited: " I met John today " }))).toBeNull();
  });

  test("nothing when the edited part cannot be told: several segments, or several takes", () => {
    expect(correctionFor(state({ phrases: [[{ id: "a", text: "I can meet" }, { id: "b", text: "on Friday" }]], edited: "I can meet Jahn on Friday." }))).toBeNull();
    expect(correctionFor(state({ phrases: [[{ id: "a", text: "I can meet" }], [{ id: "b", text: "on Friday" }]], edited: "x" }))).toBeNull();
  });

  test("nothing with no id, an id Sign-Speak would not give, a practice sample, or a correction too long", () => {
    expect(correctionFor(state({ phrases: [[{ id: "", text: "hi" }]], edited: "Hello." }))).toBeNull();
    expect(correctionFor(state({ phrases: [[{ id: "../x", text: "hi" }]], edited: "Hello." }))).toBeNull();
    expect(correctionFor(state({ phrases: [[{ id: "seg_1", text: "hi" }]], edited: "Hello.", practice: true }))).toBeNull();
    expect(correctionFor(state({ phrases: [[{ id: "seg_1", text: "hi" }]], edited: "x".repeat(2001) }))).toBeNull();
  });
});

describe("the saved example", () => {
  test("replay takes a correction and posts nothing anywhere", async () => {
    const { createReplayBackend } = await import("../backend/replay");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    try {
      await createReplayBackend([{ translation: translationOf("hi") }]).feedback!({ segmentId: "seg_1", rating: "bad", correction: "x" });
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
