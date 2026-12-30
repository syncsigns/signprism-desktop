// The backend that talks to the app's own server: the browser version (by its cookie) and the desktop app with an
// invitation (by its token). The server holds every key; this sends takes and English, and nothing else.
import { BackendError } from "../errors";
import type { ErrorCode } from "../errors";
import { strings } from "../copy/strings";
import { asksModel, MAX_CHOICES, REPLACEMENT_MAX } from "../shape/prepare";
import type { Allowance, Backend, InLanguage, LiveCallAnswer, LiveGrant, Prepared, Shaped, SpokenOutcome, Translation, VoicemailRefusal, VoicemailSent, VoicemailStatus } from "../types";
import { isVoicemailReason } from "../voicemail/videophone";
import { type Put, sendTakes } from "./uploads";

/**
 * How long the app waits for a spoken version: past the server's route time (60 s) and past the 65 s after which the
 * server frees a making that ran out, so an ask after this one finds nothing in its way.
 */
export const SPOKEN_ASK_MS = 75_000;

/**
 * How long the app waits for Send on a voicemail: past the server's route time (60 s). Past it, it is not known whether
 * it went, and it is never sent again by itself.
 */
export const VOICEMAIL_ASK_MS = 70_000;

/**
 * How long the app waits for our server's question and subject: past the 3 seconds the server gives the model, and
 * its counting. Past it the send goes ahead with neither.
 */
export const PREPARE_ASK_MS = 6000;

export interface HostedBackendOptions {
  /** The server's address, or "" for the page's own. */
  baseUrl: string;
  /** The invitation's token, sent as a Bearer header. Without it the browser's cookie carries the invitation. */
  token?: string;
  fetch?: typeof fetch;
  /** The invitation's seconds left, after each take the server answers, and after each that fails. */
  onRemaining?(seconds: number): void;
  /** How a video message's take is sent to its upload address; XMLHttpRequest by default, for its progress. */
  put?: Put;
}

const CODES = new Set<ErrorCode>([
  "invitation_needed", "invitations_gone", "allowance_spent", "account_cap", "avatar_spent",
  "take_too_long", "take_too_large", "unreadable", "bad_key", "timeout", "network", "upstream", "messages_spent",
  "browser_closed", "spoken_too_long", "spoken_spent",
]);

/**
 * Why a request failed, as one code. The server answers every error as `{ error: code }`; anything else came from in
 * between: a 504 page from the host is the request running out of time, and the rest is `upstream`. The server's
 * own words are never kept, so nothing from the network can reach the screen.
 */
async function failure(response: Response): Promise<BackendError> {
  const body: unknown = await response.json().catch(() => null);
  const code = (body as { error?: unknown } | null)?.error;
  if (typeof code === "string" && CODES.has(code as ErrorCode)) return new BackendError(code as ErrorCode, `HTTP ${response.status}`);
  // The host's own refusals: a body too big for it (Vercel stops at 4.5 MB) would be refused again; a 504 ran out of time.
  if (response.status === 413) return new BackendError("take_too_large", `HTTP ${response.status}`);
  return new BackendError(response.status === 504 ? "timeout" : "upstream", `HTTP ${response.status}`);
}

// The answers' shapes, checked before anything uses them: an answer that is not what was asked for is `upstream`.
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isPhrase = (v: unknown) => isObject(v) && typeof v.id === "string" && typeof v.text === "string" && isNumber(v.startMs) && isNumber(v.endMs);
const isSpan = (v: unknown) => isObject(v) && isNumber(v.start) && isNumber(v.end);

function isTranslation(v: unknown): v is Translation & { remainingSeconds?: number } {
  return (
    isObject(v) && typeof v.takeId === "string" && typeof v.raw === "string" && Array.isArray(v.phrases) && v.phrases.every(isPhrase) &&
    (v.confidence === null || isNumber(v.confidence)) && (v.remainingSeconds === undefined || isNumber(v.remainingSeconds)) &&
    (v.practice === undefined || typeof v.practice === "boolean")
  );
}

const isSwap = (v: unknown) => isObject(v) && isSpan(v.span) && typeof v.was === "string" && typeof v.meaning === "string";
/** My signs' changes: none from a server older than them; when there, each whole. */
const isSwaps = (v: unknown) => v === undefined || (Array.isArray(v) && v.every(isSwap));

function isShaped(v: unknown): v is Shaped {
  return (
    isObject(v) && typeof v.english === "string" && Array.isArray(v.doubtful) && v.doubtful.every(isSpan) &&
    typeof v.markersLost === "boolean" && typeof v.keptAsTranslated === "boolean" && isSwaps(v.swaps) && isSwaps(v.offers)
  );
}

const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const isInLanguage = (v: unknown): v is InLanguage =>
  isObject(v) && typeof v.text === "string" && (v.back === null || typeof v.back === "string") && isTexts(v.missing);
/** Another language's answer: the result, or null when it failed (no model, a cap, or the model). */
const isMade = (v: unknown): v is { result: InLanguage | null } => isObject(v) && (v.result === null || isInLanguage(v.result));
const isBack = (v: unknown): v is { back: string | null } => isObject(v) && (v.back === null || typeof v.back === "string");

function isAllowance(v: unknown): v is Allowance {
  return (
    isObject(v) && (v.remainingSeconds === null || isNumber(v.remainingSeconds)) && typeof v.avatarAvailable === "boolean" &&
    typeof v.videoMessages === "boolean" && (v.practice === undefined || typeof v.practice === "boolean") &&
    (v.spokenVoices === undefined || isTexts(v.spokenVoices)) && (v.voicemail === undefined || typeof v.voicemail === "boolean") &&
    (v.spokenLongest === undefined || (isNumber(v.spokenLongest) && Number.isInteger(v.spokenLongest) && v.spokenLongest >= 0))
  );
}

const VOICEMAIL_STATES = new Set(["sending", "delivered", "failed"]);
/** How a voicemail went, as our server says; a reason this app does not know reads as none. */
function voicemailStatusOf(v: unknown): VoicemailStatus | null {
  if (!isObject(v) || typeof v.status !== "string" || !VOICEMAIL_STATES.has(v.status)) return null;
  const status = v.status as VoicemailStatus["status"];
  return { status, reason: status === "failed" && isVoicemailReason(v.reason) ? v.reason : null };
}

/** Our server's refusals of a voicemail, as the card says them; any other code was refused before anything was sent. */
const VOICEMAIL_REFUSALS: Record<string, VoicemailRefusal> = {
  bad_phone: "bad_phone",
  bad_videophone: "bad_videophone",
  same_number: "same_number",
  already: "already",
  voicemail_spent: "spent",
  no_spoken: "not_ready",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isIceServer = (v: unknown) =>
  isObject(v) && Array.isArray(v.urls) && v.urls.length > 0 && v.urls.every((u) => typeof u === "string") &&
  (v.username === undefined || typeof v.username === "string") && (v.credential === undefined || typeof v.credential === "string");

function isLiveAnswer(v: unknown): v is { live: { liveId: string; iceServers: RTCIceServer[] } | null } {
  if (!isObject(v)) return false;
  if (v.live === null) return true;
  return isObject(v.live) && typeof v.live.liveId === "string" && UUID.test(v.live.liveId) && Array.isArray(v.live.iceServers) && v.live.iceServers.every(isIceServer);
}

/** `reservedSeconds`, on "started": the seconds our server reserved for the take, the most it may run. */
function isMarked(v: unknown): v is { ok: boolean; remainingSeconds?: number; reservedSeconds?: number } {
  return (
    isObject(v) && typeof v.ok === "boolean" && (v.remainingSeconds === undefined || isNumber(v.remainingSeconds)) &&
    (v.reservedSeconds === undefined || (isNumber(v.reservedSeconds) && v.reservedSeconds > 0))
  );
}

const isLink = (v: unknown): v is string => typeof v === "string" && /^https?:\/\/[^\s]+$/.test(v);

function isMessageMade(takes: number) {
  return (v: unknown): v is { id: string; url: string; uploads: string[] } =>
    isObject(v) && typeof v.id === "string" && UUID.test(v.id) && isLink(v.url) && Array.isArray(v.uploads) &&
    v.uploads.length === takes && v.uploads.every(isLink);
}

/** A spoken version's answer: its file's address. */
const isSpoken = (v: unknown) => isObject(v) && isLink(v.audioUrl);

/** A prepare answer: a subject or none, and a question or none, each whole. The server has checked it; so does this. */
function isPrepared(v: unknown): v is Prepared {
  if (!isObject(v) || !(v.subject === null || typeof v.subject === "string")) return false;
  const q = v.question;
  if (q === null) return true;
  return (
    // Text, as a question has; the app shows its own words whatever they are (prepare). One choice is enough, three the most.
    isObject(q) && typeof q.text === "string" && isSpan(q.span) && Array.isArray(q.choices) && q.choices.length >= 1 && q.choices.length <= MAX_CHOICES &&
    // What the signer taps is exactly what goes in: the button is the replacement, short, in one line, with no link.
    q.choices.every((c) => isObject(c) && typeof c.replacement === "string" && c.label === c.replacement && c.replacement.length >= 1 && c.replacement.length <= REPLACEMENT_MAX && !/[\r\n\t]|:\/\/|www\.|@/i.test(c.replacement))
  );
}

const isDeleted = (v: unknown): v is { videoRemoved: boolean } => isObject(v) && typeof v.videoRemoved === "boolean";

/** A take's length as the server takes it: whole milliseconds, at least 1 and at most 30 seconds. */
const takeMs = (ms: number) => Math.min(30_000, Math.max(1, Math.round(ms)));

/**
 * Each request is made once. A failed one is never sent again from here: after a dropped connection or a 504 the
 * session shows what happened and the person decides. The English is not waited for after that.
 */
/** Any JSON answer: what matters is that the server took the request. */
function isAnswer(value: unknown): value is unknown {
  return value !== undefined;
}

export function createHostedBackend(opts: HostedBackendOptions): Backend {
  const doFetch = opts.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const base = opts.baseUrl.replace(/\/$/, "");

  async function call<T>(path: string, isShape: (v: unknown) => v is T, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (opts.token) headers.set("Authorization", `Bearer ${opts.token}`);
    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, { ...init, headers, credentials: opts.token ? "omit" : "same-origin" });
    } catch {
      throw new BackendError("network", "The request could not be sent or was cut off.");
    }
    if (!response.ok) throw await failure(response);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      // The answer started and did not finish: the connection dropped.
      throw new BackendError("network", "The answer was cut off.");
    }
    if (!isShape(body)) throw new BackendError("upstream", `HTTP ${response.status}: not the answer asked for`);
    return body;
  }

  /**
   * Asks our server for a message's spoken version in this voice (it reads the English it already holds; none is sent).
   * Never throws: a refusal under the limits is "spent", one too long "too_long", anything else "failed", and the
   * message stays as it is. Gives up after SPOKEN_ASK_MS, past the server's own time, so a new ask can start at once.
   */
  async function addSpoken(id: string, voiceId: string): Promise<SpokenOutcome> {
    const headers = new Headers({ "Content-Type": "application/json" });
    if (opts.token) headers.set("Authorization", `Bearer ${opts.token}`);
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), SPOKEN_ASK_MS);
    try {
      const response = await doFetch(`${base}/api/messages/${encodeURIComponent(id)}/spoken`, {
        method: "POST",
        headers,
        body: JSON.stringify({ voiceId }),
        credentials: opts.token ? "omit" : "same-origin",
        signal: stop.signal,
      });
      const body: unknown = await response.json().catch(() => null);
      if (response.ok) return isSpoken(body) ? "added" : "failed";
      const error = isObject(body) ? body.error : null;
      return error === "spoken_spent" ? "spent" : error === "spoken_too_long" ? "too_long" : "failed";
    } catch {
      return "failed";
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Leaves a message's spoken version as a voicemail: only the two numbers go (the server reads the audio it holds).
   * Sent once, never again from here. Never throws: a refusal is its reason; an answer that did not come, or cannot be
   * read, or a failure the server did not say came before the send, is "unknown", for it may have gone.
   */
  async function leaveVoicemail(id: string, input: { phone: string; videophone: string | null }): Promise<VoicemailSent> {
    const headers = new Headers({ "Content-Type": "application/json" });
    if (opts.token) headers.set("Authorization", `Bearer ${opts.token}`);
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), VOICEMAIL_ASK_MS);
    try {
      const response = await doFetch(`${base}/api/messages/${encodeURIComponent(id)}/voicemail`, {
        method: "POST",
        headers,
        body: JSON.stringify({ phone: input.phone, videophone: input.videophone }),
        credentials: opts.token ? "omit" : "same-origin",
        signal: stop.signal,
      });
      const body: unknown = await response.json().catch(() => null);
      if (response.ok) {
        const status = voicemailStatusOf(body);
        const ok = isObject(body) && typeof body.id === "string" && UUID.test(body.id) && ["videophone", "account", "refused"].includes(body.callerId as string);
        return status && ok ? { ok: true, id: body.id as string, callerId: body.callerId as "videophone" | "account" | "refused", ...status } : { ok: false, why: "unknown" };
      }
      const error = isObject(body) && typeof body.error === "string" ? body.error : null;
      if (error && Object.hasOwn(VOICEMAIL_REFUSALS, error)) return { ok: false, why: VOICEMAIL_REFUSALS[error]! };
      // Our server's own refusals before anything was sent; anything else (a 502 "upstream", a 504 from the host, an
      // answer that is not ours) may have come after the send.
      const before = ["voicemail_failed", "voicemail_off", "not_allowed", "not_found", "too_many_tries", "invitation_needed", "browser_closed", "unreadable"];
      return { ok: false, why: error && before.includes(error) ? "failed" : "unknown" };
    } catch {
      return { ok: false, why: "unknown" };
    } finally {
      clearTimeout(timer);
    }
  }

  /** How a voicemail went; null when it could not be asked or the answer cannot be read. Never throws. */
  async function askVoicemail(id: string, voicemailId: string): Promise<VoicemailStatus | null> {
    const path = `/api/messages/${encodeURIComponent(id)}/voicemail?voicemail=${encodeURIComponent(voicemailId)}`;
    return call(path, (v): v is unknown => voicemailStatusOf(v) !== null).then(voicemailStatusOf, () => null);
  }

  /** The seconds left, told to onRemaining; a failure here changes nothing. */
  async function askRemaining(): Promise<void> {
    if (!opts.onRemaining) return;
    const left = await call("/api/me", isAllowance).catch(() => null);
    if (typeof left?.remainingSeconds === "number") opts.onRemaining(left.remainingSeconds);
  }

  return {
    allowance: () => call("/api/me", isAllowance),

    async translate(take, { hint }) {
      const form = new FormData();
      // The recorder's own type, codecs included; the server checks it against the bytes.
      form.append("video", take.blob.type ? take.blob : new Blob([take.blob], { type: take.mimeType }), "take");
      form.append("takeId", take.id);
      form.append("durationMs", String(Math.round(take.durationMs)));
      form.append("hint", hint);
      try {
        const { remainingSeconds, ...translation } = await call("/api/takes/translate", isTranslation, { method: "POST", body: form });
        if (typeof remainingSeconds === "number") opts.onRemaining?.(remainingSeconds);
        return translation;
      } catch (e) {
        // After any failure, ask what is really left: a take longer than the seconds left is refused as spent, and a
        // take that failed on the way may still have been charged.
        await askRemaining();
        throw e;
      }
    },

    // The signs go only when there are some: a server from before My signs refuses a field it does not know.
    shape: ({ signs, ...input }) =>
      call("/api/shape", isShaped, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(signs?.length ? { ...input, signs } : input) }),

    // Another language: the body is only what the route takes, so nothing else of the settings goes with it.
    async translateTo({ english, language, names, withBack }) {
      const body = JSON.stringify({ english, language, names, withBack });
      return (await call("/api/language", isMade, { method: "POST", headers: { "Content-Type": "application/json" }, body })).result;
    },
    async translateBack({ text, language }) {
      const body = JSON.stringify({ text, language });
      return (await call("/api/language", isBack, { method: "POST", headers: { "Content-Type": "application/json" }, body })).back;
    },

    // A correction, to our server, which passes it on to Sign-Speak with its own key (or does nothing in practice).
    async feedback(correction) {
      await call("/api/feedback", isAnswer, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(correction) });
    },

    // Our server asks the model, under the invitation's caps. Never throws: whatever goes wrong (no answer in time, a
    // refusal, an answer that is not what was asked for) gives no question and no subject, and the send goes ahead.
    async prepare({ english, doubtful, drafts, destination, asked }): Promise<Prepared> {
      const none: Prepared = { question: null, subject: null };
      // Nothing the server would ask the model: not sent (Type and Copy, English past the limit, and a post or a video
      // message with no part to ask about or no draft that reads differently).
      if (!asksModel({ english, doubtful, drafts, destination, asked })) return none;
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), PREPARE_ASK_MS);
      try {
        const body = JSON.stringify({ english, doubtful, drafts: drafts.slice(-2), destination, ...(asked ? { asked: true } : {}) });
        const prepared = await call("/api/prepare", isPrepared, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: stop.signal });
        // A span outside the English cannot be asked about.
        const question = prepared.question;
        if (!question) return prepared;
        const { span } = question;
        if (!(Number.isInteger(span.start) && Number.isInteger(span.end) && span.start >= 0 && span.end > span.start && span.end <= english.length)) return { ...prepared, question: null };
        // The question is the app's own words, whatever the server's are: a server worded otherwise still gives its choices.
        return { ...prepared, question: { ...question, text: strings.check.question.which } };
      } catch {
        return none;
      } finally {
        clearTimeout(timer);
      }
    },
    // Signed clips are not on the server.
    async signEnglish() {
      throw new BackendError("upstream", "Signed clips are not available yet.");
    },
    async summarize(text) {
      return text;
    },

    // The message is made on our server, which answers with its link and one upload address per take. The link is
    // given at once; the takes then go from this device straight to the video host, in order (sendTakes). With a
    // voice, its spoken version is asked for alongside, once the message exists: what became of it comes later, and
    // never takes the message with it.
    //
    // Message mix: with the video left out, no take is sent and nothing goes to the video host; the spoken version is
    // then the message, so a voice is needed. A part is named in the body only when left out: with neither, the body is
    // exactly what it was before.
    async createVideoMessage({ takes, english, voiceId, leftOut = {} }) {
      const video = leftOut.video !== false;
      if (!video && (takes.length > 0 || !voiceId)) throw new BackendError("unreadable", "A message without video needs its spoken version, and no takes.");
      if (video && (takes.length === 0 || takes.some(({ take }) => take.blob.size === 0))) throw new BackendError("unreadable", "A take has no clip.");
      const body = { english, takes: takes.map(({ take, phrases }) => ({ phrases, durationMs: takeMs(take.durationMs) })), voiceId, ...(leftOut.text === false ? { text: false } : {}) };
      const made = await call("/api/messages", isMessageMade(takes.length), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const uploads = video ? sendTakes(made.uploads.map((url, i) => ({ url, blob: takes[i]!.take.blob })), { put: opts.put }) : undefined;
      return { id: made.id, url: made.url, audioUrl: null, ...(uploads ? { uploads } : {}), ...(voiceId ? { spoken: addSpoken(made.id, voiceId) } : {}) };
    },
    addSpokenVersion: (id, voiceId) => addSpoken(id, voiceId),
    leaveVoicemail,
    voicemailStatus: askVoicemail,
    async deleteVideoMessage(id) {
      const { videoRemoved } = await call(`/api/messages/${encodeURIComponent(id)}`, isDeleted, { method: "DELETE" });
      return { videoRemoved };
    },

    // Only a missing invitation and a spent allowance are errors; anything else means record as usual.
    async openLive({ takeId }): Promise<LiveGrant | null> {
      try {
        const { live } = await call("/api/live", isLiveAnswer, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ takeId }) });
        // The address is made here from the id, never taken from the answer.
        return live && { liveId: live.liveId, iceServers: live.iceServers, callsUrl: `${base}/api/live/${live.liveId}/call` };
      } catch (e) {
        if (e instanceof BackendError && (e.code === "invitation_needed" || e.code === "allowance_spent")) throw e;
        return null;
      }
    },

    // The one way to a live call's address: the engine never holds the invitation's token.
    async liveCall(grant, request): Promise<LiveCallAnswer> {
      const headers = new Headers({ "Content-Type": "application/json" });
      if (opts.token) headers.set("Authorization", `Bearer ${opts.token}`);
      let response: Response;
      try {
        response = await doFetch(grant.callsUrl, {
          method: "POST",
          headers,
          body: JSON.stringify(request),
          credentials: opts.token ? "omit" : "same-origin",
          // A hang-up outlives the page: it is sent as the page unloads too.
          keepalive: "hangUp" in request,
        });
      } catch {
        return { ok: false, why: "failed" };
      }
      if (response.status === 400) return { ok: false, why: "refused" };
      if (response.status === 404) return { ok: false, why: "gone" };
      if (!response.ok) return { ok: false, why: "failed" };
      if (!("offer" in request)) return { ok: true };
      const body: unknown = await response.json().catch(() => null);
      const answer = isObject(body) ? body.answer : undefined;
      return typeof answer === "string" ? { ok: true, answer } : { ok: false, why: "failed" };
    },

    // The time left is told once a take is finished, as after a translate. At "started" the server has just reserved
    // the take's seconds: told then, the page would show them gone. What "started" reserved is passed on instead, and
    // the take is capped there (an older server sends no number, and the take keeps its cap).
    async markLive(input) {
      const finished = input.at === "finished";
      try {
        const marked = await call("/api/live/settle", isMarked, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
        if (finished && typeof marked.remainingSeconds === "number") opts.onRemaining?.(marked.remainingSeconds);
        if (!finished && marked.ok && marked.reservedSeconds !== undefined) return { ok: true, reservedSeconds: marked.reservedSeconds };
        return { ok: marked.ok };
      } catch {
        if (finished) await askRemaining();
        return { ok: false };
      }
    },
  };
}

/** Why a claim code did not give a token, each in its own words on screen. */
export type ClaimRefusal = "wrong" | "used" | "too_many_tries" | "network" | "upstream";

/** A token as our server makes them: 32 random bytes, base64url. Anything else is never kept. */
const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

/**
 * Swaps a claim code (ABCD-EFGH, from the "Use the desktop app" page or a link) for the invitation's own token, for the
 * desktop app. No cookie goes with it. The token is the caller's to keep safe; it is never logged.
 */
export async function claimInvitation(
  o: { baseUrl: string; fetch?: typeof fetch },
  code: string,
): Promise<{ ok: true; token: string } | { ok: false; why: ClaimRefusal }> {
  const doFetch = o.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  let response: Response;
  try {
    response = await doFetch(`${o.baseUrl.replace(/\/$/, "")}/api/invitations/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
      credentials: "omit",
    });
  } catch {
    return { ok: false, why: "network" };
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const token = isObject(body) ? body.token : undefined;
    return typeof token === "string" && TOKEN.test(token) ? { ok: true, token } : { ok: false, why: "upstream" };
  }
  const error = isObject(body) ? body.error : undefined;
  if (error === "invitation_needed") return { ok: false, why: "wrong" };
  if (error === "code_used") return { ok: false, why: "used" };
  if (error === "too_many_tries") return { ok: false, why: "too_many_tries" };
  return { ok: false, why: "upstream" };
}
