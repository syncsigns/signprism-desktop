import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BackendError } from "../errors";
import { checkSignSpeakKey, getUsage, hangUpCall, mintClientSecret, openRealtimeCall, parseTranslation, produceSign, recognizeSign, sendFeedback, trickleCandidates } from "./client";
import type { SignSpeakConfig } from "./client";
import completed from "../../test/fixtures/translation-completed.json";
import queued from "../../test/fixtures/translation-queued.json";
import emptyFixture from "../../test/fixtures/translation-empty.json";
import failedFixture from "../../test/fixtures/translation-failed.json";

const KEY = "s8k_sk_test_key_not_real_123456";
const JOB = "slrtx_test_completed";
const GEN = "slggen_test_1";
const BASE = "https://api.sign-speak.com/v1";
const MP4_URL = "https://files.example.test/out/clip.mp4";

interface Recorded { url: string; method: string; path: string; headers: Headers; body: string | undefined; signal: AbortSignal | undefined }
type Responder = (req: Recorded) => Response | Promise<Response>;

const reply = (status: number, body: unknown, headers: Record<string, string> = {}): Responder => () =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });
const bytes = (status: number, data: Uint8Array, headers: Record<string, string> = { "Content-Type": "video/mp4" }): Responder => () =>
  new Response(data.slice().buffer, { status, headers });
const rejects = (message: string): Responder => () => { throw new TypeError(message); };
/** Never answers; ends only when the request is aborted. */
const hangsUntilAborted: Responder = (req) =>
  new Promise<Response>((_, reject) => {
    req.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
  });
/** Never answers and ignores the abort signal altogether. */
const hangsForever: Responder = () => new Promise<Response>(() => {});

/** A fake fetch. Each "METHOD /path" key answers its responders in order; the last one repeats. */
function makeApi(routes: Record<string, Responder[]>) {
  const calls: Recorded[] = [];
  const used = new Map<string, number>();
  const fetchFake = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const parsed = new URL(url);
    const method = init?.method ?? "GET";
    const rec: Recorded = {
      url, method, path: parsed.origin === new URL(BASE).origin ? parsed.pathname.replace(/^\/v1/, "") : parsed.href,
      headers: new Headers(init?.headers), body: typeof init?.body === "string" ? init.body : undefined, signal: init?.signal ?? undefined,
    };
    calls.push(rec);
    const key = `${method} ${rec.path}`;
    const list = routes[key];
    if (!list) throw new Error(`unexpected request ${key}`);
    const n = used.get(key) ?? 0;
    used.set(key, n + 1);
    return list[Math.min(n, list.length - 1)]!(rec);
  }) as typeof fetch;
  const to = (method: string, path: string) => calls.filter((c) => c.method === method && c.path === path);
  return { fetch: fetchFake, calls, to };
}

const cfgFor = (api: { fetch: typeof fetch }, extra: Partial<SignSpeakConfig> = {}): SignSpeakConfig =>
  ({ apiKey: KEY, fetch: api.fetch, ...extra });

// The job the fake server made is always JOB, whatever the fixture shows.
const empty = { ...emptyFixture, id: JOB };
const failed = { ...failedFixture, id: JOB };
const created = reply(202, queued, { Location: `${BASE}/sign/translations/${JOB}` });
const done = reply(200, completed);
const video = new Uint8Array([1, 2, 3, 250, 251, 252, 0, 255]);
const take = { video, mimeType: "video/webm", tier: "iris.5.glance" as const };

/** Let timers and promise chains run, so a test never really waits. */
async function settle<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  await vi.runAllTimersAsync();
  return p;
}
const errorOf = async (p: Promise<unknown>) => { try { await settle(p); } catch (e) { return e as BackendError; } throw new Error("did not reject"); };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("recognizeSign", () => {
  test("sends the bearer key, base64 data with its mime type, the tier, the hint and the idempotency key", async () => {
    const api = makeApi({ "POST /sign/translations": [created], [`GET /sign/translations/${JOB}`]: [done] });
    await settle(recognizeSign(cfgFor(api), { ...take, hint: "Names: Ana, Bo", idempotencyKey: "take-123" }));
    const post = api.to("POST", "/sign/translations")[0]!;
    expect(post.url).toBe(`${BASE}/sign/translations`);
    expect(post.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(post.headers.get("idempotency-key")).toBe("take-123");
    expect(post.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(post.body!)).toEqual({
      model: "iris.5.glance",
      input: { data: btoa(String.fromCharCode(...video)), mime_type: "video/webm" },
      hint: "Names: Ana, Bo",
    });
    const poll = api.to("GET", `/sign/translations/${JOB}`)[0]!;
    expect(poll.headers.get("authorization")).toBe(`Bearer ${KEY}`);
  });

  test("leaves out the hint and the idempotency key when none is given", async () => {
    const api = makeApi({ "POST /sign/translations": [created], [`GET /sign/translations/${JOB}`]: [done] });
    await settle(recognizeSign(cfgFor(api), take));
    const post = api.to("POST", "/sign/translations")[0]!;
    expect(post.headers.has("idempotency-key")).toBe(false);
    expect(JSON.parse(post.body!)).not.toHaveProperty("hint");
  });

  test("encodes several megabytes to base64 without overflowing the stack", async () => {
    const big = new Uint8Array(6 * 1024 * 1024 + 1);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31) & 255;
    const api = makeApi({ "POST /sign/translations": [created], [`GET /sign/translations/${JOB}`]: [done] });
    await settle(recognizeSign(cfgFor(api), { ...take, video: big }));
    const sent = JSON.parse(api.to("POST", "/sign/translations")[0]!.body!).input.data as string;
    const back = Uint8Array.from(atob(sent), (c) => c.charCodeAt(0));
    expect(back.length).toBe(big.length);
    expect(back[0]).toBe(big[0]);
    expect(back[12345]).toBe(big[12345]);
    expect(back[big.length - 1]).toBe(big[big.length - 1]);
  });

  test("polls from queued to completed, then joins segments and maps seconds to milliseconds", async () => {
    const api = makeApi({
      "POST /sign/translations": [created],
      [`GET /sign/translations/${JOB}`]: [reply(200, queued), reply(200, { ...queued, status: "in_progress" }), done],
    });
    const r = await settle(recognizeSign(cfgFor(api), take));
    expect(api.to("GET", `/sign/translations/${JOB}`)).toHaveLength(3);
    expect(r.raw).toBe("I can meet on Friday. Please send the forms before then.");
    expect(r.phrases[0]).toEqual({ id: "seg_1", text: "I can meet on Friday.", startMs: 400, endMs: 4100 });
    expect(r.phrases[1]).toEqual({ id: "seg_2", text: "Please send the forms before then.", startMs: 4200, endMs: 9100 });
    expect(r.confidence).toBe(0.62);
    expect(r.inputSeconds).toBe(9.6);
  });

  test("waits pollMs between polls", async () => {
    const api = makeApi({ "POST /sign/translations": [created], [`GET /sign/translations/${JOB}`]: [reply(200, queued), done] });
    const p = recognizeSign(cfgFor(api, { pollMs: 400 }), take);
    await vi.advanceTimersByTimeAsync(399);
    expect(api.to("GET", `/sign/translations/${JOB}`)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(api.to("GET", `/sign/translations/${JOB}`)).toHaveLength(1);
    await settle(p);
  });

  test("times out with code 'timeout' and cancels the job once", async () => {
    const api = makeApi({
      "POST /sign/translations": [created],
      [`GET /sign/translations/${JOB}`]: [reply(200, queued)],
      [`POST /sign/translations/${JOB}/cancel`]: [reply(200, { ...queued, status: "canceled" })],
    });
    const err = await errorOf(recognizeSign(cfgFor(api, { timeoutMs: 5000 }), take));
    expect(err).toBeInstanceOf(BackendError);
    expect(err).toMatchObject({ code: "timeout" });
    expect(api.to("POST", `/sign/translations/${JOB}/cancel`)).toHaveLength(1);
    expect(api.to("POST", "/sign/translations")).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("a failing cancel does not change the timeout error", async () => {
    const api = makeApi({
      "POST /sign/translations": [created],
      [`GET /sign/translations/${JOB}`]: [reply(200, queued)],
      [`POST /sign/translations/${JOB}/cancel`]: [hangsForever],
    });
    const err = await errorOf(recognizeSign(cfgFor(api, { timeoutMs: 5000 }), take));
    expect(err).toMatchObject({ code: "timeout" });
    expect(vi.getTimerCount()).toBe(0);
  });

  test("a fetch that hangs and ignores the abort still ends at the timeout", async () => {
    const api = makeApi({ "POST /sign/translations": [hangsForever] });
    const err = await errorOf(recognizeSign(cfgFor(api, { timeoutMs: 5000 }), take));
    expect(err).toMatchObject({ code: "timeout" });
    expect(api.calls.filter((c) => c.path.endsWith("/cancel"))).toHaveLength(0);
    expect(api.calls).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("a request in flight at the timeout is aborted", async () => {
    const api = makeApi({ "POST /sign/translations": [created], [`GET /sign/translations/${JOB}`]: [hangsUntilAborted], [`POST /sign/translations/${JOB}/cancel`]: [reply(200, {})] });
    const err = await errorOf(recognizeSign(cfgFor(api, { timeoutMs: 5000 }), take));
    expect(err).toMatchObject({ code: "timeout" });
    expect(api.to("GET", `/sign/translations/${JOB}`)[0]!.signal!.aborted).toBe(true);
  });

  test("a completed job with no text gives no phrases and raw ''", async () => {
    const api = makeApi({ "POST /sign/translations": [created], [`GET /sign/translations/${JOB}`]: [reply(200, empty)] });
    const r = await settle(recognizeSign(cfgFor(api), take));
    expect(r.phrases).toEqual([]);
    expect(r.raw).toBe("");
    expect(r.inputSeconds).toBe(3.2);
  });

  test("a null confidence stays null", async () => {
    const api = makeApi({ "POST /sign/translations": [created], [`GET /sign/translations/${JOB}`]: [reply(200, { ...completed, confidence: null })] });
    const r = await settle(recognizeSign(cfgFor(api), take));
    expect(r.confidence).toBeNull();
  });

  test("a failed job with unsupported_media gives 'unreadable'; any other failure gives 'upstream'", async () => {
    const run = (job: unknown) => {
      const api = makeApi({ "POST /sign/translations": [created], [`GET /sign/translations/${JOB}`]: [reply(200, job)] });
      return errorOf(recognizeSign(cfgFor(api), take));
    };
    expect(await run(failed)).toMatchObject({ code: "unreadable" });
    expect(await run({ ...failed, error: { ...failed.error, code: "processing_failed" } })).toMatchObject({ code: "upstream" });
    expect(await run({ ...failed, error: null })).toMatchObject({ code: "upstream" });
    expect(await run({ ...queued, status: "canceled" })).toMatchObject({ code: "upstream" });
    expect(await run({ ...queued, status: "mystery" })).toMatchObject({ code: "upstream" });
  });

  test("401 gives 'bad_key'; 402 gives 'account_cap'; 413 gives 'take_too_large'; a fetch rejection gives 'network'; other 4xx/5xx give 'upstream'", async () => {
    const codeFor = async (r: Responder) => (await errorOf(recognizeSign(cfgFor(makeApi({ "POST /sign/translations": [r] })), take))).code;
    expect(await codeFor(reply(401, { error: { code: "invalid_api_key", message: "no" } }))).toBe("bad_key");
    expect(await codeFor(reply(402, { error: { code: "insufficient_credits", message: "no" } }))).toBe("account_cap");
    expect(await codeFor(reply(413, { error: { code: "payload_too_large", message: "no" } }))).toBe("take_too_large");
    expect(await codeFor(rejects("socket hang up"))).toBe("network");
    expect(await codeFor(reply(400, { error: { code: "invalid_parameter", message: "no" } }))).toBe("upstream");
    expect(await codeFor(reply(404, "not json"))).toBe("upstream");
    expect(await codeFor(reply(500, { error: { code: "internal_error", message: "no" } }))).toBe("upstream");
    expect(await codeFor(reply(422, { error: { code: "unsupported_media", message: "no" } }))).toBe("unreadable");
    expect(await codeFor(reply(422, { error: { code: "idempotency_key_reused", message: "no" } }))).toBe("upstream");
    expect(await codeFor(reply(403, { error: { code: "wrong_key_type", message: "no" } }))).toBe("bad_key");
  });

  test("an error is marked unbilled only when Sign-Speak refused the create with a 4xx, which makes no job", async () => {
    const errorFor = (routes: Record<string, Responder[]>) => errorOf(recognizeSign(cfgFor(makeApi(routes)), { ...take, idempotencyKey: "k" }));
    const refused = (status: number, code: string) => errorFor({ "POST /sign/translations": [reply(status, { error: { code, message: "no" } })] });
    for (const [status, code] of [[400, "invalid_parameter"], [401, "invalid_api_key"], [402, "insufficient_credits"], [413, "payload_too_large"], [422, "unsupported_media"], [429, "quota_exceeded"]] as const) {
      expect(await refused(status, code)).toMatchObject({ unbilled: true });
    }
    // A server error says nothing about whether a job was made.
    expect(await refused(500, "internal_error")).toMatchObject({ unbilled: false });
    // A refusal after an attempt that got no answer: that attempt may have made the job.
    expect(await errorFor({ "POST /sign/translations": [rejects("socket hang up"), reply(400, { error: { code: "invalid_parameter", message: "no" } })] })).toMatchObject({ unbilled: false });
    // A reused key means a job already exists under it.
    expect(await refused(422, "idempotency_key_reused")).toMatchObject({ code: "upstream", unbilled: false });
    // Not reached: whether a job was made is not known.
    expect(await errorFor({ "POST /sign/translations": [rejects("socket hang up")] })).toMatchObject({ code: "network", unbilled: false });
    // A job was made.
    expect(await errorFor({ "POST /sign/translations": [created], [`GET /sign/translations/${JOB}`]: [reply(200, failed)] })).toMatchObject({ code: "unreadable", unbilled: false });
    expect(await errorFor({ "POST /sign/translations": [created], [`GET /sign/translations/${JOB}`]: [reply(404, { error: { code: "not_found", message: "no" } })] })).toMatchObject({ unbilled: false });
    expect(await errorFor({ "POST /sign/translations": [reply(202, "<html>")] })).toMatchObject({ code: "upstream", unbilled: false });
  });

  test("a 2xx answer that is not a job is 'upstream'", async () => {
    const codeFor = async (r: Responder) => (await errorOf(recognizeSign(cfgFor(makeApi({ "POST /sign/translations": [r] })), take))).code;
    expect(await codeFor(reply(202, "<html>"))).toBe("upstream");
    expect(await codeFor(reply(202, { status: "queued" }))).toBe("upstream");
    expect(await codeFor(reply(202, []))).toBe("upstream");
  });

  describe("retries of the create request", () => {
    test("429 rate_limited waits for Retry-After and tries once more with the same key", async () => {
      const api = makeApi({
        "POST /sign/translations": [reply(429, { error: { code: "rate_limited", message: "slow" } }, { "Retry-After": "3" }), created],
        [`GET /sign/translations/${JOB}`]: [done],
      });
      const p = recognizeSign(cfgFor(api), { ...take, idempotencyKey: "k1" });
      p.catch(() => {});
      await vi.advanceTimersByTimeAsync(2999);
      expect(api.to("POST", "/sign/translations")).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(api.to("POST", "/sign/translations")).toHaveLength(2);
      await settle(p);
      expect(api.to("POST", "/sign/translations").map((c) => c.headers.get("idempotency-key"))).toEqual(["k1", "k1"]);
    });

    test("429 rate_limited without a key may be retried: a refusal made no job", async () => {
      const api = makeApi({
        "POST /sign/translations": [reply(429, { error: { code: "rate_limited", message: "slow" } }, { "Retry-After": "1" }), created],
        [`GET /sign/translations/${JOB}`]: [done],
      });
      const r = await settle(recognizeSign(cfgFor(api), take));
      expect(r.raw).not.toBe("");
      expect(api.to("POST", "/sign/translations")).toHaveLength(2);
    });

    test("a second 429 is 'upstream'; there is no third try", async () => {
      const limited = reply(429, { error: { code: "rate_limited", message: "slow" } }, { "Retry-After": "1" });
      const api = makeApi({ "POST /sign/translations": [limited] });
      expect(await errorOf(recognizeSign(cfgFor(api), { ...take, idempotencyKey: "k" }))).toMatchObject({ code: "upstream" });
      expect(api.to("POST", "/sign/translations")).toHaveLength(2);
    });

    test("429 quota_exceeded gives 'account_cap' and is not retried", async () => {
      const api = makeApi({ "POST /sign/translations": [reply(429, { error: { code: "quota_exceeded", message: "used up" } }, { "Retry-After": "1" })] });
      expect(await errorOf(recognizeSign(cfgFor(api), { ...take, idempotencyKey: "k" }))).toMatchObject({ code: "account_cap" });
      expect(api.to("POST", "/sign/translations")).toHaveLength(1);
    });

    test("503 with Retry-After and a key is retried with the same key; without a key it is not", async () => {
      const overloaded = reply(503, { error: { code: "overloaded", message: "busy" } }, { "Retry-After": "2" });
      const api = makeApi({ "POST /sign/translations": [overloaded, created], [`GET /sign/translations/${JOB}`]: [done] });
      await settle(recognizeSign(cfgFor(api), { ...take, idempotencyKey: "k2" }));
      expect(api.to("POST", "/sign/translations").map((c) => c.headers.get("idempotency-key"))).toEqual(["k2", "k2"]);

      const api2 = makeApi({ "POST /sign/translations": [overloaded, created] });
      expect(await errorOf(recognizeSign(cfgFor(api2), take))).toMatchObject({ code: "upstream" });
      expect(api2.to("POST", "/sign/translations")).toHaveLength(1);
    });

    test("503 without Retry-After is not retried", async () => {
      const api = makeApi({ "POST /sign/translations": [reply(503, { error: { code: "overloaded", message: "busy" } }), created] });
      expect(await errorOf(recognizeSign(cfgFor(api), { ...take, idempotencyKey: "k" }))).toMatchObject({ code: "upstream" });
      expect(api.to("POST", "/sign/translations")).toHaveLength(1);
    });

    test("a network failure on create is retried once with the same key, and makes one job", async () => {
      const api = makeApi({ "POST /sign/translations": [rejects("reset"), created], [`GET /sign/translations/${JOB}`]: [done] });
      const r = await settle(recognizeSign(cfgFor(api), { ...take, idempotencyKey: "k3" }));
      expect(r.raw).not.toBe("");
      expect(api.to("POST", "/sign/translations").map((c) => c.headers.get("idempotency-key"))).toEqual(["k3", "k3"]);
    });

    test("a network failure on create without a key is not retried, so no second job can exist", async () => {
      const api = makeApi({ "POST /sign/translations": [rejects("reset"), created] });
      expect(await errorOf(recognizeSign(cfgFor(api), take))).toMatchObject({ code: "network" });
      expect(api.to("POST", "/sign/translations")).toHaveLength(1);
    });

    test("a network failure that keeps happening stops after the second try", async () => {
      const api = makeApi({ "POST /sign/translations": [rejects("reset")] });
      expect(await errorOf(recognizeSign(cfgFor(api), { ...take, idempotencyKey: "k" }))).toMatchObject({ code: "network" });
      expect(api.to("POST", "/sign/translations")).toHaveLength(2);
    });

    test("the timeout bounds a Retry-After wait, with no second create and no cancel", async () => {
      const api = makeApi({ "POST /sign/translations": [reply(429, { error: { code: "rate_limited", message: "slow" } }, { "Retry-After": "600" }), created] });
      const err = await errorOf(recognizeSign(cfgFor(api, { timeoutMs: 5000 }), { ...take, idempotencyKey: "k" }));
      expect(err).toMatchObject({ code: "timeout" });
      expect(api.to("POST", "/sign/translations")).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe("polling", () => {
    test("a network blip, a 5xx and a 429 while polling do not lose the job", async () => {
      const api = makeApi({
        "POST /sign/translations": [created],
        [`GET /sign/translations/${JOB}`]: [
          rejects("reset"), reply(503, "<html>"), reply(500, { error: { code: "internal_error", message: "x" } }),
          reply(429, { error: { code: "rate_limited", message: "x" } }, { "Retry-After": "2" }), reply(200, "garbled {"), done,
        ],
      });
      const r = await settle(recognizeSign(cfgFor(api), take));
      expect(r.confidence).toBe(0.62);
      expect(api.to("POST", "/sign/translations")).toHaveLength(1);
      expect(api.to("GET", `/sign/translations/${JOB}`)).toHaveLength(6);
    });

    test("poll errors that never clear end at the timeout, and the job is cancelled", async () => {
      const api = makeApi({
        "POST /sign/translations": [created],
        [`GET /sign/translations/${JOB}`]: [reply(502, "bad gateway")],
        [`POST /sign/translations/${JOB}/cancel`]: [reply(200, {})],
      });
      const err = await errorOf(recognizeSign(cfgFor(api, { timeoutMs: 5000 }), take));
      expect(err).toMatchObject({ code: "timeout" });
      expect(api.to("POST", `/sign/translations/${JOB}/cancel`)).toHaveLength(1);
    });

    test("a 401 while polling gives 'bad_key' at once", async () => {
      const api = makeApi({ "POST /sign/translations": [created], [`GET /sign/translations/${JOB}`]: [reply(401, { error: { code: "invalid_api_key", message: "no" } })], [`POST /sign/translations/${JOB}/cancel`]: [reply(200, {})] });
      expect(await errorOf(recognizeSign(cfgFor(api), take))).toMatchObject({ code: "bad_key" });
      expect(api.to("GET", `/sign/translations/${JOB}`)).toHaveLength(1);
    });

    test("a 404 while polling gives 'upstream' at once", async () => {
      const api = makeApi({ "POST /sign/translations": [created], [`GET /sign/translations/${JOB}`]: [reply(404, { error: { code: "not_found", message: "no" } })], [`POST /sign/translations/${JOB}/cancel`]: [reply(200, {})] });
      expect(await errorOf(recognizeSign(cfgFor(api), take))).toMatchObject({ code: "upstream" });
    });

    test("an id from the server cannot change the path", async () => {
      const api = makeApi({ "POST /sign/translations": [reply(202, { ...queued, id: "../x?y=1" })], "GET /sign/translations/..%2Fx%3Fy%3D1": [reply(200, { ...completed, id: "../x?y=1" })] });
      await settle(recognizeSign(cfgFor(api), take));
      expect(api.calls[1]!.url).toBe(`${BASE}/sign/translations/..%2Fx%3Fy%3D1`);
    });

    test("a job already completed in the create answer needs no polling", async () => {
      const api = makeApi({ "POST /sign/translations": [reply(200, completed)] });
      const r = await settle(recognizeSign(cfgFor(api), take));
      expect(r.raw).toContain("Friday");
      expect(api.calls).toHaveLength(1);
    });
  });

  test("uses the base URL it is given, without doubling the slash", async () => {
    const api = makeApi({ "POST /sign/translations": [created], [`GET /sign/translations/${JOB}`]: [done] });
    await settle(recognizeSign(cfgFor(api, { baseUrl: "https://api.sign-speak.com/v1/" }), take));
    expect(api.calls[0]!.url).toBe(`${BASE}/sign/translations`);
  });

  test("an empty key is 'bad_key' without any request", async () => {
    const api = makeApi({});
    expect(await errorOf(recognizeSign(cfgFor(api, { apiKey: "" }), take))).toMatchObject({ code: "bad_key", unbilled: true });
    expect(await errorOf(recognizeSign(cfgFor(api), { ...take, idempotencyKey: "has space" }))).toMatchObject({ unbilled: true });
    expect(api.calls).toHaveLength(0);
  });

  test("clears every timer when the call ends", async () => {
    const api = makeApi({ "POST /sign/translations": [created], [`GET /sign/translations/${JOB}`]: [reply(200, queued), done] });
    await settle(recognizeSign(cfgFor(api), take));
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("produceSign", () => {
  const genQueued = { id: GEN, object: "sign.generation", model: "slg.3.md", status: "queued", output: null, usage: null };
  const genDone = { ...genQueued, status: "completed", output: { file_id: "file_1", url: `${MP4_URL}?X-Sig=secret-signature`, expires_at: 1800000600, mime_type: "video/mp4" }, usage: { input_seconds: 4.5 } };
  const mp4 = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 109, 112, 52, 50]);
  const routes = (extra: Record<string, Responder[]> = {}) => ({
    "POST /sign/generations": [reply(202, genQueued)],
    [`GET /sign/generations/${GEN}`]: [reply(200, genQueued), reply(200, genDone)],
    [`GET ${MP4_URL}?X-Sig=secret-signature`]: [bytes(200, mp4)],
    ...extra,
  });

  test("produceSign posts the text, polls, and returns the mp4 bytes and billed seconds", async () => {
    const api = makeApi(routes());
    const r = await settle(produceSign(cfgFor(api), { english: "See you Friday.", avatar: "v2-subject-1", idempotencyKey: "g1" }));
    const post = api.to("POST", "/sign/generations")[0]!;
    expect(post.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(post.headers.get("idempotency-key")).toBe("g1");
    expect(JSON.parse(post.body!)).toEqual({ model: "slg.3.md", input: { text: "See you Friday." }, avatar: "v2-subject-1" });
    expect(r.mimeType).toBe("video/mp4");
    expect(r.inputSeconds).toBe(4.5);
    expect([...r.video]).toEqual([...mp4]);
  });

  test("takes a model, and omits the avatar when none is named", async () => {
    const api = makeApi(routes());
    await settle(produceSign(cfgFor(api), { english: "Hi.", model: "slg.9.test" }));
    expect(JSON.parse(api.to("POST", "/sign/generations")[0]!.body!)).toEqual({ model: "slg.9.test", input: { text: "Hi." } });
  });

  test("never sends the bearer key to the download host", async () => {
    const api = makeApi(routes());
    await settle(produceSign(cfgFor(api), { english: "Hi." }));
    const dl = api.calls.find((c) => c.url.startsWith(MP4_URL))!;
    expect(dl.url).toBe(`${MP4_URL}?X-Sig=secret-signature`);
    expect(dl.headers.has("authorization")).toBe(false);
    expect(dl.headers.has("x-api-key")).toBe(false);
    for (const c of api.calls.filter((c) => c !== dl)) expect(c.url.startsWith(BASE)).toBe(true);
  });

  test("refuses a download address that is not https, and never fetches it", async () => {
    for (const url of ["http://files.example.test/clip.mp4", "ftp://files.example.test/clip.mp4", "not a url", "", "javascript:alert(1)"]) {
      const api = makeApi({ ...routes(), [`GET /sign/generations/${GEN}`]: [reply(200, { ...genDone, output: { ...genDone.output, url } })] });
      const err = await errorOf(produceSign(cfgFor(api), { english: "Hi." }));
      expect(err).toMatchObject({ code: "upstream" });
      expect(api.calls.map((c) => c.method + " " + c.path)).toEqual(["POST /sign/generations", `GET /sign/generations/${GEN}`]);
    }
  });

  test("a completed generation with no output is 'upstream'", async () => {
    const api = makeApi({ ...routes(), [`GET /sign/generations/${GEN}`]: [reply(200, { ...genDone, output: null })] });
    expect(await errorOf(produceSign(cfgFor(api), { english: "Hi." }))).toMatchObject({ code: "upstream" });
  });

  test("a failed download is 'upstream' and its message holds no address", async () => {
    const api = makeApi({ ...routes(), [`GET ${MP4_URL}?X-Sig=secret-signature`]: [bytes(403, new Uint8Array())] });
    const err = await errorOf(produceSign(cfgFor(api), { english: "Hi." }));
    expect(err).toMatchObject({ code: "upstream" });
    expect(err.message).not.toContain("files.example.test");
    expect(err.message).not.toContain("secret-signature");
  });

  test("a download that rejects is 'network'", async () => {
    const api = makeApi({ ...routes(), [`GET ${MP4_URL}?X-Sig=secret-signature`]: [rejects("boom")] });
    expect(await errorOf(produceSign(cfgFor(api), { english: "Hi." }))).toMatchObject({ code: "network" });
  });

  test("the timeout bounds the download, and cancels nothing once the job is done", async () => {
    const api = makeApi({ ...routes(), [`GET ${MP4_URL}?X-Sig=secret-signature`]: [hangsUntilAborted] });
    const err = await errorOf(produceSign(cfgFor(api, { timeoutMs: 5000 }), { english: "Hi." }));
    expect(err).toMatchObject({ code: "timeout" });
    expect(api.calls.some((c) => c.path.endsWith("/cancel"))).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("on timeout while the avatar is rendering, it cancels the generation once", async () => {
    const api = makeApi({
      "POST /sign/generations": [reply(202, genQueued)],
      [`GET /sign/generations/${GEN}`]: [reply(200, genQueued)],
      [`POST /sign/generations/${GEN}/cancel`]: [reply(200, { ...genQueued, status: "canceled" })],
    });
    const err = await errorOf(produceSign(cfgFor(api, { timeoutMs: 5000 }), { english: "Hi." }));
    expect(err).toMatchObject({ code: "timeout" });
    expect(api.to("POST", `/sign/generations/${GEN}/cancel`)).toHaveLength(1);
  });

  test("a 402 gives 'account_cap'", async () => {
    const api = makeApi({ "POST /sign/generations": [reply(402, { error: { code: "insufficient_credits", message: "no" } })] });
    expect(await errorOf(produceSign(cfgFor(api), { english: "Hi." }))).toMatchObject({ code: "account_cap" });
  });
});

describe("getUsage", () => {
  test("getUsage adds up the rows' input_seconds and credits", async () => {
    const api = makeApi({
      "GET /usage": [reply(200, {
        object: "usage_report",
        data: [
          { start_time: 1, end_time: 2, input_seconds: 9.6, credits: 0.5, requests: 1 },
          { start_time: 2, end_time: 3, input_seconds: 4.4, credits: 0.25, requests: 2 },
          { start_time: 3, end_time: 4, input_seconds: "bad", credits: 0, requests: 1 },
        ],
      })],
    });
    const r = await settle(getUsage(cfgFor(api), 1_799_000_000));
    expect(r).toEqual({ inputSeconds: 14, credits: 0.75, byKey: {} });
    const call = api.calls[0]!;
    expect(call.method).toBe("GET");
    expect(new URL(call.url).pathname).toBe("/v1/usage");
    expect(new URL(call.url).searchParams.get("start_time")).toBe("1799000000");
    expect(call.headers.get("authorization")).toBe(`Bearer ${KEY}`);
  });

  test("no rows add up to zero", async () => {
    const api = makeApi({ "GET /usage": [reply(200, { object: "usage_report", data: [] })] });
    expect(await settle(getUsage(cfgFor(api), 0))).toEqual({ inputSeconds: 0, credits: 0, byKey: {} });
  });

  test("a row without a numeric credits figure is 'upstream', never counted as zero", async () => {
    for (const row of [{ input_seconds: 4 }, { input_seconds: 4, credits: "0.5" }, { input_seconds: 4, credits: null }, "row"]) {
      const api = makeApi({ "GET /usage": [reply(200, { object: "usage_report", data: [{ input_seconds: 1, credits: 0.2 }, row] })] });
      expect(await errorOf(getUsage(cfgFor(api), 0))).toMatchObject({ code: "upstream" });
    }
  });

  test("an answer with no data list is 'upstream'", async () => {
    const api = makeApi({ "GET /usage": [reply(200, { object: "usage_report" })] });
    expect(await errorOf(getUsage(cfgFor(api), 0))).toMatchObject({ code: "upstream" });
  });

  test("errors map like the others, and a hanging call times out", async () => {
    expect(await errorOf(getUsage(cfgFor(makeApi({ "GET /usage": [reply(403, { error: { code: "wrong_key_type", message: "x" } })] })), 0))).toMatchObject({ code: "bad_key" });
    expect(await errorOf(getUsage(cfgFor(makeApi({ "GET /usage": [rejects("x")] })), 0))).toMatchObject({ code: "network" });
    expect(await errorOf(getUsage(cfgFor(makeApi({ "GET /usage": [hangsForever] }), { timeoutMs: 1000 }), 0))).toMatchObject({ code: "timeout" });
    expect(vi.getTimerCount()).toBe(0);
  });

  test("byKey asks for the rows grouped by key and adds up each key's credits", async () => {
    const api = makeApi({
      "GET /usage": [reply(200, {
        object: "usage_report",
        data: [
          { start_time: 1, api_key: "key_prod", input_seconds: 10, credits: 0.5 },
          { start_time: 1, api_key: "key_dev", input_seconds: 4, credits: 0.25 },
          { start_time: 2, api_key: "key_prod", input_seconds: 2, credits: 0.125 },
          { start_time: 2, api_key: null, line: "sign_activity_detection", input_seconds: 60, credits: 0.1 },
        ],
      })],
    });
    const r = await settle(getUsage(cfgFor(api), 5, { byKey: true }));
    expect(r).toEqual({ inputSeconds: 16, credits: 0.975, byKey: { key_prod: 0.625, key_dev: 0.25 } });
    expect(new URL(api.calls[0]!.url).searchParams.getAll("group_by")).toEqual(["api_key"]);
  });
});

describe("checkSignSpeakKey", () => {
  const usage = reply(200, { object: "usage_report", data: [] });

  test("a key Sign-Speak takes is accepted, by the free GET /usage and nothing else", async () => {
    const api = makeApi({ "GET /usage": [usage] });
    expect(await settle(checkSignSpeakKey(cfgFor(api)))).toBe("accepted");
    expect(api.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /usage"]);
    expect(api.calls[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
  });

  test("a key Sign-Speak refuses, or one that is not a key at all, is refused; no answer is unreachable", async () => {
    expect(await settle(checkSignSpeakKey(cfgFor(makeApi({ "GET /usage": [reply(401, { error: { code: "invalid_api_key", message: "x" } })] }))))).toBe("refused");
    expect(await settle(checkSignSpeakKey(cfgFor(makeApi({ "GET /usage": [reply(403, { error: { code: "wrong_key_type", message: "x" } })] }))))).toBe("refused");
    const none = makeApi({});
    expect(await settle(checkSignSpeakKey({ ...cfgFor(none), apiKey: "has a space" }))).toBe("refused");
    expect(none.calls).toHaveLength(0);
    expect(await settle(checkSignSpeakKey(cfgFor(makeApi({ "GET /usage": [rejects("x")] }))))).toBe("unreachable");
    expect(await settle(checkSignSpeakKey(cfgFor(makeApi({ "GET /usage": [reply(503, "")] }))))).toBe("unreachable");
    expect(await settle(checkSignSpeakKey(cfgFor(makeApi({ "GET /usage": [hangsForever] }), { timeoutMs: 1000 })))).toBe("unreachable");
  });
});

describe("realtime", () => {
  test("a hang-up asked to outlive the page goes as a keepalive request; nothing else ever does", async () => {
    const api = makeApi({ "DELETE /realtime/calls/call_1": [() => new Response(null, { status: 204 })], "GET /usage": [reply(200, { data: [] })] });
    const seen: (boolean | undefined)[] = [];
    const watching = (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push(init?.keepalive);
      return api.fetch(input, init);
    }) as typeof fetch;
    await settle(hangUpCall({ apiKey: KEY, fetch: watching, keepalive: true }, "call_1"));
    await settle(getUsage({ apiKey: KEY, fetch: watching, keepalive: true }, 0));
    await settle(hangUpCall({ apiKey: KEY, fetch: watching }, "call_1"));
    expect(seen).toEqual([true, undefined, undefined]);
  });


  const SECRET = "s8k_cs_made_up_client_secret_42";
  const OFFER = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n";
  const ANSWER = "v=0\r\no=- 3 4 IN IP4 0.0.0.0\r\ns=-\r\na=ice-ufrag:abcd\r\n";
  const minted = {
    id: "cs_1", object: "realtime.client_secret",
    client_secret: { value: SECRET, expires_at: 1_800_000_060 },
    session: { modalities: ["slr"] },
    ice_servers: [
      { urls: ["stun:stun.example.test:3478", "turn:turn.example.test:3478?transport=udp"], username: "u1", credential: "c1", extra: "dropped" },
      { urls: "turns:turn.example.test:443?transport=tcp", username: "u2", credential: "c2" },
      { urls: ["https://not-ice.example.test"] },
      { urls: [] },
      "nonsense",
    ],
  };

  test("mintClientSecret sends the key, slr only, the tier, the expiry, and an interim model only when there is one", async () => {
    const api = makeApi({ "POST /realtime/client_secrets": [reply(201, minted)] });
    const r = await settle(mintClientSecret(cfgFor(api), { tier: "iris.5.glance", interimTier: null, expiresAfterSeconds: 60 }));
    expect(r.value).toBe(SECRET);
    expect(r.iceServers).toEqual([
      { urls: ["stun:stun.example.test:3478", "turn:turn.example.test:3478?transport=udp"], username: "u1", credential: "c1" },
      { urls: ["turns:turn.example.test:443?transport=tcp"], username: "u2", credential: "c2" },
    ]);
    const call = api.calls[0]!;
    expect(call.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(call.headers.get("sign-speak-beta")).toBeNull();
    expect(JSON.parse(call.body!)).toEqual({ expires_after_seconds: 60, session: { modalities: ["slr"], slr: { model: "iris.5.glance" } } });

    const again = makeApi({ "POST /realtime/client_secrets": [reply(201, minted)] });
    await settle(mintClientSecret(cfgFor(again), { tier: "iris.5.view", interimTier: "iris.5.glimpse", expiresAfterSeconds: 60 }));
    expect(JSON.parse(again.calls[0]!.body!).session.slr).toEqual({ model: "iris.5.view", interim: { model: "iris.5.glimpse" } });
  });

  test("mintClientSecret: refusals map like the others; an answer with no usable secret is 'upstream'", async () => {
    const refusal = (status: number, code: string) => makeApi({ "POST /realtime/client_secrets": [reply(status, { error: { code, message: "no" } })] });
    const input = { tier: "iris.5.glance" as const, interimTier: null, expiresAfterSeconds: 60 };
    expect(await errorOf(mintClientSecret(cfgFor(refusal(402, "insufficient_credits")), input))).toMatchObject({ code: "account_cap" });
    expect(await errorOf(mintClientSecret(cfgFor(refusal(429, "quota_exceeded")), input))).toMatchObject({ code: "account_cap" });
    expect(await errorOf(mintClientSecret(cfgFor(refusal(401, "invalid_api_key")), input))).toMatchObject({ code: "bad_key" });
    expect(await errorOf(mintClientSecret(cfgFor(refusal(403, "realtime_disabled")), input))).toMatchObject({ code: "upstream" });
    for (const body of [{ ...minted, client_secret: { value: 42 } }, { ...minted, client_secret: { value: "has a space" } }, { ...minted, client_secret: null }]) {
      expect(await errorOf(mintClientSecret(cfgFor(makeApi({ "POST /realtime/client_secrets": [reply(201, body)] })), input))).toMatchObject({ code: "upstream" });
    }
  });

  test("openRealtimeCall posts the offer as SDP with the client secret, and gives the call's id and the answer", async () => {
    const api = makeApi({ "POST /realtime/calls": [reply(201, ANSWER, { "Content-Type": "application/sdp", Location: "/v1/realtime/calls/call_abc-1" })] });
    const r = await settle(openRealtimeCall(cfgFor(api, { apiKey: SECRET }), OFFER));
    expect(r).toEqual({ callId: "call_abc-1", answer: ANSWER });
    const call = api.calls[0]!;
    expect(call.headers.get("authorization")).toBe(`Bearer ${SECRET}`);
    expect(call.headers.get("content-type")).toBe("application/sdp");
    expect(call.body).toBe(OFFER);
  });

  test("openRealtimeCall: a refusal makes no call; an answer that cannot be used still gives the id, so the call can be hung up", async () => {
    const at = (headers: Record<string, string>, body: string = ANSWER) => makeApi({ "POST /realtime/calls": [reply(201, body, headers)] });
    expect(await errorOf(openRealtimeCall(cfgFor(makeApi({ "POST /realtime/calls": [reply(401, { error: { code: "invalid_api_key", message: "x" } })] }), { apiKey: SECRET }), OFFER))).toMatchObject({ code: "bad_key" });
    expect(await errorOf(openRealtimeCall(cfgFor(makeApi({ "POST /realtime/calls": [reply(429, { error: { code: "too_many_waiting", message: "x" } })] }), { apiKey: SECRET }), OFFER))).toMatchObject({ code: "upstream" });
    // No address, or one that is not Sign-Speak's own call address: nothing to hang up on, so it is refused.
    for (const location of [undefined, "https://elsewhere.example/v1/realtime/calls/call_1", "/v1/realtime/calls/call_1/x", "/v1/other/call_1", "/v1/realtime/calls/" + "a".repeat(129)]) {
      const api = at(location ? { Location: location } : {});
      expect(await errorOf(openRealtimeCall(cfgFor(api, { apiKey: SECRET }), OFFER))).toMatchObject({ code: "upstream" });
    }
    for (const body of ["not sdp", "", "v=0\r\n" + "a=x\r\n".repeat(20_000), "v=0\r\n\u0000\r\n", `v=0\r\na=x:${SECRET}\r\n`, "v=0\r\na=x:s8k_sk_leaked_key_1\r\n"]) {
      const r = await settle(openRealtimeCall(cfgFor(at({ Location: "/v1/realtime/calls/call_2" }, body), { apiKey: SECRET }), OFFER));
      expect(r).toEqual({ callId: "call_2", answer: null });
    }
  });

  test("trickleCandidates patches the fragment with the client secret; an ended call is 'ended'", async () => {
    const fragment = "m=audio 9 UDP/TLS/RTP/SAVPF 0\r\na=mid:0\r\na=candidate:1 1 udp 2122260223 192.0.2.1 61764 typ host\r\n";
    const api = makeApi({ "PATCH /realtime/calls/call_1": [() => new Response(null, { status: 204 })] });
    expect(await settle(trickleCandidates(cfgFor(api, { apiKey: SECRET }), "call_1", fragment))).toBe("ok");
    expect(api.calls[0]!.headers.get("content-type")).toBe("application/trickle-ice-sdpfrag");
    expect(api.calls[0]!.headers.get("authorization")).toBe(`Bearer ${SECRET}`);
    expect(api.calls[0]!.body).toBe(fragment);
    for (const status of [401, 404]) {
      const gone = makeApi({ "PATCH /realtime/calls/call_1": [reply(status, { error: { code: "x", message: "x" } })] });
      expect(await settle(trickleCandidates(cfgFor(gone, { apiKey: SECRET }), "call_1", fragment))).toBe("ended");
    }
    expect(await errorOf(trickleCandidates(cfgFor(makeApi({ "PATCH /realtime/calls/call_1": [reply(500, "")] }), { apiKey: SECRET }), "call_1", fragment))).toMatchObject({ code: "upstream" });
  });

  test("hangUpCall deletes the call with the secret key; a call already gone counts as hung up; anything else throws", async () => {
    const api = makeApi({ "DELETE /realtime/calls/call_1": [reply(200, { id: "call_1", deleted: true })] });
    await settle(hangUpCall(cfgFor(api), "call_1"));
    expect(api.calls[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    await settle(hangUpCall(cfgFor(makeApi({ "DELETE /realtime/calls/call_1": [reply(404, { error: { code: "not_found", message: "x" } })] })), "call_1"));
    expect(await errorOf(hangUpCall(cfgFor(makeApi({ "DELETE /realtime/calls/call_1": [reply(401, { error: { code: "invalid_api_key", message: "x" } })] })), "call_1"))).toMatchObject({ code: "bad_key" });
    expect(await errorOf(hangUpCall(cfgFor(makeApi({ "DELETE /realtime/calls/call_1": [reply(503, "")] })), "call_1"))).toMatchObject({ code: "upstream" });
    expect(await errorOf(hangUpCall(cfgFor(makeApi({ "DELETE /realtime/calls/call_1": [hangsForever] }), { timeoutMs: 1000 }), "call_1"))).toMatchObject({ code: "timeout" });
  });

  test("sendFeedback posts one segment's rating and correction, with the secret key; a refusal throws with no key in it", async () => {
    const api = makeApi({ "POST /feedback": [reply(201, { id: "fb_1", object: "feedback", segment_id: "seg_1", created_at: 1 })] });
    await settle(sendFeedback(cfgFor(api), { segmentId: "seg_1", rating: "bad", correction: "I met Jahn today." }));
    expect(api.calls).toHaveLength(1);
    expect(api.calls[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(api.calls[0]!.body!)).toEqual({ segment_id: "seg_1", rating: "bad", correction: "I met Jahn today." });
    const leaky = reply(404, { error: { code: "not_found", message: `${KEY}` } });
    const e = await errorOf(sendFeedback(cfgFor(makeApi({ "POST /feedback": [leaky] })), { segmentId: "seg_1", rating: "bad", correction: "x" }));
    expect(e).toMatchObject({ code: "upstream" });
    expect(JSON.stringify({ m: e.message, s: e.stack })).not.toContain(KEY);
  });

  test("sendFeedback refuses, before sending, a segment id that is not one Sign-Speak gives, or a correction too long", async () => {
    const api = makeApi({});
    expect(await errorOf(sendFeedback(cfgFor(api), { segmentId: "../usage", rating: "bad", correction: "x" }))).toMatchObject({ code: "upstream" });
    expect(await errorOf(sendFeedback(cfgFor(api), { segmentId: "seg_1", rating: "bad", correction: "x".repeat(2001) }))).toMatchObject({ code: "upstream" });
    expect(api.calls).toHaveLength(0);
  });

  test("a call id that is not Sign-Speak's shape is refused before anything is sent", async () => {
    const api = makeApi({});
    expect(await errorOf(hangUpCall(cfgFor(api), "../usage"))).toMatchObject({ code: "upstream" });
    expect(await errorOf(trickleCandidates(cfgFor(api, { apiKey: SECRET }), "a/b", "x"))).toMatchObject({ code: "upstream" });
    expect(api.calls).toHaveLength(0);
  });

  test("no realtime error holds the key or the client secret", async () => {
    const leaky = (status: number) => reply(status, { error: { code: "x", message: `${KEY} ${SECRET}` } });
    const seen = [
      await errorOf(mintClientSecret(cfgFor(makeApi({ "POST /realtime/client_secrets": [leaky(400)] })), { tier: "iris.5.glance", interimTier: null, expiresAfterSeconds: 60 })),
      await errorOf(openRealtimeCall(cfgFor(makeApi({ "POST /realtime/calls": [leaky(400)] }), { apiKey: SECRET }), OFFER)),
      await errorOf(trickleCandidates(cfgFor(makeApi({ "PATCH /realtime/calls/c": [leaky(500)] }), { apiKey: SECRET }), "c", "x")),
      await errorOf(hangUpCall(cfgFor(makeApi({ "DELETE /realtime/calls/c": [leaky(500)] })), "c")),
    ];
    for (const e of seen) {
      expect(JSON.stringify({ m: e.message, s: e.stack })).not.toContain(KEY);
      expect(JSON.stringify({ m: e.message, s: e.stack })).not.toContain(SECRET);
    }
  });
});

describe("secrets", () => {
  test("no error message or log contains the key", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const bodyWithKey = { error: { code: "invalid_parameter", message: `bad request from ${KEY}` }, echo: KEY };
    const longBody = "x".repeat(5000) + KEY;
    const cases: Responder[] = [
      reply(401, bodyWithKey), reply(402, bodyWithKey), reply(413, bodyWithKey), reply(400, bodyWithKey), reply(500, longBody),
      reply(429, bodyWithKey), rejects(`connect failed for Bearer ${KEY}`), reply(202, longBody),
    ];
    const seen: BackendError[] = [];
    for (const r of cases) seen.push(await errorOf(recognizeSign(cfgFor(makeApi({ "POST /sign/translations": [r] })), { ...take, idempotencyKey: KEY })));
    seen.push(await errorOf(recognizeSign(cfgFor(makeApi({ "POST /sign/translations": [created], [`GET /sign/translations/${JOB}`]: [reply(200, { ...failed, error: { code: "processing_failed", message: KEY } })] })), take)));
    seen.push(await errorOf(recognizeSign(cfgFor(makeApi({ "POST /sign/translations": [hangsForever] }), { timeoutMs: 100 }), take)));
    seen.push(await errorOf(getUsage(cfgFor(makeApi({ "GET /usage": [reply(500, longBody)] })), 0)));
    expect(seen.length).toBeGreaterThan(8);
    for (const e of seen) {
      expect(e.message).not.toContain(KEY);
      expect(e.message).not.toContain("xxxxx");
      expect(String(e.stack)).not.toContain(KEY);
      expect(JSON.stringify(e)).not.toContain(KEY);
      expect(e.cause).toBeUndefined();
      expect(e.message.length).toBeLessThan(200);
    }
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });

  test("an error message holds no video data", async () => {
    const err = await errorOf(recognizeSign(cfgFor(makeApi({ "POST /sign/translations": [reply(400, { error: { code: "invalid_parameter", message: btoa(String.fromCharCode(...video)) } })] })), take));
    expect(err.message).not.toContain(btoa(String.fromCharCode(...video)));
  });
});

describe("parseTranslation", () => {
  test("reads the fixture", () => {
    expect(parseTranslation(completed)).toMatchObject({ raw: "I can meet on Friday. Please send the forms before then.", confidence: 0.62, inputSeconds: 9.6 });
  });

  test("joins segment text with single spaces, however the segments are padded", () => {
    const r = parseTranslation({ segments: [
      { id: "a", start: 0, end: 1, text: "  One.  " }, { id: "b", start: 1, end: 2, text: "Two.\n" }, { id: "c", start: 2, end: 3, text: "   " },
    ] });
    expect(r.raw).toBe("One. Two.");
    expect(r.phrases.map((p) => p.text)).toEqual(["One.", "Two."]);
  });

  test("falls back to the job's text when there are no segments", () => {
    expect(parseTranslation({ text: "  Hello there.  ", segments: [] })).toMatchObject({ raw: "Hello there.", phrases: [] });
    expect(parseTranslation({ text: "Hello there." })).toMatchObject({ raw: "Hello there.", phrases: [] });
  });

  test("segment text wins over the job's text", () => {
    expect(parseTranslation({ text: "Different.", segments: [{ id: "a", start: 0, end: 1, text: "Same." }] }).raw).toBe("Same.");
  });

  test("rounds odd seconds to whole milliseconds", () => {
    const r = parseTranslation({ segments: [{ id: "a", start: 0.1 + 0.2, end: 4.2, text: "Hi." }] });
    expect(r.phrases[0]).toEqual({ id: "a", text: "Hi.", startMs: 300, endMs: 4200 });
  });

  test("skips malformed segments and never throws a TypeError", () => {
    const r = parseTranslation({ confidence: "high", usage: { input_seconds: "x" }, segments: [
      null, 7, "s", [], {}, { id: 1, start: 0, end: 1, text: "no id" }, { id: "a", start: "0", end: 1, text: "bad start" },
      { id: "b", start: 0, end: NaN, text: "bad end" }, { id: "c", start: 0, end: 1, text: 5 }, { id: "ok", start: 1, end: 2, text: "Fine." },
    ] });
    expect(r.phrases).toEqual([{ id: "ok", text: "Fine.", startMs: 1000, endMs: 2000 }]);
    expect(r.raw).toBe("Fine.");
    expect(r.confidence).toBeNull();
    expect(r.inputSeconds).toBe(0);
  });

  test("a confidence outside 0 to 1 is null", () => {
    for (const c of [-0.1, 1.2, Infinity, NaN, null, undefined, "0.5"]) expect(parseTranslation({ text: "", segments: [], confidence: c }).confidence).toBeNull();
    expect(parseTranslation({ text: "", segments: [], confidence: 0 }).confidence).toBe(0);
  });

  test("an unrecognizable response is 'upstream'", () => {
    for (const bad of [null, undefined, 3, "text", [], {}, { segments: "nope" }, { text: 5 }, { segments: null, text: null }]) {
      let caught: unknown;
      try { parseTranslation(bad); } catch (e) { caught = e; }
      expect(caught).toBeInstanceOf(BackendError);
      expect(caught).toMatchObject({ code: "upstream" });
    }
  });

  test("a text of null with a list of segments is fine", () => {
    expect(parseTranslation({ text: null, segments: [] })).toMatchObject({ raw: "", phrases: [] });
  });
});

const GRACE_MS = 5000;
const notCancelable = reply(409, { error: { type: "invalid_request_error", code: "not_cancelable", message: "done" } });
const notCancelableNow = () => new Response(JSON.stringify({ error: { code: "not_cancelable", message: "done" } }), { status: 409 });
const cancelPath = `/sign/translations/${JOB}/cancel`;
const pollPath = `/sign/translations/${JOB}`;
const pollKey = `GET ${pollPath}`;
const cancelKey = `POST ${cancelPath}`;
/** A 200 whose body never finishes, until the request is aborted. */
const bodyThatNeverEnds: Responder = () =>
  new Response(new ReadableStream({ start() {} }), { status: 200, headers: { "Content-Type": "application/json" } });

describe("a paid job is never lost or stranded", () => {
  test("a job that completes between the last poll and the timeout is returned, not thrown away", async () => {
    let canceled = false;
    const api = makeApi({
      "POST /sign/translations": [created],
      [pollKey]: [(): Response => (canceled ? new Response(JSON.stringify(completed), { status: 200 }) : new Response(JSON.stringify(queued), { status: 200 }))],
      [cancelKey]: [() => { canceled = true; return notCancelableNow(); }],
    });
    const r = await settle(recognizeSign(cfgFor(api, { timeoutMs: 5000 }), take));
    expect(r.raw).toBe("I can meet on Friday. Please send the forms before then.");
    expect(r.inputSeconds).toBe(9.6);
    expect(api.to("POST", cancelPath)).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("a completed reply still being read when the clock runs out is returned", async () => {
    const api = makeApi({
      "POST /sign/translations": [created],
      [pollKey]: [bodyThatNeverEnds, done],
      [cancelKey]: [notCancelable],
    });
    const r = await settle(recognizeSign(cfgFor(api, { timeoutMs: 5000 }), take));
    expect(r.confidence).toBe(0.62);
    expect(api.to("POST", cancelPath)).toHaveLength(1);
  });

  test("when the job turns out to have failed, its real failure is thrown, not 'timeout'", async () => {
    const api = makeApi({
      "POST /sign/translations": [created],
      [pollKey]: [reply(200, failed)],
      [cancelKey]: [notCancelable],
    });
    // The poll wait (6 s) outlasts the clock, so the only GET is the one after the cancel is refused.
    const err = await errorOf(recognizeSign(cfgFor(api, { timeoutMs: 5000, pollMs: 6000 }), take));
    expect(err).toMatchObject({ code: "unreadable" });
  });

  test("when it is still not final after a 409, 'timeout' is thrown", async () => {
    const api = makeApi({ "POST /sign/translations": [created], [pollKey]: [reply(200, queued)], [cancelKey]: [notCancelable] });
    expect(await errorOf(recognizeSign(cfgFor(api, { timeoutMs: 5000 }), take))).toMatchObject({ code: "timeout" });
    expect(api.to("POST", cancelPath)).toHaveLength(1);
  });

  test("everything after the timeout is held to a 5 second grace period", async () => {
    const api = makeApi({ "POST /sign/translations": [created], [pollKey]: [reply(200, queued)], [cancelKey]: [hangsForever] });
    let settled = false;
    const p = recognizeSign(cfgFor(api, { timeoutMs: 5000 }), take);
    p.catch(() => {}).finally(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(5000 + GRACE_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
    await expect(p).rejects.toMatchObject({ code: "timeout" });
    expect(api.to("POST", cancelPath)).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  describe("a create that timed out", () => {
    test("with a key: the same POST is sent again with the same key, and the job it returns is canceled", async () => {
      const api = makeApi({
        "POST /sign/translations": [hangsUntilAborted, created],
        [cancelKey]: [reply(200, { ...queued, status: "canceled" })],
      });
      const err = await errorOf(recognizeSign(cfgFor(api, { timeoutMs: 5000 }), { ...take, idempotencyKey: "k-late" }));
      expect(err).toMatchObject({ code: "timeout" });
      const posts = api.to("POST", "/sign/translations");
      expect(posts.map((c) => c.headers.get("idempotency-key"))).toEqual(["k-late", "k-late"]);
      expect(posts[1]!.body).toBe(posts[0]!.body);
      expect(api.to("POST", cancelPath)).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    test("with a key: a job that the server already finished is returned", async () => {
      const api = makeApi({ "POST /sign/translations": [hangsUntilAborted, reply(200, completed, { "Idempotent-Replayed": "true" })] });
      const r = await settle(recognizeSign(cfgFor(api, { timeoutMs: 5000 }), { ...take, idempotencyKey: "k-late" }));
      expect(r.raw).toContain("Friday");
      expect(api.calls.filter((c) => c.path.endsWith("/cancel"))).toHaveLength(0);
    });

    test("with a key: a replayed job that is completed by the time it is canceled is returned", async () => {
      const api = makeApi({ "POST /sign/translations": [hangsUntilAborted, created], [cancelKey]: [notCancelable], [pollKey]: [done] });
      const r = await settle(recognizeSign(cfgFor(api, { timeoutMs: 5000 }), { ...take, idempotencyKey: "k-late" }));
      expect(r.inputSeconds).toBe(9.6);
    });

    test("with a key: if the second POST fails too, 'timeout' is thrown and nothing is canceled", async () => {
      const api = makeApi({ "POST /sign/translations": [hangsUntilAborted, reply(500, "x")] });
      expect(await errorOf(recognizeSign(cfgFor(api, { timeoutMs: 5000 }), { ...take, idempotencyKey: "k" }))).toMatchObject({ code: "timeout" });
      expect(api.calls.filter((c) => c.path.endsWith("/cancel"))).toHaveLength(0);
    });

    test("without a key: nothing more is sent", async () => {
      const api = makeApi({ "POST /sign/translations": [hangsUntilAborted, created] });
      expect(await errorOf(recognizeSign(cfgFor(api, { timeoutMs: 5000 }), take))).toMatchObject({ code: "timeout" });
      expect(api.calls).toHaveLength(1);
    });

    test("with a key: a network failure and then the timeout during the wait also sends the same POST again", async () => {
      const api = makeApi({ "POST /sign/translations": [rejects("reset"), created], [cancelKey]: [reply(200, {})] });
      const err = await errorOf(recognizeSign(cfgFor(api, { timeoutMs: 300, pollMs: 400 }), { ...take, idempotencyKey: "k" }));
      expect(err).toMatchObject({ code: "timeout" });
      expect(api.to("POST", "/sign/translations")).toHaveLength(2);
      expect(api.to("POST", cancelPath)).toHaveLength(1);
    });

    test("with a key: after a refusal that made no job, the timeout sends nothing more", async () => {
      const api = makeApi({ "POST /sign/translations": [reply(429, { error: { code: "rate_limited", message: "x" } }, { "Retry-After": "600" })] });
      expect(await errorOf(recognizeSign(cfgFor(api, { timeoutMs: 5000 }), { ...take, idempotencyKey: "k" }))).toMatchObject({ code: "timeout" });
      expect(api.calls).toHaveLength(1);
    });
  });

  describe("a job abandoned for another reason is canceled once", () => {
    test("an unrecognizable poll body", async () => {
      const api = makeApi({ "POST /sign/translations": [created], [pollKey]: [reply(200, { nothing: true })], [cancelKey]: [reply(200, {})] });
      expect(await errorOf(recognizeSign(cfgFor(api), take))).toMatchObject({ code: "upstream" });
      expect(api.to("POST", cancelPath)).toHaveLength(1);
    });

    test("a 4xx while polling", async () => {
      const api = makeApi({ "POST /sign/translations": [created], [pollKey]: [reply(400, { error: { code: "invalid_parameter", message: "x" } })], [cancelKey]: [reply(200, {})] });
      expect(await errorOf(recognizeSign(cfgFor(api), take))).toMatchObject({ code: "upstream" });
      expect(api.to("POST", cancelPath)).toHaveLength(1);
    });

    test("a polled job whose id differs from the created one is 'upstream', and the created one is canceled", async () => {
      const api = makeApi({ "POST /sign/translations": [created], [pollKey]: [reply(200, { ...completed, id: "slrtx_someone_else" })], [cancelKey]: [reply(200, {})] });
      expect(await errorOf(recognizeSign(cfgFor(api), take))).toMatchObject({ code: "upstream" });
      expect(api.to("POST", cancelPath)).toHaveLength(1);
    });

    test("a job that finished by itself (failed or canceled) is not canceled", async () => {
      for (const job of [failed, { ...queued, status: "canceled" }]) {
        const api = makeApi({ "POST /sign/translations": [created], [pollKey]: [reply(200, job)] });
        await errorOf(recognizeSign(cfgFor(api), take));
        expect(api.calls.filter((c) => c.path.endsWith("/cancel"))).toHaveLength(0);
      }
    });

    test("a 409 on that cancel with a completed job returns the result", async () => {
      const api = makeApi({ "POST /sign/translations": [created], [pollKey]: [reply(200, { nothing: true }), done], [cancelKey]: [notCancelable] });
      expect((await settle(recognizeSign(cfgFor(api), take))).raw).toContain("Friday");
    });
  });

  test("no unhandled rejection comes out of any of these paths", async () => {
    const seen: unknown[] = [];
    const proc = (globalThis as unknown as { process: { on(e: string, f: (r: unknown) => void): void; off(e: string, f: (r: unknown) => void): void } }).process;
    const onRejection = (r: unknown) => seen.push(r);
    proc.on("unhandledRejection", onRejection);
    try {
      const apis: Record<string, Responder[]>[] = [
        { "POST /sign/translations": [hangsUntilAborted, created], [cancelKey]: [hangsForever] },
        { "POST /sign/translations": [created], [pollKey]: [bodyThatNeverEnds], [cancelKey]: [hangsUntilAborted] },
        { "POST /sign/translations": [created], [pollKey]: [reply(200, { nothing: true })], [cancelKey]: [rejects("x")] },
        { "POST /sign/translations": [hangsForever] },
      ];
      for (const routes of apis) await errorOf(recognizeSign(cfgFor(makeApi(routes), { timeoutMs: 1000 }), { ...take, idempotencyKey: "k" }));
      vi.useRealTimers();
      await new Promise((resolve) => setTimeout(resolve, 30));
    } finally {
      proc.off("unhandledRejection", onRejection);
    }
    expect(seen).toEqual([]);
  });
});

describe("keys and request building", () => {
  test("surrounding whitespace is trimmed from the key", async () => {
    const api = makeApi({ "POST /sign/translations": [created], [pollKey]: [done] });
    await settle(recognizeSign(cfgFor(api, { apiKey: `  ${KEY}\n` }), take));
    expect(api.calls[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
  });

  test("a key with a control character, a space inside, or a character above 255 is 'bad_key' with a fixed message and no request", async () => {
    for (const apiKey of [`${KEY}\u0007`, `${KEY}Ā`, `${KEY}☃`, `s8k sk`, `${KEY}\r\nX-Evil: 1`, "   ", "", `${KEY}\u007f`]) {
      const api = makeApi({});
      const err = await errorOf(recognizeSign(cfgFor(api, { apiKey }), { ...take, idempotencyKey: "k" }));
      expect(err).toBeInstanceOf(BackendError);
      expect(err).toMatchObject({ code: "bad_key" });
      expect(err.message).not.toContain(apiKey.trim() || "\u0000");
      expect(err.message).not.toContain("s8k");
      expect(api.calls).toHaveLength(0);
      for (const call of [() => produceSign(cfgFor(api, { apiKey }), { english: "Hi." }), () => getUsage(cfgFor(api, { apiKey }), 0)]) {
        expect(await errorOf(call())).toMatchObject({ code: "bad_key", message: err.message });
      }
    }
  });

  test("an idempotency key must be 1 to 255 visible ASCII characters", async () => {
    for (const idempotencyKey of ["", "a".repeat(256), "has space", "tab\t", "line\nbreak", "café", "☃"]) {
      const api = makeApi({});
      const err = await errorOf(recognizeSign(cfgFor(api), { ...take, idempotencyKey }));
      expect(err).toBeInstanceOf(BackendError);
      expect(err.message).not.toContain(KEY);
      expect(api.calls).toHaveLength(0);
    }
    const api = makeApi({ "POST /sign/translations": [created], [pollKey]: [done] });
    await settle(recognizeSign(cfgFor(api), { ...take, idempotencyKey: "a".repeat(255) }));
    expect(api.calls[0]!.headers.get("idempotency-key")).toBe("a".repeat(255));
  });

  test("a throw while building the request becomes a fixed-message BackendError", async () => {
    const api = makeApi({});
    const bad = await errorOf(recognizeSign(cfgFor(api), { ...take, video: "not bytes" as unknown as Uint8Array }));
    expect(bad).toBeInstanceOf(BackendError);
    const big = await errorOf(produceSign(cfgFor(api), { english: 10n as unknown as string }));
    expect(big).toBeInstanceOf(BackendError);
    expect(big.message).toBe(bad.message);
    expect(bad.message).not.toContain(KEY);
    expect(api.calls).toHaveLength(0);
  });
});

describe("the avatar download", () => {
  const genQueued = { id: GEN, object: "sign.generation", model: "slg.3.md", status: "queued", output: null, usage: null };
  const genWith = (url: string) => ({ ...genQueued, status: "completed", output: { file_id: "f", url, expires_at: 1, mime_type: "video/mp4" }, usage: { input_seconds: 4.5 } });
  const OLD = "https://files.example.test/old.mp4?sig=old";
  const NEW = "https://files.example.test/new.mp4?sig=new";
  const mp4 = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]);
  const base = (extra: Record<string, Responder[]>) => ({
    "POST /sign/generations": [reply(202, genQueued)],
    [`GET /sign/generations/${GEN}`]: [reply(200, genWith(OLD)), reply(200, genWith(NEW))],
    ...extra,
  });

  test("a 403 or a 404 fetches the generation again for a fresh address and tries once more", async () => {
    for (const status of [403, 404]) {
      const api = makeApi(base({ [`GET ${OLD}`]: [bytes(status, new Uint8Array())], [`GET ${NEW}`]: [bytes(200, mp4)] }));
      const r = await settle(produceSign(cfgFor(api), { english: "Hi." }));
      expect([...r.video]).toEqual([...mp4]);
      expect(api.to("GET", `/sign/generations/${GEN}`)).toHaveLength(2);
      const dl = api.calls.filter((c) => c.url.startsWith("https://files.example.test"));
      expect(dl.map((c) => c.url)).toEqual([OLD, NEW]);
      for (const c of dl) expect(c.headers.has("authorization")).toBe(false);
    }
  });

  test("only one more try: a second 403 is 'upstream'", async () => {
    const api = makeApi(base({ [`GET ${OLD}`]: [bytes(403, new Uint8Array())], [`GET ${NEW}`]: [bytes(403, new Uint8Array())] }));
    expect(await errorOf(produceSign(cfgFor(api), { english: "Hi." }))).toMatchObject({ code: "upstream" });
    expect(api.calls.filter((c) => c.url.startsWith("https://files.example.test"))).toHaveLength(2);
  });

  test("the fresh address must be https too", async () => {
    const api = makeApi({ ...base({ [`GET ${OLD}`]: [bytes(403, new Uint8Array())] }), [`GET /sign/generations/${GEN}`]: [reply(200, genWith(OLD)), reply(200, genWith("http://files.example.test/new.mp4"))] });
    expect(await errorOf(produceSign(cfgFor(api), { english: "Hi." }))).toMatchObject({ code: "upstream" });
    expect(api.calls.some((c) => c.url.startsWith("http://"))).toBe(false);
  });

  test("other statuses are not retried", async () => {
    const api = makeApi(base({ [`GET ${OLD}`]: [bytes(500, new Uint8Array())] }));
    expect(await errorOf(produceSign(cfgFor(api), { english: "Hi." }))).toMatchObject({ code: "upstream" });
    expect(api.to("GET", `/sign/generations/${GEN}`)).toHaveLength(1);
  });

  test("the type is decided by the bytes: a valid mp4 is accepted under any label, or none", async () => {
    for (const headers of <Record<string, string>[]>[{ "Content-Type": "application/octet-stream" }, {}, { "Content-Type": "text/plain" }, { "Content-Type": "video/mp4" }]) {
      const api = makeApi(base({ [`GET ${OLD}`]: [bytes(200, mp4, headers)] }));
      expect([...(await settle(produceSign(cfgFor(api), { english: "Hi." }))).video]).toEqual([...mp4]);
    }
  });

  test("anything without 'ftyp' at bytes 4 to 7, or shorter than 8 bytes, is refused, whatever its label", async () => {
    const html = new TextEncoder().encode("<html><body>Access denied</body></html>");
    for (const body of [html, new Uint8Array(), mp4.slice(0, 7), new Uint8Array([0, 0, 0, 24, 102, 116, 121, 111, 0]), new Uint8Array(64)]) {
      const api = makeApi(base({ [`GET ${OLD}`]: [bytes(200, body, { "Content-Type": "video/mp4" })] }));
      const err = await errorOf(produceSign(cfgFor(api), { english: "Hi." }));
      expect(err).toMatchObject({ code: "upstream" });
      expect(err.message).not.toContain("Access denied");
    }
  });

  test("a download declared over 100 MB is refused before it is read", async () => {
    const api = makeApi(base({ [`GET ${OLD}`]: [() => new Response(new Uint8Array(4), { status: 200, headers: { "Content-Type": "video/mp4", "Content-Length": String(100 * 1024 * 1024 + 1) } })] }));
    expect(await errorOf(produceSign(cfgFor(api), { english: "Hi." }))).toMatchObject({ code: "upstream" });
  });

  test("a download that grows past 100 MB with no declared length is cut off", async () => {
    let pulled = 0;
    const chunk = new Uint8Array(1024 * 1024);
    const stream = () => new ReadableStream<Uint8Array>({ pull(c) { pulled++; if (pulled > 1000) c.close(); else c.enqueue(chunk); } });
    const api = makeApi(base({ [`GET ${OLD}`]: [() => new Response(stream(), { status: 200, headers: { "Content-Type": "video/mp4" } })] }));
    expect(await errorOf(produceSign(cfgFor(api), { english: "Hi." }))).toMatchObject({ code: "upstream" });
    expect(pulled).toBeLessThan(200);
  });

  test("a download of exactly 100 MB is accepted", async () => {
    const exact = new Uint8Array(100 * 1024 * 1024);
    exact.set(mp4);
    const api = makeApi(base({ [`GET ${OLD}`]: [() => new Response(exact, { status: 200, headers: { "Content-Type": "video/mp4" } })] }));
    expect((await settle(produceSign(cfgFor(api), { english: "Hi." }))).video.length).toBe(100 * 1024 * 1024);
  });
});

describe("usage rows", () => {
  test("sign activity detection rows count toward credits but not input seconds", async () => {
    const api = makeApi({ "GET /usage": [reply(200, { data: [
      { input_seconds: 10, credits: 1, line: "slr" },
      { input_seconds: 600, credits: 2, line: "sign_activity_detection" },
      { input_seconds: 5, credits: 0.5, line: null },
    ] })] });
    expect(await settle(getUsage(cfgFor(api), 0))).toEqual({ inputSeconds: 15, credits: 3.5, byKey: {} });
  });
});

describe("an avatar rescued at the timeout is still delivered", () => {
  const genPath = `/sign/generations/${GEN}`;
  const genCancel = `${genPath}/cancel`;
  const URL1 = "https://files.example.test/rescued.mp4?sig=1";
  const URL2 = "https://files.example.test/rescued.mp4?sig=2";
  const genQueued = { id: GEN, object: "sign.generation", model: "slg.3.md", status: "queued", output: null, usage: null };
  const genDone = (url: string) => ({ ...genQueued, status: "completed", output: { file_id: "f", url, expires_at: 1, mime_type: "video/mp4" }, usage: { input_seconds: 4.5 } });
  const mp4 = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 1, 2, 3]);
  const notCancelableGen = () => new Response(JSON.stringify({ error: { code: "not_cancelable", message: "done" } }), { status: 409 });

  test("completes in the last sleep, cancel says 409, the job is completed: the video is returned within timeout + 5 s", async () => {
    let canceled = false;
    const api = makeApi({
      "POST /sign/generations": [reply(202, genQueued)],
      [`GET ${genPath}`]: [() => new Response(JSON.stringify(canceled ? genDone(URL1) : genQueued), { status: 200 })],
      [`POST ${genCancel}`]: [() => { canceled = true; return notCancelableGen(); }],
      [`GET ${URL1}`]: [bytes(200, mp4)],
    });
    const started = Date.now();
    const r = await settle(produceSign(cfgFor(api, { timeoutMs: 5000 }), { english: "Hi.", idempotencyKey: "g" }));
    expect([...r.video]).toEqual([...mp4]);
    expect(r.inputSeconds).toBe(4.5);
    expect(Date.now() - started).toBeLessThanOrEqual(5000 + GRACE_MS);
    expect(api.to("POST", genCancel)).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("the rescued download may use its one fresh address, inside the same grace period", async () => {
    let canceled = false;
    let reads = 0;
    const api = makeApi({
      "POST /sign/generations": [reply(202, genQueued)],
      [`GET ${genPath}`]: [() => new Response(JSON.stringify(canceled ? genDone(++reads === 1 ? URL1 : URL2) : genQueued), { status: 200 })],
      [`POST ${genCancel}`]: [() => { canceled = true; return notCancelableGen(); }],
      [`GET ${URL1}`]: [bytes(403, new Uint8Array())],
      [`GET ${URL2}`]: [bytes(200, mp4)],
    });
    const r = await settle(produceSign(cfgFor(api, { timeoutMs: 5000 }), { english: "Hi." }));
    expect([...r.video]).toEqual([...mp4]);
  });

  test("a completed generation returned by the repeated POST is downloaded too", async () => {
    const api = makeApi({
      "POST /sign/generations": [hangsUntilAborted, reply(200, genDone(URL1), { "Idempotent-Replayed": "true" })],
      [`GET ${URL1}`]: [bytes(200, mp4)],
    });
    const started = Date.now();
    const r = await settle(produceSign(cfgFor(api, { timeoutMs: 5000 }), { english: "Hi.", idempotencyKey: "g" }));
    expect([...r.video]).toEqual([...mp4]);
    expect(Date.now() - started).toBeLessThanOrEqual(5000 + GRACE_MS);
  });

  test("a rescued download that hangs ends at the grace limit with 'timeout'", async () => {
    let canceled = false;
    const api = makeApi({
      "POST /sign/generations": [reply(202, genQueued)],
      [`GET ${genPath}`]: [() => new Response(JSON.stringify(canceled ? genDone(URL1) : genQueued), { status: 200 })],
      [`POST ${genCancel}`]: [() => { canceled = true; return notCancelableGen(); }],
      [`GET ${URL1}`]: [hangsForever],
    });
    const started = Date.now();
    expect(await errorOf(produceSign(cfgFor(api, { timeoutMs: 5000 }), { english: "Hi." }))).toMatchObject({ code: "timeout" });
    expect(Date.now() - started).toBe(5000 + GRACE_MS);
    expect(vi.getTimerCount()).toBe(0);
  });
});
