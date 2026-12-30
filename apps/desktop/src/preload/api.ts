import type { AfterSigning, ClipId, Destination, Language, Preset, Stage, VoicemailSent, VoicemailStatus } from "@signtype/core";
import type { SendOutcome } from "@signtype/core/ui";
import type { BackendReply } from "../main/backendHost";
import type { AccountStatus, ClaimResult, Ended, KeySaved, ModeKind, OwnKeyName } from "../main/connection";
import type { KeyChangeResult } from "../main/keyChange";
import type { Section } from "../shared/sections";
import type { NoteInfo } from "../main/noteController";
import type { DesktopSettings } from "../main/settingsStore";
import type { HistoryEntry } from "../main/history";
import type { SeeingState } from "../shared/seeingWords";
import type { KeysInUse } from "../main/shortcuts";
import type { ForgetResult } from "../main/forgetData";
import type { VideoLinkView } from "../main/videoLinks";
import type { TeachOpened } from "../main/ipc";

/** What the page needs to know about its window, once, as it starts. */
export interface PanelInfo {
  /** "off": the window has no blur material, and the camera panel is drawn solid. */
  glass: "on" | "off";
  /** English while signing is offered: with a real backend not in practice, the camera panel keeps room for it. */
  live: boolean;
  /** The window's own corner radius, in px, which the glass panel follows over the material. */
  radius: number;
  /** Every panel, solid ones too, takes the window's corners: the material stays behind each stage (Windows). */
  windowCorners: boolean;
}

/** The stage the page shows and the panel's size, for the window to follow. */
export interface PanelReport { stage: Stage; finishing: boolean; width: number; height: number }

/**
 * The keys as settings shows them: which work, whether the fallback stands in for the tap keys, and whether the sign key
 * can be seen now (seeingWords.ts; "ok" when it does not need to be).
 */
export type KeysStatus = Pick<KeysInUse, "sign" | "signToMe" | "using" | "keys"> & { seeing?: SeeingState };

/** What the note shows about a take, sent with its English. */
export interface SendMeta {
  style: Preset;
  unsure: number;
  mayBeWrong: boolean;
  /** What it goes out in, when not English: the note names it. */
  language?: Language;
  /** The page's number for this take. */
  id: number;
  /** The take this one replaces (Type it after Check), or null. */
  replaces: number | null;
  /** An email draft's subject, when one was made. */
  subject?: string | null;
  /** Our server's practice sample, not the person's signing: never kept in the history. */
  practice?: boolean;
  /** My signs: the first change only offered, which the note offers to make (English only). */
  offer?: { meaning: string; was: string } | null;
}

/** How the app translates now (connection.ts). */
/**
 * How the app translates now (connection.ts), and whether the invitation in use is known, in this run, to have ended
 * or to have no time left: the panel then sends its token only at the person's tap, not at load.
 */
export interface ConnectionInfo {
  mode: ModeKind;
  ended: Ended | null;
  /**
   * A Sign-Speak key is saved: an invitation used up or refused gives way to it (the main process moves to the key), so
   * the panel shows no box for it. Without one, the box says a key works too.
   */
  keyReady: boolean;
  /**
   * The invitation's seconds left, as our server said in a read made with nothing of this invitation's open (no clip,
   * no live call, no hang-up waiting for its answer): what a clip's cap comes from. Null on own keys, and before any
   * such read; a read made while something is open never changes it.
   */
  timeLeft: number | null;
}

/** The time left and the invitation's end as the main process now knows them (ConnectionInfo), when they change. */
export interface TimeLeft {
  timeLeft: number | null;
  ended: Ended | null;
}

/** A link asked to use an invitation: its code, and whether it would replace one in use. */
/** A link's code, and what it would replace: an invitation in use, own keys in use, or nothing. */
export interface ClaimLink { code: string; replacing: "invitation" | "ownKeys" | null }

/** What the first run shows: whether the app may type, and the sign key working now. */
export interface FirstRunStatus { platform: string; canType: boolean; signKey: string }

/** What the note's page can call. */
export interface NoteApi {
  onShow(fn: (info: NoteInfo) => void): () => void;
  hover(inside: boolean): void;
  size(height: number): void;
  undo(): void;
  check(): void;
  /** The offer taken (My signs). */
  offer(): void;
  /** A Mac: the note may offer Share audio file. */
  canShare: boolean;
  /** The file of the link the note shows (Message mix), saved where the person chooses. */
  saveAudio(): Promise<"saved" | "canceled" | "failed">;
  /** The same, through the system's share menu (a Mac only). */
  shareAudio(): Promise<"shared" | "failed">;
}

/** What the first run's page can call. */
export interface FirstRunApi {
  status(): Promise<FirstRunStatus>;
  onStatus(fn: (status: FirstRunStatus) => void): () => void;
  /** Opens the Accessibility settings (on a Mac). */
  open(): void;
  done(): void;
  /** For a keyboard without the sign key: settings, at the sign key. */
  chooseKey(): void;
  size(height: number): void;
  connection(): Promise<ConnectionInfo>;
  onConnection(fn: (c: ConnectionInfo) => void): () => void;
  claim(code: string, replace: boolean): Promise<ClaimResult>;
  /** What happens after signing, for the apps no context lists, as kept now. */
  after(): Promise<AfterSigning>;
  /** Keeps the person's answer to the first run's question. False when it could not be kept. */
  setAfter(after: AfterSigning): Promise<boolean>;
}

/** What the settings window's page can call. Keys go in; none ever comes back, only a word on what became of it. */
export interface SettingsApi {
  platform: string;
  load(): Promise<DesktopSettings>;
  save(change: Partial<DesktopSettings>): Promise<DesktopSettings>;
  /** The settings file changed (the panel kept an app in a context, a name was remembered). */
  onChanged(fn: (s: DesktopSettings) => void): () => void;
  /** The window was asked for again, at this section. */
  onSection(fn: (section: Section) => void): () => void;
  keys(): Promise<KeysStatus>;
  onKeys(fn: (k: KeysStatus) => void): () => void;
  account(): Promise<AccountStatus>;
  onAccount(fn: (a: AccountStatus) => void): () => void;
  saveKey(name: OwnKeyName, value: string | null): Promise<KeySaved>;
  useMode(mode: "invitation" | "ownKeys"): Promise<boolean>;
  claim(code: string, replace: boolean): Promise<ClaimResult>;
  /** The window waits for a new key: the sign key does nothing meanwhile. */
  capturing(on: boolean): void;
  setSignKey(setting: string): Promise<KeyChangeResult>;
  openAccessibility(): void;
  seenApps(): Promise<string[]>;
  /** The history on this computer, newest first; and a call when an entry is kept. */
  history(): Promise<HistoryEntry[]>;
  onHistory(fn: () => void): () => void;
  historyRemove(id: string): Promise<boolean>;
  historyClear(): Promise<boolean>;
  /** A history file is still on disk: it could not be deleted. */
  historyLeft(): Promise<boolean>;
  /** Puts the entry's English on the clipboard. */
  historyCopy(id: string): Promise<void>;
  /** Deletes this app's data from this computer; the app then starts again. What is left when it cannot. */
  forgetData(): Promise<ForgetResult>;
  /**
   * The invitation's video messages, newest first; `loaded`: our server answered. `fresh` (the default) asks our server
   * again; otherwise its last answer. And a call when they change, `fresh` when our server's list has changed too.
   */
  videoLinks(fresh?: boolean): Promise<{ items: VideoLinkView[]; loaded: boolean }>;
  onVideoLinks(fn: (fresh: boolean) => void): () => void;
  videoLinkRemove(id: string): Promise<"deleted" | "pending" | "failed">;
  /** Sends a video that did not finish again; false when there is none to send. */
  videoLinkRetry(id: string): Promise<boolean>;
  /** Add a spoken version again, where it could not be made: false when it cannot be tried. */
  videoLinkSpoken(id: string): Promise<boolean>;
  /**
   * Leaves a link's spoken version as a voicemail (where its row offers it): exactly the link's id and the two numbers,
   * each a whole number (normalizePhone) or the videophone null. Main checks them again; neither is kept.
   */
  videoLinkVoicemail(input: { messageId: string; phone: string; videophone: string | null }): Promise<VoicemailSent>;
  /** How a voicemail on a link went; null when it could not be asked. */
  videoLinkVoicemailStatus(id: string, voicemailId: string): Promise<VoicemailStatus | null>;
  /** Puts the link on the clipboard; false when it could not. */
  videoLinkCopy(id: string): Promise<boolean>;
  /** Opens the link in the browser. */
  videoLinkOpen(id: string): Promise<void>;
  /**
   * Adding a sign by signing it: opens the panel to teach the sign with this id (saved in the settings first). What came
   * of it: "busy" while the panel is up, "noWay" with neither an invitation nor own keys.
   */
  teachSign(signId: string): Promise<TeachOpened>;
  /** Whether video clips of a removed sign could not be deleted from this computer (tried again at each save and start). */
  mySignClipsLeft(): Promise<boolean>;
  onMySignClipsLeft(fn: (left: boolean) => void): () => void;
  /**
   * A link's spoken version as a file, where its row offers it (Message mix): Save audio file, or on a Mac Share audio
   * file. "canceled": the save dialog was closed.
   */
  videoLinkAudio(id: string, action: "save"): Promise<"saved" | "canceled" | "failed">;
  videoLinkAudio(id: string, action: "share"): Promise<"shared" | "failed">;
}

/** The spoken version's file of the link the panel just made (Message mix), from the done panel. */
export interface LinkAudioApi {
  /** A Mac: the system's share menu is there. */
  canShare: boolean;
  save(url: string): Promise<"saved" | "canceled" | "failed">;
  share(url: string): Promise<"shared" | "failed">;
}

/** What the page can call on the app, as `window.stt`. */
export interface SttApi {
  panelInfo(): Promise<PanelInfo>;
  /** The app that was in front when the sign key was last tapped (never this app); null name when unknown. */
  context(): Promise<{ appName: string | null }>;
  settings(): Promise<DesktopSettings>;
  saveSettings(change: Partial<DesktopSettings>): Promise<DesktopSettings>;
  /** The keys working now, for settings to show. */
  keys(): Promise<KeysStatus>;
  /**
   * Delivers the approved text to the selected destination. Resolves
   * `{ onClipboard: true }` when it could not be typed and is on the clipboard instead.
   */
  send(destination: Destination, english: string, meta?: SendMeta): Promise<SendOutcome>;
  report(r: PanelReport): void;
  /** The sign key was tapped. `context` is the app in front when the panel opens, null when the panel is already up. */
  onSign(fn: (context: { appName: string | null } | null) => void): () => void;
  /** Escape was pressed while the panel did not have the keyboard, or the done panel's time is up. */
  onCancel(fn: () => void): () => void;
  /** Check on the note: open the check panel on the last message typed, in this app. */
  /** Check on the note: the check panel on take `id` (the number sent with it), in the app it was typed into. */
  onReview(fn: (context: { appName: string | null; id: number }) => void): () => void;
  /** The note's offer (My signs): send take `id` again with its first offer taken, in place of the first text. */
  onTakeOffer(fn: (id: number) => void): () => void;
  /** The take the note's offer asked for is gone from this page, or cannot be sent now: the note says nothing changed. */
  offerLost(id: number): void;
  /** One request to the backend in the main process (ipcBackend.ts). */
  backend(method: string, args: unknown[]): Promise<BackendReply>;
  connection(): Promise<ConnectionInfo>;
  onConnection(fn: (c: ConnectionInfo) => void): () => void;
  /** The invitation's time left or its end changed, with the way to translate the same. */
  onTimeLeft(fn: (t: TimeLeft) => void): () => void;
  /**
   * After a change of mode: whether the live calls on our server's grant that the change left were all hung up,
   * answered as done. Waits for the answers; false when any hang-up failed.
   */
  released(): Promise<boolean>;
  /** Swaps a claim code for the invitation; `replace`: the person agreed to replace the one in use. */
  claim(code: string, replace: boolean): Promise<ClaimResult>;
  /** A link asked to use an invitation; the panel asks the person before anything is claimed. */
  onClaimLink(fn: (link: ClaimLink) => void): () => void;
  /** The settings file changed elsewhere (the settings window). */
  onSettings(fn: (s: DesktopSettings) => void): () => void;
  /** The gear, or an error that says so: the settings window. */
  openSettings(section?: Section): void;
  /** The camera opened or closed, for the tray. */
  camera(on: boolean): void;
  /**
   * One of the seven signed clips, as a file, or null when there is none to play (the person's files are not up yet, or
   * our site cannot be reached). The app asks our site with a plain request that carries no key.
   */
  clip(id: ClipId): Promise<ArrayBuffer | null>;
  linkAudio: LinkAudioApi;
  /** Adding a sign by signing it: main asks the panel to teach this sign (the panel is down when it asks). */
  onTeachSign(fn: (sign: { signId: string; meaning: string }) => void): () => void;
  /** One video clip of the sign being taught, to keep on this computer, encrypted. True when this clip was kept. */
  keepSignClip(signId: string, clip: Uint8Array, mimeType: string): Promise<boolean>;
  note: NoteApi;
  firstRun: FirstRunApi;
  settingsPage: SettingsApi;
}
