// The session: what stage the panels are at, and what has been signed so far. Pure: events in, state out. Everything
// with a clock, a camera or the network lives in useSession, which turns what happens there into these events.
import type { ErrorCode } from "../errors";
import { LANGUAGE_MAX_ENGLISH } from "../shape/language";
import { applyAnswer, fitPart } from "../shape/prepare";
import { rawEnglish } from "../shape/shape";
import { takeOffer, undoSwap } from "../shape/swaps";
import type { AfterSigning, Destination, InLanguage, Language, OtherLanguage, Prepared, Preset, Question, Shaped, SpokenOutcome, SpokenState, Span, Take, Translation } from "../types";
import type { Interruption } from "../recorder/takeRecorder";

export type Stage =
  | "notice" | "idle" | "camera" | "signing" | "noHands" | "translating" | "shaping" | "check" | "preparing" | "sending" | "done" | "error";

/** What went wrong, for the error panel. The camera's codes and the recorder's come from the page, the rest from the backend. */
export type SessionErrorCode =
  | ErrorCode
  | "camera_refused" | "camera_missing" | "camera_busy" | "camera_lost"
  | "take_stalled" | "take_empty" | "recorder_failed" | "recorder_unsupported"
  | "send_failed"
  /** A recording refused, held for a person's own key, that no key took in time (release): it can be tried again. */
  | "not_translated";

/** Why a take was cut short, or null when the signer ended it (or the 30-second cap did). */
export type TakeCut = Interruption | null;

/** Where a take's English comes from: its live session, or its recording, sent to be translated. */
export type TakeSource = "live" | "recording";

/**
 * `refused`: the recording was refused for the invitation's time or access and is held in translating, sent to
 * nothing, until it is sent once more (resend) or let go to its error (release). Only when the failure asked to hold.
 */
export interface Pending { take: Take; cut: TakeCut; by: TakeSource; noRecording?: SessionErrorCode; refused?: SessionErrorCode }

/**
 * The English in another language, made from the English as it stands (shaped, or as the person edited it). `seq`
 * is the number it was asked under: an answer for another number is dropped.
 */
export interface Other {
  language: OtherLanguage;
  /** The English it is made from. */
  english: string;
  seq: number;
  /** "tooLong": the English is past LANGUAGE_MAX_ENGLISH, so it was not sent; only the English can go. */
  result: InLanguage | "making" | "failed" | "tooLong";
  /** The separate translation back into English: not asked (null), being made, made, or failed. */
  back: { text: string } | "asking" | "failed" | null;
}

export interface SessionState {
  stage: Stage;
  noticeSeen: boolean;
  takes: { take: Take; translation: Translation }[];
  /**
   * What the next translated take does: replace the last take (Sign again), follow it (Sign more), or give only the
   * English that replaces `part` of the message (Sign that part again, from a question).
   */
  mode: "replace" | "append" | "part";
  /** With mode "part": the part of the English as it stands (offsets into `finalEnglish`) the next take replaces. */
  part: Span | null;
  /**
   * A question has been asked, or settled, for this message: none is asked again, across an edit, a take signed again
   * or a part signed again, and when another destination is chosen. It starts again with a new message.
   */
  asked: boolean;
  /**
   * What the clean-up model said about the English as it stands (a subject, perhaps one question), asked for ahead, as
   * soon as the check panel shows, so the click on a destination has it already. For the English it names only: any
   * change to the English makes it stale, and a stale one is never used. Its question is spent once it is shown.
   */
  held: { english: string; prepared: Prepared } | null;
  preset: Preset;
  /** The context's after-signing setting, for this session. */
  after: AfterSigning;
  /** Where this take goes, chosen before signing. */
  intent: Destination;
  /** What the English goes out in: the context's language, or one chosen on the camera panel for this message. */
  language: Language;
  /** Counts results in another language asked for, so one for English since changed is dropped. It only grows. */
  languageSeq: number;
  /** The English in another language: null with English. */
  other: Other | null;
  /**
   * The take being translated, or held on the no-hands card. `by`: where its English is to come from. A live take
   * waits for its live English; only when there is none does it turn to its recording, which is then sent. Never both.
   * `noRecording`: the recording failed (the take holds no clip), so with no live English this error shows.
   */
  pending: Pending | null;
  /** The last take was cut short, and why. */
  cut: TakeCut;
  /** Counts shapings, so an answer for an older one is dropped. It only grows, across messages too. */
  shapeSeq: number;
  /** Counts sends, so a late prepared or sent from an earlier one is dropped. It only grows, across messages too. */
  sendSeq: number;
  /** The check panel as it was before Sign again or Sign more, until the new take has been translated. */
  before: SessionState | null;
  /** English the person edited before Sign more, and how many takes it covers; only the takes after it are shaped. */
  prefix: { text: string; takes: number } | null;
  /** The send has taken over 10 seconds: the panel says so and offers the way back to the English. */
  slow: boolean;
  /** The check panel has been shown in this session: from then on nothing is sent without a choice. */
  checked: boolean;
  /** The send could not type the English, and left it on the clipboard: the done panel says so. */
  onClipboard: boolean;
  /** Type it after Check could not undo the first text: it was left as it was, and the new English is on the clipboard. */
  firstKept: boolean;
  /** Type it after Check sent its Undo, then could not paste: the first text is gone, and the new English is on the clipboard. */
  firstRemoved: boolean;
  /** A video message's spoken version, when one was asked for with it: what became of it, for the done panel. */
  spoken: SpokenState | null;
  shaped: Shaped | null;
  edited: string | null;
  question: Question | null;
  destination: Destination | null;
  subject: string | null;
  /**
   * `fromCheck`: it failed on the way out of the check panel, so Back and Escape return there with the English.
   * `refused`: a recording refused for the invitation's time or access, held so the page may send it once more by
   * another way (the desktop app, when a person's own key takes over); never offered as Try again.
   */
  error: { code: SessionErrorCode; retry: SessionEvent | null; fromCheck?: boolean; refused?: Pending } | null;
}

export type SessionEvent =
  /** `language`: the context's; English when not given. */
  | { type: "open"; after: AfterSigning; intent: Destination; preset: Preset; language?: Language }
  | { type: "noticeAccepted" }
  /** The hands rose; or there is no tracker, and the recording has started. */
  | { type: "handsRose" }
  /**
   * `live`: the take's English is coming from its live session, and the recording waits; `noRecording`: the recording
   * failed with this code, so the take has live English or nothing.
   */
  | { type: "takeEnded"; take: Take; cut: TakeCut; live?: boolean; noRecording?: SessionErrorCode }
  /** The live take `takeId` has no live English: its recording is sent instead. */
  | { type: "liveMissed"; takeId: string }
  /** The take ended while a working tracker had seen no hands: it is held, not sent. */
  | { type: "noHandsSeen"; take: Take; cut: TakeCut }
  /** On the no-hands card: send the held take as it is. */
  | { type: "sendAnyway" }
  /** `by`: where the English came from; it must be where the pending take waits for it ("recording" unless given). */
  | { type: "translated"; translation: Translation; by?: TakeSource }
  | { type: "shaped"; shaped: Shaped; seq: number }
  | { type: "signAgain" }
  | { type: "signMore" }
  /**
   * Adding a sign (AddSign): from the check panel straight to the camera for the next video clip, with nothing of the
   * last one kept (its words were chosen and learned already), as if the panel had been opened again.
   */
  | { type: "nextClip" }
  | { type: "edited"; text: string }
  /** My signs, on the check panel: "Put it back" on the change at `index`, or the offer at `index` taken. */
  | { type: "swapUndone"; index: number }
  | { type: "offerTaken"; index: number }
  | { type: "presetChanged"; preset: Preset }
  /** On the camera panel, for this message only; on the check panel, Use the English (or the chip's context). */
  | { type: "languageChanged"; language: Language }
  /** The result in another language, for the request numbered `seq`; null when it failed. */
  | { type: "inLanguage"; seq: number; result: InLanguage | null; withBack: boolean }
  /** The translation back, asked on its own; null when it failed. */
  | { type: "backMade"; seq: number; back: string | null }
  /** The other language failed: make it again. */
  | { type: "languageRetry" }
  /** On the camera panel, where this take will go; after shaping, send it there. */
  | { type: "destinationChosen"; destination: Destination }
  | { type: "prepared"; prepared: Prepared; seq: number }
  /** The model's answer for `english`, asked ahead (useSession): kept when the English has not changed since. */
  | { type: "held"; english: string; prepared: Prepared }
  /** On the question: the choice at `choice` (an index into its choices) is the answer. */
  | { type: "answered"; choice: number }
  /** On the question: "It is fine as it is". */
  | { type: "fine" }
  /** On the question: it is put away unanswered (Cancel, Escape, Edit): the message stays and nothing is sent. */
  | { type: "questionClosed" }
  /** On the question: "Sign that part again": a take whose English replaces the part asked about. */
  | { type: "signPart" }
  /** `onClipboard`: the English could not be typed, and is on the clipboard instead. */
  | { type: "sent"; seq: number; onClipboard?: boolean; firstKept?: boolean; firstRemoved?: boolean; spoken?: SpokenState | null }
  /** What became of the spoken version of the message sent as `seq`, made after the send was done. */
  | { type: "spokenKnown"; seq: number; outcome: SpokenOutcome }
  /** From idle or done: the check panel on a message already sent, as it was then (the note's Check). */
  | { type: "review"; state: SessionState }
  /** The send numbered `seq` has taken over 10 seconds. */
  | { type: "sendSlow"; seq: number }
  /** The send `seq` went nowhere by the person's own choice (a phone's share sheet closed with nothing chosen). */
  | { type: "notSent"; seq: number }
  /**
   * Back to the English: from an error after Sign again or Sign more, to the check panel as it was; from getting
   * ready, or from a slow send, to the check panel with the English and edits as they were.
   */
  | { type: "back" }
  /**
   * `retry`, when given, is what Retry does; otherwise the machine decides (a translate is retried with the same take).
   * `hold`: a recording refused for the invitation's time or access stays in translating, held (pending.refused), and
   * no error shows until it is let go (release): the desktop app, while a person's own key may take it over.
   */
  | { type: "failed"; code: SessionErrorCode; retry?: SessionEvent | null; hold?: boolean }
  | { type: "cancel" }
  | { type: "retry" }
  /** Sends a refused recording (held in translating, or error.refused) once more, through the backend in place now. */
  | { type: "resend" }
  /**
   * A refused recording held in translating, that no other way took in time: the plain could-not-translate card shows
   * (not the refusal's own words, which would not be true of the backend now in place), with Try again for the same
   * recording, through whichever backend is in place then. Nothing is held for a resend.
   */
  | { type: "release" };

/** Translate failures that may be sent again. After a timeout the server's job is gone: useSession gives a new id. */
const RETRY_TRANSLATE: SessionErrorCode[] = ["network", "upstream", "timeout"];
/** Refusals for the invitation, not the take: its recording is held for `resend`. */
const REFUSED_ACCESS: SessionErrorCode[] = ["allowance_spent", "invitation_needed"];
/** Destinations that ask the backend to get the text ready (a subject, perhaps one question) before sending. */
const PREPARED: Destination[] = ["email", "post", "video"];

export function initialSession(opts: { preset: Preset; noticeSeen: boolean }): SessionState {
  return {
    stage: "idle",
    noticeSeen: opts.noticeSeen,
    takes: [],
    mode: "append",
    part: null,
    asked: false,
    held: null,
    preset: opts.preset,
    after: "check",
    intent: "type",
    language: "en",
    languageSeq: 0,
    other: null,
    pending: null,
    cut: null,
    shapeSeq: 0,
    sendSeq: 0,
    before: null,
    prefix: null,
    slow: false,
    checked: false,
    onClipboard: false,
    firstKept: false,
    firstRemoved: false,
    spoken: null,
    shaped: null,
    edited: null,
    question: null,
    destination: null,
    subject: null,
    error: null,
  };
}

/** Two pieces of English, one after the other. */
export const joinEnglish = (a: string | null | undefined, b: string | null | undefined): string => [a, b].filter((x) => x).join(" ");

/** The English as it will be sent: the person's edit if there is one, else the edited part before Sign more and the shaped text. */
export function finalEnglish(s: SessionState): string {
  return s.edited ?? joinEnglish(s.prefix?.text, s.shaped?.english);
}

/**
 * The parts of `finalEnglish` that shaping marked as doubtful, as offsets into it: none once the person has edited the
 * English (the places are not known then), and moved past any English edited before Sign more.
 */
export function doubtfulIn(s: SessionState): Span[] {
  if (s.edited !== null || !s.shaped) return [];
  const shift = s.prefix?.text ? s.prefix.text.length + 1 : 0;
  return s.shaped.doubtful.map((d) => ({ start: d.start + shift, end: d.end + shift }));
}

/**
 * The live drafts a question's choices may come from: the last two readings of the clip that was shaped, when the
 * English still has the doubtful parts shaping marked (none once it was edited or a part signed again), else none.
 * Only the clips shaping saw count (those after English the person edited), and only when that is one clip: the drafts
 * of several clips are joined clip by clip, and a part of one clip could then be matched with words of another's, so a
 * message of more than one clip gets no question (an email still gets its subject).
 */
export function draftsForQuestion(s: SessionState): string[] {
  const takes = shapingTakes(s);
  return doubtfulIn(s).length && takes.length === 1 ? shapingDrafts(takes) : [];
}

/**
 * What goes to a destination: the result in another language when there is one, else the English. A video message
 * (and its spoken version and voicemail) always uses the English.
 */
export function sentText(s: SessionState, destination: Destination): string {
  if (destination === "video" || !s.other || typeof s.other.result !== "object") return finalEnglish(s);
  return s.other.result.text;
}

/**
 * Whether the message can go there now: a video message always (in English); with English, always; in another
 * language, only once its result is made.
 */
export function readyFor(s: SessionState, destination: Destination): boolean {
  if (destination === "video" || s.language === "en") return true;
  return s.other !== null && typeof s.other.result === "object";
}

/** The takes that are shaped: those after the English the person already edited. */
export function shapingTakes(s: SessionState): SessionState["takes"] {
  return s.takes.slice(s.prefix?.takes ?? 0);
}

/**
 * After shaping, whether to send straight away or show the check panel. `intent` is where the take was meant to go
 * before signing: only typing can skip the check.
 */
export function decideAfter(shaped: Shaped, after: AfterSigning, intent: Destination, inLanguage?: InLanguage): "send" | "check" {
  if (intent !== "type" || after === "check") return "check";
  if (after === "type") return "send";
  // Anything the check could not find in another language makes the result unsure.
  const unsure = shaped.doubtful.length > 0 || shaped.markersLost || shaped.keptAsTranslated || (inLanguage?.missing.length ?? 0) > 0;
  return unsure ? "check" : "send";
}

/**
 * While shaping, whether the English may still be typed with no check. If so, the small panel stays up, so the check
 * panel never flashes open and shut on the way to typing.
 */
export function mayType(s: SessionState): boolean {
  if (s.checked || s.intent !== "type") return false;
  // A server in practice answers with its saved sample: it is shown at the check, never typed into an app by itself.
  if (s.takes.some((t) => t.translation.practice === true)) return false;
  return s.after === "type" || (s.after === "checkWhenUnsure" && s.cut === null);
}

/** Whether the take waiting in translating is to be sent as a recording now. */
export function sendsRecording(s: SessionState): boolean {
  return s.stage === "translating" && s.pending?.by === "recording" && !s.pending.refused;
}

/**
 * The drafts for shaping's doubt check: the last two each live take showed, joined in order with the English of the
 * takes that had none (a recording's own English stands for both). None when no take has drafts.
 */
export function shapingDrafts(takes: SessionState["takes"]): string[] {
  if (!takes.some((t) => t.translation.drafts?.length)) return [];
  return [0, 1].map((i) =>
    takes.map((t) => {
      const drafts = t.translation.drafts ?? [];
      return drafts[i] ?? drafts.at(-1) ?? t.translation.raw;
    }).reduce(joinEnglish, ""),
  );
}

/**
 * The message with the offer at `index` taken, as the note's offer sends it again: null when the person edited the
 * English (the offer's place is not known in it) or there is no such offer.
 */
export function withOfferTaken(s: SessionState, index: number): SessionState | null {
  if (s.edited !== null || !s.shaped?.offers?.[index]) return null;
  return { ...s, shaped: takeOffer(s.shaped, index) };
}

/** Where a retried event is valid from. */
function retryStage(e: SessionEvent): Stage {
  return e.type === "takeEnded" ? "signing" : "check";
}

function cleared(s: SessionState): SessionState {
  return {
    ...initialSession({ preset: s.preset, noticeSeen: s.noticeSeen }),
    after: s.after,
    intent: s.intent,
    language: s.language,
    languageSeq: s.languageSeq,
    shapeSeq: s.shapeSeq,
    sendSeq: s.sendSeq,
  };
}

/**
 * From getting ready, or from a slow send, back to the check panel with the English and edits as they were. The send
 * counter moves on, so a late answer from what went out changes nothing; nothing is sent again by itself. A result in
 * another language still being made is asked for again (its answer may have come, and been dropped, while away).
 */
function backToCheck(s: SessionState): SessionState {
  return freshened({ ...s, stage: "check", checked: true, destination: null, question: null, slow: false, sendSeq: s.sendSeq + 1 });
}

/** Back to the check panel as it was before Sign again or Sign more; the counters keep going. */
function restored(s: SessionState): SessionState {
  return freshened({ ...s.before!, shapeSeq: s.shapeSeq, sendSeq: s.sendSeq, languageSeq: s.languageSeq });
}

/**
 * The English in the session's language, made again from the English as it stands now: none with English. The
 * number moves on, so an answer for anything before is dropped.
 */
function startOther(s: SessionState): SessionState {
  const languageSeq = s.languageSeq + 1;
  // A video message stays in English: with it as the intent, nothing is made until another destination is chosen.
  if (s.language === "en" || s.intent === "video") return { ...s, languageSeq, other: null };
  const english = finalEnglish(s);
  const result = english.length > LANGUAGE_MAX_ENGLISH ? ("tooLong" as const) : ("making" as const);
  return { ...s, languageSeq, other: { language: s.language, english, seq: languageSeq, result, back: null } };
}

/** On the check panel, a result with no translation back asks for one. */
function askBack(s: SessionState): SessionState {
  const o = s.other;
  return o && typeof o.result === "object" && o.back === null ? { ...s, other: { ...o, back: "asking" } } : s;
}

function toCheck(s: SessionState): SessionState {
  return askBack({ ...s, stage: "check", checked: true });
}

/**
 * A check panel shown again (back from Sign again, the note's Check): whatever was being asked for is asked again,
 * under a new number, since its answer may have come while the panel was away; a result with no translation back
 * asks for one.
 */
function freshened(s: SessionState): SessionState {
  const o = s.other;
  if (!o) return s;
  if (o.result === "making") return startOther(s);
  const languageSeq = s.languageSeq + 1;
  const back = o.back === "asking" ? null : o.back;
  return askBack({ ...s, languageSeq, other: { ...o, seq: languageSeq, back } });
}

function toCamera(s: SessionState, mode: SessionState["mode"]): SessionState {
  return { ...s, stage: "camera", mode, pending: null, error: null, question: null, destination: null };
}

/**
 * On Sign again, the English kept for the earlier takes: the takes before the last one. An edit over all of them is
 * split only when it ends with the last take's English as shaped, untouched; otherwise the earlier edit stays, and the
 * newer one can still be had by going back until the new take is translated.
 */
function keptBefore(s: SessionState): SessionState["prefix"] {
  const earlier = s.takes.length - 1;
  let prefix = s.prefix && s.prefix.takes <= earlier ? s.prefix : null;
  const last = prefix?.takes === earlier ? s.shaped?.english.trim() : undefined;
  const edit = s.edited?.trim();
  if (edit && last && edit.endsWith(last)) {
    const text = edit.slice(0, edit.length - last.length).trim();
    prefix = text ? { text, takes: earlier } : null;
  }
  return prefix;
}

/** Shapes again; any result in another language is dropped, to be made again from the new English. */
function shapeAgain(s: SessionState): SessionState {
  return { ...s, stage: "shaping", shapeSeq: s.shapeSeq + 1, languageSeq: s.languageSeq + 1, other: null };
}

/** Destinations that ask the backend to get the text ready (a subject, perhaps one question) before sending. */
export const asksFirst = (d: Destination) => PREPARED.includes(d);

/** The destination the check panel leads with: the one picked, else where the take was meant to go, else the first offered. */
export function leadOf(s: SessionState, offered: Destination[]): Destination | null {
  const picked = s.destination ?? s.intent;
  return offered.includes(picked) ? picked : (offered[0] ?? null);
}

/**
 * Which destination to ask the model about ahead, as the check panel shows: one that asks (an email, a post, a video
 * message), and an email whenever one is offered, since its answer serves the others too (it alone has a subject).
 * "lead": only when the destination the panel leads with asks. "offered": whenever one is offered (the browser version,
 * where a click is the only moment that may open the mail app, and so the answer must be in before it). Type and Copy
 * never ask: none is made for a panel that offers only those.
 */
export function prepareAheadFor(s: SessionState, offered: Destination[], mode: "lead" | "offered"): Destination | null {
  const asking = offered.filter(asksFirst);
  if (asking.length === 0) return null;
  if (mode === "lead") {
    const lead = leadOf(s, offered);
    if (!lead || !asksFirst(lead)) return null;
  }
  return asking.includes("email") ? "email" : asking[0]!;
}

/** The held result when it is for the English as it stands; none when it is stale. */
function heldNow(s: SessionState): Prepared | null {
  return s.held && s.held.english === finalEnglish(s) ? s.held.prepared : null;
}

/**
 * A prepare result applies to the message: with a question, back on the check panel with the question (spent: it is
 * never shown twice); without one, on to sending. The subject is made from the English: a draft in another language
 * goes without one, never half in English. The message has been asked about, whether or not a question came.
 */
function settle(s: SessionState, destination: Destination, prepared: Prepared): SessionState {
  // Only an email has a subject (what was asked ahead for an email serves the others, without it).
  const subject = destination === "email" && !s.other ? prepared.subject : null;
  const held = { english: finalEnglish(s), prepared: { question: null, subject: prepared.subject } };
  const base = { ...s, destination, subject, asked: true, held, slow: false };
  // Back on the check panel with a question: a result still being made is asked for again, as on any way back.
  if (prepared.question) return freshened({ ...base, stage: "check", question: prepared.question });
  return { ...base, stage: "sending", question: null };
}

/**
 * The question put away unanswered: back on the check panel with the message as it was and the destinations again.
 * Nothing was answered, so the question goes back into the held answer: the next send to a destination that asks shows
 * it again, with no new call to the model.
 */
function closeQuestion(s: SessionState): SessionState {
  if (!s.question) return s;
  const held = s.held && s.held.english === finalEnglish(s) ? { ...s.held, prepared: { ...s.held.prepared, question: s.question } } : s.held;
  return { ...s, question: null, destination: null, subject: null, slow: false, held };
}

function send(s: SessionState, destination: Destination): SessionState {
  if (PREPARED.includes(destination)) {
    // What was asked ahead is used the moment the destination is chosen: nothing waits, and nothing is asked twice.
    const ready = heldNow(s);
    if (ready) return settle({ ...s, sendSeq: s.sendSeq + 1 }, destination, ready);
    return { ...s, stage: "preparing", destination, question: null, slow: false, sendSeq: s.sendSeq + 1 };
  }
  return { ...s, stage: "sending", destination, question: null, slow: false, sendSeq: s.sendSeq + 1 };
}

/** Whether `subject` uses the words `part`, as whole words (so "brunch" does not use "lunch"). */
function usesPart(subject: string, part: string): boolean {
  const words = part.trim();
  if (!words) return false;
  const escaped = words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").test(subject);
}

export function reduceSession(s: SessionState, e: SessionEvent): SessionState {
  switch (e.type) {
    case "open": {
      if (s.stage !== "idle" && s.stage !== "done") return s;
      const opened = { ...cleared(s), preset: e.preset, after: e.after, intent: e.intent, language: e.language ?? "en" };
      return { ...opened, stage: s.noticeSeen ? "camera" : "notice" };
    }
    case "noticeAccepted":
      return s.stage === "notice" ? { ...s, noticeSeen: true, stage: "camera" } : s;
    case "handsRose":
      return s.stage === "camera" ? { ...s, stage: "signing" } : s;
    case "takeEnded":
      if (s.stage !== "camera" && s.stage !== "signing") return s;
    {
      const by: TakeSource = e.live ? "live" : "recording";
      const pending: Pending = { take: e.take, cut: e.cut, by, ...(e.live && e.noRecording ? { noRecording: e.noRecording } : {}) };
      return { ...s, stage: "translating", pending, cut: e.cut, error: null };
    }
    case "liveMissed": {
      const p = s.pending;
      if (s.stage !== "translating" || !p || p.by !== "live" || p.take.id !== e.takeId) return s;
      if (p.noRecording) return { ...s, stage: "error", pending: null, error: { code: p.noRecording, retry: null } };
      return { ...s, pending: { take: p.take, cut: p.cut, by: "recording" } };
    }
    case "noHandsSeen":
      return s.stage === "camera" ? { ...s, stage: "noHands", pending: { take: e.take, cut: e.cut, by: "recording" }, cut: e.cut } : s;
    case "sendAnyway":
      return s.stage === "noHands" ? { ...s, stage: "translating" } : s;
    case "translated": {
      // A late answer: after cancel, or for a take that has since been replaced.
      if (s.stage !== "translating" || s.pending?.take.id !== e.translation.takeId) return s;
      // Never both: an answer from where the take is not waiting is not taken.
      if (s.pending.by !== (e.by ?? "recording")) return s;
      // A part signed again: only its English is wanted, put where the part was. The clip stays the one signed, and the
      // message is the person's own English now, as after an edit: no shaping, no doubtful marks.
      if (s.mode === "part" && s.part) {
        const edited = fitPart(finalEnglish(s), s.part, rawEnglish(e.translation.phrases));
        const next: SessionState = { ...s, mode: "append", part: null, pending: null, before: null, stage: "check", checked: true, question: null, destination: null, edited };
        return s.other ? startOther(next) : next;
      }
      const entry = { take: s.pending.take, translation: e.translation };
      let prefix = s.prefix;
      let takes: SessionState["takes"];
      if (s.mode === "replace" && s.takes.length > 0) {
        takes = [...s.takes.slice(0, -1), entry];
        prefix = keptBefore(s);
      } else {
        takes = [...s.takes, entry];
        // Sign more after an edit: the edit stays, and the new English follows it.
        if (s.edited !== null && s.takes.length > 0) prefix = { text: s.edited, takes: s.takes.length };
      }
      return shapeAgain({ ...s, takes, prefix, pending: null, edited: null, before: null });
    }
    case "shaped": {
      if (s.stage !== "shaping" || e.seq !== s.shapeSeq) return s;
      const shaped = { ...s, shaped: e.shaped };
      // Another language is made from the shaped English: while it may still be typed with no check, the small panel
      // stays up; otherwise the check panel shows the English while it is made.
      if (s.language !== "en") {
        const making = startOther(shaped);
        return mayType(s) && making.other?.result === "making" ? making : { ...making, stage: "check", checked: true };
      }
      const decision = mayType(s) ? decideAfter(e.shaped, s.after, s.intent) : "check";
      return decision === "send" ? send(shaped, s.intent) : { ...shaped, stage: "check", checked: true };
    }
    case "inLanguage": {
      const o = s.other;
      if (!o || o.seq !== e.seq || o.result !== "making" || (s.stage !== "shaping" && s.stage !== "check")) return s;
      const back = e.result && e.withBack ? (e.result.back !== null ? { text: e.result.back } : "failed" as const) : null;
      const made = { ...s, other: { ...o, result: e.result ?? "failed" as const, back } };
      if (s.stage === "check") return askBack(made);
      // It failed: the check panel says so, and the English is never typed in its place.
      if (!e.result || !s.shaped) return toCheck(made);
      return decideAfter(s.shaped, s.after, s.intent, e.result) === "send" ? send(made, s.intent) : toCheck(made);
    }
    case "backMade": {
      const o = s.other;
      if (!o || o.seq !== e.seq || o.back !== "asking") return s;
      return { ...s, other: { ...o, back: e.back !== null ? { text: e.back } : "failed" } };
    }
    case "languageRetry":
      return s.stage === "check" && s.other?.result === "failed" ? startOther(s) : s;
    case "languageChanged":
      if (s.stage === "camera" || s.stage === "signing") return { ...s, language: e.language };
      // While shaping, the result is made once the English is shaped.
      if (s.stage === "shaping" && !mayType(s)) return { ...s, language: e.language, languageSeq: s.languageSeq + 1, other: null };
      return s.stage === "check" ? startOther({ ...s, language: e.language, question: null }) : s;
    case "signAgain":
      // From the error panel or the no-hands card the take never joined the message, so the mode stays as it was.
      if (s.stage === "error" || s.stage === "noHands") return toCamera(s, s.mode);
      return s.stage === "check" ? toCamera({ ...s, before: s }, "replace") : s;
    case "signMore":
      return s.stage === "check" ? toCamera({ ...s, before: s }, "append") : s;
    case "nextClip":
      return s.stage === "check" ? { ...cleared(s), stage: "camera" } : s;
    case "edited": {
      if (s.stage !== "check" && s.stage !== "shaping") return s;
      // A question asked about the English as it was no longer holds: its span is not known in the edit.
      const edited = { ...s, edited: e.text, ...(s.question ? { question: null, destination: null } : {}) };
      // The result in another language is made again from the edit.
      return s.other ? startOther(edited) : edited;
    }
    case "swapUndone":
    case "offerTaken": {
      // Only on the English as shaped: after an edit, the places are not known.
      if (s.stage !== "check" || s.edited !== null || !s.shaped) return s;
      const list = e.type === "swapUndone" ? s.shaped.swaps : s.shaped.offers;
      if (!list?.[e.index]) return s;
      const changed = { ...s, shaped: e.type === "swapUndone" ? undoSwap(s.shaped, e.index) : takeOffer(s.shaped, e.index), ...(s.question ? { question: null, destination: null } : {}) };
      // The result in another language is made again from the changed English, as after an edit.
      return s.other ? startOther(changed) : changed;
    }
    case "presetChanged":
      if (s.stage !== "check" && s.stage !== "shaping") return s;
      return shapeAgain({ ...s, preset: e.preset, question: null });
    case "destinationChosen":
      if (s.stage === "camera" || s.stage === "signing") return { ...s, intent: e.destination };
      if (s.stage !== "check") return s;
      // Another language goes only once it is made; it failed, and nothing goes but a video message, in English.
      if (readyFor(s, e.destination)) return send(s, e.destination);
      // The intent was a video message, so nothing was made: it is made now, and shown before it goes.
      return s.other === null ? startOther({ ...s, intent: e.destination }) : s;
    case "prepared": {
      if (s.stage !== "preparing" || e.seq !== s.sendSeq || !s.destination) return s;
      return settle(s, s.destination, e.prepared);
    }
    case "held": {
      // Only for the English it was made for, and only while the person is on the check panel or waiting for it.
      if ((s.stage !== "check" && s.stage !== "preparing") || e.english !== finalEnglish(s)) return s;
      return { ...s, held: { english: e.english, prepared: e.prepared }, asked: true };
    }
    case "questionClosed":
      return s.stage === "check" && s.question ? closeQuestion(s) : s;
    case "answered": {
      if (s.stage !== "check" || !s.question || !s.destination) return s;
      if (!Number.isInteger(e.choice) || e.choice < 0 || e.choice >= s.question.choices.length) return s;
      const was = finalEnglish(s);
      const edited = applyAnswer(was, s.question, e.choice);
      // The subject was made before the answer: one that uses the words the answer replaced would disagree with the
      // message, so it goes (no subject) rather than stay. No second prepare: the draft opens at this click.
      const part = was.slice(s.question.span.start, s.question.span.end);
      const subject = s.subject !== null && edited !== was && usesPart(s.subject, part) ? null : s.subject;
      const answered = { ...s, edited, subject, question: null, slow: false };
      const held = { english: finalEnglish(answered), prepared: { question: null, subject } };
      // Another language is made again from the answered English, and shown before it goes.
      if (s.other && s.destination !== "video") return startOther({ ...answered, held, destination: null });
      return { ...answered, held, stage: "sending", sendSeq: s.sendSeq + 1 };
    }
    case "fine": {
      if (s.stage !== "check" || !s.question || !s.destination) return s;
      // The English is as it was, so what was made with the question (the subject) holds.
      return { ...s, question: null, stage: "sending", slow: false, sendSeq: s.sendSeq + 1 };
    }
    case "signPart": {
      if (s.stage !== "check" || !s.question || !s.destination) return s;
      // The camera panel and the check panel after it keep the destination the question was asked for as the main one.
      return toCamera({ ...s, before: s, intent: s.destination, part: s.question.span }, "part");
    }
    case "sent":
      return s.stage === "sending" && e.seq === s.sendSeq ? { ...s, stage: "done", onClipboard: e.onClipboard === true, firstKept: e.firstKept === true, firstRemoved: e.firstRemoved === true, spoken: e.spoken ?? null } : s;
    case "spokenKnown":
      // Only while the done panel still shows that message: a later message never takes an earlier one's outcome.
      return s.stage === "done" && e.seq === s.sendSeq && s.spoken === "making" ? { ...s, spoken: e.outcome } : s;
    case "review":
      if (s.stage !== "idle" && s.stage !== "done") return s;
      // The message as it was, at the check; the counters keep going, so no late answer from before is taken.
      return freshened({
        ...e.state,
        stage: "check",
        checked: true,
        noticeSeen: s.noticeSeen,
        pending: null,
        before: null,
        question: null,
        destination: null,
        slow: false,
        error: null,
        onClipboard: false,
        firstKept: false,
        firstRemoved: false,
        spoken: null,
        shapeSeq: s.shapeSeq,
        sendSeq: s.sendSeq,
        languageSeq: s.languageSeq,
      });
    case "sendSlow":
      return s.stage === "sending" && e.seq === s.sendSeq ? { ...s, slow: true } : s;
    case "notSent":
      // Nothing went out: back to the check panel as it was, with no error, to send it again or elsewhere.
      return s.stage === "sending" && e.seq === s.sendSeq ? backToCheck(s) : s;
    case "back":
      if (s.stage === "sending") return s.slow ? backToCheck(s) : s;
      if (s.stage === "preparing") return backToCheck(s);
      if (s.stage === "error" && s.error?.fromCheck) return { ...backToCheck(s), error: null };
      return s.before ? restored(s) : s;
    case "failed": {
      if (s.stage === "idle" || s.stage === "done" || s.stage === "error" || s.stage === "notice") return s;
      let retry: SessionEvent | null = null;
      if (e.retry !== undefined) retry = e.retry;
      else if (s.stage === "translating" && s.pending && RETRY_TRANSLATE.includes(e.code))
        retry = { type: "takeEnded", take: s.pending.take, cut: s.pending.cut };
      else if (s.stage === "sending" && s.destination) retry = { type: "destinationChosen", destination: s.destination };
      const fromCheck = s.stage === "sending" || s.stage === "preparing";
      const held = s.stage === "translating" && s.pending && !s.pending.noRecording && !s.pending.refused && REFUSED_ACCESS.includes(e.code) ? s.pending : null;
      if (held && e.hold) return { ...s, pending: { ...held, refused: e.code } };
      const refused = held ? { refused: { take: held.take, cut: held.cut, by: "recording" as const } } : {};
      return { ...s, stage: "error", pending: null, error: { code: e.code, retry, ...(fromCheck ? { fromCheck } : {}), ...refused } };
    }
    case "cancel":
      // What has gone out cannot be called back; once it is slow, Escape is the way back to the English.
      if (s.stage === "sending") return s.slow ? backToCheck(s) : s;
      if (s.stage === "idle") return s;
      // A question open: Cancel puts it away, and the English already made, and its destinations, stay.
      if (s.stage === "check" && s.question) return closeQuestion(s);
      // Getting ready has sent nothing: back to the check panel as it was.
      if (s.stage === "preparing") return backToCheck(s);
      // English already made is never lost to a later step: a failed send goes back to it, as Back does.
      if (s.stage === "error" && s.error?.fromCheck) return { ...backToCheck(s), error: null };
      // After Sign again or Sign more, the English already made is never lost.
      return s.before ? restored(s) : { ...cleared(s), stage: "idle" };
    case "retry": {
      const retry = s.error?.retry;
      if (s.stage !== "error" || !retry) return s;
      return reduceSession({ ...s, stage: retryStage(retry), error: null }, retry);
    }
    case "resend": {
      // Straight from translating to translating when it was held there: no other stage shows between.
      const held = s.stage === "translating" && s.pending?.refused ? s.pending : s.stage === "error" ? s.error?.refused : null;
      if (!held) return s;
      return reduceSession({ ...s, stage: "signing", pending: null, error: null }, { type: "takeEnded", take: held.take, cut: held.cut });
    }
    case "release": {
      const held = s.stage === "translating" && s.pending?.refused ? s.pending : null;
      if (!held) return s;
      return { ...s, stage: "error", pending: null, error: { code: "not_translated", retry: { type: "takeEnded", take: held.take, cut: held.cut } } };
    }
  }
}
