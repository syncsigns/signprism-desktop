import { describe, expect, test, vi } from "vitest";
import type { VideoUploads } from "../backend/uploads";
import type { SessionState } from "../session/machine";
import type { Backend, VideoMessage } from "../types";
import { createVideoLinker, firstWords, mergeLinks, partsOfLink, removeLink } from "./videoLinks";
import type { ListedMessage } from "./videoLinks";

const saved = (id: string, state: ListedMessage["state"], start = "An earlier one."): ListedMessage => ({
  id,
  url: `https://signprism.app/m/${"B".repeat(21)}${id.slice(-1)}`,
  createdAt: "2026-12-16T15:00:00.000Z",
  start,
  state,
});
const uploads = () => ({ cancel: vi.fn() }) as unknown as VideoUploads & { cancel: ReturnType<typeof vi.fn> };
const made = (id: string) => ({ ...saved(id, "waiting", "Made here."), uploads: uploads() });

test("firstWords keeps short English whole, and cuts long English between words with one ellipsis", () => {
  expect(firstWords("  Hello.\n See you  then. ")).toBe("Hello. See you then.");
  expect(firstWords("Hello there. See you then. And more after that.", 30)).toBe("Hello there. See you then…");
  expect(firstWords("x".repeat(100), 10)).toBe(`${"x".repeat(9)}…`);
});

describe("mergeLinks", () => {
  test("the messages made here first, newest first, then the saved ones, each once, with the server's latest state", () => {
    const a = made("00000000-0000-4000-8000-00000000000a");
    const b = made("00000000-0000-4000-8000-00000000000b");
    const list = mergeLinks([b, a], [saved("00000000-0000-4000-8000-00000000000a", "ready"), saved("00000000-0000-4000-8000-00000000000c", "failed")]);
    expect(list.map((m) => [m.id.slice(-1), m.state])).toEqual([
      ["b", "waiting"],
      ["a", "ready"],
      ["c", "failed"],
    ]);
    // The one made here keeps its upload.
    expect((list[1] as typeof a).uploads).toBe(a.uploads);
  });

  test("one made here takes the voice its spoken version was asked in from the server's row, for trying it again", () => {
    const a = made("00000000-0000-4000-8000-00000000000a");
    const b = made("00000000-0000-4000-8000-00000000000b");
    const list = mergeLinks([b, a], [{ ...saved("00000000-0000-4000-8000-00000000000a", "ready"), spoken: "failed", voiceId: "man-4" }]);
    expect(list[1]).toMatchObject({ spoken: "failed", voiceId: "man-4" });
    expect(list[0]).not.toHaveProperty("voiceId");
  });
});

describe("removeLink", () => {
  const wait = () => Promise.resolve();

  test("deleted once the server says the video is removed, and the upload is stopped", async () => {
    const l = made("1");
    const remove = vi.fn().mockResolvedValue({ videoRemoved: true });
    expect(await removeLink(remove, l, wait)).toBe("deleted");
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(l.id);
    expect(l.uploads.cancel).toHaveBeenCalledTimes(1);
  });

  test("asks again while the host's copy is still there, and says so plainly if it still is: never shown as removed", async () => {
    const remove = vi.fn().mockResolvedValue({ videoRemoved: false });
    expect(await removeLink(remove, saved("1", "ready"), wait)).toBe("pending");
    expect(remove).toHaveBeenCalledTimes(3);
    const later = vi.fn().mockResolvedValueOnce({ videoRemoved: false }).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ videoRemoved: true });
    expect(await removeLink(later, saved("1", "ready"), wait)).toBe("deleted");
  });

  test("a delete the server refused leaves the link as it was, its upload still going", async () => {
    const l = made("1");
    expect(await removeLink(vi.fn().mockRejectedValue(new Error("network")), l, wait)).toBe("failed");
    expect(l.uploads.cancel).not.toHaveBeenCalled();
  });
});

describe("one video message per take and English", () => {
  const take = (id: string) => ({ take: { id, mimeType: "video/webm", durationMs: 2000, blob: new Blob(["x"]) }, translation: { takeId: id, phrases: [], raw: "Hi.", confidence: 1 } });
  const state = (...ids: string[]) => ({ takes: ids.map(take) }) as unknown as SessionState;

  test("a second press while the first is still being made, or after, gives the same message: never a second", async () => {
    let finish: (m: VideoMessage) => void = () => {};
    const createVideoMessage = vi.fn(() => new Promise<VideoMessage>((resolve) => (finish = resolve)));
    const linkFor = createVideoLinker();
    const backend = { createVideoMessage } as unknown as Backend;
    const first = linkFor(backend, state("t1"), "Hi.", "man-4");
    const second = linkFor(backend, state("t1"), "Hi.", "man-4");
    finish({ id: "m-1", url: "https://signprism.app/m/AAAAAAAAAAAAAAAAAAAAAA", audioUrl: null });
    expect(await second).toBe(await first);
    expect(await linkFor(backend, state("t1"), "Hi.", "man-4")).toBe(await first);
    expect(createVideoMessage).toHaveBeenCalledTimes(1);
    expect(createVideoMessage).toHaveBeenCalledWith({ takes: [{ take: take("t1").take, phrases: [] }], english: "Hi.", voiceId: "man-4" });
  });

  test("one the server did not make is asked for again; other English or clips are another message", async () => {
    const createVideoMessage = vi.fn(async (): Promise<VideoMessage> => ({ id: "m", url: "https://signprism.app/m/AAAAAAAAAAAAAAAAAAAAAA", audioUrl: null }));
    createVideoMessage.mockRejectedValueOnce(new Error("offline"));
    const linkFor = createVideoLinker();
    const backend = { createVideoMessage } as unknown as Backend;
    await expect(linkFor(backend, state("t1"), "Hi.")).rejects.toThrow();
    await linkFor(backend, state("t1"), "Hi.");
    await linkFor(backend, state("t1"), "Hi there.");
    await linkFor(backend, state("t1", "t2"), "Hi there.");
    expect(createVideoMessage).toHaveBeenCalledTimes(4);
  });

  test("retries only reuse the chosen voice and backend, including a change to no voice", async () => {
    const createVideoMessage = vi.fn(async (): Promise<VideoMessage> => ({ id: "m", url: "https://signprism.app/m/AAAAAAAAAAAAAAAAAAAAAA", audioUrl: null }));
    const linkFor = createVideoLinker();
    const backend = { createVideoMessage } as unknown as Backend;
    for (const voice of ["man-4", null, "woman-3", "woman-3"]) await linkFor(backend, state("t1"), "Hi.", voice);
    await linkFor({ ...backend }, state("t1"), "Hi.", "woman-3");
    expect(createVideoMessage).toHaveBeenCalledTimes(4);
  });

  test("Message mix: the video left out sends no takes; another mix of the same clips and English is another message", async () => {
    const createVideoMessage = vi.fn(async (): Promise<VideoMessage> => ({ id: "m", url: "https://signprism.app/m/AAAAAAAAAAAAAAAAAAAAAA", audioUrl: null }));
    const linkFor = createVideoLinker();
    const backend = { createVideoMessage } as unknown as Backend;
    await linkFor(backend, state("t1"), "Hi.", "man-4", { video: false });
    expect(createVideoMessage).toHaveBeenLastCalledWith({ takes: [], english: "Hi.", voiceId: "man-4", leftOut: { video: false } });
    await linkFor(backend, state("t1"), "Hi.", "man-4", { video: false });
    expect(createVideoMessage).toHaveBeenCalledTimes(1);
    await linkFor(backend, state("t1"), "Hi.", "man-4", { text: false });
    await linkFor(backend, state("t1"), "Hi.", "man-4", {});
    expect(createVideoMessage).toHaveBeenCalledTimes(3);
    // Nothing left out: as before, no part named.
    expect(createVideoMessage).toHaveBeenLastCalledWith({ takes: [{ take: take("t1").take, phrases: [] }], english: "Hi.", voiceId: "man-4" });
  });
});

describe("partsOfLink", () => {
  test("names the parts a link has, in order; one listed before them is a video message with text", () => {
    expect(partsOfLink({})).toEqual(["video", "text"]);
    expect(partsOfLink({ spoken: "added" })).toEqual(["video", "text", "spoken"]);
    expect(partsOfLink({ video: false, spoken: "failed" })).toEqual(["text", "spoken"]);
    expect(partsOfLink({ video: false, text: false, spoken: "making" })).toEqual(["spoken"]);
    expect(partsOfLink({ text: false, spoken: null })).toEqual(["video"]);
  });
});
