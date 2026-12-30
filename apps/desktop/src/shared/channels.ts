/** The names of the messages between the panel's page and the main process (ipc.ts, the preload). */
export const CHANNELS = {
  panelInfo: "stt:panel-info",
  context: "stt:context",
  settings: "stt:settings",
  saveSettings: "stt:save-settings",
  keys: "stt:keys",
  send: "stt:send",
  /** Page to main: the stage, and the panel's size. */
  report: "stt:report",
  /** Main to page: the sign key was tapped. */
  sign: "stt:sign",
  /** Main to page: Escape, or the panel's time is up. */
  cancel: "stt:cancel",
  /** Main to the panel's page: open the check panel on the last message typed (the note's Check). */
  review: "stt:review",
  /** Page to main: the keyboard layout's keys for the paste and undo shortcuts. */
  layout: "stt:layout",
  /** Main to the note's page: what to show. */
  note: "stt:note",
  /** The note's page to main: the pointer over it, its height, Undo, Check. */
  noteHover: "stt:note-hover",
  noteSize: "stt:note-size",
  noteUndo: "stt:note-undo",
  noteCheck: "stt:note-check",
  /** The note's page to main: the offer taken (My signs). Main to the panel's page: send that take again with it. */
  noteOffer: "stt:note-offer",
  takeOffer: "stt:take-offer",
  /** The panel page has not the take the note's offer asked for, or cannot send it now (My signs). */
  offerLost: "stt:offer-lost",
  /** The first run's page and main: whether typing is allowed, the key, open the setting, done. */
  firstRunStatus: "stt:first-run-status",
  firstRunOpen: "stt:first-run-open",
  firstRunDone: "stt:first-run-done",
  firstRunSize: "stt:first-run-size",
  firstRunKey: "stt:first-run-key",
  /** The first run's one question: what happens after signing (read, and set). */
  firstRunAfter: "stt:first-run-after",
  firstRunSetAfter: "stt:first-run-set-after",
  /** A page asks for one of the seven signed clips (clips.ts); main asks our site, with no key, and gives the file. */
  clip: "stt:clip",
  /** The panel's page to main: one request to the backend, which the main process holds (backendHost.ts). */
  backend: "stt:backend",
  /** The panel's and the first run's pages and main: how the app translates now, and when that changes. */
  connection: "stt:connection",
  connectionChanged: "stt:connection-changed",
  /** Main to the panel's page: the invitation's time left as last read with nothing of its own open, and its end. */
  timeLeftChanged: "stt:time-left-changed",
  /** The panel's page to main: whether the last change of mode's hang-up of our live calls was answered as done. */
  released: "stt:released",
  /** The panel's and the first run's pages to main: a claim code to swap for the invitation's token. */
  claim: "stt:claim",
  /** Main to the panel's page: a link asks to use an invitation code; the panel asks the person first. */
  claimLink: "stt:claim-link",
  /** Main to the settings page: show this section (the window was asked for again, from the menu or the panel). */
  settingsSection: "stt:settings-section",
  /** Main to every page: the settings file changed (in the settings window, or by the panel). */
  settingsChanged: "stt:settings-changed",
  /** The settings page and main: who pays, and its changes; own keys in, never out; the sign key; history. */
  account: "stt:account",
  accountChanged: "stt:account-changed",
  saveKey: "stt:save-key",
  useMode: "stt:use-mode",
  keysChanged: "stt:keys-changed",
  capturing: "stt:capturing",
  setSignKey: "stt:set-sign-key",
  openAccessibility: "stt:open-accessibility",
  seenApps: "stt:seen-apps",
  /** The panel's page to main: open the settings window (the gear, or an error that says so). */
  openSettings: "stt:open-settings",
  /** The panel's camera opened or closed: the tray's line and icon follow it. */
  camera: "stt:camera",
  /** The history on this computer: the settings window reads it, deletes from it, copies an entry. */
  history: "stt:history",
  historyRemove: "stt:history-remove",
  historyClear: "stt:history-clear",
  historyLeft: "stt:history-left",
  forgetData: "stt:forget-data",
  historyCopy: "stt:history-copy",
  /** An entry was kept: the settings window reads the history again. */
  historyChanged: "stt:history-changed",
  /** The settings window and main: the invitation's video messages, by id; deleting one, sending its video again, its link. */
  videoLinks: "stt:video-links",
  videoLinkRemove: "stt:video-link-remove",
  videoLinkRetry: "stt:video-link-retry",
  videoLinkSpoken: "stt:video-link-spoken",
  /** Leave a link's spoken version as a voicemail (its id and two numbers), and how one went. */
  videoLinkVoicemail: "stt:video-link-voicemail",
  videoLinkVoicemailStatus: "stt:video-link-voicemail-status",
  videoLinkCopy: "stt:video-link-copy",
  videoLinkOpen: "stt:video-link-open",
  /** A link's spoken version as a file (Message mix): saved, or on a Mac shared. Settings by id; the panel by the link it just made. */
  videoLinkAudio: "stt:video-link-audio",
  linkAudio: "stt:link-audio",
  /** The same, from the note after typing a link: for the link it shows, which main knows (it names none). */
  noteAudio: "stt:note-audio",
  /**
   * My signs, adding a sign by signing it: the settings window asks main to open the panel for a sign (by its id);
   * main tells the panel's page which sign; the panel's page gives main each video clip to keep, encrypted
   * (mySignClips.ts). Nothing here sends a clip anywhere.
   */
  mySignTeach: "stt:my-sign-teach",
  mySignOpen: "stt:my-sign-open",
  mySignClip: "stt:my-sign-clip",
  /** Whether clips of a removed sign could not be deleted (the settings window asks; main tells it when that changes). */
  mySignClipsLeft: "stt:my-sign-clips-left",
  mySignClipsLeftChanged: "stt:my-sign-clips-left-changed",
  /** Main to the settings window: a video message was made, deleted, or its video moved along. */
  videoLinksChanged: "stt:video-links-changed",
} as const;
