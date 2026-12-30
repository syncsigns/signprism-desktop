import { afterEach, expect, test, vi } from "vitest";
import { BackendError, MAX_TAKE_BYTES, PREPARE_MAX_ENGLISH } from "@signtype/core";
import type { Backend, LiveCallRequest, LiveGrant, VideoUploads } from "@signtype/core";
import { createBackendHost, HOST_CALL_MS } from "./backendHost";

afterEach(() => vi.useRealTimers());

const REAL_GRANT: LiveGrant = { liveId: "live-1", iceServers: [{ urls: "stun:127.0.0.1:9" }], callsUrl: "http://127.0.0.1:9/api/live/live-1/call" };

function fakeBackend(over: Partial<Backend> = {}) {
  const calls: { grant: LiveGrant; request: LiveCallRequest }[] = [];
  const backend: Backend = {
    allowance: async () => ({ remainingSeconds: 120, avatarAvailable: false, videoMessages: false, practice: true }),
    translate: vi.fn(async (take) => ({ takeId: take.id, phrases: [], raw: "HI", confidence: 0.9 })),
    shape: async (input) => ({ english: input.phrases.map((p) => p.text).join(" "), doubtful: [], markersLost: false, keptAsTranslated: false }),
    translateTo: vi.fn(async (input: Parameters<Backend["translateTo"]>[0]) => ({ text: `in ${input.language}`, back: input.withBack ? "back" : null, missing: [] })),
    translateBack: vi.fn(async () => "back"),
    prepare: vi.fn<Backend["prepare"]>(async () => ({ question: null, subject: null })),
    signEnglish: async () => ({ url: "", seconds: 0 }),
    summarize: async (t) => t,
    createVideoMessage: async () => ({ id: "", url: "", audioUrl: null }),
    deleteVideoMessage: async () => ({ videoRemoved: true }),
    openLive: vi.fn(async () => REAL_GRANT),
    markLive: vi.fn(async () => ({ ok: true })),
    liveCall: vi.fn(async (grant: LiveGrant, request: LiveCallRequest) => {
      calls.push({ grant, request });
      return "offer" in request ? { ok: true as const, answer: "v=0 answer" } : { ok: true as const };
    }),
    ...over,
  };
  return { backend, calls };
}

const TAKE = { id: "take-1", mimeType: "video/mp4", durationMs: 4000 };

test("a take's bytes come across with a cap: past MAX_TAKE_BYTES it is refused before anything is sent", async () => {
  const { backend } = fakeBackend();
  const host = createBackendHost({ backend });
  const big = await host.handle("translate", [{ ...TAKE, bytes: new Uint8Array(MAX_TAKE_BYTES + 1) }, { hint: "" }]);
  expect(big).toEqual({ ok: false, code: "take_too_large", unbilled: true });
  expect(backend.translate).not.toHaveBeenCalled();

  const fine = await host.handle("translate", [{ ...TAKE, bytes: new Uint8Array([1, 2, 3]) }, { hint: "Jahn" }]);
  expect(fine).toEqual({ ok: true, value: { takeId: "take-1", phrases: [], raw: "HI", confidence: 0.9 } });
  const [take, opts] = vi.mocked(backend.translate).mock.calls[0]!;
  expect(take.id).toBe("take-1");
  expect(take.mimeType).toBe("video/mp4");
  expect(take.durationMs).toBe(4000);
  expect(take.blob.size).toBe(3);
  expect(take.blob.type).toBe("video/mp4");
  expect(opts).toEqual({ hint: "Jahn" });
});

test("malformed arguments are refused, and nothing reaches the backend", async () => {
  const { backend } = fakeBackend();
  const host = createBackendHost({ backend });
  await expect(host.handle("translate", [{ ...TAKE, bytes: "not bytes" }, { hint: "" }])).rejects.toThrow();
  await expect(host.handle("translate", [{ ...TAKE, durationMs: -1, bytes: new Uint8Array(1) }, { hint: "" }])).rejects.toThrow();
  await expect(host.handle("openLive", [{ takeId: 42 }])).rejects.toThrow();
  await expect(host.handle("liveCall", ["live-1", { offer: 7 }])).rejects.toThrow();
  await expect(host.handle("liveCall", ["live-1", { hangUp: true, offer: "x" }])).rejects.toThrow();
  await expect(host.handle("nothing", [])).rejects.toThrow();
  await expect(host.handle("signEnglish", ["hi"])).rejects.toThrow();
  expect(backend.translate).not.toHaveBeenCalled();
  expect(backend.openLive).not.toHaveBeenCalled();
});

test("shaping takes the person's signs within My signs' limits, and only those fields", async () => {
  const { backend } = fakeBackend();
  const shape = vi.spyOn(backend, "shape");
  const host = createBackendHost({ backend });
  const input = (signs: unknown) => ({ phrases: [{ id: "p", text: "hi", startMs: 0, endMs: 1 }], confidence: null, drafts: [], preset: "message", names: [], signs });
  const signs = [{ meaning: "Acme Tools", readings: ["the XT"] }];
  expect(await host.handle("shape", [input(signs)])).toMatchObject({ ok: true });
  expect(shape).toHaveBeenLastCalledWith(expect.objectContaining({ signs }));
  for (const bad of [
    "x",
    [{ meaning: "Acme Tools", readings: "the XT" }],
    [{ meaning: "Acme Tools", readings: ["x".repeat(81)] }],
    [{ meaning: "Acme Tools", readings: Array.from({ length: 9 }, (_, i) => `r${i}`) }],
    [{ meaning: "Acme Tools", readings: ["the XT"], extra: 1 }],
    Array.from({ length: 101 }, (_, i) => ({ meaning: `N${i}`, readings: ["r"] })),
  ]) {
    await expect(host.handle("shape", [input(bad)]), JSON.stringify(bad).slice(0, 60)).rejects.toThrow();
  }
  expect(shape).toHaveBeenCalledOnce();
});

test("shaping takes what one 30-second take can hold: 200 phrases and 5,000 characters in all", async () => {
  const { backend } = fakeBackend();
  const shape = vi.spyOn(backend, "shape");
  const host = createBackendHost({ backend });
  const phrases = (n: number, text: string) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, text, startMs: 0, endMs: 1 }));
  const input = (p: unknown[], drafts: string[] = []) => ({ phrases: p, confidence: null, drafts, preset: "message", names: [] });
  expect(await host.handle("shape", [input(phrases(200, "word"))])).toMatchObject({ ok: true });
  await expect(host.handle("shape", [input(phrases(201, "w"))])).rejects.toThrow();
  await expect(host.handle("shape", [input(phrases(2, "x".repeat(2501)))])).rejects.toThrow();
  await expect(host.handle("shape", [input(phrases(1, "hi"), ["x".repeat(3000), "y".repeat(2001)])])).rejects.toThrow();
  expect(shape).toHaveBeenCalledOnce();
});

test("a backend error crosses as its code and unbilled only: its message never does", async () => {
  const refused = new BackendError("bad_key", "made-up detail that must not cross");
  refused.unbilled = true;
  const { backend } = fakeBackend({ shape: async () => Promise.reject(refused), summarize: async () => Promise.reject(new Error("s8k_sk_made_up in a message")) });
  const host = createBackendHost({ backend });
  const shaped = await host.handle("shape", [{ phrases: [], confidence: null, drafts: [], preset: "message", names: [] }]);
  expect(shaped).toEqual({ ok: false, code: "bad_key", unbilled: true });
  // Anything that is not a BackendError is upstream, with no words of its own.
  const other = await host.handle("summarize", ["hi"]);
  expect(other).toEqual({ ok: false, code: "upstream", unbilled: false });
  expect(JSON.stringify([shaped, other])).not.toMatch(/made-up|s8k/);
});

test("the page gets a live grant without its address, and reaches the call only by its id", async () => {
  const { backend, calls } = fakeBackend();
  const host = createBackendHost({ backend });
  const opened = await host.handle("openLive", [{ takeId: "take-1" }]);
  expect(opened).toEqual({ ok: true, value: { liveId: "live-1", iceServers: REAL_GRANT.iceServers, callsUrl: "" } });
  const answered = await host.handle("liveCall", ["live-1", { offer: "v=0 offer" }]);
  expect(answered).toEqual({ ok: true, value: { ok: true, answer: "v=0 answer" } });
  // The real grant, kept in the main process, is the one used.
  expect(calls[0]!.grant).toEqual(REAL_GRANT);
  // An id the main process did not open is gone, whatever the page says.
  expect(await host.handle("liveCall", ["live-other", { offer: "v=0 offer" }])).toEqual({ ok: true, value: { ok: false, why: "gone" } });
  expect(calls).toHaveLength(1);
});

test("hangUpAll hangs up each call still open once; a call the page hung up is not hung up again", async () => {
  let n = 0;
  const { backend, calls } = fakeBackend({ openLive: vi.fn(async () => ({ ...REAL_GRANT, liveId: `live-${++n}` })) });
  const host = createBackendHost({ backend });
  await host.handle("openLive", [{ takeId: "a" }]);
  await host.handle("openLive", [{ takeId: "b" }]);
  await host.handle("liveCall", ["live-1", { hangUp: true }]);
  await host.hangUpAll();
  await host.hangUpAll();
  expect(calls.map((c) => [c.grant.liveId, "hangUp" in c.request])).toEqual([
    ["live-1", true],
    ["live-2", true],
  ]);
  // After it, the page's next request to a closed call is gone.
  expect(await host.handle("liveCall", ["live-2", { candidates: "a=candidate:1" }])).toEqual({ ok: true, value: { ok: false, why: "gone" } });
});

test("hangUpAll says whether every hang-up was answered as done, those already under way included; with none open, it is", async () => {
  let n = 0;
  let answers: { ok: boolean }[] = [];
  const held: (() => void)[] = [];
  const { backend } = fakeBackend({
    openLive: vi.fn(async () => ({ ...REAL_GRANT, liveId: `live-${++n}` })),
    liveCall: vi.fn(async (_grant: LiveGrant, request: LiveCallRequest) => {
      if ("offer" in request) return { ok: true as const, answer: "v=0 answer" };
      await new Promise<void>((r) => held.push(r));
      return answers.shift()!.ok ? { ok: true as const } : { ok: false as const, why: "failed" as const };
    }),
  });
  const host = createBackendHost({ backend });
  expect(await host.hangUpAll()).toBe(true);
  await host.handle("openLive", [{ takeId: "a" }]);
  await host.handle("openLive", [{ takeId: "b" }]);
  // The page hung live-1 up already; its answer is still to come, and it fails.
  answers = [{ ok: false }, { ok: true }];
  const byPage = host.handle("liveCall", ["live-1", { hangUp: true }]);
  let said: boolean | undefined;
  void host.hangUpAll().then((ok) => (said = ok));
  await Promise.resolve();
  held.shift()!();
  held.shift()!();
  await byPage;
  await vi.waitFor(() => expect(said).toBe(false));
  // All answered as done: true.
  await host.handle("openLive", [{ takeId: "c" }]);
  answers = [{ ok: true }];
  const all = host.hangUpAll();
  await vi.waitFor(() => expect(held).toHaveLength(1));
  held.shift()!();
  expect(await all).toBe(true);
});

test("a hang-up answered gone counts as done: our server had already closed the call", async () => {
  let n = 0;
  const { backend } = fakeBackend({
    openLive: vi.fn(async () => ({ ...REAL_GRANT, liveId: `live-${++n}` })),
    liveCall: vi.fn(async (_grant: LiveGrant, request: LiveCallRequest) =>
      "offer" in request ? { ok: true as const, answer: "v=0 answer" } : { ok: false as const, why: "gone" as const }),
  });
  const host = createBackendHost({ backend });
  await host.handle("openLive", [{ takeId: "a" }]);
  expect(await host.hangUpAll()).toBe(true);
});

test("a call is hung up by the main process at the latest HOST_CALL_MS after it opened", async () => {
  vi.useFakeTimers();
  const { backend, calls } = fakeBackend();
  const host = createBackendHost({ backend });
  await host.handle("openLive", [{ takeId: "a" }]);
  await vi.advanceTimersByTimeAsync(HOST_CALL_MS - 1);
  expect(calls).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(calls.map((c) => "hangUp" in c.request)).toEqual([true]);
  expect(HOST_CALL_MS).toBe(150_000);
});

test("settled waits for what was started: a finished mark still under way, and the hang-ups", async () => {
  let release!: () => void;
  const { backend } = fakeBackend({ markLive: vi.fn(() => new Promise<{ ok: boolean }>((r) => (release = () => r({ ok: true })))) });
  const host = createBackendHost({ backend });
  await host.handle("openLive", [{ takeId: "a" }]);
  const marked = host.handle("markLive", [{ liveId: "live-1", takeId: "a", at: "finished", inputSeconds: 3.2 }]);
  let done = false;
  void host.settled().then(() => (done = true));
  await Promise.resolve();
  await Promise.resolve();
  expect(done).toBe(false);
  release();
  await marked;
  await host.settled();
  expect(done).toBe(true);
  expect(backend.markLive).toHaveBeenCalledWith({ liveId: "live-1", takeId: "a", at: "finished", inputSeconds: 3.2 });
});

test("started's answer comes back to the panel whole, with the seconds our server reserved for the take", async () => {
  const { backend } = fakeBackend({ markLive: vi.fn(async () => ({ ok: true, reservedSeconds: 15 })) });
  const host = createBackendHost({ backend });
  await host.handle("openLive", [{ takeId: "a" }]);
  expect(await host.handle("markLive", [{ liveId: "live-1", takeId: "a", at: "started" }])).toEqual({ ok: true, value: { ok: true, reservedSeconds: 15 } });
});

test("closeAll on the backend itself is called by hangUpAll when it has one (own keys)", async () => {
  const closeAll = vi.fn(async () => {});
  const { backend } = fakeBackend();
  const host = createBackendHost({ backend: Object.assign(backend, { closeAll }) });
  await host.hangUpAll();
  expect(closeAll).toHaveBeenCalledOnce();
});

test("a correction reaches the backend only when the person turned corrections on, and only in its shape", async () => {
  const feedback = vi.fn(async () => {});
  const { backend } = fakeBackend({ feedback });
  let on = false;
  const host = createBackendHost({ backend, mayCorrect: () => on });
  const c = { segmentId: "seg_1", rating: "bad", correction: "I met Jahn today." };
  expect(await host.handle("feedback", [c])).toMatchObject({ ok: true });
  expect(feedback).not.toHaveBeenCalled();
  on = true;
  expect(await host.handle("feedback", [c])).toMatchObject({ ok: true });
  expect(feedback).toHaveBeenCalledExactlyOnceWith(c);
  for (const bad of [{ ...c, segmentId: "../x" }, { ...c, rating: "meh" }, { ...c, correction: "x".repeat(2001) }, { ...c, video: "x" }, "x"]) {
    await expect(host.handle("feedback", [bad])).rejects.toThrow();
  }
  expect(feedback).toHaveBeenCalledOnce();
  // Without the option given at all, nothing goes.
  const off = fakeBackend({ feedback: vi.fn(async () => {}) });
  await createBackendHost({ backend: off.backend }).handle("feedback", [c]);
  expect(off.backend.feedback).not.toHaveBeenCalled();
});

test("another language: only a language from the list, never English, and the English within its limit", async () => {
  const { backend } = fakeBackend();
  const host = createBackendHost({ backend });
  const input = { english: "Meet at 3.", language: "es", names: ["Anna"], withBack: true };
  expect(await host.handle("translateTo", [input])).toEqual({ ok: true, value: { text: "in es", back: "back", missing: [] } });
  expect(backend.translateTo).toHaveBeenCalledWith(input);
  for (const bad of [
    { ...input, language: "en" },
    { ...input, language: "xx" },
    // The same limit as our server's, so own keys and an invitation behave alike.
    { ...input, english: "x".repeat(2001) },
    { ...input, withBack: "yes" },
    { ...input, names: "Anna" },
    { ...input, extra: true },
  ]) await expect(host.handle("translateTo", [bad]), JSON.stringify(bad).slice(0, 80)).rejects.toThrow();
  expect(await host.handle("translateBack", [{ text: "Hola.", language: "es" }])).toEqual({ ok: true, value: "back" });
  await expect(host.handle("translateBack", [{ text: "Hola.", language: "en" }])).rejects.toThrow();
  expect(backend.translateTo).toHaveBeenCalledOnce();
  expect(backend.translateBack).toHaveBeenCalledOnce();
});

test("prepare takes the English, its doubtful parts and where it goes, with the same limit as our server's, and nothing else", async () => {
  const { backend } = fakeBackend();
  const host = createBackendHost({ backend });
  const input = { english: "Can we meet for lunch?", doubtful: [{ start: 16, end: 21 }], drafts: ["Can we meet for dinner?", "Can we meet for lunch?"], destination: "email" };
  expect(await host.handle("prepare", [input])).toEqual({ ok: true, value: { question: null, subject: null } });
  expect(backend.prepare).toHaveBeenLastCalledWith(input);
  expect(await host.handle("prepare", [{ ...input, destination: "post", asked: true }])).toMatchObject({ ok: true });
  expect(backend.prepare).toHaveBeenLastCalledWith({ ...input, destination: "post", asked: true });
  // Only the last two drafts go on.
  await host.handle("prepare", [{ ...input, drafts: ["a", "b", "c"] }]);
  expect(backend.prepare).toHaveBeenLastCalledWith({ ...input, drafts: ["b", "c"] });
  expect(backend.prepare).toHaveBeenCalledTimes(3);
  for (const bad of [
    { ...input, destination: "poem" },
    { ...input, drafts: "dinner" },
    { ...input, drafts: [5] },
    { ...input, drafts: ["x".repeat(PREPARE_MAX_ENGLISH + 1)] },
    { ...input, drafts: Array.from({ length: 11 }, () => "x") },
    { ...input, english: "x".repeat(PREPARE_MAX_ENGLISH + 1) },
    { ...input, doubtful: "all" },
    { ...input, doubtful: [{ start: 0 }] },
    { ...input, doubtful: [{ start: 0, end: 1, extra: 2 }] },
    { ...input, doubtful: Array.from({ length: 21 }, () => ({ start: 0, end: 1 })) },
    { ...input, doubtful: [{ start: -1, end: 3 }] },
    { ...input, asked: "yes" },
    { ...input, extra: true },
    { english: "Hi", destination: "email" },
    { english: "Hi", doubtful: [], destination: "email" },
  ]) await expect(host.handle("prepare", [bad]), JSON.stringify(bad).slice(0, 80)).rejects.toThrow();
  expect(backend.prepare).toHaveBeenCalledTimes(3);
});

const PHRASE = { id: "p1", text: "See you Tuesday.", startMs: 0, endMs: 900 };
const CLIP = { ...TAKE, bytes: new Uint8Array([1, 2, 3]), phrases: [PHRASE] };

test("a video message is made with each clip's bytes and phrases; its uploads stay in this process, and the page gets only the link", async () => {
  const uploads = { current: () => ({ status: "sending", sentBytes: 0, totalBytes: 3 }) } as unknown as VideoUploads;
  const createVideoMessage = vi.fn(async () => ({ id: "m-1", url: "https://signprism.app/m/abc", audioUrl: null, uploads }));
  const { backend } = fakeBackend({ createVideoMessage } as unknown as Partial<Backend>);
  const made = vi.fn();
  const host = createBackendHost({ backend, onVideoMade: made });
  const reply = await host.handle("createVideoMessage", [{ english: "See you Tuesday.", takes: [CLIP, { ...CLIP, id: "take-2" }] }]);
  expect(reply).toEqual({ ok: true, value: { id: "m-1", url: "https://signprism.app/m/abc", audioUrl: null } });
  const [input] = createVideoMessage.mock.calls[0]! as unknown as [Parameters<Backend["createVideoMessage"]>[0]];
  expect(input.english).toBe("See you Tuesday.");
  expect(input.voiceId).toBeNull();
  expect(input.takes.map((t) => [t.take.id, t.take.mimeType, t.take.durationMs, t.take.blob.size, t.take.blob.type, t.phrases])).toEqual([
    ["take-1", "video/mp4", 4000, 3, "video/mp4", [PHRASE]],
    ["take-2", "video/mp4", 4000, 3, "video/mp4", [PHRASE]],
  ]);
  expect(made).toHaveBeenCalledWith({ id: "m-1", url: "https://signprism.app/m/abc", audioUrl: null, uploads }, "See you Tuesday.");
});

test("a spoken version: the voice goes with the message, the link comes back at once, and the outcome is asked for apart", async () => {
  let finish: (o: "added" | "spent" | "failed") => void = () => {};
  const spoken = new Promise<"added" | "spent" | "failed">((resolve) => (finish = resolve));
  const createVideoMessage = vi.fn(async () => ({ id: "m-1", url: "https://signprism.app/m/abc", audioUrl: null, spoken }));
  const { backend } = fakeBackend({ createVideoMessage } as unknown as Partial<Backend>);
  const made = vi.fn();
  const host = createBackendHost({ backend, onVideoMade: made });
  const reply = await host.handle("createVideoMessage", [{ english: "See you Tuesday.", takes: [CLIP], voiceId: "woman-3" }]);
  // The link does not wait for the spoken version, and the promise never crosses to the page.
  expect(reply).toEqual({ ok: true, value: { id: "m-1", url: "https://signprism.app/m/abc", audioUrl: null } });
  const [input] = createVideoMessage.mock.calls[0]! as unknown as [Parameters<Backend["createVideoMessage"]>[0]];
  expect(input.voiceId).toBe("woman-3");
  const outcome = host.handle("spoken", ["m-1"]);
  finish("spent");
  expect(await outcome).toEqual({ ok: true, value: "spent" });
  // Asked once: after that, or for a message with none, it is "failed", never a hang.
  expect(await host.handle("spoken", ["m-1"])).toEqual({ ok: true, value: "failed" });
  expect(await host.handle("spoken", ["m-2"])).toEqual({ ok: true, value: "failed" });
  await expect(host.handle("spoken", [7])).rejects.toThrow();
  // A voice that is not one of the list, or null sent as a field: refused before anything is sent.
  for (const voiceId of ["robot-1", "", 3, null]) {
    await expect(host.handle("createVideoMessage", [{ english: "Hi.", takes: [CLIP], voiceId }])).rejects.toThrow();
  }
  expect(createVideoMessage).toHaveBeenCalledTimes(1);
});

test("Message mix: a link without video goes with no clips and a voice; what it leaves out is passed on exactly, and nothing else is taken", async () => {
  const createVideoMessage = vi.fn(async () => ({ id: "m-1", url: "https://signprism.app/m/abc", audioUrl: null, spoken: Promise.resolve("added" as const) }));
  const { backend } = fakeBackend({ createVideoMessage } as unknown as Partial<Backend>);
  const made = vi.fn();
  const host = createBackendHost({ backend, onVideoMade: made });
  await host.handle("createVideoMessage", [{ english: "See you Tuesday.", takes: [], voiceId: "woman-3", leftOut: { video: false } }]);
  expect(createVideoMessage).toHaveBeenLastCalledWith({ takes: [], english: "See you Tuesday.", voiceId: "woman-3", leftOut: { video: false } });
  expect(made.mock.calls[0]!.slice(1)).toEqual(["See you Tuesday.", { video: false }]);
  await host.handle("createVideoMessage", [{ english: "Hi.", takes: [CLIP], leftOut: { text: false } }]);
  const [input] = createVideoMessage.mock.calls[1]! as unknown as [Parameters<Backend["createVideoMessage"]>[0]];
  expect(input.leftOut).toEqual({ text: false });
  expect(input.takes).toHaveLength(1);
  for (const bad of [
    // No video and no voice, or no video with clips: refused.
    { english: "Hi.", takes: [], leftOut: { video: false } },
    { english: "Hi.", takes: [CLIP], voiceId: "woman-3", leftOut: { video: false } },
    // Anything but an exact false, or an empty or unknown part.
    { english: "Hi.", takes: [CLIP], leftOut: { text: true } },
    { english: "Hi.", takes: [CLIP], leftOut: {} },
    { english: "Hi.", takes: [CLIP], leftOut: { audio: false } },
    { english: "Hi.", takes: [CLIP], leftOut: "text" },
    { english: "Hi.", takes: [], voiceId: "woman-3" },
  ]) {
    await expect(host.handle("createVideoMessage", [bad])).rejects.toThrow();
  }
  expect(createVideoMessage).toHaveBeenCalledTimes(2);
});

test("a video message is offered only where the host was told where its links go (the invitation's), and its clips are checked", async () => {
  const createVideoMessage = vi.fn(async () => ({ id: "m-1", url: "https://signprism.app/m/abc", audioUrl: null }));
  const { backend } = fakeBackend({ createVideoMessage } as unknown as Partial<Backend>);
  // Own keys: no video host, so no video message.
  await expect(createBackendHost({ backend }).handle("createVideoMessage", [{ english: "Hi.", takes: [CLIP] }])).rejects.toThrow();
  const host = createBackendHost({ backend, onVideoMade: () => {} });
  for (const bad of [
    { english: "Hi.", takes: [] },
    { english: "Hi.", takes: Array.from({ length: 9 }, () => CLIP) },
    { english: 7, takes: [CLIP] },
    { english: "Hi.", takes: [{ ...CLIP, mimeType: "text/html" }] },
    { english: "Hi.", takes: [{ ...CLIP, bytes: "not bytes" }] },
    { english: "Hi.", takes: [{ ...CLIP, phrases: [{ id: "p1", text: "x" }] }] },
    { english: "Hi.", takes: [CLIP], extra: true },
  ]) {
    await expect(host.handle("createVideoMessage", [bad])).rejects.toThrow();
  }
  // A clip past the cap is refused as one, before anything is sent.
  expect(await host.handle("createVideoMessage", [{ english: "Hi.", takes: [{ ...CLIP, bytes: new Uint8Array(MAX_TAKE_BYTES + 1) }] }])).toEqual({
    ok: false,
    code: "take_too_large",
    unbilled: true,
  });
  expect(createVideoMessage).not.toHaveBeenCalled();
});

test("a video message the server refuses is the server's code, and nothing is kept", async () => {
  const { backend } = fakeBackend({ createVideoMessage: async () => Promise.reject(new BackendError("messages_spent", "HTTP 409")) });
  const made = vi.fn();
  const host = createBackendHost({ backend, onVideoMade: made });
  expect(await host.handle("createVideoMessage", [{ english: "Hi.", takes: [CLIP] }])).toEqual({ ok: false, code: "messages_spent", unbilled: false });
  expect(made).not.toHaveBeenCalled();
});
