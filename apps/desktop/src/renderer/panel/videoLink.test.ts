import { expect, test, vi } from "vitest";
import { BackendError } from "@signtype/core";
import type { Backend, SessionState } from "@signtype/core";
import { createVideoLinker } from "./videoLink";

const take = (id: string) => ({ take: { id, mimeType: "video/webm", durationMs: 2000, blob: new Blob(["x"]) }, translation: { takeId: id, phrases: [{ id: "p", text: "Hi.", startMs: 0, endMs: 1 }], raw: "Hi.", confidence: 1 } });
const state = (...ids: string[]) => ({ takes: ids.map(take) }) as unknown as SessionState;

function backend(url = "https://signprism.app/m/AAAAAAAAAAAAAAAAAAAAAA") {
  return { createVideoMessage: vi.fn(async () => ({ id: "m-1", url, audioUrl: null })) } as unknown as Backend & { createVideoMessage: ReturnType<typeof vi.fn> };
}

test("makes one video message from the clips and their phrases, in English, and gives its link", async () => {
  const b = backend();
  const linkFor = createVideoLinker();
  expect(await linkFor(b, state("t1", "t2"), "Hi.")).toEqual({ url: "https://signprism.app/m/AAAAAAAAAAAAAAAAAAAAAA" });
  expect(b.createVideoMessage).toHaveBeenCalledWith({
    takes: [
      { take: take("t1").take, phrases: take("t1").translation.phrases },
      { take: take("t2").take, phrases: take("t2").translation.phrases },
    ],
    english: "Hi.",
    voiceId: null,
  });
});

test("Send again after the link was made but not typed uses the same link: never a second message", async () => {
  const b = backend();
  const linkFor = createVideoLinker();
  await linkFor(b, state("t1"), "Hi.");
  await linkFor(b, state("t1"), "Hi.");
  expect(b.createVideoMessage).toHaveBeenCalledTimes(1);
  // Other English, or other clips, is another message.
  await linkFor(b, state("t1"), "Hi there.");
  await linkFor(b, state("t1", "t2"), "Hi there.");
  expect(b.createVideoMessage).toHaveBeenCalledTimes(3);
});

test("a message the server did not make is asked for again next time", async () => {
  const b = backend();
  b.createVideoMessage.mockRejectedValueOnce(new BackendError("network", "offline"));
  const linkFor = createVideoLinker();
  await expect(linkFor(b, state("t1"), "Hi.")).rejects.toThrow();
  expect((await linkFor(b, state("t1"), "Hi.")).url).toMatch(/^https:/);
  expect(b.createVideoMessage).toHaveBeenCalledTimes(2);
});

test("with a voice chosen, the message is made with it, and how its spoken version went comes with the link", async () => {
  const b = backend();
  b.createVideoMessage.mockResolvedValueOnce({ id: "m-1", url: "https://signprism.app/m/AAAAAAAAAAAAAAAAAAAAAA", audioUrl: null, spoken: Promise.resolve("added") });
  const linkFor = createVideoLinker();
  const made = await linkFor(b, state("t1"), "Hi.", "man-4");
  expect(b.createVideoMessage).toHaveBeenCalledWith(expect.objectContaining({ voiceId: "man-4" }));
  expect(await made.spoken).toBe("added");
  // Send again: the same message, and no second spoken version.
  expect((await linkFor(b, state("t1"), "Hi.", "man-4")).url).toBe(made.url);
  expect(b.createVideoMessage).toHaveBeenCalledTimes(1);
});
