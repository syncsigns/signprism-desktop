// The one Sign-Speak client. Web-standard APIs only (fetch, Uint8Array, AbortController), so it
// runs in Node, in Electron's main process and on the hosted server.
import { BackendError } from "../errors";
import type { Tier } from "../types";
import { parseClientSecret, parseErrorCode, parseGeneration, parseJob, parseTranslation, parseUsage } from "./parse";
import type { IceServer, JobEnvelope, Recognized, Usage } from "./parse";

export { parseTranslation } from "./parse";
export type { IceServer, Recognized, Usage } from "./parse";

export interface SignSpeakConfig {
  apiKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  pollMs?: number;
  /**
   * Bounds the whole call: Retry-After waits, polling and the avatar download. Default 60 000.
   * When it ends with a job under way, up to GRACE_MS (5 seconds) more is spent on rescuing that job
   * (a repeat create, a cancel, one last look), so a call can take that much longer than this.
   */
  timeoutMs?: number;
  /**
   * A page's hang-up, sent so that it outlives the page (fetch's keepalive): the browser version on a person's own
   * key hangs up as the tab closes. Only hangUpCall reads it.
   */
  keepalive?: boolean;
}

const DEFAULT_BASE_URL = "https://api.sign-speak.com/v1";
const DEFAULT_POLL_MS = 400;
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_AVATAR_MODEL = "slg.3.md";
const DEFAULT_RETRY_WAIT_MS = 1_000;
/** Everything done after the timeout (repeat create, cancel, last look at the job) must fit in this. */
const GRACE_MS = 5_000;
/** A create request is sent at most twice: once, and once more after a wait or a network failure. */
const MAX_CREATE_ATTEMPTS = 2;
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
/** An SDP answer for one audio, one video and one data section is a few kilobytes. */
const MAX_SDP_BYTES = 64 * 1024;

const VISIBLE_ASCII = /^[\x21-\x7e]+$/;

type Json = Record<string, unknown>;
interface Reply { status: number; headers: Headers; body: Uint8Array }
/** Everything one public call shares. `signal` aborts when `timeoutMs` has passed. */
interface Run { key: string; baseUrl: string; pollMs: number; send: typeof fetch; signal: AbortSignal }
/** What a job's run has learned so far, for deciding what to do when it is abandoned. */
interface JobState { id: string | null; final: boolean; createMayHaveWorked: boolean }

const timeoutError = () => new BackendError("timeout", "The call took too long and was stopped.");
const upstream = (message: string) => new BackendError("upstream", message);
const buildError = () => upstream("The request could not be built.");

function errorFor(status: number, code: string | null): BackendError {
  const detail = `${status}${code ? ` ${code}` : ""}`;
  if (status === 401 || (status === 403 && code === "wrong_key_type")) return new BackendError("bad_key", `Sign-Speak did not accept the key (${detail}).`);
  if (status === 402 || (status === 429 && code === "quota_exceeded")) return new BackendError("account_cap", `The Sign-Speak account has no allowance left (${detail}).`);
  if (status === 413) return new BackendError("take_too_large", `Sign-Speak found the take too large (${detail}).`);
  if (status === 422 && code === "unsupported_media") return new BackendError("unreadable", `Sign-Speak could not read the video (${detail}).`);
  return upstream(`Sign-Speak answered ${detail}.`);
}

function failureOf(job: JobEnvelope): BackendError {
  if (job.status === "failed" && job.errorCode === "unsupported_media") return new BackendError("unreadable", "Sign-Speak could not read the video.");
  return upstream(`The Sign-Speak job ${job.status === "failed" ? `failed${job.errorCode ? ` (${job.errorCode})` : ""}` : "was canceled"}.`);
}

/** Runs `make`, and turns anything it throws into a fixed-message error: never the thrown text, which may hold a key. */
function build<T>(make: () => T): T {
  try { return make(); } catch { throw buildError(); }
}

/** Chunked, so several megabytes do not overflow the call stack. 0x6000 is a multiple of 3, so no chunk is padded. */
function toBase64(bytes: Uint8Array): string {
  const CHUNK = 0x6000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + CHUNK))));
  return parts.join("");
}

/** Wait for `promise`, but stop at once if the call's time is up. */
function guard<T>(run: Run, promise: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (run.signal.aborted) return reject(timeoutError());
    const onAbort = () => reject(timeoutError());
    run.signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, (e) => reject(e instanceof BackendError ? e : new BackendError("network", "Could not reach Sign-Speak.")))
      .finally(() => run.signal.removeEventListener("abort", onAbort));
  });
}

function sleep(run: Run, ms: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (run.signal.aborted) return reject(timeoutError());
    const done = () => { clearTimeout(timer); run.signal.removeEventListener("abort", onAbort); };
    const onAbort = () => { done(); reject(timeoutError()); };
    const timer = setTimeout(() => { done(); resolve(); }, ms);
    run.signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Reads a body, giving up as soon as it passes `maxBytes`. */
async function readBody(run: Run, res: Response, maxBytes: number): Promise<Uint8Array> {
  const tooBig = () => upstream("Sign-Speak sent an answer that is too large.");
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) { res.body?.cancel().catch(() => {}); throw tooBig(); }
  if (!res.body) {
    const all = new Uint8Array(await guard(run, res.arrayBuffer()));
    if (all.length > maxBytes) throw tooBig();
    return all;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await guard(run, reader.read());
      if (done) break;
      total += value.length;
      if (total > maxBytes) throw tooBig();
      chunks.push(value);
    }
  } catch (e) {
    reader.cancel().catch(() => {});
    throw e;
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  return all;
}

interface RequestOptions {
  json?: unknown;
  /** A body that is not JSON, sent as `type`. */
  text?: { body: string; type: string };
  headers?: Record<string, string>;
  download?: boolean;
  keepalive?: boolean;
}

/** Sends one request, and gives the response before its body is read. */
async function respond(run: Run, method: string, url: string, opts: RequestOptions = {}): Promise<Response> {
  const init = build((): RequestInit => {
    const headers = new Headers(opts.headers);
    if (!opts.download) headers.set("Authorization", `Bearer ${run.key}`);
    let body: string | undefined;
    if (opts.json !== undefined) { headers.set("Content-Type", "application/json"); body = JSON.stringify(opts.json); }
    if (opts.text) { headers.set("Content-Type", opts.text.type); body = opts.text.body; }
    return {
      method, headers, body, signal: run.signal,
      ...(opts.download ? { redirect: "error", credentials: "omit" } : {}),
      ...(opts.keepalive ? { keepalive: true } : {}),
    };
  });
  return guard(run, Promise.resolve().then(() => run.send(url, init)));
}

async function request(run: Run, method: string, url: string, opts: RequestOptions = {}): Promise<Reply> {
  const res = await respond(run, method, url, opts);
  return { status: res.status, headers: res.headers, body: await readBody(run, res, opts.download ? MAX_VIDEO_BYTES : MAX_JSON_BYTES) };
}

function jsonOf(reply: Reply): unknown {
  try { return JSON.parse(new TextDecoder().decode(reply.body)); } catch { return undefined; }
}

const isOk = (reply: Reply) => reply.status >= 200 && reply.status < 300;

/** Retry-After as milliseconds, or null when absent or unreadable. */
function retryAfterMs(reply: Reply): number | null {
  const v = reply.headers.get("retry-after")?.trim();
  if (!v) return null;
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000);
  const at = Date.parse(v);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
}

/** Runs `work` with one clock for the whole call: timers are cleared and requests aborted when it ends. */
async function withClock<T>(cfg: SignSpeakConfig, idempotencyKey: string | undefined, work: (run: Run) => Promise<T>): Promise<T> {
  // Refused before any request is sent: nothing can have been billed.
  const unsent = (error: BackendError) => Object.assign(error, { unbilled: true });
  const key = typeof cfg.apiKey === "string" ? cfg.apiKey.trim() : "";
  if (!VISIBLE_ASCII.test(key)) throw unsent(new BackendError("bad_key", "The Sign-Speak key is missing or not usable."));
  if (idempotencyKey !== undefined && (typeof idempotencyKey !== "string" || idempotencyKey.length > 255 || !VISIBLE_ASCII.test(idempotencyKey))) {
    throw unsent(upstream("The idempotency key must be 1 to 255 visible ASCII characters."));
  }
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const send = cfg.fetch ?? ((input, init) => fetch(input, init));
  try {
    return await work({ key, baseUrl: (cfg.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, ""), pollMs: cfg.pollMs ?? DEFAULT_POLL_MS, send, signal: control.signal });
  } finally {
    clearTimeout(timer);
    control.abort();
  }
}

/** Runs `work` on a fresh clock of GRACE_MS, for what must be done after the call's own time has run out. */
async function inGrace<T>(run: Run, work: (run: Run) => Promise<T>): Promise<T | null> {
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), GRACE_MS);
  try {
    return await work({ ...run, signal: control.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    control.abort();
  }
}

/**
 * Creates a job. A take is billed once, so this never makes a second job: it retries only the same request
 * under the same Idempotency-Key after a network failure or a "wait" answer, or a 429 (a refusal that made no job).
 */
async function createJob(run: Run, path: string, body: unknown, idempotencyKey: string | undefined, state: JobState): Promise<Json> {
  const headers = idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined;
  let unanswered = false;
  for (let attempt = 1; ; attempt++) {
    const canRetry = attempt < MAX_CREATE_ATTEMPTS;
    let reply: Reply;
    state.createMayHaveWorked = true;
    try {
      reply = await request(run, "POST", `${run.baseUrl}${path}`, { json: body, headers });
    } catch (e) {
      if (canRetry && idempotencyKey && e instanceof BackendError && e.code === "network") { unanswered = true; await sleep(run, run.pollMs); continue; }
      throw e;
    }
    if (isOk(reply)) {
      const json = jsonOf(reply);
      if (typeof json !== "object" || json === null || Array.isArray(json)) throw upstream("Sign-Speak sent a job that could not be read.");
      return json as Json;
    }
    state.createMayHaveWorked = false; // an answer that is not success: no job was made
    const code = parseErrorCode(jsonOf(reply));
    const wait = retryAfterMs(reply);
    const limited = reply.status === 429 && code === "rate_limited";
    const overloaded = reply.status === 503 && wait !== null && idempotencyKey !== undefined;
    if (canRetry && (limited || overloaded)) { await sleep(run, wait ?? DEFAULT_RETRY_WAIT_MS); continue; }
    const refused = errorFor(reply.status, code);
    // A 4xx refused the request and made no job, unless an earlier attempt that got no answer made one, or the
    // key was reused (a job already exists under it). A 5xx says nothing either way.
    refused.unbilled = reply.status < 500 && !unanswered && code !== "idempotency_key_reused";
    throw refused;
  }
}

/** Polls until the job is final. Trouble that is not the job's own (network, 5xx, 429) never loses a paid-for job. */
async function pollJob(run: Run, path: string, first: Json, state: JobState): Promise<Json> {
  let current: Json = first;
  let wait = run.pollMs;
  for (;;) {
    const job = parseJob(current);
    if (job.id !== state.id) throw upstream("Sign-Speak answered with a different job.");
    if (job.status === "completed") { state.final = true; return current; }
    if (job.status === "failed" || job.status === "canceled") { state.final = true; throw failureOf(job); }
    for (;;) {
      await sleep(run, wait);
      wait = run.pollMs;
      let reply: Reply;
      try {
        reply = await request(run, "GET", `${run.baseUrl}${path}/${encodeURIComponent(job.id)}`);
      } catch (e) {
        if (e instanceof BackendError && e.code === "network") continue;
        throw e;
      }
      if (reply.status === 429 || reply.status >= 500) { wait = retryAfterMs(reply) ?? run.pollMs; continue; }
      if (!isOk(reply)) throw errorFor(reply.status, parseErrorCode(jsonOf(reply)));
      const json = jsonOf(reply);
      if (json === undefined) continue;
      current = json as Json;
      break;
    }
  }
}

type Rescue = { done: Json } | { failure: BackendError } | null;

/**
 * Cancel a job that is being abandoned, so it is not billed in full. A job that finished first answers
 * 409 not_cancelable: then its result is read once, because it is already paid for.
 */
async function rescue(run: Run, path: string, id: string): Promise<Rescue> {
  const url = `${run.baseUrl}${path}/${encodeURIComponent(id)}`;
  const canceled = await request(run, "POST", `${url}/cancel`);
  if (canceled.status !== 409 || parseErrorCode(jsonOf(canceled)) !== "not_cancelable") return null;
  const reply = await request(run, "GET", url);
  if (!isOk(reply)) return null;
  const json = jsonOf(reply);
  const job = parseJob(json);
  if (job.id !== id) return null;
  if (job.status === "completed") return { done: json as Json };
  if (job.status === "failed" || job.status === "canceled") return { failure: failureOf(job) };
  return null;
}

type Finished<T> = { result: T } | { failure: unknown } | null;

/**
 * Runs a job to its end, then `finish` on its completed result, and never loses or strands a paid job.
 * `finish` runs on the call's own clock; for a job rescued after the timeout it runs inside the same grace
 * period as the rescue, so a paid result (an avatar to download) is not thrown away for want of time.
 * - A job abandoned while not final (timeout, an error while polling) is canceled once; if it turns out to have
 *   finished, its result is finished and returned instead of the error.
 * - A create whose answer never came (timeout) may still have made a job. With an idempotency key, the same POST
 *   is sent again: the server returns the job it already made and bills nothing new, or, if the first never
 *   arrived, makes it now; either way that job is then canceled unless it is already done.
 *   WITHOUT a key nothing can be done about such a job, so every caller that sends a take must pass a key.
 */
async function runJob<T>(
  run: Run, path: string, body: unknown, idempotencyKey: string | undefined,
  finish: (run: Run, job: Json) => Promise<T>,
): Promise<T> {
  const state: JobState = { id: null, final: false, createMayHaveWorked: false };
  try {
    const first = await createJob(run, path, body, idempotencyKey, state);
    state.id = parseJob(first).id;
    return await finish(run, await pollJob(run, path, first, state));
  } catch (e) {
    if (!(e instanceof BackendError) || state.final) throw e;
    const saved = await inGrace(run, async (g): Promise<Finished<T>> => {
      let id = state.id;
      let rescued: Rescue = null;
      if (id === null && e.code === "timeout" && idempotencyKey && state.createMayHaveWorked) {
        const again = await request(g, "POST", `${g.baseUrl}${path}`, { json: body, headers: { "Idempotency-Key": idempotencyKey } });
        if (!isOk(again)) return null;
        const job = parseJob(jsonOf(again));
        if (job.status === "completed") rescued = { done: jsonOf(again) as Json };
        id = job.id;
      }
      if (rescued === null && id !== null) rescued = await rescue(g, path, id);
      if (rescued === null) return null;
      if ("failure" in rescued) return { failure: rescued.failure };
      try { return { result: await finish(g, rescued.done) }; } catch (err) { return { failure: err }; }
    });
    if (saved && "result" in saved) return saved.result;
    if (saved && "failure" in saved) throw saved.failure;
    throw e;
  }
}

interface KeyedInput {
  /**
   * Pass one for every take or text sent. A take is billed once: after a `timeout` or `network` error the caller
   * may call again with the same key, which returns the existing job at no new charge. Without a key a call whose
   * outcome is unknown cannot be repeated or rescued safely.
   */
  idempotencyKey?: string;
}

export function recognizeSign(
  cfg: SignSpeakConfig,
  input: KeyedInput & { video: Uint8Array; mimeType: string; tier: Tier; hint?: string },
): Promise<Recognized> {
  return withClock(cfg, input.idempotencyKey, async (run) => {
    const body = build(() => ({ model: input.tier, input: { data: toBase64(input.video), mime_type: input.mimeType }, ...(input.hint ? { hint: input.hint } : {}) }));
    return runJob(run, "/sign/translations", body, input.idempotencyKey, async (_run, job) => parseTranslation(job));
  });
}

/** An MP4 starts with a box whose type, at bytes 4 to 7, is "ftyp". The header is not trusted: the bytes decide. */
function isMp4(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
}

/** An https address, or an `upstream` error. */
function httpsUrl(address: string | null): URL {
  const url = address !== null && URL.canParse(address) ? new URL(address) : null;
  if (url === null || url.protocol !== "https:") throw upstream("Sign-Speak sent a video address that cannot be used.");
  return url;
}

export function produceSign(
  cfg: SignSpeakConfig,
  input: KeyedInput & { english: string; model?: string; avatar?: string },
): Promise<{ video: Uint8Array; mimeType: "video/mp4"; inputSeconds: number }> {
  return withClock(cfg, input.idempotencyKey, async (run) => {
    const body = build(() => ({ model: input.model ?? DEFAULT_AVATAR_MODEL, input: { text: input.english }, ...(input.avatar ? { avatar: input.avatar } : {}) }));
    return runJob(run, "/sign/generations", body, input.idempotencyKey, async (r, job) => {
      const { outputUrl, inputSeconds } = parseGeneration(job);
      // A presigned address on another host: https only, and the key is never sent to it.
      const fetchVideo = (address: string | null) => request(r, "GET", httpsUrl(address).href, { download: true });
      let download = await fetchVideo(outputUrl);
      if (download.status === 403 || download.status === 404) {
        // The address may have expired: ask for a fresh one, once.
        const fresh = await request(r, "GET", `${r.baseUrl}/sign/generations/${encodeURIComponent(parseJob(job).id)}`);
        if (!isOk(fresh)) throw errorFor(fresh.status, parseErrorCode(jsonOf(fresh)));
        download = await fetchVideo(parseGeneration(jsonOf(fresh)).outputUrl);
      }
      if (download.status !== 200) throw upstream(`The signed video could not be downloaded (${download.status}).`);
      if (!isMp4(download.body)) throw upstream("Sign-Speak sent something that is not a video.");
      return { video: download.body, mimeType: "video/mp4" as const, inputSeconds };
    });
  });
}

/** The account's usage since a Unix time. With `byKey`, its rows are grouped by API key and `byKey` holds each key's credits. */
export function getUsage(cfg: SignSpeakConfig, sinceUnixSeconds: number, opts: { byKey?: boolean } = {}): Promise<Usage> {
  return withClock(cfg, undefined, async (run) => {
    const grouped = opts.byKey ? "&group_by=api_key" : "";
    const reply = await request(run, "GET", `${run.baseUrl}/usage?start_time=${Math.floor(sinceUnixSeconds)}${grouped}`);
    if (!isOk(reply)) throw errorFor(reply.status, parseErrorCode(jsonOf(reply)));
    return parseUsage(jsonOf(reply));
  });
}

/** What a check of a person's own key found: taken, refused by Sign-Speak, or no answer to tell. Never the key. */
export type SignSpeakKeyCheck = "accepted" | "refused" | "unreachable";

/**
 * Checks a person's own key before it is kept, with the free `GET /usage` (no credit is spent). A key Sign-Speak does
 * not take, or one that is not a key at all, is "refused"; no answer, or one that says nothing of the key, is
 * "unreachable". Ten seconds at most.
 */
export async function checkSignSpeakKey(cfg: SignSpeakConfig): Promise<SignSpeakKeyCheck> {
  try {
    await getUsage({ ...cfg, timeoutMs: cfg.timeoutMs ?? 10_000 }, Math.floor(Date.now() / 1000) - 60);
    return "accepted";
  } catch (e) {
    return e instanceof BackendError && e.code === "bad_key" ? "refused" : "unreachable";
  }
}

// Real-time sessions (Sign-Speak's guides/realtime). With an invitation the browser never holds a key or a client
// secret: our server mints the secret, passes on the browser's offer and candidates with it, and hangs the call up with
// the secret key. On a person's own key, whoever holds that key does the same: the desktop app's main process, or the
// browser version's page.

/** Sign-Speak's call ids, as in its docs ("call_abc123"). Anything else is never put into an address. */
const CALL_ID = /^[A-Za-z0-9_-]{1,128}$/;

function callUrl(run: Run, callId: string): string {
  if (!CALL_ID.test(callId)) throw upstream("The call id is not one Sign-Speak gives.");
  return `${run.baseUrl}/realtime/calls/${callId}`;
}

/** Mints a client secret for one session: sign recognition only, at `tier`, with an interim model only when one is given. */
export function mintClientSecret(
  cfg: SignSpeakConfig,
  input: { tier: Tier; interimTier: Tier | null; expiresAfterSeconds: number },
): Promise<{ value: string; iceServers: IceServer[] }> {
  return withClock(cfg, undefined, async (run) => {
    const slr = { model: input.tier, ...(input.interimTier ? { interim: { model: input.interimTier } } : {}) };
    const body = { expires_after_seconds: input.expiresAfterSeconds, session: { modalities: ["slr"], slr } };
    const reply = await request(run, "POST", `${run.baseUrl}/realtime/client_secrets`, { json: body });
    if (!isOk(reply)) throw errorFor(reply.status, parseErrorCode(jsonOf(reply)));
    return parseClientSecret(jsonOf(reply));
  });
}

/**
 * Whether an SDP text can be handed to a browser: an SDP of printable ASCII lines, small, holding neither `secret`
 * nor anything shaped like a Sign-Speak key.
 */
function usableSdp(text: string, secret: string): boolean {
  return /^v=0\r?\n/.test(text) && /^[\x20-\x7e\r\n]*$/.test(text) && !text.includes(secret) && !/s8k_[a-z]+_/i.test(text);
}

/**
 * Opens a call: posts the browser's offer with the client secret (`cfg.apiKey`). A refusal throws and made no call.
 * Once Sign-Speak has answered with the call's address, the id is always given, so the call can be hung up; `answer`
 * is null when the answer cannot be handed to a browser. The address must be Sign-Speak's own call address under
 * `baseUrl`, or the call is refused as `upstream`.
 */
export function openRealtimeCall(cfg: SignSpeakConfig, offer: string): Promise<{ callId: string; answer: string | null }> {
  return withClock(cfg, undefined, async (run) => {
    const created = await respond(run, "POST", `${run.baseUrl}/realtime/calls`, { text: { body: offer, type: "application/sdp" } });
    if (created.status !== 201) {
      const reply = { status: created.status, headers: created.headers, body: await readBody(run, created, MAX_JSON_BYTES) };
      throw errorFor(reply.status, parseErrorCode(jsonOf(reply)));
    }
    const base = new URL(run.baseUrl);
    const location = created.headers.get("location") ?? "";
    const path = location.startsWith(base.origin) ? location.slice(base.origin.length) : location;
    const prefix = `${base.pathname.replace(/\/+$/, "")}/realtime/calls/`;
    const callId = path.startsWith(prefix) ? path.slice(prefix.length) : "";
    if (!CALL_ID.test(callId)) {
      created.body?.cancel().catch(() => {});
      throw upstream("Sign-Speak opened a call with no address that can be used.");
    }
    try {
      const answer = new TextDecoder("utf-8", { fatal: true }).decode(await readBody(run, created, MAX_SDP_BYTES));
      return { callId, answer: usableSdp(answer, run.key) ? answer : null };
    } catch {
      return { callId, answer: null };
    }
  });
}

/** Passes on the browser's later candidates, an SDP fragment, with the client secret. "ended" when the call is over. */
export function trickleCandidates(cfg: SignSpeakConfig, callId: string, fragment: string): Promise<"ok" | "ended"> {
  return withClock(cfg, undefined, async (run) => {
    const reply = await request(run, "PATCH", callUrl(run, callId), { text: { body: fragment, type: "application/trickle-ice-sdpfrag" } });
    if (isOk(reply)) return "ok";
    // An ended call answers the client secret 401 and the secret key 404.
    if (reply.status === 401 || reply.status === 404) return "ended";
    throw errorFor(reply.status, parseErrorCode(jsonOf(reply)));
  });
}

/** The longest correction sent: as long as Sign-Speak's comment may be, and far past a 30-second take's English. */
export const FEEDBACK_MAX = 2000;

/**
 * Rates one recognized segment, with what it should have said (`POST /feedback`). A segment answers only to the key
 * that created it. Resolves once recorded; a refusal throws, with nothing of the key in it. Nothing is retried here.
 */
export function sendFeedback(cfg: SignSpeakConfig, input: { segmentId: string; rating: "good" | "bad"; correction: string }): Promise<void> {
  return withClock(cfg, undefined, async (run) => {
    if (!CALL_ID.test(input.segmentId)) throw upstream("The segment id is not one Sign-Speak gives.");
    if (input.correction.length > FEEDBACK_MAX) throw upstream("The correction is too long.");
    const body = { segment_id: input.segmentId, rating: input.rating, correction: input.correction };
    const reply = await request(run, "POST", `${run.baseUrl}/feedback`, { json: body });
    if (!isOk(reply)) throw errorFor(reply.status, parseErrorCode(jsonOf(reply)));
  });
}

/** Hangs up a call with the secret key that minted its client secret. Resolves once it has ended, or was already gone (404). */
export function hangUpCall(cfg: SignSpeakConfig, callId: string): Promise<void> {
  return withClock(cfg, undefined, async (run) => {
    const reply = await request(run, "DELETE", callUrl(run, callId), { keepalive: cfg.keepalive });
    if (isOk(reply) || reply.status === 404) return;
    throw errorFor(reply.status, parseErrorCode(jsonOf(reply)));
  });
}
