// The backend for a person's own keys: straight to Sign-Speak and to the model provider, with no server of ours in
// between. It runs where the keys are kept: in the desktop app's main process, or, for a person who gave their own key
// in the browser version, in that page (the key kept in that tab only, never sent to our server). Our server's keys
// never reach a page. There is no allowance and no meter on these keys. A take is still at most 30 seconds and is sent
// once.
//
// The model key is optional. Without it, the clean-up (and another language, and the question before an email, a post
// or a video message) goes through the invitation when there is one (createOwnKeysBackend), or there is none and the
// English comes as translated, marked `untidied`, and nothing is asked.
//
// Live: the app's main process does what our server does for an invitation. It mints the client secret with the key,
// passes the page's offer and candidates on with the secret, and hangs the call up with the key: when the session
// ends, when the page asks, at the latest 150 seconds after the mint, and when the app closes all (closeAll).
import { BackendError } from "../errors";
import { holdsMedia } from "../recorder/container";
import { MAX_TAKE_MS } from "../recorder/takeRecorder";
import { createModelCaller } from "../shape/model";
import { LANGUAGE_MAX_TOKENS, LANGUAGE_TIMEOUT_MS, translateBack, translateEnglish } from "../shape/language";
import { prepareEnglish } from "../shape/prepare";
import { shapeEnglish, unshaped } from "../shape/shape";
import { hangUpCall, mintClientSecret, openRealtimeCall, recognizeSign, sendFeedback, trickleCandidates } from "../signspeak/client";
import type { SignSpeakConfig } from "../signspeak/client";
import { MAX_TAKE_BYTES, SIGNSPEAK } from "../signspeak/settings";
import type { Allowance, Backend, LiveCallAnswer, LiveCallRequest, LiveGrant, Shaped, Translation } from "../types";

export interface DirectBackendOptions {
  signSpeakKey: string;
  /** Optional: without it there is no clean-up and no other language on this backend. */
  modelKey?: string | null;
  /**
   * Running in a page (the browser version): the model provider is asked for direct browser access, and a live call's
   * hang-up goes as a keepalive request, so that it outlives the tab.
   */
  browser?: boolean;
  fetch?: typeof fetch;
  /** Sign-Speak's address; tests use a fake on this machine. */
  signSpeakBaseUrl?: string;
  /** The model provider's address; tests use a fake on this machine. */
  modelBaseUrl?: string;
  uuid?: () => string;
}

export interface DirectBackend extends Backend {
  /** Hangs up every call still open; resolves once each has been asked to end. */
  closeAll(): Promise<void>;
}

export const DIRECT_LIVE = {
  /** A call is hung up this long after its secret was minted, as our server does for an invitation. */
  callMs: 150_000,
  /** The secret must open its call within this long. */
  secretSeconds: 60,
  /**
   * A take started and not finished this long after is hung up: a 30-second take, the most the delay line can hold
   * played out (9 s at 1.25 times) and its final fit well inside it.
   */
  takeMs: 50_000,
};

/** What a page's offer looks like: an SDP of printable lines, audio first and video second (Sign-Speak reads them so). */
const OFFER_MAX_BYTES = 32 * 1024;
const OFFER_MAX_LINES = 500;
/** A batch of trickled candidates: RFC 8840 lines only, as our server takes them. */
const FRAGMENT_MAX_BYTES = 8 * 1024;
const FRAGMENT_MAX_LINES = 64;
const PRINTABLE_LINES = /^[\x20-\x7e\r\n]*$/;
const FRAGMENT_LINE = /^(?:m=(?:audio|video|application) 9 [\x21-\x7e]+(?: [\x21-\x7e]+)*|a=mid:[\x21-\x7e]{1,32}|a=candidate:[\x20-\x7e]{1,512}|a=end-of-candidates|a=ice-ufrag:[\x21-\x7e]{1,256}|a=ice-pwd:[\x21-\x7e]{1,256})$/;

const lines = (text: string) => text.split(/\r?\n/).filter((l) => l !== "");

function usableOffer(offer: unknown): offer is string {
  if (typeof offer !== "string" || offer.length > OFFER_MAX_BYTES || !PRINTABLE_LINES.test(offer) || !/^v=0\r?\n/.test(offer)) return false;
  const all = lines(offer);
  if (all.length > OFFER_MAX_LINES) return false;
  const media = all.filter((l) => l.startsWith("m=")).map((l) => l.slice(2).split(" ")[0]);
  return media.length >= 2 && media.length <= 3 && media[0] === "audio" && media[1] === "video";
}

function usableFragment(fragment: unknown): fragment is string {
  if (typeof fragment !== "string" || fragment.length > FRAGMENT_MAX_BYTES || !PRINTABLE_LINES.test(fragment)) return false;
  const all = lines(fragment);
  return all.length > 0 && all.length <= FRAGMENT_MAX_LINES && all.every((l) => FRAGMENT_LINE.test(l));
}

/** The container a take says it is in, when it is one Sign-Speak reads. */
function containerOf(type: string): "mp4" | "webm" | null {
  const m = /^video\/(mp4|webm)\b/i.exec(type.trim());
  return m ? (m[1]!.toLowerCase() as "mp4" | "webm") : null;
}

const refusedBeforeSending = (code: "take_too_long" | "take_too_large" | "unreadable") =>
  Object.assign(new BackendError(code, "Refused before it was sent."), { unbilled: true });

interface Call {
  liveId: string;
  /** The client secret, until the call ends. Never leaves this process. */
  secret: string | null;
  callId: string | null;
  /** The take started on this call and not yet finished. */
  take: string | null;
  closed: boolean;
  timers: { call?: ReturnType<typeof setTimeout>; take?: ReturnType<typeof setTimeout> };
}

export function createDirectBackend(opts: DirectBackendOptions): DirectBackend {
  const uuid = opts.uuid ?? (() => crypto.randomUUID());
  const keyConfig: SignSpeakConfig = { apiKey: opts.signSpeakKey, baseUrl: opts.signSpeakBaseUrl, fetch: opts.fetch };
  const secretConfig = (secret: string): SignSpeakConfig => ({ ...keyConfig, apiKey: secret, timeoutMs: 10_000 });
  const model = opts.modelKey ? { apiKey: opts.modelKey, baseURL: opts.modelBaseUrl, fetch: opts.fetch, browser: opts.browser } : null;
  const callModel = model && createModelCaller(model);
  // Another language has its own limits: many scripts take several times the tokens of English.
  const language = model && {
    callModel: createModelCaller({ ...model, maxTokens: LANGUAGE_MAX_TOKENS, timeoutMs: LANGUAGE_TIMEOUT_MS }),
    timeoutMs: LANGUAGE_TIMEOUT_MS,
  };
  const hangUpConfig: SignSpeakConfig = { ...keyConfig, timeoutMs: 10_000 };
  /**
   * In a page the first try goes as a keepalive request, so that a hang-up sent as the tab closes still arrives. A
   * browser may refuse a keepalive request that needs a preflight, as this one does: the second try is a plain one.
   */
  const firstHangUp: SignSpeakConfig = opts.browser ? { ...hangUpConfig, keepalive: true } : hangUpConfig;

  const calls = new Map<string, Call>();
  const hangingUp = new Set<Promise<void>>();

  /** Ends a call at once: its secret forgotten, its timers stopped, and Sign-Speak asked to hang it up with the key. */
  function close(call: Call) {
    if (call.closed) return;
    call.closed = true;
    call.secret = null;
    clearTimeout(call.timers.call);
    clearTimeout(call.timers.take);
    calls.delete(call.liveId);
    if (!call.callId) return;
    const callId = call.callId;
    // Tried twice: a hang-up that fails would leave the call open until Sign-Speak ends it.
    const done = hangUpCall(firstHangUp, callId)
      .catch(() => hangUpCall(hangUpConfig, callId))
      .catch(() => {});
    hangingUp.add(done);
    void done.finally(() => hangingUp.delete(done));
  }

  const notAvailable = (what: string) => new BackendError("upstream", `${what} is not available with your own keys yet.`);

  return {
    async allowance() {
      // Direct access does not offer signed clips.
      return { remainingSeconds: null, avatarAvailable: false, videoMessages: false };
    },

    async translate(take, { hint }): Promise<Translation> {
      if (!(take.durationMs <= MAX_TAKE_MS)) throw refusedBeforeSending("take_too_long");
      if (take.blob.size > MAX_TAKE_BYTES) throw refusedBeforeSending("take_too_large");
      const container = containerOf(take.mimeType || take.blob.type);
      const video = new Uint8Array(await take.blob.arrayBuffer());
      if (!container || !holdsMedia(video, container)) throw refusedBeforeSending("unreadable");
      const trimmed = hint.trim();
      const recognized = await recognizeSign(keyConfig, {
        video,
        mimeType: `video/${container}`,
        tier: SIGNSPEAK.tier,
        ...(trimmed ? { hint: trimmed } : {}),
        // The take's own id. Within this call it lets a create whose answer was lost be sent again and find the job it
        // made. On a timeout the client cancels the job, so the session's Try again is a new take with a new id and a
        // new job: if that cancel did not reach Sign-Speak, the take can be billed twice, on the person's own key.
        idempotencyKey: `signtype-take-${take.id}`,
      });
      return { takeId: take.id, phrases: recognized.phrases, raw: recognized.raw, confidence: recognized.confidence };
    },

    // With no model key: no clean-up (the English as translated) and no other language.
    shape: async (input) => (callModel ? shapeEnglish({ callModel }, input) : untidied(input)),
    translateTo: async (input) => (language ? translateEnglish(language, input) : null),
    translateBack: async (input) => (language ? translateBack(language, input) : null),

    // Straight to Sign-Speak with the person's own key: the segment was made with it.
    feedback: (correction) => sendFeedback({ ...keyConfig, timeoutMs: 15_000 }, correction),

    // The question and the subject are asked of the model on the person's own key, as the clean-up is: with none, nothing
    // is asked, and the send goes ahead.
    prepare: async (input) => (callModel ? prepareEnglish({ callModel }, input) : { question: null, subject: null }),
    async signEnglish() {
      throw notAvailable("A signed clip");
    },
    async summarize(text) {
      return text;
    },
    // Video messages are hosted by our server, for an invitation only.
    async createVideoMessage() {
      throw new BackendError("invitation_needed", "Video messages need an invitation.");
    },
    async deleteVideoMessage() {
      throw new BackendError("invitation_needed", "Video messages need an invitation.");
    },

    async openLive(): Promise<LiveGrant | null> {
      // One call at a time: a new session ends the last.
      for (const call of [...calls.values()]) close(call);
      let minted: { value: string; iceServers: RTCIceServer[] };
      try {
        minted = await mintClientSecret(keyConfig, {
          tier: SIGNSPEAK.realtimeTier,
          interimTier: SIGNSPEAK.interimTier,
          expiresAfterSeconds: DIRECT_LIVE.secretSeconds,
        });
      } catch {
        // A key Sign-Speak does not take, or no answer: no live, and the take goes by its recording.
        return null;
      }
      const call: Call = { liveId: uuid(), secret: minted.value, callId: null, take: null, closed: false, timers: {} };
      calls.set(call.liveId, call);
      call.timers.call = setTimeout(() => close(call), DIRECT_LIVE.callMs);
      // The page needs no address: everything it sends comes back here through the session's id.
      return { liveId: call.liveId, iceServers: minted.iceServers, callsUrl: "" };
    },

    async liveCall(grant, request: LiveCallRequest): Promise<LiveCallAnswer> {
      const call = calls.get(grant.liveId);
      if ("hangUp" in request) {
        if (call) close(call);
        return { ok: true };
      }
      if (!call || call.closed || !call.secret) return { ok: false, why: "gone" };
      const secret = call.secret;

      if ("offer" in request) {
        if (!usableOffer(request.offer)) return { ok: false, why: "refused" };
        if (call.callId) return { ok: false, why: "gone" };
        try {
          const opened = await openRealtimeCall(secretConfig(secret), request.offer);
          call.callId = opened.callId;
          // Closed meanwhile (the page went, a new session): the call just opened is hung up too.
          if (call.closed) {
            call.closed = false;
            close(call);
            return { ok: false, why: "gone" };
          }
          if (!opened.answer) {
            close(call);
            return { ok: false, why: "failed" };
          }
          return { ok: true, answer: opened.answer };
        } catch {
          // An offer that timed out may still have made a call at Sign-Speak, but its address never came back, and a
          // call is hung up only by its address: Sign-Speak's guide offers no way to find or end it otherwise. The page
          // never gets an answer, so no connection forms and no utterance is ever billed; what ends it on their side,
          // and when, is not documented. The client secret is forgotten here.
          close(call);
          return { ok: false, why: "failed" };
        }
      }

      if (!usableFragment(request.candidates)) return { ok: false, why: "refused" };
      if (!call.callId) return { ok: false, why: "refused" };
      try {
        const passed = await trickleCandidates(secretConfig(secret), call.callId, request.candidates);
        if (passed === "ended") {
          close(call);
          return { ok: false, why: "gone" };
        }
        return { ok: true };
      } catch {
        return { ok: false, why: "failed" };
      }
    },

    // No meter: "started" says whether the call can take a take now, "finished" frees it for the next.
    async markLive({ liveId, takeId, at }) {
      const call = calls.get(liveId);
      if (!call || call.closed || !call.callId) return { ok: false };
      if (at === "started") {
        if (call.take !== null && call.take !== takeId) return { ok: false };
        if (call.take === null) {
          call.take = takeId;
          clearTimeout(call.timers.take);
          call.timers.take = setTimeout(() => close(call), DIRECT_LIVE.takeMs);
        }
        return { ok: true };
      }
      if (call.take !== takeId) return { ok: false };
      call.take = null;
      clearTimeout(call.timers.take);
      return { ok: true };
    },

    async closeAll() {
      for (const call of [...calls.values()]) close(call);
      while (hangingUp.size) await Promise.all([...hangingUp]);
    },
  };
}

/**
 * The English as translated when there is no clean-up to make it with: an unsure take still marked whole, and (but for
 * Exact, which is as translated by choice) marked `untidied` rather than kept after a failure.
 */
function untidied(input: Parameters<Backend["shape"]>[0]): Shaped {
  const kept = unshaped(input);
  return input.preset === "exact" ? kept : { ...kept, keptAsTranslated: false, untidied: true };
}

export interface OwnKeysOptions extends DirectBackendOptions {
  /**
   * The invitation, when the person has one as well: the clean-up and another language go through it when there is no
   * model key (our server, under its caps on model calls), and video messages (with their spoken versions and their
   * voicemails) always do, since they cost no Sign-Speak credit. Never a take, a live session or a correction: those
   * go on the person's key.
   */
  invitation?: Backend | null;
}

/**
 * A person's own Sign-Speak key, with their model key if they gave one, and their invitation if they have one.
 * Who tidies the English, and asks the question before an email, a post or a video message, in this order: the person's model key; else the invitation; else no one (`untidied`).
 * Sign-Speak is always on the person's key, from this device: our server is never asked for a take or a live session,
 * so our credit is never spent and the invitation's seconds are not counted down.
 */
export function createOwnKeysBackend(opts: OwnKeysOptions): DirectBackend {
  const direct = createDirectBackend(opts);
  const invitation = opts.invitation ?? null;
  const cleanUp: Pick<Backend, "shape" | "translateTo" | "translateBack" | "prepare"> = opts.modelKey || !invitation ? direct : invitation;
  const needsInvitation = () => new BackendError("invitation_needed", "Video messages need an invitation.");
  return {
    ...direct,
    async allowance(): Promise<Allowance> {
      // The invitation's seconds are never shown: they are not counted down on the person's key. Nor is its practice:
      // the signing here is the person's own, on Sign-Speak.
      const known = invitation ? await invitation.allowance().catch(() => null) : null;
      const videoMessages = known?.videoMessages === true;
      return {
        remainingSeconds: null,
        avatarAvailable: false,
        videoMessages,
        ...(videoMessages && known?.spokenVoices ? { spokenVoices: known.spokenVoices } : {}),
        ...(videoMessages && known?.voicemail === true ? { voicemail: true } : {}),
      };
    },
    shape: (input) => cleanUp.shape(input),
    translateTo: (input) => cleanUp.translateTo(input),
    translateBack: (input) => cleanUp.translateBack(input),
    prepare: (input) => cleanUp.prepare(input),
    createVideoMessage: (input) => (invitation ? invitation.createVideoMessage(input) : Promise.reject(needsInvitation())),
    deleteVideoMessage: (id) => (invitation ? invitation.deleteVideoMessage(id) : Promise.reject(needsInvitation())),
    ...(invitation?.addSpokenVersion ? { addSpokenVersion: invitation.addSpokenVersion.bind(invitation) } : {}),
    // A voicemail of a spoken version goes through the invitation too: it costs no Sign-Speak credit.
    ...(invitation?.leaveVoicemail ? { leaveVoicemail: invitation.leaveVoicemail.bind(invitation) } : {}),
    ...(invitation?.voicemailStatus ? { voicemailStatus: invitation.voicemailStatus.bind(invitation) } : {}),
  };
}
