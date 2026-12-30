import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BackendError } from "../errors";
import { MAX_TAKE_MS } from "../recorder/takeRecorder";
import { MAX_TAKE_BYTES, SIGNSPEAK } from "../signspeak/settings";
import type { Backend, Take } from "../types";
import { createDirectBackend, createOwnKeysBackend, DIRECT_LIVE } from "./direct";

// Made-up values only: never a real key.
const KEY = "s8k_sk_made_up_for_tests_000";
const MODEL_KEY = "sk-ant-made-up-for-tests-000";
const SECRET = "cs_made_up_secret_000";
const BASE = "http://127.0.0.1:9/v1";
const MODEL_BASE = "http://127.0.0.1:9/model";
const OFFER = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:1\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=mid:2\r\n";
const ANSWER = "v=0\r\no=- 3 4 IN IP4 0.0.0.0\r\ns=-\r\nt=0 0\r\na=ice-ufrag:abcd\r\n";
const CANDIDATES = "m=video 9 UDP/TLS/RTP/SAVPF 0\r\na=mid:1\r\na=candidate:1 1 udp 2122260223 192.0.2.1 54321 typ host\r\na=end-of-candidates\r\n";

interface Seen { method: string; path: string; headers: Headers; body: string }

/** Sign-Speak and the model provider, made up: every request recorded, each route answering as the test sets. */
function fakeServices(routes: Partial<Record<string, (seen: Seen) => Response | Promise<Response>>> = {}) {
  const seen: Seen[] = [];
  const defaults: Record<string, (seen: Seen) => Response | Promise<Response>> = {
    "POST /v1/sign/translations": () =>
      Response.json({ id: "slrtx_1", status: "completed", segments: [{ id: "seg_1", text: "I can meet Friday.", start: 0.4, end: 2.2 }], confidence: 0.91, usage: { input_seconds: 4 } }),
    "POST /v1/realtime/client_secrets": () => Response.json({ client_secret: { value: SECRET }, ice_servers: [{ urls: ["stun:stun.example.test:3478"] }] }),
    "POST /v1/realtime/calls": () => new Response(ANSWER, { status: 201, headers: { Location: "/v1/realtime/calls/call_1", "Content-Type": "application/sdp" } }),
    "PATCH /v1/realtime/calls/call_1": () => new Response(null, { status: 204 }),
    "DELETE /v1/realtime/calls/call_1": () => new Response(null, { status: 204 }),
    "POST /v1/feedback": () => Response.json({ id: "fb_1", object: "feedback", segment_id: "seg_1", created_at: 1 }, { status: 201 }),
    "POST /model/v1/messages": () =>
      Response.json({ id: "msg_1", type: "message", role: "assistant", model: "m", content: [{ type: "text", text: "I can meet on Friday." }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }),
  };
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const s: Seen = { method: init?.method ?? "GET", path: url.pathname, headers: new Headers(init?.headers), body: typeof init?.body === "string" ? init.body : "" };
    seen.push(s);
    const key = `${s.method} ${s.path}`;
    const answer = routes[key] ?? defaults[key];
    if (!answer) throw new Error(`unexpected ${key}`);
    return answer(s);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, seen, to: (method: string, path: string) => seen.filter((s) => s.method === method && s.path === path) };
}

const backendWith = (services: ReturnType<typeof fakeServices>, uuid = () => "00000000-0000-4000-8000-000000000001") =>
  createDirectBackend({ signSpeakKey: KEY, modelKey: MODEL_KEY, fetch: services.fetch, signSpeakBaseUrl: BASE, modelBaseUrl: MODEL_BASE, uuid });

/** A take whose bytes are an MP4 with a picture in it: an ftyp box, then an mdat box that runs to the end. */
function mp4Take(o: Partial<Take> & { size?: number } = {}): Take {
  const size = o.size ?? 64;
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 16);
  bytes.set([0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d], 4);
  view.setUint32(16, size - 16);
  bytes.set([0x6d, 0x64, 0x61, 0x74], 20);
  return { id: "3f1e7a52-8d1b-4c3a-9a0e-0b5c2f9d4e11", blob: new Blob([bytes], { type: "video/mp4" }), mimeType: "video/mp4", durationMs: 4000, ...o };
}

beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
afterEach(() => vi.useRealTimers());

describe("recordings and shaping", () => {
  test("direct backend calls Sign-Speak with the person's key and the measured tier", async () => {
    const services = fakeServices();
    const backend = backendWith(services);
    const result = await backend.translate(mp4Take(), { hint: "Jahn, Okonkwo" });
    expect(result).toEqual({ takeId: "3f1e7a52-8d1b-4c3a-9a0e-0b5c2f9d4e11", phrases: [{ id: "seg_1", text: "I can meet Friday.", startMs: 400, endMs: 2200 }], raw: "I can meet Friday.", confidence: 0.91 });
    const [sent] = services.to("POST", "/v1/sign/translations");
    expect(sent!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(sent!.body) as { model: string; hint: string; input: { mime_type: string } };
    expect(body.model).toBe(SIGNSPEAK.tier);
    expect(body.hint).toBe("Jahn, Okonkwo");
    expect(body.input.mime_type).toBe("video/mp4");
    // The take's own id: a create whose answer was lost is sent again under it, and finds the job it made.
    expect(sent!.headers.get("idempotency-key")).toBe("signtype-take-3f1e7a52-8d1b-4c3a-9a0e-0b5c2f9d4e11");
  });

  test("a take that timed out is canceled, and Try again (a new take id, so a new key) gives English", async () => {
    // Sign-Speak, as its guide has it: the same Idempotency-Key gives the same job back, in whatever state it is in;
    // a canceled job stays canceled. The first job never finishes; later ones finish at once.
    const jobs = new Map<string, { id: string; status: string }>();
    const job = (j: { id: string; status: string }) =>
      Response.json(
        j.status === "completed"
          ? { id: j.id, status: "completed", segments: [{ id: "seg_1", text: "I can meet Friday.", start: 0.4, end: 2.2 }], confidence: 0.91, usage: { input_seconds: 4 } }
          : { id: j.id, status: j.status, segments: [], confidence: null, usage: null },
      );
    const services = fakeServices({
      "POST /v1/sign/translations": (seen) => {
        const key = seen.headers.get("idempotency-key")!;
        const known = jobs.get(key) ?? { id: `slrtx_${jobs.size + 1}`, status: jobs.size === 0 ? "in_progress" : "completed" };
        jobs.set(key, known);
        return job(known);
      },
      "GET /v1/sign/translations/slrtx_1": () => job(jobs.values().next().value!),
      "POST /v1/sign/translations/slrtx_1/cancel": () => {
        const first = jobs.values().next().value!;
        first.status = "canceled";
        return job(first);
      },
    });
    const backend = backendWith(services);
    const first = backend.translate(mp4Take(), { hint: "" }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(70_000);
    expect(await first).toMatchObject({ code: "timeout" });
    expect(services.to("POST", "/v1/sign/translations/slrtx_1/cancel")).toHaveLength(1);
    // The session's Try again: the same bytes under a new take id.
    const again = backend.translate(mp4Take({ id: "9b2d1c40-0f3e-4a7b-8c1d-2e3f4a5b6c7d" }), { hint: "" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await again).toMatchObject({ takeId: "9b2d1c40-0f3e-4a7b-8c1d-2e3f4a5b6c7d", raw: "I can meet Friday." });
    const keys = services.to("POST", "/v1/sign/translations").map((r) => r.headers.get("idempotency-key"));
    expect(new Set(keys).size).toBe(2);
  });

  test("direct backend reports videoMessages false and refuses createVideoMessage", async () => {
    const backend = backendWith(fakeServices());
    // Direct access does not offer signed clips.
    expect(await backend.allowance()).toEqual({ remainingSeconds: null, avatarAvailable: false, videoMessages: false });
    await expect(backend.createVideoMessage({ takes: [], english: "Hi.", voiceId: null })).rejects.toMatchObject({ code: "invitation_needed" });
  });

  test("a take over 30 seconds, over the size cap, or not a video is refused before anything is sent", async () => {
    const services = fakeServices();
    const backend = backendWith(services);
    await expect(backend.translate(mp4Take({ durationMs: MAX_TAKE_MS + 1 }), { hint: "" })).rejects.toMatchObject({ code: "take_too_long", unbilled: true });
    await expect(backend.translate(mp4Take({ size: MAX_TAKE_BYTES + 1 }), { hint: "" })).rejects.toMatchObject({ code: "take_too_large", unbilled: true });
    await expect(backend.translate({ ...mp4Take(), blob: new Blob([new Uint8Array(64)]) }, { hint: "" })).rejects.toMatchObject({ code: "unreadable", unbilled: true });
    expect(services.seen).toHaveLength(0);
  });

  test("the person's signs go with the text to the model, on their own key", async () => {
    const services = fakeServices();
    const backend = backendWith(services);
    const signs = [{ meaning: "Acme Tools", readings: ["the XT"] }];
    await backend.shape({ phrases: [{ id: "s", text: "i can meet friday", startMs: 0, endMs: 1 }], confidence: 0.9, drafts: [], preset: "message", names: [], signs });
    const [sent] = services.to("POST", "/model/v1/messages");
    expect(JSON.parse(sent!.body).messages[0].content).toContain("<signs>\nAcme Tools: the XT\n</signs>");
  });

  test("shaping goes to the model provider with the person's model key, never with the Sign-Speak key", async () => {
    const services = fakeServices();
    const backend = backendWith(services);
    const shaped = await backend.shape({ phrases: [{ id: "s", text: "i can meet friday", startMs: 0, endMs: 1 }], confidence: 0.9, drafts: [], preset: "message", names: [] });
    expect(shaped.english).toBe("I can meet on Friday.");
    const [sent] = services.to("POST", "/model/v1/messages");
    const auth = sent!.headers.get("x-api-key") ?? sent!.headers.get("authorization");
    expect(auth).toContain(MODEL_KEY);
    expect(JSON.stringify([...sent!.headers])).not.toContain(KEY);
  });

  test("another language goes to the model with the model key, with its own token limit, and back from the result alone", async () => {
    const answers = ["Puedo reunirme el viernes.", "I can meet on Friday."];
    const services = fakeServices({
      "POST /model/v1/messages": () =>
        Response.json({ id: "msg_1", type: "message", role: "assistant", model: "m", content: [{ type: "text", text: answers.shift() }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }),
    });
    const made = await backendWith(services).translateTo({ english: "I can meet on Friday.", language: "es", names: [], withBack: true });
    expect(made).toEqual({ text: "Puedo reunirme el viernes.", back: "I can meet on Friday.", missing: [] });
    const [first, second] = services.to("POST", "/model/v1/messages");
    expect(JSON.parse(first!.body)).toMatchObject({ max_tokens: 4096 });
    expect(JSON.parse(second!.body).messages[0].content).not.toContain("I can meet on Friday.");
    expect(first!.headers.get("x-api-key") ?? first!.headers.get("authorization")).toContain(MODEL_KEY);
  });

  test("prepare asks the model with the person's model key, once, and never with the Sign-Speak key", async () => {
    const answer = JSON.stringify({ subject: "Lunch", question: { doubtful: 1, choices: ["dinner"] } });
    const services = fakeServices({
      "POST /model/v1/messages": () =>
        Response.json({ id: "msg_1", type: "message", role: "assistant", model: "m", content: [{ type: "text", text: answer }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }),
    });
    const backend = backendWith(services);
    const prepared = await backend.prepare({ english: "Can we meet for lunch?", doubtful: [{ start: 16, end: 21 }], drafts: ["Can we meet for dinner?"], destination: "email" });
    expect(prepared.subject).toBe("Lunch");
    expect(prepared.question).toMatchObject({ span: { start: 16, end: 21 }, choices: [{ replacement: "dinner" }] });
    const sent = services.to("POST", "/model/v1/messages");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.headers.get("x-api-key") ?? sent[0]!.headers.get("authorization")).toContain(MODEL_KEY);
    expect(JSON.stringify([...sent[0]!.headers])).not.toContain(KEY);
    expect(JSON.parse(sent[0]!.body).max_tokens).toBe(1024);
    // Type and Copy never ask; a message already asked about asks no question.
    expect(await backend.prepare({ english: "Hi.", doubtful: [], drafts: [], destination: "type" })).toEqual({ question: null, subject: null });
    expect(await backend.prepare({ english: "Hi.", doubtful: [], drafts: [], destination: "copy" })).toEqual({ question: null, subject: null });
    expect((await backend.prepare({ english: "Can we meet for lunch?", doubtful: [], drafts: [], destination: "email", asked: true })).question).toBeNull();
    expect(services.to("POST", "/model/v1/messages")).toHaveLength(2);
  });

  test("prepare with a failing model gives no question and no subject", async () => {
    const services = fakeServices({ "POST /model/v1/messages": () => Response.json({ error: { type: "overloaded_error", message: "x" } }, { status: 529 }) });
    expect(await backendWith(services).prepare({ english: "Can we meet for lunch?", doubtful: [], drafts: [], destination: "email" })).toEqual({ question: null, subject: null });
  });

  test("an error never carries a key", async () => {
    const services = fakeServices({ "POST /v1/sign/translations": () => Response.json({ error: { code: "invalid_api_key", message: `bad key ${KEY}` } }, { status: 401 }) });
    const error = (await backendWith(services).translate(mp4Take(), { hint: "" }).catch((e: unknown) => e)) as BackendError;
    expect(error).toBeInstanceOf(BackendError);
    expect(error.code).toBe("bad_key");
    expect(`${error.message} ${error.stack}`).not.toContain(KEY);
  });
});

describe("corrections, with the person's own keys", () => {
  test("feedback goes straight to Sign-Speak with the person's key: the segment, rated bad, and the correction", async () => {
    const services = fakeServices({ "POST /v1/feedback": () => Response.json({ id: "fb_1", object: "feedback", segment_id: "seg_1", created_at: 1 }, { status: 201 }) });
    await backendWith(services).feedback!({ segmentId: "seg_1", rating: "bad", correction: "I met Jahn today." });
    const sent = services.to("POST", "/v1/feedback");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(sent[0]!.body)).toEqual({ segment_id: "seg_1", rating: "bad", correction: "I met Jahn today." });
  });
});

describe("live, with the person's own keys", () => {
  test("openLive mints with the key; the grant holds no secret; the offer and candidates go with the client secret, the hang-up with the key", async () => {
    const services = fakeServices();
    const backend = backendWith(services);
    const grant = await backend.openLive({ takeId: "3f1e7a52-8d1b-4c3a-9a0e-0b5c2f9d4e11" });
    expect(grant).toEqual({ liveId: "00000000-0000-4000-8000-000000000001", iceServers: [{ urls: ["stun:stun.example.test:3478"] }], callsUrl: "" });
    expect(JSON.stringify(grant)).not.toContain(SECRET);
    const [mint] = services.to("POST", "/v1/realtime/client_secrets");
    expect(mint!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(mint!.body)).toMatchObject({ session: { modalities: ["slr"], slr: { model: SIGNSPEAK.realtimeTier } } });

    expect(await backend.liveCall(grant!, { offer: OFFER })).toEqual({ ok: true, answer: ANSWER });
    expect(services.to("POST", "/v1/realtime/calls")[0]!.headers.get("authorization")).toBe(`Bearer ${SECRET}`);
    expect(await backend.liveCall(grant!, { candidates: CANDIDATES })).toEqual({ ok: true });
    expect(services.to("PATCH", "/v1/realtime/calls/call_1")[0]!.headers.get("authorization")).toBe(`Bearer ${SECRET}`);
    expect(await backend.liveCall(grant!, { hangUp: true })).toEqual({ ok: true });
    await vi.waitFor(() => expect(services.to("DELETE", "/v1/realtime/calls/call_1")).toHaveLength(1));
    expect(services.to("DELETE", "/v1/realtime/calls/call_1")[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    // Once hung up, the call is gone.
    expect(await backend.liveCall(grant!, { candidates: CANDIDATES })).toEqual({ ok: false, why: "gone" });
  });

  test("the grant's address from the page is never used: only the session's own id picks the call", async () => {
    const services = fakeServices();
    const backend = backendWith(services);
    const grant = await backend.openLive({ takeId: "3f1e7a52-8d1b-4c3a-9a0e-0b5c2f9d4e11" });
    expect(await backend.liveCall({ ...grant!, callsUrl: "https://elsewhere.example.test/x" }, { offer: OFFER })).toMatchObject({ ok: true });
    expect(services.seen.every((s) => s.path.startsWith("/v1/"))).toBe(true);
    expect(await backend.liveCall({ ...grant!, liveId: "00000000-0000-4000-8000-00000000ffff" }, { offer: OFFER })).toEqual({ ok: false, why: "gone" });
  });

  test("an offer or candidates that are not what a page sends are refused before anything goes out", async () => {
    const services = fakeServices();
    const backend = backendWith(services);
    const grant = (await backend.openLive({ takeId: "3f1e7a52-8d1b-4c3a-9a0e-0b5c2f9d4e11" }))!;
    for (const offer of ["not sdp", `${OFFER}a=x\u0000\r\n`, "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n", `v=0\r\n${"a=x\r\n".repeat(600)}`]) {
      expect(await backend.liveCall(grant, { offer })).toEqual({ ok: false, why: "refused" });
    }
    expect(services.to("POST", "/v1/realtime/calls")).toHaveLength(0);
    await backend.liveCall(grant, { offer: OFFER });
    for (const candidates of ["a=ice-options:trickle\r\nx=evil\r\n", `${"a=candidate:1 1 udp 1 192.0.2.1 1 typ host\r\n".repeat(70)}`]) {
      expect(await backend.liveCall(grant, { candidates })).toEqual({ ok: false, why: "refused" });
    }
    expect(services.to("PATCH", "/v1/realtime/calls/call_1")).toHaveLength(0);
  });

  test("the call is hung up 150 seconds after it opened at the latest, as our server does", async () => {
    const services = fakeServices();
    const backend = backendWith(services);
    const grant = (await backend.openLive({ takeId: "3f1e7a52-8d1b-4c3a-9a0e-0b5c2f9d4e11" }))!;
    await backend.liveCall(grant, { offer: OFFER });
    await vi.advanceTimersByTimeAsync(DIRECT_LIVE.callMs - 1);
    expect(services.to("DELETE", "/v1/realtime/calls/call_1")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(services.to("DELETE", "/v1/realtime/calls/call_1")).toHaveLength(1));
    expect(DIRECT_LIVE.callMs).toBe(150_000);
  });

  test("a new session hangs up the last one: one call at a time", async () => {
    let n = 0;
    const services = fakeServices();
    const backend = backendWith(services, () => `00000000-0000-4000-8000-00000000000${++n}`);
    const first = (await backend.openLive({ takeId: "3f1e7a52-8d1b-4c3a-9a0e-0b5c2f9d4e11" }))!;
    await backend.liveCall(first, { offer: OFFER });
    await backend.openLive({ takeId: "3f1e7a52-8d1b-4c3a-9a0e-0b5c2f9d4e12" });
    await vi.waitFor(() => expect(services.to("DELETE", "/v1/realtime/calls/call_1")).toHaveLength(1));
    expect(await backend.liveCall(first, { candidates: CANDIDATES })).toEqual({ ok: false, why: "gone" });
  });

  test("started is ok only on an answered call, one take at a time; finished frees the call for the next take", async () => {
    const backend = backendWith(fakeServices());
    const grant = (await backend.openLive({ takeId: "a" }))!;
    const liveId = grant.liveId;
    expect(await backend.markLive({ liveId, takeId: "t1", at: "started" })).toEqual({ ok: false });
    await backend.liveCall(grant, { offer: OFFER });
    expect(await backend.markLive({ liveId, takeId: "t1", at: "started" })).toEqual({ ok: true });
    expect(await backend.markLive({ liveId, takeId: "t2", at: "started" })).toEqual({ ok: false });
    expect(await backend.markLive({ liveId, takeId: "t1", at: "finished", inputSeconds: 4 })).toEqual({ ok: true });
    expect(await backend.markLive({ liveId, takeId: "t2", at: "started" })).toEqual({ ok: true });
    expect(await backend.markLive({ liveId: "nope", takeId: "t2", at: "started" })).toEqual({ ok: false });
  });

  test("a take started and never finished is hung up once a 30-second take could no longer be under way", async () => {
    const services = fakeServices();
    const backend = backendWith(services);
    const grant = (await backend.openLive({ takeId: "a" }))!;
    await backend.liveCall(grant, { offer: OFFER });
    await backend.markLive({ liveId: grant.liveId, takeId: "t1", at: "started" });
    await vi.advanceTimersByTimeAsync(DIRECT_LIVE.takeMs - 1);
    expect(services.to("DELETE", "/v1/realtime/calls/call_1")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(services.to("DELETE", "/v1/realtime/calls/call_1")).toHaveLength(1));
    expect(DIRECT_LIVE.takeMs).toBeGreaterThanOrEqual(MAX_TAKE_MS);
    expect(DIRECT_LIVE.takeMs).toBeLessThan(DIRECT_LIVE.callMs);
  });

  test("closeAll hangs up every call still open and resolves once Sign-Speak has answered", async () => {
    let answer: (r: Response) => void = () => {};
    const services = fakeServices({ "DELETE /v1/realtime/calls/call_1": () => new Promise<Response>((resolve) => (answer = resolve)) });
    const backend = backendWith(services);
    const grant = (await backend.openLive({ takeId: "a" }))!;
    await backend.liveCall(grant, { offer: OFFER });
    let closed = false;
    const closing = backend.closeAll().then(() => (closed = true));
    await vi.waitFor(() => expect(services.to("DELETE", "/v1/realtime/calls/call_1")).toHaveLength(1));
    expect(closed).toBe(false);
    answer(new Response(null, { status: 204 }));
    await closing;
    expect(closed).toBe(true);
    // A second closeAll has nothing to do.
    await backend.closeAll();
    expect(services.to("DELETE", "/v1/realtime/calls/call_1")).toHaveLength(1);
  });

  test("a refused mint (a key Sign-Speak does not take) means no live: the take goes by its recording", async () => {
    const services = fakeServices({ "POST /v1/realtime/client_secrets": () => Response.json({ error: { code: "invalid_api_key" } }, { status: 401 }) });
    expect(await backendWith(services).openLive({ takeId: "a" })).toBeNull();
  });
});

/**
 * Our server, as an invitation reaches it, made up: each method a spy. The signing-to-English path (a take, a live
 * session, its marks, a correction) throws if it is ever asked: on a person's own key it never may be.
 */
function fakeInvitation(o: { videoMessages?: boolean; spokenVoices?: string[]; voicemail?: boolean } = {}) {
  const never = (what: string) => vi.fn(async () => {
    throw new Error(`our server was asked for ${what}`);
  });
  const shaped = { english: "I can meet on Friday, invitation.", doubtful: [], markersLost: false, keptAsTranslated: false };
  const backend = {
    allowance: vi.fn(async () => ({ remainingSeconds: 0, avatarAvailable: false, videoMessages: o.videoMessages ?? false, practice: true, spokenVoices: o.spokenVoices, voicemail: o.voicemail })),
    translate: never("a take"),
    shape: vi.fn(async () => shaped),
    translateTo: vi.fn(async () => ({ text: "Puedo el viernes.", back: null, missing: [] })),
    translateBack: vi.fn(async () => "I can on Friday."),
    prepare: vi.fn(async () => ({ question: null, subject: null })),
    signEnglish: never("a signed clip"),
    summarize: vi.fn(async (t: string) => t),
    createVideoMessage: vi.fn(async () => ({ id: "m1", url: "https://example.test/m/1", audioUrl: null })),
    addSpokenVersion: vi.fn(async () => "added" as const),
    leaveVoicemail: vi.fn(async () => ({ ok: true as const, id: "v1", status: "sending" as const, reason: null, callerId: "account" as const })),
    voicemailStatus: vi.fn(async () => ({ status: "delivered" as const, reason: null })),
    deleteVideoMessage: vi.fn(async () => ({ videoRemoved: true })),
    openLive: never("a live session"),
    markLive: never("a live mark"),
    liveCall: never("a live call"),
    feedback: never("a correction"),
  } satisfies Backend;
  /** Every method our server was asked for, by name. */
  const asked = () => Object.entries(backend).filter(([, fn]) => fn.mock.calls.length > 0).map(([name]) => name).sort();
  return { backend, asked, shaped };
}

const SHAPE_INPUT = { phrases: [{ id: "seg_1", text: "I can meet Friday.", startMs: 0, endMs: 1 }], confidence: 0.91, drafts: [], preset: "message" as const, names: [] };

describe("a person's own keys, with or without an invitation", () => {
  test("with a Sign-Speak key and no model key, a take is translated on that key and the English comes as translated", async () => {
    const services = fakeServices();
    const backend = createOwnKeysBackend({ signSpeakKey: KEY, fetch: services.fetch, signSpeakBaseUrl: BASE, modelBaseUrl: MODEL_BASE });
    const translation = await backend.translate(mp4Take(), { hint: "" });
    expect(translation.raw).toBe("I can meet Friday.");
    expect(services.to("POST", "/v1/sign/translations")[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    // No clean-up to make it with: the English as translated, marked so, and not as a clean-up that failed.
    expect(await backend.shape({ ...SHAPE_INPUT, phrases: translation.phrases })).toEqual({ english: "I can meet Friday.", doubtful: [], markersLost: false, keptAsTranslated: false, untidied: true });
    // Exact is as translated by choice: nothing to say.
    expect(await backend.shape({ ...SHAPE_INPUT, preset: "exact" })).toEqual({ english: "I can meet Friday.", doubtful: [], markersLost: false, keptAsTranslated: false });
    // Another language needs a model: none is made, and the English is never sent in its place.
    expect(await backend.translateTo({ english: "Hi.", language: "es", names: [], withBack: true })).toBeNull();
    expect(await backend.translateBack({ text: "Hola.", language: "es" })).toBeNull();
    expect(services.to("POST", "/model/v1/messages")).toHaveLength(0);
    // An unsure take is still marked whole.
    expect((await backend.shape({ ...SHAPE_INPUT, confidence: 0.2 })).doubtful).toEqual([{ start: 0, end: 18 }]);
    // The question before an email needs a model too: with none, nothing is asked and the send goes ahead.
    expect(await backend.prepare({ english: "Can we meet for lunch?", doubtful: [], drafts: [], destination: "email" })).toEqual({ question: null, subject: null });
    expect(services.to("POST", "/model/v1/messages")).toHaveLength(0);
    await expect(backend.createVideoMessage({ takes: [], english: "Hi.", voiceId: null })).rejects.toMatchObject({ code: "invitation_needed" });
  });

  test("with a Sign-Speak key and an invitation, Sign-Speak is called on the person's key and the clean-up goes through the invitation", async () => {
    const services = fakeServices();
    const invitation = fakeInvitation({ videoMessages: true, spokenVoices: ["woman-1"], voicemail: true });
    const backend = createOwnKeysBackend({ signSpeakKey: KEY, invitation: invitation.backend, fetch: services.fetch, signSpeakBaseUrl: BASE, modelBaseUrl: MODEL_BASE, uuid: () => "00000000-0000-4000-8000-000000000001" });
    await backend.translate(mp4Take(), { hint: "" });
    const grant = (await backend.openLive({ takeId: "t1" }))!;
    expect(await backend.liveCall(grant, { offer: OFFER })).toEqual({ ok: true, answer: ANSWER });
    expect(await backend.markLive({ liveId: grant.liveId, takeId: "t1", at: "started" })).toEqual({ ok: true });
    await backend.feedback!({ segmentId: "seg_1", rating: "bad", correction: "I can meet on Friday." });
    expect(services.to("POST", "/v1/sign/translations")[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(services.to("POST", "/v1/realtime/client_secrets")[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(services.to("POST", "/v1/feedback")).toHaveLength(1);

    expect(await backend.shape(SHAPE_INPUT)).toBe(invitation.shaped);
    expect(invitation.backend.shape).toHaveBeenCalledWith(SHAPE_INPUT);
    // The question before an email goes the same way as the clean-up does: through the invitation, with what it was given.
    const input = { english: "Can we meet for lunch?", doubtful: [{ start: 0, end: 3 }], drafts: ["Can we meet for dinner?"], destination: "email" as const, asked: true };
    expect(await backend.prepare(input)).toEqual({ question: null, subject: null });
    expect(invitation.backend.prepare).toHaveBeenCalledWith(input);
    expect(await backend.translateTo({ english: "Hi.", language: "es", names: [], withBack: false })).toEqual({ text: "Puedo el viernes.", back: null, missing: [] });
    expect(await backend.translateBack({ text: "Hola.", language: "es" })).toBe("I can on Friday.");
    // A video message and its spoken version still go through the invitation: they cost no Sign-Speak credit.
    await backend.createVideoMessage({ takes: [], english: "Hi.", voiceId: null });
    expect(await backend.addSpokenVersion!("m1", "woman-1")).toBe("added");
    // So does a voicemail of it.
    expect(await backend.leaveVoicemail!("m1", { phone: "4165550142", videophone: null })).toMatchObject({ ok: true, id: "v1" });
    expect(invitation.backend.leaveVoicemail).toHaveBeenCalledWith("m1", { phone: "4165550142", videophone: null });
    expect(await backend.voicemailStatus!("m1", "v1")).toEqual({ status: "delivered", reason: null });
    await backend.deleteVideoMessage("m1");
    // No seconds counted: the invitation's are not shown, and nothing of its practice comes over the person's own signing.
    expect(await backend.allowance()).toEqual({ remainingSeconds: null, avatarAvailable: false, videoMessages: true, spokenVoices: ["woman-1"], voicemail: true });
    expect(services.to("POST", "/model/v1/messages")).toHaveLength(0);
    expect(invitation.asked()).toEqual(["addSpokenVersion", "allowance", "createVideoMessage", "deleteVideoMessage", "leaveVoicemail", "prepare", "shape", "translateBack", "translateTo", "voicemailStatus"]);
    await backend.closeAll();
  });

  test("with both of a person's keys, nothing is asked of our server", async () => {
    const services = fakeServices();
    const invitation = fakeInvitation();
    const backend = createOwnKeysBackend({ signSpeakKey: KEY, modelKey: MODEL_KEY, invitation: invitation.backend, fetch: services.fetch, signSpeakBaseUrl: BASE, modelBaseUrl: MODEL_BASE, uuid: () => "00000000-0000-4000-8000-000000000001" });
    const translation = await backend.translate(mp4Take(), { hint: "" });
    expect((await backend.shape({ ...SHAPE_INPUT, phrases: translation.phrases })).english).toBe("I can meet on Friday.");
    await backend.translateTo({ english: "Hi.", language: "es", names: [], withBack: true });
    await backend.translateBack({ text: "Hola.", language: "es" });
    await backend.prepare({ english: "Can we meet for lunch?", doubtful: [{ start: 16, end: 21 }], drafts: ["Can we meet for dinner?"], destination: "post" });
    const grant = (await backend.openLive({ takeId: "t1" }))!;
    await backend.liveCall(grant, { offer: OFFER });
    await backend.markLive({ liveId: grant.liveId, takeId: "t1", at: "started" });
    await backend.markLive({ liveId: grant.liveId, takeId: "t1", at: "finished", inputSeconds: 4 });
    await backend.liveCall(grant, { hangUp: true });
    await backend.feedback!({ segmentId: "seg_1", rating: "bad", correction: "I can meet on Friday." });
    await backend.closeAll();
    expect(invitation.asked()).toEqual([]);
    for (const s of services.to("POST", "/model/v1/messages")) expect(s.headers.get("x-api-key") ?? s.headers.get("authorization")).toContain(MODEL_KEY);
  });

  test("a clean-up through the invitation that fails gives the English as translated, as any failed clean-up does", async () => {
    const invitation = fakeInvitation();
    invitation.backend.shape.mockRejectedValueOnce(new BackendError("network", "x"));
    const backend = createOwnKeysBackend({ signSpeakKey: KEY, invitation: invitation.backend, fetch: fakeServices().fetch, signSpeakBaseUrl: BASE });
    // The session keeps the English when shape rejects (useSession): the failure is passed on, not hidden.
    await expect(backend.shape(SHAPE_INPUT)).rejects.toMatchObject({ code: "network" });
  });

  test("an invitation that cannot say whether it makes video messages leaves them off; the rest still works", async () => {
    const invitation = fakeInvitation({ videoMessages: true });
    invitation.backend.allowance.mockRejectedValueOnce(new BackendError("invitation_needed", "x"));
    const backend = createOwnKeysBackend({ signSpeakKey: KEY, invitation: invitation.backend, fetch: fakeServices().fetch, signSpeakBaseUrl: BASE });
    expect(await backend.allowance()).toEqual({ remainingSeconds: null, avatarAvailable: false, videoMessages: false });
  });

  test("in a page, the hang-up goes as a keepalive request, so it outlives a tab being closed", async () => {
    const services = fakeServices();
    const keepalive: (boolean | undefined)[] = [];
    const watching = (async (input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "DELETE") keepalive.push(init.keepalive);
      return services.fetch(input, init);
    }) as typeof fetch;
    const backend = createOwnKeysBackend({ signSpeakKey: KEY, browser: true, fetch: watching, signSpeakBaseUrl: BASE, uuid: () => "00000000-0000-4000-8000-000000000001" });
    const grant = (await backend.openLive({ takeId: "t1" }))!;
    await backend.liveCall(grant, { offer: OFFER });
    await backend.liveCall(grant, { hangUp: true });
    await backend.closeAll();
    expect(keepalive).toEqual([true]);
  });

  test("in a page, a browser that refuses a keepalive hang-up (it needs a preflight) gets a plain one at once", async () => {
    const services = fakeServices();
    const keepalive: (boolean | undefined)[] = [];
    const watching = (async (input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "DELETE") {
        keepalive.push(init.keepalive);
        if (init.keepalive) throw new TypeError("Failed to fetch");
      }
      return services.fetch(input, init);
    }) as typeof fetch;
    const backend = createOwnKeysBackend({ signSpeakKey: KEY, browser: true, fetch: watching, signSpeakBaseUrl: BASE, uuid: () => "00000000-0000-4000-8000-000000000001" });
    const grant = (await backend.openLive({ takeId: "t1" }))!;
    await backend.liveCall(grant, { offer: OFFER });
    await backend.liveCall(grant, { hangUp: true });
    await backend.closeAll();
    expect(keepalive).toEqual([true, undefined]);
    expect(services.to("DELETE", "/v1/realtime/calls/call_1")).toHaveLength(1);
  });

  test("in the desktop app, no hang-up is a keepalive request", async () => {
    const services = fakeServices();
    const keepalive: (boolean | undefined)[] = [];
    const watching = (async (input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "DELETE") keepalive.push(init.keepalive);
      return services.fetch(input, init);
    }) as typeof fetch;
    const backend = createOwnKeysBackend({ signSpeakKey: KEY, fetch: watching, signSpeakBaseUrl: BASE, uuid: () => "00000000-0000-4000-8000-000000000001" });
    const grant = (await backend.openLive({ takeId: "t1" }))!;
    await backend.liveCall(grant, { offer: OFFER });
    await backend.closeAll();
    expect(keepalive).toEqual([undefined]);
  });

  test("in a page, a model key asks for the provider's direct browser access", async () => {
    const services = fakeServices();
    const backend = createOwnKeysBackend({ signSpeakKey: KEY, modelKey: MODEL_KEY, browser: true, fetch: services.fetch, signSpeakBaseUrl: BASE, modelBaseUrl: MODEL_BASE });
    await backend.shape(SHAPE_INPUT);
    expect(services.to("POST", "/model/v1/messages")[0]!.headers.get("anthropic-dangerous-direct-browser-access")).toBe("true");
  });
});
