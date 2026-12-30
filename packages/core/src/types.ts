import type { VideoUploads } from "./backend/uploads";
import type { InLanguage, Language, OtherLanguage } from "./shape/language";
import type { SpokenOutcome } from "./spoken/voices";
import type { VoicemailReason } from "./voicemail/videophone";
export type { SpokenOutcome, SpokenState, VoiceGroup, VoiceId } from "./spoken/voices";
export type { VoicemailReason } from "./voicemail/videophone";
export type { InLanguage, Language, OtherLanguage } from "./shape/language";
export type Tier = "iris.5.glimpse" | "iris.5.glance" | "iris.5.view" | "iris.5.gaze";
export interface Phrase { id: string; text: string; startMs: number; endMs: number }   // id is Sign-Speak's segment id, used for feedback
export interface Take { id: string; blob: Blob; mimeType: string; durationMs: number }
export interface Translation {
  takeId: string;
  phrases: Phrase[];
  raw: string;
  confidence: number | null;   // one 0 to 1 score for the whole take; Sign-Speak gives none per phrase
  /** A live take's last two drafts, oldest first, for shaping's doubt check; a recording has none. */
  drafts?: string[];
  /** Our server is in practice: this is its saved sample, not the person's signing. Never typed by itself. */
  practice?: boolean;
}
export type Preset = "message" | "email" | "prompt" | "exact";
export type AfterSigning = "type" | "checkWhenUnsure" | "check";
/** `language`: what the English goes out in; a saved file without it, or with one not in the list, reads as "en". */
export interface ContextSettings { style: Preset; after: AfterSigning; language: Language }
export type ContextIcon = "sparkle" | "chat" | "mail" | "cursor" | "star" | "code" | "doc" | "globe";
export interface Context { id: string; label: string; apps: string[]; settings: ContextSettings; color: string; icon: ContextIcon }
// Offsets into english as JavaScript's slice counts them (UTF-16 code units), not characters or bytes.
export interface Span { start: number; end: number }            // offsets into english
/**
 * `swaps`: the person's own signs written in where the recognition misread them (My signs); each span is also in
 * `doubtful`. `offers`: the same, not made, because `was` is one word that may mean what it says; the span is where
 * `was` still stands. Either is left out when there is none, as from a server older than My signs.
 */
/**
 * `untidied`: there was no clean-up to make it with (a person's own Sign-Speak key, with no model key and no
 * invitation): the English is as translated by design, not after a clean-up that failed, so it does not by itself make
 * the take unsure. Left out otherwise.
 */
export interface Shaped { english: string; doubtful: Span[]; markersLost: boolean; keptAsTranslated: boolean; swaps?: Swap[]; offers?: Swap[]; untidied?: true }
/**
 * A change My signs made (or offers): `span`, offsets into the English, holds `meaning` (or still `was`). `chosen`:
 * the person took it from an offer, so putting it back is their own choice reversed, not a misreading.
 */
export interface Swap { span: Span; was: string; meaning: string; chosen?: true }
/** One thing a person's sign came back as, and how often they put it back. */
export interface SignReading { text: string; putBack: number }
/** One of a person's own signs. `meaning` is also on the names list: removing the name removes this. */
export interface MySign { id: string; meaning: string; readings: SignReading[] }
/** A sign as shaping is given it. */
export interface SignHint { meaning: string; readings: string[] }
/** "share": the system's share sheet, with the English as text; a phone's in place of "email" and "post". */
export type Destination = "type" | "copy" | "email" | "post" | "share" | "video";
export interface Question { text: string; span: Span; choices: { label: string; replacement: string }[] }
export interface Prepared { question: Question | null; subject: string | null }
export interface SignedClip { url: string; seconds: number }
export interface Allowance {
  remainingSeconds: number | null;
  avatarAvailable: boolean;
  videoMessages: boolean;
  /** Our server is in practice: every take gets the same saved answer, and the app must say so. */
  practice?: boolean;
  /**
   * The voices a video message's spoken version may be made in (ids in strings.spoken.voices), for this invitation;
   * none, or left out by a server older than spoken versions, means no spoken version is offered.
   */
  spokenVoices?: string[];
  /**
   * With the voices: the most characters (code points) one spoken version may be. A message link without video longer
   * than this cannot be made, so the panel waits before sending it (Message mix). Left out by an older server.
   */
  spokenLongest?: number;
  /**
   * This invitation may leave a video message's spoken version as a voicemail: the admin turned it on for it,
   * and the server has all it needs. Left out, as by a server older than voicemails, means it may not.
   */
  voicemail?: boolean;
}
/** A voicemail, once sent: on its way, delivered, or not delivered. */
/** The signer's videophone number for a voicemail, as typed, and whether it is added: remembered on the device. */
export interface Videophone {
  on: boolean;
  number: string;
}

export type VoicemailState = "sending" | "delivered" | "failed";
/** How a voicemail went, as our server knows it; `reason` only when it was not delivered and the service said why. */
export interface VoicemailStatus { status: VoicemailState; reason: VoicemailReason | null }
/**
 * Why our server did not send a voicemail: a number it cannot use, or the same as the number it comes from; already
 * left at that number; none left; no spoken version; it could not be made ready (nothing sent). `unknown`: no answer
 * came back, so it may have gone, and it is not sent again.
 */
export type VoicemailRefusal = "bad_phone" | "bad_videophone" | "same_number" | "already" | "spent" | "not_ready" | "failed" | "unknown";
/**
 * A voicemail sent, or why not. `callerId`: the number the person sees it come from, the signer's videophone number or
 * the voicemail service's; "refused" when the videophone number was refused as the caller and it went with the
 * service's.
 */
export type VoicemailSent =
  | ({ ok: true; id: string; callerId: "videophone" | "account" | "refused" } & VoicemailStatus)
  | { ok: false; why: VoicemailRefusal };
/**
 * A video message made on our server: its link works as soon as its first take is ready at the video host. `uploads`
 * is the takes still on their way there from this device, when they are.
 */
export interface VideoMessage {
  id: string;
  url: string;
  audioUrl: string | null;
  uploads?: VideoUploads;
  /** With a voice asked for: what became of the spoken version, once known. It never takes the message with it. */
  spoken?: Promise<SpokenOutcome>;
}
/**
 * What a message link leaves out (Message mix): its video (none is uploaded, and the video host is asked nothing), or
 * its text beneath (the link page and its preview show none of the English; the captions stay on the video). Named
 * only when left out, so a message with neither named is today's video message, sent and stored as before.
 */
export interface LeftOut {
  video?: false;
  text?: false;
}
/**
 * The spoken version's file, once made, for the signer (Message mix): a link that downloads it (the browser), or a save
 * dialog and, on a Mac, the system's share menu (the desktop app). Each says how it went; a dialog closed is "canceled".
 */
export interface AudioFileActions {
  href?: string;
  save?(): Promise<"saved" | "canceled" | "failed">;
  share?(): Promise<"shared" | "failed">;
}
/** A live session the server has opened. callsUrl is our own server's: the offer, candidates and hang-up go there. */
export interface LiveGrant { liveId: string; iceServers: RTCIceServer[]; callsUrl: string }
/** One request to a live call on our own server: the offer, a batch of trickled candidates, or the hang-up. */
export type LiveCallRequest = { offer: string } | { candidates: string } | { hangUp: true };
/** `refused`: the server will not take it (400); `gone`: the call is closed (404); `failed`: anything else, this time. */
export type LiveCallAnswer = { ok: true; answer?: string } | { ok: false; why: "refused" | "gone" | "failed" };

/** A correction for Sign-Speak: one recognized segment, rated, with what it should have said. Never video. */
export interface Correction {
  segmentId: string;
  rating: "good" | "bad";
  correction: string;
}

export interface Backend {
  allowance(): Promise<Allowance>;                               // remainingSeconds null on own keys
  translate(take: Take, opts: { hint: string }): Promise<Translation>;
  // signs: the person's own signs (My signs); left out or [] when there are none.
  shape(input: { phrases: Phrase[]; confidence: number | null; drafts: string[]; preset: Preset; names: string[]; signs?: SignHint[] }): Promise<Shaped>;
  // The shaped English in another language; null when it failed (and the English is then never sent in its place).
  // withBack: also a separate translation of the result back into English, made from the result alone.
  translateTo(input: { english: string; language: OtherLanguage; names: string[]; withBack: boolean }): Promise<InLanguage | null>;
  // The result back into English, from the result alone: for the check panel after it was typed right away. Null: failed.
  translateBack(input: { text: string; language: OtherLanguage }): Promise<string | null>;
  /**
   * Before an email, a post or a video message goes out: its subject (email only) and at most one question about a
   * part that is unclear. `doubtful`: the parts of `english` shaping marked, none once it was edited. `asked`: a
   * question was already asked or settled for this message, so none is asked again. Type and Copy never call it. Never
   * throws, or if it does the send goes ahead with none: `{ question: null, subject: null }` is always acceptable.
   */
  prepare(input: { english: string; doubtful: Span[]; drafts: string[]; destination: Destination; asked?: boolean }): Promise<Prepared>;
  // The signing avatar (Show in ASL) was cut on 2026-12-17: these two, and the parts that call them, are kept unused.
  signEnglish(text: string): Promise<SignedClip>;
  summarize(text: string): Promise<string>;
  /**
   * A message link. With `leftOut.video`, no takes are sent and nothing is uploaded: a voice is then needed, since the
   * spoken version is the message. With `leftOut.text`, the link page shows none of the English.
   */
  createVideoMessage(input: { takes: { take: Take; phrases: Phrase[] }[]; english: string; voiceId: string | null; leftOut?: LeftOut }): Promise<VideoMessage>;
  /**
   * A spoken version for a video message already made, in this voice, made by the server from the message's own
   * English: asked again from a list. Never throws. Absent where there are no spoken versions (own keys, replay).
   */
  addSpokenVersion?(id: string, voiceId: string): Promise<SpokenOutcome>;
  /**
   * Leaves a video message's spoken version as a voicemail at `phone`, with the videophone line at its end when
   * `videophone` is given: only the numbers go, never any text or audio. Sent once, never again by itself. Never
   * throws. Absent where there are no voicemails (own keys without an invitation, replay).
   */
  leaveVoicemail?(id: string, input: { phone: string; videophone: string | null }): Promise<VoicemailSent>;
  /** How a voicemail left on this message went; null when it could not be asked. Never throws. */
  voicemailStatus?(id: string, voicemailId: string): Promise<VoicemailStatus | null>;
  // The link stops working at once; videoRemoved: the video host has confirmed the video is gone (asking again retries)
  deleteVideoMessage(id: string): Promise<{ videoRemoved: boolean }>;
  // null when live is off, spent or unavailable, and the app then records as usual
  openLive(input: { takeId: string }): Promise<LiveGrant | null>;
  // started must be ok before slr.start is sent; finished carries the camera's seconds sent (frames sent / 30), what
  // Sign-Speak bills, and the server settles to the larger of that and its own clock, never past the reservation.
  // reservedSeconds, on started: what our server reserved for the take, the most it may run; the take is capped there
  // (no number: no reservation known, and the take keeps its cap)
  markLive(input: { liveId: string; takeId: string; at: "started" | "finished"; inputSeconds?: number }): Promise<{ ok: boolean; reservedSeconds?: number }>;
  // the offer's answer comes back as `answer`; never throws; the hang-up still goes out as the page unloads
  liveCall(grant: LiveGrant, request: LiveCallRequest): Promise<LiveCallAnswer>;
  // a correction the person chose to send (Privacy); the caller sends it once, and a failure is silent
  feedback?(correction: Correction): Promise<void>;
}
