// The translation backend, held in the main process: the invitation's token and the person's own keys never reach the
// page. The page asks through one IPC channel; each request's arguments are checked here, a take's bytes against the
// same cap as our server's, and the answer goes back as data: a value, or an error's code (never its words).
//
// Live calls: the page's engine runs WebRTC, and only its media goes from the page. The offer, candidates and hang-up
// go out from here, to the call this process opened, found by its id: the page never gets the call's address. Main
// finishes what it started: each call still open is hung up when the page goes idle, when it is gone, at quit, and at
// the latest HOST_CALL_MS after it opened; a "finished" mark under way when the panel closes still goes out.
import { BackendError, FEEDBACK_MAX, isOtherLanguage, isVoiceId, LANGUAGE_MAX_ENGLISH, MAX_TAKE_BYTES, PREPARE_MAX_ENGLISH, SIGN_LIMITS } from "@signtype/core";
import type { Backend, Correction, Destination, ErrorCode, LeftOut, LiveCallAnswer, LiveCallRequest, LiveGrant, OtherLanguage, Phrase, Preset, SignHint, Span, SpokenOutcome, Take, VideoMessage } from "@signtype/core";

/** Sign-Speak closes a call 150 s after its client secret was minted at most; the main process does not wait longer. */
export const HOST_CALL_MS = 150_000;

export type BackendReply = { ok: true; value: unknown } | { ok: false; code: ErrorCode; unbilled: boolean };

/** What the page may ask for. Signed clips are not offered on the desktop yet; video messages only with an invitation. */
export const HOST_METHODS = ["allowance", "translate", "shape", "translateTo", "translateBack", "prepare", "summarize", "openLive", "markLive", "liveCall", "feedback", "createVideoMessage", "spoken"] as const;
export type HostMethod = (typeof HOST_METHODS)[number];

export interface BackendHost {
  /** One request from the page. Rejects (the IPC call fails) for anything malformed; a backend failure is a reply. */
  handle(method: string, args: unknown[]): Promise<BackendReply>;
  /**
   * Hangs up every call still open; resolves when the hang-ups are done, these and any already under way: true when
   * each was answered as done or gone (our server had already closed it), or there were none; false when any failed.
   */
  hangUpAll(): Promise<boolean>;
  /** Resolves when everything started has finished: requests under way and hang-ups. */
  settled(): Promise<void>;
  /** Whether a call is open or anything is under way now. */
  busy(): boolean;
  /** Whether a live call is open now: its grant may hold the invitation's seconds until it settles. */
  liveOpen(): boolean;
  /**
   * Whether a hang-up is still waiting for its answer, however it began (the page, the call's time limit, hangUpAll):
   * until it is answered our server may still hold that clip's seconds.
   */
  releasing(): boolean;
}

/** A take is 30 seconds at most: its phrases and drafts are far under `shapeText` characters, and `phrases` phrases. */
const LIMIT = { id: 200, mime: 200, hint: 2000, english: 20_000, phrases: 200, shapeText: 5000, drafts: 10, doubtful: 20, names: 500, name: 200, sdp: 64 * 1024, takeMs: 10 * 60_000 };
const totalLength = (texts: string[]) => texts.reduce((n, t) => n + t.length, 0);
const PRESETS: readonly Preset[] = ["message", "email", "prompt", "exact"];
const DESTINATIONS: readonly Destination[] = ["type", "copy", "email", "post", "video"];
/** A video message's clips, at most: our server's limit. */
const VIDEO_CLIPS = 8;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= LIMIT.id;
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isTexts = (v: unknown, count: number, max: number): v is string[] => Array.isArray(v) && v.length <= count && v.every((x) => isText(x, max));
/** My signs, as shaping takes them: within SIGN_LIMITS, and nothing but a meaning and its readings. */
const isSigns = (v: unknown): v is SignHint[] =>
  Array.isArray(v) &&
  v.length <= SIGN_LIMITS.signs &&
  v.every((s) => isObject(s) && Object.keys(s).length === 2 && isText(s.meaning, SIGN_LIMITS.meaning) && isTexts(s.readings, SIGN_LIMITS.readings, SIGN_LIMITS.reading));
/** A part of the English: whole offsets, as our server takes them. */
const isSpan = (v: unknown): v is Span =>
  isObject(v) && Object.keys(v).length === 2 && Number.isInteger(v.start) && Number.isInteger(v.end) && (v.start as number) >= 0 && (v.end as number) >= (v.start as number);
const isPhrase = (v: unknown): v is Phrase =>
  isObject(v) && isText(v.id, LIMIT.id) && isText(v.text, LIMIT.english) && isNumber(v.startMs) && isNumber(v.endMs);

class NotACall extends Error {
  constructor() {
    super("not a backend call");
  }
}
function need(ok: boolean): asserts ok {
  if (!ok) throw new NotACall();
}

/**
 * What a message link leaves out, as a page may send it (Message mix): absent, or an object with only `video: false`,
 * `text: false` or both. Anything else is refused.
 */
function leftOutFrom(v: unknown): LeftOut {
  if (v === undefined) return {};
  need(isObject(v) && Object.keys(v).length > 0 && Object.entries(v).every(([k, x]) => (k === "video" || k === "text") && x === false));
  return v as LeftOut;
}

/** A clip from the page, checked, as a take with its bytes in a Blob; one past the cap is refused as too large. */
function takeFrom(t: unknown): Take {
  need(isObject(t) && isId(t.id) && isText(t.mimeType, LIMIT.mime) && /^video\//.test(t.mimeType as string));
  const take = t as { id: string; mimeType: string; durationMs: unknown; bytes: unknown };
  need(isNumber(take.durationMs) && take.durationMs >= 0 && take.durationMs <= LIMIT.takeMs);
  need(ArrayBuffer.isView(take.bytes));
  const view = take.bytes as ArrayBufferView;
  if (view.byteLength > MAX_TAKE_BYTES) {
    const refused = new BackendError("take_too_large", "The take is larger than a take may be.");
    refused.unbilled = true;
    throw refused;
  }
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice();
  return { id: take.id, mimeType: take.mimeType, durationMs: take.durationMs as number, blob: new Blob([bytes], { type: take.mimeType }) };
}

function parseRequest(v: unknown): LiveCallRequest {
  need(isObject(v));
  const keys = Object.keys(v as object);
  need(keys.length === 1);
  const r = v as Record<string, unknown>;
  if ("offer" in r && isText(r.offer, LIMIT.sdp)) return { offer: r.offer };
  if ("candidates" in r && isText(r.candidates, LIMIT.sdp)) return { candidates: r.candidates };
  need(r.hangUp === true);
  return { hangUp: true };
}

function reply(e: unknown): BackendReply {
  if (e instanceof BackendError) return { ok: false, code: e.code, unbilled: e.unbilled === true };
  return { ok: false, code: "upstream", unbilled: false };
}

/** A segment id as Sign-Speak gives one. */
const SEGMENT_ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * `mayCorrect`: whether this correction may go now (connection.ts: own keys, corrections on, and not sent before).
 * Without it, or while it says no, a correction is taken and goes nowhere.
 */
export function createBackendHost(o: {
  backend: Backend & { closeAll?(): Promise<void> };
  callMs?: number;
  mayCorrect?: (c: Correction) => boolean;
  /**
   * Video messages are offered (with an invitation): each one made is handed here with its English, its uploads still
   * going, and the page gets its link only. Without it a video message is refused.
   */
  /** `leftOut` (Message mix): what the link leaves out, given only when it leaves something out. */
  onVideoMade?: (made: VideoMessage, english: string, leftOut?: LeftOut) => void;
}): BackendHost {
  const { backend } = o;
  const callMs = o.callMs ?? HOST_CALL_MS;
  /** Calls open now, by id: the real grant and the timer that hangs it up at the latest. */
  const open = new Map<string, { grant: LiveGrant; timer: ReturnType<typeof setTimeout> }>();
  /** Every id this process opened: a "finished" mark is let through after its call is hung up. */
  const known = new Set<string>();
  const underWay = new Set<Promise<unknown>>();
  /** Hang-ups sent and not yet answered. */
  const hangingUp = new Set<Promise<LiveCallAnswer>>();
  /** A spoken version being made, by its message's id, until the page asks how it went (once). */
  const spokenOf = new Map<string, Promise<SpokenOutcome>>();
  const track = <T>(p: Promise<T>): Promise<T> => {
    underWay.add(p);
    const done = () => underWay.delete(p);
    p.then(done, done);
    return p;
  };

  const hangUp = (liveId: string): Promise<LiveCallAnswer> => {
    const call = open.get(liveId);
    if (!call) return Promise.resolve({ ok: false, why: "gone" });
    open.delete(liveId);
    clearTimeout(call.timer);
    const p = track(backend.liveCall(call.grant, { hangUp: true }).catch((): LiveCallAnswer => ({ ok: false, why: "failed" })));
    hangingUp.add(p);
    void p.then(() => hangingUp.delete(p));
    return p;
  };

  const run = async (method: HostMethod, args: unknown[]): Promise<unknown> => {
    switch (method) {
      case "allowance":
        return backend.allowance();
      case "translate": {
        const [t, opts] = args;
        need(isObject(opts) && isText(opts.hint, LIMIT.hint));
        return backend.translate(takeFrom(t), { hint: (opts as { hint: string }).hint });
      }
      // The clips go to the video host from here (videoLinks.ts keeps them going); the page gets the link only.
      case "createVideoMessage": {
        const [i] = args;
        // `voiceId`, when given, is one of the list: the message's spoken version, made by the server from its English.
        // `leftOut` (Message mix), when given, is exactly what the link leaves out: the video (then no clips, and a
        // voice), the text, or both.
        const keys = isObject(i) ? Object.keys(i).filter((k) => k !== "voiceId" && k !== "leftOut") : [];
        need(o.onVideoMade !== undefined && isObject(i) && keys.length === 2 && isText(i.english, LIMIT.english));
        need(!("voiceId" in i) || isVoiceId(i.voiceId));
        const leftOut = leftOutFrom(i.leftOut);
        const clips = i.takes;
        const video = leftOut.video !== false;
        need(Array.isArray(clips) && clips.length <= VIDEO_CLIPS && (video ? clips.length >= 1 : clips.length === 0 && isVoiceId(i.voiceId)));
        const takes = (clips as unknown[]).map((c) => {
          need(isObject(c) && Array.isArray(c.phrases) && c.phrases.length <= LIMIT.phrases && c.phrases.every(isPhrase));
          return { take: takeFrom(c), phrases: c.phrases as Phrase[] };
        });
        const english = i.english as string;
        const voiceId = isVoiceId(i.voiceId) ? i.voiceId : null;
        const named = leftOut.video === false || leftOut.text === false;
        const made = await backend.createVideoMessage({ takes, english, voiceId, ...(named ? { leftOut } : {}) });
        if (named) o.onVideoMade!(made, english, leftOut);
        else o.onVideoMade!(made, english);
        if (made.spoken) {
          spokenOf.set(made.id, made.spoken);
          // Never asked for (the panel closed): let go once it has settled.
          const letGo = () => void setTimeout(() => spokenOf.get(made.id) === made.spoken && spokenOf.delete(made.id), 60_000);
          made.spoken.then(letGo, letGo);
        }
        return { id: made.id, url: made.url, audioUrl: made.audioUrl };
      }
      // How a video message's spoken version went: "added", "spent" or "failed". Asked once; never a hang on one unknown.
      case "spoken": {
        const [id] = args;
        need(isText(id, 64));
        const spoken = spokenOf.get(id as string);
        spokenOf.delete(id as string);
        return spoken ? spoken.catch((): SpokenOutcome => "failed") : "failed";
      }
      case "shape": {
        const [i] = args;
        need(isObject(i) && Array.isArray(i.phrases) && i.phrases.length <= LIMIT.phrases && i.phrases.every(isPhrase));
        const input = i as Record<string, unknown>;
        need(input.confidence === null || isNumber(input.confidence));
        need(isTexts(input.drafts, LIMIT.drafts, LIMIT.shapeText) && PRESETS.includes(input.preset as Preset) && isTexts(input.names, LIMIT.names, LIMIT.name));
        need(totalLength((input.phrases as Phrase[]).map((p) => p.text)) <= LIMIT.shapeText && totalLength(input.drafts as string[]) <= LIMIT.shapeText);
        need(input.signs === undefined || isSigns(input.signs));
        return backend.shape({
          phrases: input.phrases as Phrase[],
          confidence: input.confidence as number | null,
          drafts: input.drafts as string[],
          preset: input.preset as Preset,
          names: input.names as string[],
          ...(input.signs ? { signs: input.signs as SignHint[] } : {}),
        });
      }
      // Another language: only the fields each needs, a language from the list (never English), within the limits.
      case "translateTo": {
        const [i] = args;
        need(isObject(i) && Object.keys(i).length === 4 && isText(i.english, LANGUAGE_MAX_ENGLISH) && isOtherLanguage(i.language));
        need(typeof i.withBack === "boolean" && isTexts(i.names, LIMIT.names, LIMIT.name));
        return backend.translateTo({ english: i.english as string, language: i.language as OtherLanguage, names: i.names as string[], withBack: i.withBack as boolean });
      }
      case "translateBack": {
        const [i] = args;
        need(isObject(i) && Object.keys(i).length === 2 && isText(i.text, LIMIT.english) && isOtherLanguage(i.language));
        return backend.translateBack({ text: i.text as string, language: i.language as OtherLanguage });
      }
      case "prepare": {
        const [i] = args;
        // The same limit as our server's, so own keys and an invitation behave alike; only these fields.
        need(isObject(i) && isText(i.english, PREPARE_MAX_ENGLISH) && DESTINATIONS.includes(i.destination as Destination));
        need(Object.keys(i).every((k) => k === "english" || k === "doubtful" || k === "drafts" || k === "destination" || k === "asked"));
        need(Array.isArray(i.doubtful) && i.doubtful.length <= LIMIT.doubtful && i.doubtful.every(isSpan));
        // The live drafts, as the model is given them: the last two are used, each as long as the English may be.
        need(isTexts(i.drafts, LIMIT.drafts, PREPARE_MAX_ENGLISH));
        need(i.asked === undefined || typeof i.asked === "boolean");
        return backend.prepare({
          english: i.english as string,
          doubtful: (i.doubtful as Span[]).map(({ start, end }) => ({ start, end })),
          drafts: (i.drafts as string[]).slice(-2),
          destination: i.destination as Destination,
          ...(i.asked ? { asked: true } : {}),
        });
      }
      case "feedback": {
        const [c] = args;
        need(isObject(c) && Object.keys(c).length === 3 && typeof c.segmentId === "string" && SEGMENT_ID.test(c.segmentId));
        need((c.rating === "good" || c.rating === "bad") && isText(c.correction, FEEDBACK_MAX));
        const correction: Correction = { segmentId: c.segmentId as string, rating: c.rating as "good" | "bad", correction: c.correction as string };
        if (!backend.feedback || !o.mayCorrect?.(correction)) return null;
        await backend.feedback(correction);
        return null;
      }
      case "summarize": {
        const [text] = args;
        need(isText(text, LIMIT.english));
        return backend.summarize(text as string);
      }
      case "openLive": {
        const [i] = args;
        need(isObject(i) && isId(i.takeId));
        const grant = await backend.openLive({ takeId: i.takeId as string });
        if (!grant) return null;
        // A second grant with an id still open replaces it: the old one is hung up first.
        if (open.has(grant.liveId)) await hangUp(grant.liveId);
        known.add(grant.liveId);
        open.set(grant.liveId, { grant, timer: setTimeout(() => void hangUp(grant.liveId), callMs) });
        return { liveId: grant.liveId, iceServers: grant.iceServers, callsUrl: "" } satisfies LiveGrant;
      }
      case "markLive": {
        const [i] = args;
        need(isObject(i) && isId(i.liveId) && isId(i.takeId) && (i.at === "started" || i.at === "finished"));
        need(i.inputSeconds === undefined || (isNumber(i.inputSeconds) && i.inputSeconds >= 0));
        if (!known.has(i.liveId as string)) return { ok: false };
        const input = { liveId: i.liveId as string, takeId: i.takeId as string, at: i.at as "started" | "finished" };
        return backend.markLive(i.inputSeconds === undefined ? input : { ...input, inputSeconds: i.inputSeconds as number });
      }
      case "liveCall": {
        const [liveId, raw] = args;
        need(isId(liveId));
        const request = parseRequest(raw);
        if ("hangUp" in request) return hangUp(liveId as string);
        const call = open.get(liveId as string);
        if (!call) return { ok: false, why: "gone" } satisfies LiveCallAnswer;
        return backend.liveCall(call.grant, request);
      }
    }
  };

  return {
    async handle(method, args) {
      need(HOST_METHODS.includes(method as HostMethod) && Array.isArray(args));
      // Checked before anything is sent: a malformed request is refused here, not answered.
      return track(run(method as HostMethod, args).then((value): BackendReply => ({ ok: true, value }), (e: unknown) => {
        if (e instanceof NotACall) throw e;
        return reply(e);
      }));
    },
    async hangUpAll() {
      for (const liveId of [...open.keys()]) void hangUp(liveId);
      const answers = await Promise.all([...hangingUp]);
      await backend.closeAll?.().catch(() => {});
      // Gone: our server had already closed the call, so it is closed either way.
      return answers.every((a) => a.ok || a.why === "gone");
    },
    async settled() {
      while (underWay.size > 0) await Promise.allSettled([...underWay]);
    },
    busy: () => open.size > 0 || underWay.size > 0,
    liveOpen: () => open.size > 0,
    releasing: () => hangingUp.size > 0,
  };
}
