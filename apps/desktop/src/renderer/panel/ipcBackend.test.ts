import { expect, test, vi } from "vitest";
import { BackendError, MAX_TAKE_BYTES } from "@signtype/core";
import { createIpcBackend } from "./ipcBackend";

const take = (bytes: number) => ({ id: "t1", mimeType: "video/mp4", durationMs: 3000, blob: new Blob([new Uint8Array(bytes)], { type: "video/mp4" }) });

test("translate sends the take's bytes and gives back the value", async () => {
  const call = vi.fn(async () => ({ ok: true as const, value: { takeId: "t1", phrases: [], raw: "HI", confidence: null } }));
  const backend = createIpcBackend(call);
  expect(await backend.translate(take(5), { hint: "Jahn" })).toEqual({ takeId: "t1", phrases: [], raw: "HI", confidence: null });
  const [method, args] = call.mock.calls[0]! as unknown as [string, unknown[]];
  expect(method).toBe("translate");
  const [sent, opts] = args as [{ id: string; mimeType: string; durationMs: number; bytes: Uint8Array }, unknown];
  expect(sent.id).toBe("t1");
  expect(sent.mimeType).toBe("video/mp4");
  expect(sent.durationMs).toBe(3000);
  expect(sent.bytes).toBeInstanceOf(Uint8Array);
  expect(sent.bytes.byteLength).toBe(5);
  expect(opts).toEqual({ hint: "Jahn" });
});

test("a take past the cap is refused on the page, unbilled, and never sent", async () => {
  const call = vi.fn();
  const backend = createIpcBackend(call);
  const e = await backend.translate(take(MAX_TAKE_BYTES + 1), { hint: "" }).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(BackendError);
  expect((e as BackendError).code).toBe("take_too_large");
  expect((e as BackendError).unbilled).toBe(true);
  expect(call).not.toHaveBeenCalled();
});

test("an error reply is a BackendError with its code and unbilled; a failed call is upstream", async () => {
  const backend = createIpcBackend(async () => ({ ok: false, code: "allowance_spent", unbilled: true }));
  const e = await backend.shape({ phrases: [], confidence: null, drafts: [], preset: "message", names: [] }).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(BackendError);
  expect((e as BackendError).code).toBe("allowance_spent");
  expect((e as BackendError).unbilled).toBe(true);

  const broken = createIpcBackend(async () => Promise.reject(new Error("ipc")));
  const f = await broken.allowance().catch((x: unknown) => x);
  expect((f as BackendError).code).toBe("upstream");
});

test("liveCall and markLive never throw", async () => {
  const backend = createIpcBackend(async () => Promise.reject(new Error("ipc")));
  const grant = { liveId: "l1", iceServers: [], callsUrl: "" };
  expect(await backend.liveCall(grant, { offer: "v=0" })).toEqual({ ok: false, why: "failed" });
  expect(await backend.markLive({ liveId: "l1", takeId: "t1", at: "started" })).toEqual({ ok: false });
  const errored = createIpcBackend(async () => ({ ok: false, code: "network", unbilled: false }));
  expect(await errored.liveCall(grant, { hangUp: true })).toEqual({ ok: false, why: "failed" });
});

test("markLive passes on the seconds our server reserved for the take, and only a reservation that is one", async () => {
  const answers = [{ ok: true, reservedSeconds: 15, remainingSeconds: 0 }, { ok: true, remainingSeconds: 0 }, { ok: true, reservedSeconds: -1 }, { ok: true, reservedSeconds: "15" }];
  const backend = createIpcBackend(async () => ({ ok: true as const, value: answers.shift() }));
  const started = () => backend.markLive({ liveId: "l1", takeId: "t1", at: "started" });
  expect(await started()).toEqual({ ok: true, reservedSeconds: 15 });
  // An older server: no number, and the take keeps the cap it started with.
  expect(await started()).toEqual({ ok: true });
  // Not a reservation: unreadable, so the take is not live.
  expect(await started()).toEqual({ ok: false });
  expect(await started()).toEqual({ ok: false });
});

test("liveCall goes by the call's id: the page's grant carries no address", async () => {
  const call = vi.fn(async () => ({ ok: true as const, value: { ok: true, answer: "v=0 a" } }));
  const backend = createIpcBackend(call);
  await backend.liveCall({ liveId: "l1", iceServers: [], callsUrl: "https://elsewhere.example/x" }, { offer: "v=0" });
  expect(call).toHaveBeenCalledWith("liveCall", ["l1", { offer: "v=0" }]);
});

test("a video message sends each clip's bytes and phrases to the main process, which keeps its upload; the page gets the link", async () => {
  const call = vi.fn(async () => ({ ok: true as const, value: { id: "m-1", url: "https://signprism.app/m/abc", audioUrl: null } }));
  const backend = createIpcBackend(call);
  const phrases = [{ id: "p1", text: "Hi.", startMs: 0, endMs: 500 }];
  expect(await backend.createVideoMessage({ takes: [{ take: take(4), phrases }, { take: { ...take(2), id: "t2" }, phrases: [] }], english: "Hi.", voiceId: null })).toEqual({
    id: "m-1",
    url: "https://signprism.app/m/abc",
    audioUrl: null,
  });
  const [method, args] = call.mock.calls[0]! as unknown as [string, unknown[]];
  expect(method).toBe("createVideoMessage");
  const [input] = args as [{ english: string; takes: { id: string; mimeType: string; durationMs: number; bytes: Uint8Array; phrases: unknown[] }[] }];
  expect(Object.keys(input).sort()).toEqual(["english", "takes"]);
  expect(input.english).toBe("Hi.");
  expect(input.takes.map((t) => [t.id, t.mimeType, t.durationMs, t.bytes.byteLength, t.phrases])).toEqual([
    ["t1", "video/mp4", 3000, 4, phrases],
    ["t2", "video/mp4", 3000, 2, []],
  ]);
});

test("a video message with a voice: the voice goes with it, and its spoken version's outcome is asked for after the link", async () => {
  const call = vi.fn(async (method: string, args: unknown[]) =>
    method === "createVideoMessage" && args.length === 1 ? { ok: true as const, value: { id: "m-1", url: "https://signprism.app/m/abc", audioUrl: null } } : { ok: true as const, value: "added" },
  );
  const backend = createIpcBackend(call);
  const made = await backend.createVideoMessage({ takes: [{ take: take(4), phrases: [] }], english: "Hi.", voiceId: "woman-3" });
  expect(call.mock.calls[0]![0]).toBe("createVideoMessage");
  expect((call.mock.calls[0]![1] as [{ voiceId: string }])[0].voiceId).toBe("woman-3");
  expect(await made.spoken).toBe("added");
  expect(call.mock.calls[1]).toEqual(["spoken", ["m-1"]]);
  // The main process not answering is "failed", never a throw.
  const quiet = createIpcBackend(async (method) => {
    if (method === "spoken") throw new Error("gone");
    return { ok: true, value: { id: "m-2", url: "https://signprism.app/m/abd", audioUrl: null } };
  });
  expect(await (await quiet.createVideoMessage({ takes: [{ take: take(4), phrases: [] }], english: "Hi.", voiceId: "man-1" })).spoken).toBe("failed");
});

test("a video message with a clip past the cap is refused on the page, and never sent", async () => {
  const call = vi.fn();
  const backend = createIpcBackend(call);
  const e = await backend.createVideoMessage({ takes: [{ take: take(MAX_TAKE_BYTES + 1), phrases: [] }], english: "Hi.", voiceId: null }).catch((x: unknown) => x);
  expect((e as BackendError).code).toBe("take_too_large");
  expect(call).not.toHaveBeenCalled();
});
