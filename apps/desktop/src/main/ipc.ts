// The messages the app's pages may send to the main process. Each is answered only for the app's own page that it
// belongs to (the panel, the note, the first run), and its arguments are checked here before anything acts on them.
import { isClipId, languageOf, MAX_TAKE_BYTES, SIGN_LIMITS } from "@signtype/core";
import type { AfterSigning, ClipId, Destination, Preset, Stage, VoicemailSent, VoicemailStatus } from "@signtype/core";
import type { SendOutcome } from "@signtype/core/ui";
import { CHANNELS } from "../shared/channels";
import type { FirstRunStatus, KeysStatus, PanelInfo, PanelReport } from "../preload/api";
import type { TypedInfo } from "./afterTyping";
import type { BackendReply } from "./backendHost";
import type { AccountStatus, ClaimResult, Ended, KeySaved, ModeKind, OwnKeyName } from "./connection";
import type { KeyChangeResult } from "./keyChange";
import { isSection } from "../shared/sections";
import type { Section } from "../shared/sections";
import type { DesktopSettings } from "./settingsStore";
import { LIMITS } from "../shared/limits";
import type { HistoryEntry } from "./history";
import type { ForgetResult } from "./forgetData";
import type { VideoLinkView } from "./videoLinks";
import { isSignId } from "./mySignClips";

/** What became of asking for the panel to teach a sign: open, busy with something else, no way to translate, or no such sign. */
export type TeachOpened = "opened" | "busy" | "noWay" | "gone";

/** A video clip's kind, as a recorder names it ("video/webm;codecs=vp9"). */
const CLIP_MIME = /^video\/[a-z0-9.+-]+(;[a-z0-9=.,+\- ]*)?$/i;
const MAX_MIME = 100;

const STAGES: readonly Stage[] = ["notice", "idle", "camera", "signing", "noHands", "translating", "shaping", "check", "preparing", "sending", "done", "error"];
const DESTINATIONS: readonly Destination[] = ["type", "copy", "email", "post", "video"];
const PRESETS: readonly Preset[] = ["message", "email", "prompt", "exact"];
/** Longer than any take's English could be. */
const MAX_ENGLISH = 20_000;
const MAX_SIDE = 10_000;
/** More unsure parts than any take could have. */
const MAX_UNSURE = 1000;

const isSide = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= MAX_SIDE;

export function parseReport(raw: unknown): PanelReport | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!STAGES.includes(r.stage as Stage) || typeof r.finishing !== "boolean" || !isSide(r.width) || !isSide(r.height)) return null;
  return { stage: r.stage as Stage, finishing: r.finishing, width: r.width, height: r.height };
}

const PLAIN: TypedInfo = { style: "message", unsure: 0, mayBeWrong: false, language: "en" };

/** My signs' offer: a meaning and the word it may stand for, within SIGN_LIMITS; anything else is none. */
function parseOffer(raw: unknown): TypedInfo["offer"] {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const fits = (v: unknown, max: number): v is string => typeof v === "string" && v.trim() !== "" && v.length <= max;
  return fits(o.meaning, SIGN_LIMITS.meaning) && fits(o.was, SIGN_LIMITS.reading) ? { meaning: o.meaning, was: o.was } : null;
}

/** What the note shows about a take; anything malformed is the plain default. */
function parseMeta(raw: unknown): TypedInfo {
  if (typeof raw !== "object" || raw === null) return PLAIN;
  const m = raw as Record<string, unknown>;
  const style = m.style ?? PLAIN.style;
  const unsure = m.unsure ?? 0;
  const mayBeWrong = m.mayBeWrong ?? false;
  if (!PRESETS.includes(style as Preset) || !Number.isInteger(unsure) || (unsure as number) < 0 || (unsure as number) > MAX_UNSURE) return PLAIN;
  if (typeof mayBeWrong !== "boolean") return PLAIN;
  // A language not in the list reads as English.
  const language = languageOf(m.language);
  const info: TypedInfo = { style: style as Preset, unsure: unsure as number, mayBeWrong, language };
  // The note offers a change only to English: what was typed in another language has no offer.
  if (m.offer !== undefined) info.offer = language === "en" ? parseOffer(m.offer) : null;
  return info;
}

/** A practice sample unless the page says plainly it is not one: a sample must never be kept in the history. */
function parsePractice(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null) return false;
  const p = (raw as Record<string, unknown>).practice;
  return p === undefined ? false : p !== false;
}

/** Which take this is, by the page's number, and which earlier take it replaces (Type it after Check). */
export interface TakeIds { id: number; replaces: number | null }

const isId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

function parseTake(raw: unknown): TakeIds {
  const m = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const id = isId(m.id) ? m.id : 0;
  // A malformed replacement matches no take: the flow then leaves the first text alone and pastes nothing twice.
  const replaces = m.replaces === undefined || m.replaces === null ? null : isId(m.replaces) ? m.replaces : -1;
  return { id, replaces };
}

export function parseSend(
  destination: unknown,
  english: unknown,
  meta?: unknown,
): { destination: Destination; english: string; meta: TypedInfo; take: TakeIds; subject: string | null; practice: boolean } | null {
  if (!DESTINATIONS.includes(destination as Destination)) return null;
  if (typeof english !== "string" || english.length > MAX_ENGLISH) return null;
  return { destination: destination as Destination, english, meta: parseMeta(meta), take: parseTake(meta), subject: parseSubject(meta), practice: parsePractice(meta) };
}

/** Longer than any subject the model makes. */
const MAX_SUBJECT = 300;
function parseSubject(raw: unknown): string | null {
  const subject = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>).subject : undefined;
  return typeof subject === "string" && subject.length <= MAX_SUBJECT ? subject : null;
}

export interface IpcHandlers {
  panelInfo(): PanelInfo;
  context(): { appName: string | null };
  settings(): DesktopSettings;
  saveSettings(change: Partial<DesktopSettings>): DesktopSettings;
  keys(): KeysStatus;
  /** `practice`: the English is a practice sample, never kept in the history. */
  send(destination: Destination, english: string, meta: TypedInfo, take: TakeIds, subject: string | null, practice: boolean): Promise<SendOutcome>;
  report(r: PanelReport): void;
  /** The keyboard layout's letters, unchecked: platform.ts parses them. */
  layout(raw: unknown): void;
  noteHover(inside: boolean): void;
  noteSize(height: number): void;
  noteUndo(): void;
  noteCheck(): void;
  /** The note's offer taken (My signs). */
  noteOffer(): void;
  /** The panel page cannot send the take the note's offer asked for: nothing changes, and the note says so. */
  offerLost(id: number): void;
  firstRunStatus(): FirstRunStatus;
  firstRunOpen(): void;
  firstRunDone(): void;
  firstRunSize(height: number): void;
  /** The first run's "choose another key": settings, at the sign key. */
  firstRunKey(): void;
  /** The first run's question: what happens after signing for "General", and the person's answer kept. */
  firstRunAfter(): AfterSigning;
  firstRunSetAfter(after: AfterSigning): boolean;
  /** One of the seven signed clips as a file, or null. Asked of our site with the invitation's token and no key or cookie (clips.ts). */
  clip(id: ClipId): Promise<ArrayBuffer | null>;
  /** One request to the backend; its arguments are checked by the backend host. */
  backend(method: string, args: unknown[]): Promise<BackendReply>;
  connection(): { mode: ModeKind; ended: Ended | null; keyReady: boolean };
  /** Whether the last change of mode's hang-up of our calls was answered as done (connection.released). */
  released(): Promise<boolean>;
  claim(code: string, replace: boolean): Promise<ClaimResult>;
  /** The settings window: who pays, as whether each is there; never a token or a key. */
  account(): AccountStatus;
  /** One of the person's own keys, in (or removed with null). Only a word comes back. */
  saveKey(name: OwnKeyName, value: string | null): KeySaved;
  useMode(mode: "invitation" | "ownKeys"): boolean;
  /** The settings window is waiting for a new key: the sign key does nothing meanwhile. */
  capturing(on: boolean): void;
  setSignKey(setting: string): KeyChangeResult;
  openAccessibility(): void;
  /** The apps seen in front in this run, kept in memory only. */
  seenApps(): string[];
  /** The history on this computer (history.ts), for the settings window only. */
  history(): HistoryEntry[];
  /** False when it could not be deleted. */
  historyRemove(id: string): boolean;
  /** False when the file could not be deleted. */
  historyClear(): boolean;
  /** A history file is still on disk (one that could not be deleted when the history was turned off). */
  historyLeft(): boolean;
  /** Puts one entry's English on the clipboard, at the person's press. */
  historyCopy(id: string): void;
  /** Deletes this app's data from this computer and starts again; what is left when it cannot (forgetData.ts). */
  forgetData(): Promise<ForgetResult>;
  /** The panel's gear, or an error that says so: the settings window, at a section or the first. */
  openSettings(section: Section | undefined): void;
  /** The panel's camera is on or off. */
  camera(on: boolean): void;
  /** The invitation's video messages (videoLinks.ts), for the settings window only. `loaded`: our server answered. */
  videoLinks(fresh: boolean): Promise<{ items: VideoLinkView[]; loaded: boolean }>;
  videoLinkRemove(id: string): Promise<"deleted" | "pending" | "failed">;
  /** False when that link has no video waiting to be sent again. */
  videoLinkRetry(id: string): boolean;
  /** Add a spoken version again to a link in the list that could not be made; false when it cannot be tried. */
  videoLinkSpoken(id: string): Promise<boolean>;
  /**
   * Leaves a link's spoken version as a voicemail, where the list offers it (videoLinks.ts). The numbers are only
   * passed on to our server, in that one request: never kept, and never in a log or an error.
   */
  videoLinkVoicemail(input: VoicemailRequest): Promise<VoicemailSent>;
  /** How a voicemail on a link in the list went; null when it could not be asked. */
  videoLinkVoicemailStatus(id: string, voicemailId: string): Promise<VoicemailStatus | null>;
  /** Puts the link on the clipboard; false when it could not. */
  videoLinkCopy(id: string): Promise<boolean>;
  /** Opens the link in the browser. */
  videoLinkOpen(id: string): void;
  /** A link's spoken version as a file (linkAudio.ts): saved where the person chooses, or on a Mac shared. */
  videoLinkAudio(id: string, action: "save" | "share"): Promise<"saved" | "canceled" | "shared" | "failed">;
  /** The same, for the link the panel just made, by its address; "failed" for any address this run did not make. */
  linkAudio(url: string, action: "save" | "share"): Promise<"saved" | "canceled" | "shared" | "failed">;
  /** The same, from the note, for the link it shows now; "failed" when it shows none. */
  noteAudio(action: "save" | "share"): Promise<"saved" | "canceled" | "shared" | "failed">;
  /** Adding a sign by signing it: the panel opens to teach the sign with this id (it is in the settings). */
  mySignTeach(signId: string): TeachOpened | Promise<TeachOpened>;
  /** One video clip of a sign being taught, from the panel: kept on this computer, encrypted (mySignClips.ts). */
  mySignClip(signId: string, clip: Uint8Array, mimeType: string): Promise<boolean>;
  /** Whether clips of a removed sign could not be deleted from this computer (mySignClips.ts left()). */
  mySignClipsLeft(): boolean;
}

/**
 * Settings a page may never change through saveSettings: where the invitation's token goes, how the app translates,
 * and the keys (which are changed only through setSignKey, so a key another app holds is never written).
 */
const MAIN_ONLY: readonly string[] = ["hostedUrl", "mode", "signKey", "signToMeKey"];
/** The privacy opt-ins: the settings window has their switches, and no other page may turn them on or off. */
const SETTINGS_ONLY: readonly string[] = ["history", "feedbackOptIn"];

/** What the review panel or settings page sends to leave a voicemail, and all of it. */
export interface VoicemailRequest {
  messageId: string;
  phone: string;
  videophone: string | null;
}
const VOICEMAIL_KEYS: readonly string[] = ["messageId", "phone", "videophone"];
const OWN_KEYS: readonly string[] = ["signSpeakKey", "modelKey"];
/** Longer than any key Sign-Speak or the model provider gives, pasted with room to spare. */
const MAX_KEY_TEXT = 4096;
/** Longer than any code typed with spaces. */
const MAX_CODE = 40;
const MAX_METHOD = 40;
const AFTER_VALUES: readonly AfterSigning[] = ["type", "checkWhenUnsure", "check"];
/** A video message's id, as our server makes them. */
const MESSAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Page = "panel" | "note" | "firstRun" | "settings";

const PAGES: Record<string, Page> = {
  "/panel/index.html": "panel",
  "/note/index.html": "note",
  "/first-run/index.html": "firstRun",
  "/settings/index.html": "settings",
};

/** Which of the app's pages an address is, by its path; null for any other. (Its origin is checked by isOurs.) */
export function pageOf(url: string): Page | null {
  try {
    return PAGES[new URL(url).pathname] ?? null;
  } catch {
    return null;
  }
}

export interface Sender { senderFrame?: { url: string } | null }

/** The part of Electron's ipcMain this uses. */
export interface IpcMainLike {
  handle(channel: string, fn: (event: Sender, ...args: unknown[]) => unknown): void;
  on(channel: string, fn: (event: Sender, ...args: unknown[]) => void): void;
}

export function registerIpc(ipc: IpcMainLike, h: IpcHandlers, isOurs: (url: string) => boolean): void {
  /** From the app's own origin, and from this page of it (any page when none is named). */
  const from = (event: Sender, page?: Page) => {
    const url = event.senderFrame?.url ?? "";
    return isOurs(url) && (page === undefined || pageOf(url) === page);
  };
  const answer = (channel: string, page: Page, fn: (...args: unknown[]) => unknown) =>
    ipc.handle(channel, (event, ...args) => {
      if (!from(event, page)) throw new Error("not the app's page");
      return fn(...args);
    });
  const answerFrom = (channel: string, pages: Page[], fn: (...args: unknown[]) => unknown) =>
    ipc.handle(channel, (event, ...args) => {
      if (!pages.some((page) => from(event, page))) throw new Error("not the app's page");
      return fn(...args);
    });
  const hear = (channel: string, page: Page | undefined, fn: (...args: unknown[]) => void) =>
    ipc.on(channel, (event, ...args) => {
      if (from(event, page)) fn(...args);
    });

  answer(CHANNELS.panelInfo, "panel", () => h.panelInfo());
  answer(CHANNELS.context, "panel", () => h.context());
  answerFrom(CHANNELS.settings, ["panel", "settings"], () => h.settings());
  ipc.handle(CHANNELS.saveSettings, (event, change) => {
    const settingsPage = from(event, "settings");
    if (!settingsPage && !from(event, "panel")) throw new Error("not the app's page");
    if (typeof change !== "object" || change === null || Array.isArray(change)) throw new Error("not a change");
    const kept = Object.fromEntries(
      Object.entries(change).filter(([key]) => !MAIN_ONLY.includes(key) && (settingsPage || !SETTINGS_ONLY.includes(key))),
    );
    return h.saveSettings(kept as Partial<DesktopSettings>);
  });
  answer(CHANNELS.backend, "panel", (method, args) => {
    if (typeof method !== "string" || method.length > MAX_METHOD || !Array.isArray(args)) throw new Error("not a backend call");
    return h.backend(method, args);
  });
  answerFrom(CHANNELS.connection, ["panel", "firstRun", "settings"], () => h.connection());
  answer(CHANNELS.released, "panel", () => h.released());
  answerFrom(CHANNELS.claim, ["panel", "firstRun", "settings"], (code, replace) => {
    if (typeof code !== "string" || code.length > MAX_CODE || typeof replace !== "boolean") throw new Error("not a claim");
    return h.claim(code, replace);
  });
  answerFrom(CHANNELS.keys, ["panel", "settings"], () => h.keys());

  answer(CHANNELS.account, "settings", () => h.account());
  answer(CHANNELS.saveKey, "settings", (name, value) => {
    const ok = OWN_KEYS.includes(name as string) && (value === null || (typeof value === "string" && value.length <= MAX_KEY_TEXT));
    if (!ok) throw new Error("not a key");
    return h.saveKey(name as OwnKeyName, value as string | null);
  });
  answer(CHANNELS.useMode, "settings", (mode) => {
    if (mode !== "invitation" && mode !== "ownKeys") throw new Error("not a mode");
    return h.useMode(mode);
  });
  answer(CHANNELS.setSignKey, "settings", (setting) => {
    if (typeof setting !== "string" || setting.length > LIMITS.key) throw new Error("not a key");
    return h.setSignKey(setting);
  });
  answer(CHANNELS.seenApps, "settings", () => h.seenApps());
  const historyId = (id: unknown): string => {
    if (typeof id !== "string" || id.length === 0 || id.length > LIMITS.id) throw new Error("not an entry");
    return id;
  };
  answer(CHANNELS.history, "settings", () => h.history());
  answer(CHANNELS.historyRemove, "settings", (id) => h.historyRemove(historyId(id)));
  answer(CHANNELS.historyClear, "settings", () => h.historyClear());
  answer(CHANNELS.historyLeft, "settings", () => h.historyLeft());
  // Nothing from the page: which folder and which files are main's own.
  answer(CHANNELS.forgetData, "settings", () => h.forgetData());
  answer(CHANNELS.historyCopy, "settings", (id) => h.historyCopy(historyId(id)));
  // A video message by its id only: main knows each link's address, and copies or opens no other.
  const messageId = (id: unknown): string => {
    if (typeof id !== "string" || !MESSAGE_ID.test(id)) throw new Error("not a message");
    return id;
  };
  answer(CHANNELS.videoLinks, "settings", (fresh) => h.videoLinks(fresh !== false));
  answer(CHANNELS.videoLinkRemove, "settings", (id) => h.videoLinkRemove(messageId(id)));
  answer(CHANNELS.videoLinkRetry, "settings", (id) => h.videoLinkRetry(messageId(id)));
  answer(CHANNELS.videoLinkSpoken, "settings", (id) => h.videoLinkSpoken(messageId(id)));
  // A spoken version's file (Message mix): from settings by a link's id, from the panel by the link it made, which
  // main checks against the links of this run. Only "save" or "share".
  const LINK_MAX = 2_048;
  const audioAction = (a: unknown): "save" | "share" => {
    if (a !== "save" && a !== "share") throw new Error("not an action");
    return a;
  };
  answer(CHANNELS.videoLinkAudio, "settings", (id, action) => h.videoLinkAudio(messageId(id), audioAction(action)));
  answer(CHANNELS.linkAudio, "panel", (url, action) => {
    if (typeof url !== "string" || url.length > LINK_MAX) throw new Error("not a link");
    return h.linkAudio(url, audioAction(action));
  });
  // From the note: the action alone; the link is the one main showed it.
  answer(CHANNELS.noteAudio, "note", (...args) => {
    if (args.length !== 1) throw new Error("not an action");
    return h.noteAudio(audioAction(args[0]));
  });
  // A voicemail: exactly { messageId, phone, videophone }, one plain object and nothing else (main and our server
  // check the numbers again). The error says only that it was refused, never what was in it.
  answerFrom(CHANNELS.videoLinkVoicemail, ["panel", "settings"], (...args) => {
    const [input] = args;
    if (args.length !== 1 || typeof input !== "object" || input === null || Object.getPrototypeOf(input) !== Object.prototype) throw new Error("not a voicemail");
    const keys = Reflect.ownKeys(input);
    if (keys.length !== 3 || !VOICEMAIL_KEYS.every((key) => keys.includes(key))) throw new Error("not a voicemail");
    const { messageId: id, phone, videophone } = input as Record<string, unknown>;
    const number = (v: unknown): v is string => typeof v === "string" && v.length <= LIMITS.videophone;
    if (!number(phone) || !(videophone === null || number(videophone))) throw new Error("not a voicemail");
    return h.videoLinkVoicemail({ messageId: messageId(id), phone, videophone });
  });
  answerFrom(CHANNELS.videoLinkVoicemailStatus, ["panel", "settings"], (id, voicemailId) => {
    if (typeof voicemailId !== "string" || !MESSAGE_ID.test(voicemailId)) throw new Error("not a voicemail");
    return h.videoLinkVoicemailStatus(messageId(id), voicemailId);
  });
  answer(CHANNELS.videoLinkCopy, "settings", (id) => h.videoLinkCopy(messageId(id)));
  answer(CHANNELS.videoLinkOpen, "settings", (id) => h.videoLinkOpen(messageId(id)));
  // Adding a sign: the settings window names the sign by its id only; main finds its meaning in the settings.
  answer(CHANNELS.mySignTeach, "settings", (id) => {
    if (!isSignId(id)) throw new Error("not a sign");
    return h.mySignTeach(id);
  });
  // Its video clips, from the panel only: bytes no bigger than any clip may be, of a video kind. Kept, never sent on.
  answer(CHANNELS.mySignClip, "panel", (id, clip, mimeType) => {
    if (!isSignId(id)) throw new Error("not a sign");
    const bytes = clip instanceof Uint8Array ? clip : clip instanceof ArrayBuffer ? new Uint8Array(clip) : null;
    if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_TAKE_BYTES) throw new Error("not a video clip");
    if (typeof mimeType !== "string" || mimeType.length > MAX_MIME || !CLIP_MIME.test(mimeType)) throw new Error("not a video clip");
    return h.mySignClip(id, bytes, mimeType);
  });
  answer(CHANNELS.mySignClipsLeft, "settings", () => h.mySignClipsLeft());
  hear(CHANNELS.capturing, "settings", (on) => {
    if (typeof on === "boolean") h.capturing(on);
  });
  hear(CHANNELS.openAccessibility, "settings", () => h.openAccessibility());
  hear(CHANNELS.openSettings, "panel", (section) => h.openSettings(isSection(section) ? section : undefined));
  hear(CHANNELS.camera, "panel", (on) => {
    if (typeof on === "boolean") h.camera(on);
  });
  answer(CHANNELS.send, "panel", (destination, english, meta) => {
    const parsed = parseSend(destination, english, meta);
    if (!parsed) throw new Error("not a send");
    return h.send(parsed.destination, parsed.english, parsed.meta, parsed.take, parsed.subject, parsed.practice);
  });
  hear(CHANNELS.report, "panel", (raw) => {
    const report = parseReport(raw);
    if (report) h.report(report);
  });
  hear(CHANNELS.layout, undefined, (raw) => h.layout(raw));

  hear(CHANNELS.noteHover, "note", (inside) => {
    if (typeof inside === "boolean") h.noteHover(inside);
  });
  hear(CHANNELS.noteSize, "note", (height) => {
    if (isSide(height)) h.noteSize(height);
  });
  hear(CHANNELS.noteUndo, "note", () => h.noteUndo());
  hear(CHANNELS.noteCheck, "note", () => h.noteCheck());
  hear(CHANNELS.noteOffer, "note", () => h.noteOffer());
  hear(CHANNELS.offerLost, "panel", (id) => {
    if (isId(id)) h.offerLost(id);
  });

  answer(CHANNELS.firstRunStatus, "firstRun", () => h.firstRunStatus());
  hear(CHANNELS.firstRunOpen, "firstRun", () => h.firstRunOpen());
  hear(CHANNELS.firstRunDone, "firstRun", () => h.firstRunDone());
  hear(CHANNELS.firstRunKey, "firstRun", () => h.firstRunKey());
  answer(CHANNELS.firstRunAfter, "firstRun", () => h.firstRunAfter());
  answer(CHANNELS.firstRunSetAfter, "firstRun", (after) => {
    if (typeof after !== "string" || !AFTER_VALUES.includes(after as AfterSigning)) throw new Error("not a choice");
    return h.firstRunSetAfter(after as AfterSigning);
  });
  // The notice (on the panel) and the first run have signed clips; nothing else does.
  answerFrom(CHANNELS.clip, ["panel", "firstRun"], (id) => {
    if (!isClipId(id)) throw new Error("not one of the clips");
    return h.clip(id);
  });
  hear(CHANNELS.firstRunSize, "firstRun", (height) => {
    if (isSide(height)) h.firstRunSize(height);
  });
}
