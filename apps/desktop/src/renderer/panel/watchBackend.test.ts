import { describe, expect, test, vi } from "vitest";
import { BackendError } from "@signtype/core";
import type { Backend, Take, Translation } from "@signtype/core";
import { watchBackend } from "./watchBackend";

const TAKE: Take = { id: "t1", blob: new Blob(["x"]), mimeType: "video/mp4", durationMs: 1000 };
const ENGLISH: Translation = { takeId: "t1", phrases: [], raw: "hi", confidence: 0.9 };

function inner(over: Partial<Backend> = {}): Backend {
  const no = async (): Promise<never> => {
    throw new BackendError("upstream", "no");
  };
  return {
    allowance: async () => ({ remainingSeconds: 60, avatarAvailable: false, videoMessages: false }),
    translate: async () => ENGLISH,
    shape: no, translateTo: no, translateBack: no, prepare: no, summarize: no, signEnglish: no, createVideoMessage: no, deleteVideoMessage: no, openLive: no,
    markLive: async () => ({ ok: false }),
    liveCall: async () => ({ ok: false, why: "gone" }),
    ...over,
  } as Backend;
}

const fail = (code: "invitation_needed" | "allowance_spent" | "network") => async (): Promise<never> => {
  throw new BackendError(code, "refused");
};

describe("watchBackend", () => {
  test("a take's English marked as practice says so before it is handed on", async () => {
    const seen = { practice: vi.fn(), ended: vi.fn(), remaining: vi.fn() };
    const b = watchBackend(inner({ translate: async () => ({ ...ENGLISH, practice: true }) }), seen);
    const order: string[] = [];
    seen.practice.mockImplementation(() => order.push("note"));
    await b.translate(TAKE, { hint: "" }).then(() => order.push("english"));
    expect(order).toEqual(["note", "english"]);
    expect(seen.practice).toHaveBeenCalledWith(true);
  });

  test("the allowance tells whether our server makes video messages now", async () => {
    const seen = { practice: vi.fn(), ended: vi.fn(), remaining: vi.fn(), videoMessages: vi.fn() };
    await watchBackend(inner({ allowance: async () => ({ remainingSeconds: 42, avatarAvailable: false, videoMessages: true, practice: false }) }), seen).allowance();
    await watchBackend(inner(), seen).allowance();
    expect(seen.videoMessages.mock.calls).toEqual([[true], [false]]);
  });

  test("the allowance tells the voices for a spoken version: none from a server that does not say, or without video messages", async () => {
    const seen = { practice: vi.fn(), ended: vi.fn(), remaining: vi.fn(), spokenVoices: vi.fn() };
    await watchBackend(inner({ allowance: async () => ({ remainingSeconds: 42, avatarAvailable: false, videoMessages: true, practice: false, spokenVoices: ["man-4"] }) }), seen).allowance();
    await watchBackend(inner({ allowance: async () => ({ remainingSeconds: 42, avatarAvailable: false, videoMessages: false, practice: false, spokenVoices: ["man-4"] }) }), seen).allowance();
    await watchBackend(inner(), seen).allowance();
    expect(seen.spokenVoices.mock.calls).toEqual([[["man-4"]], [[]], [[]]]);
  });

  test("the allowance tells the most characters a spoken version may be, when the server says (Message mix)", async () => {
    const seen = { practice: vi.fn(), ended: vi.fn(), spokenLongest: vi.fn() };
    await watchBackend(inner({ allowance: async () => ({ remainingSeconds: 42, avatarAvailable: false, videoMessages: true, spokenVoices: ["man-4"], spokenLongest: 1_500 }) }), seen).allowance();
    await watchBackend(inner({ allowance: async () => ({ remainingSeconds: 42, avatarAvailable: false, videoMessages: true, spokenVoices: ["man-4"] }) }), seen).allowance();
    expect(seen.spokenLongest.mock.calls).toEqual([[1_500], [null]]);
  });

  test("the allowance tells practice and the time left; a read of 0 alone says nothing of used up (the main process judges it)", async () => {
    const seen = { practice: vi.fn(), ended: vi.fn(), remaining: vi.fn() };
    await watchBackend(inner({ allowance: async () => ({ remainingSeconds: 42, avatarAvailable: false, videoMessages: false, practice: false }) }), seen).allowance();
    expect(seen.practice).toHaveBeenCalledWith(false);
    expect(seen.remaining).toHaveBeenCalledWith(42);
    // Time left: whatever was known before, the invitation is good now.
    expect(seen.ended).toHaveBeenLastCalledWith(null);
    seen.ended.mockClear();
    // During a live clip a read says 0 while our server holds the clip's seconds: nothing is told from it.
    await watchBackend(inner({ allowance: async () => ({ remainingSeconds: 0, avatarAvailable: false, videoMessages: false }) }), seen).allowance();
    expect(seen.ended).not.toHaveBeenCalled();
  });

  test("a refused or used-up invitation is told, from any request, and the error still reaches the session", async () => {
    const seen = { practice: vi.fn(), ended: vi.fn(), remaining: vi.fn() };
    await expect(watchBackend(inner({ translate: fail("invitation_needed") }), seen).translate(TAKE, { hint: "" })).rejects.toMatchObject({ code: "invitation_needed" });
    expect(seen.ended).toHaveBeenLastCalledWith("ended");
    await expect(watchBackend(inner({ allowance: fail("allowance_spent") }), seen).allowance()).rejects.toMatchObject({ code: "allowance_spent" });
    expect(seen.ended).toHaveBeenLastCalledWith("spent");
    await expect(watchBackend(inner({ openLive: fail("invitation_needed") }), seen).openLive({ takeId: "t1" } as never)).rejects.toThrow();
    expect(seen.ended).toHaveBeenCalledTimes(3);
    // Anything else is not the invitation's end, and says nothing either way.
    await expect(watchBackend(inner({ translate: fail("network") }), seen).translate(TAKE, { hint: "" })).rejects.toThrow();
    expect(seen.ended).toHaveBeenCalledTimes(3);
  });

  test("a good answer clears what was known: time added after used up, or an invitation good again", async () => {
    const seen = { practice: vi.fn(), ended: vi.fn(), remaining: vi.fn() };
    let left = 0;
    const b = watchBackend(inner({ allowance: async () => ({ remainingSeconds: left, avatarAvailable: false, videoMessages: false }) }), seen);
    await b.allowance();
    expect(seen.ended).not.toHaveBeenCalled();
    left = 120;
    await b.allowance();
    expect(seen.ended).toHaveBeenLastCalledWith(null);
    // A take's English is a good answer too.
    seen.ended.mockClear();
    await watchBackend(inner(), seen).translate(TAKE, { hint: "" });
    expect(seen.ended).toHaveBeenLastCalledWith(null);
  });

  test("refused is told only from our server's refusal, never from a read of the time left", async () => {
    const seen = { practice: vi.fn(), ended: vi.fn(), remaining: vi.fn(), refused: vi.fn() };
    await watchBackend(inner({ allowance: async () => ({ remainingSeconds: 0, avatarAvailable: false, videoMessages: false }) }), seen).allowance();
    expect(seen.ended).not.toHaveBeenCalled();
    expect(seen.refused).not.toHaveBeenCalled();
    await expect(watchBackend(inner({ openLive: fail("allowance_spent") }), seen).openLive({} as never)).rejects.toThrow();
    expect(seen.refused).toHaveBeenLastCalledWith("spent");
    await expect(watchBackend(inner({ translate: fail("invitation_needed") }), seen).translate(TAKE, { hint: "" })).rejects.toThrow();
    expect(seen.refused).toHaveBeenLastCalledWith("ended");
    await expect(watchBackend(inner({ translate: fail("network") }), seen).translate(TAKE, { hint: "" })).rejects.toThrow();
    expect(seen.refused).toHaveBeenCalledTimes(2);
  });
});
