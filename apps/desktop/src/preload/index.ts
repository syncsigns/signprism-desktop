import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";
import { CHANNELS } from "../shared/channels";
import type { SettingsApi, SttApi } from "./api";

/** Subscribes to one message from the main process; the returned function unsubscribes. */
function listen<T extends unknown[]>(channel: string, fn: (...args: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, ...args: unknown[]) => fn(...(args as T));
  ipcRenderer.on(channel, listener);
  return () => void ipcRenderer.removeListener(channel, listener);
}

/** How long the keyboard map may take before the shortcut goes without it. */
const LAYOUT_WAIT_MS = 300;

/** Only a Mac sends the shortcuts by key position; Windows names V and Z by letter on every layout. */
const MAC = process.platform === "darwin";

/**
 * Tells the app which keys type V and Z in the keyboard layout now, before it sends a paste or an undo: on a Mac the
 * shortcut is sent by key, and the key for a letter moves with the layout (platform.ts). Only those two letters go.
 */
async function tellLayout(): Promise<void> {
  const keyboard = (navigator as Navigator & { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } }).keyboard;
  if (!keyboard) return;
  try {
    const map = await Promise.race([keyboard.getLayoutMap(), new Promise<null>((resolve) => setTimeout(() => resolve(null), LAYOUT_WAIT_MS))]);
    if (!map) return;
    const keys: Record<string, string> = {};
    map.forEach((value, code) => {
      if (value.toLowerCase() === "v" || value.toLowerCase() === "z") keys[code] = value;
    });
    ipcRenderer.send(CHANNELS.layout, keys);
  } catch {
    // No keyboard map here: the app uses where the letters are on QWERTY.
  }
}

const stt: SttApi = {
  panelInfo: () => ipcRenderer.invoke(CHANNELS.panelInfo),
  context: () => ipcRenderer.invoke(CHANNELS.context),
  settings: () => ipcRenderer.invoke(CHANNELS.settings),
  saveSettings: (change) => ipcRenderer.invoke(CHANNELS.saveSettings, change),
  keys: () => ipcRenderer.invoke(CHANNELS.keys),
  // Nothing waits here: on a Mac the layout was told when the panel opened.
  send: (destination, english, meta) => ipcRenderer.invoke(CHANNELS.send, destination, english, meta),
  report: (r) => ipcRenderer.send(CHANNELS.report, r),
  onSign: (fn) =>
    listen(CHANNELS.sign, (next: Parameters<typeof fn>[0]) => {
      // The panel opening: on a Mac the layout is read now, while the person signs, so the paste never waits for it.
      if (next && MAC) void tellLayout();
      fn(next);
    }),
  onCancel: (fn) => listen(CHANNELS.cancel, fn),
  onReview: (fn) => listen(CHANNELS.review, fn),
  onTakeOffer: (fn) => listen(CHANNELS.takeOffer, fn),
  offerLost: (id) => ipcRenderer.send(CHANNELS.offerLost, id),
  backend: (method, args) => ipcRenderer.invoke(CHANNELS.backend, method, args),
  connection: () => ipcRenderer.invoke(CHANNELS.connection),
  onConnection: (fn) => listen(CHANNELS.connectionChanged, fn),
  onTimeLeft: (fn) => listen(CHANNELS.timeLeftChanged, fn),
  released: () => ipcRenderer.invoke(CHANNELS.released),
  claim: (code, replace) => ipcRenderer.invoke(CHANNELS.claim, code, replace),
  onClaimLink: (fn) => listen(CHANNELS.claimLink, fn),
  onSettings: (fn) => listen(CHANNELS.settingsChanged, fn),
  openSettings: (section) => ipcRenderer.send(CHANNELS.openSettings, section),
  camera: (on) => ipcRenderer.send(CHANNELS.camera, on),
  clip: (id) => ipcRenderer.invoke(CHANNELS.clip, id),
  // Only a link this run made: main finds it by its address, and asks our server for no other.
  linkAudio: {
    canShare: MAC,
    save: (url) => ipcRenderer.invoke(CHANNELS.linkAudio, url, "save"),
    share: (url) => ipcRenderer.invoke(CHANNELS.linkAudio, url, "share"),
  },
  onTeachSign: (fn) => listen(CHANNELS.mySignOpen, fn),
  keepSignClip: (signId, clip, mimeType) => ipcRenderer.invoke(CHANNELS.mySignClip, signId, clip, mimeType),
  note: {
    onShow: (fn) => listen(CHANNELS.note, fn),
    hover: (inside) => ipcRenderer.send(CHANNELS.noteHover, inside),
    size: (height) => ipcRenderer.send(CHANNELS.noteSize, height),
    undo: () => (MAC ? void tellLayout().then(() => ipcRenderer.send(CHANNELS.noteUndo)) : ipcRenderer.send(CHANNELS.noteUndo)),
    check: () => ipcRenderer.send(CHANNELS.noteCheck),
    // Taking it sends an Undo, as the note's Undo does: on a Mac the layout is told first.
    offer: () => (MAC ? void tellLayout().then(() => ipcRenderer.send(CHANNELS.noteOffer)) : ipcRenderer.send(CHANNELS.noteOffer)),
    canShare: MAC,
    saveAudio: () => ipcRenderer.invoke(CHANNELS.noteAudio, "save"),
    shareAudio: () => ipcRenderer.invoke(CHANNELS.noteAudio, "share"),
  },
  firstRun: {
    status: () => ipcRenderer.invoke(CHANNELS.firstRunStatus),
    onStatus: (fn) => listen(CHANNELS.firstRunStatus, fn),
    open: () => ipcRenderer.send(CHANNELS.firstRunOpen),
    done: () => ipcRenderer.send(CHANNELS.firstRunDone),
    chooseKey: () => ipcRenderer.send(CHANNELS.firstRunKey),
    size: (height) => ipcRenderer.send(CHANNELS.firstRunSize, height),
    connection: () => ipcRenderer.invoke(CHANNELS.connection),
    onConnection: (fn) => listen(CHANNELS.connectionChanged, fn),
    claim: (code, replace) => ipcRenderer.invoke(CHANNELS.claim, code, replace),
    after: () => ipcRenderer.invoke(CHANNELS.firstRunAfter),
    setAfter: (after) => ipcRenderer.invoke(CHANNELS.firstRunSetAfter, after),
  },
  settingsPage: {
    platform: process.platform,
    load: () => ipcRenderer.invoke(CHANNELS.settings),
    save: (change) => ipcRenderer.invoke(CHANNELS.saveSettings, change),
    onChanged: (fn) => listen(CHANNELS.settingsChanged, fn),
    onSection: (fn) => listen(CHANNELS.settingsSection, fn),
    keys: () => ipcRenderer.invoke(CHANNELS.keys),
    onKeys: (fn) => listen(CHANNELS.keysChanged, fn),
    account: () => ipcRenderer.invoke(CHANNELS.account),
    onAccount: (fn) => listen(CHANNELS.accountChanged, fn),
    saveKey: (name, value) => ipcRenderer.invoke(CHANNELS.saveKey, name, value),
    useMode: (mode) => ipcRenderer.invoke(CHANNELS.useMode, mode),
    claim: (code, replace) => ipcRenderer.invoke(CHANNELS.claim, code, replace),
    capturing: (on) => ipcRenderer.send(CHANNELS.capturing, on),
    setSignKey: (setting) => ipcRenderer.invoke(CHANNELS.setSignKey, setting),
    openAccessibility: () => ipcRenderer.send(CHANNELS.openAccessibility),
    seenApps: () => ipcRenderer.invoke(CHANNELS.seenApps),
    history: () => ipcRenderer.invoke(CHANNELS.history),
    onHistory: (fn) => listen(CHANNELS.historyChanged, () => fn()),
    historyRemove: (id) => ipcRenderer.invoke(CHANNELS.historyRemove, id),
    historyClear: () => ipcRenderer.invoke(CHANNELS.historyClear),
    historyLeft: () => ipcRenderer.invoke(CHANNELS.historyLeft),
    forgetData: () => ipcRenderer.invoke(CHANNELS.forgetData),
    historyCopy: (id) => ipcRenderer.invoke(CHANNELS.historyCopy, id),
    videoLinks: (fresh) => ipcRenderer.invoke(CHANNELS.videoLinks, fresh),
    onVideoLinks: (fn) => listen(CHANNELS.videoLinksChanged, (fresh: boolean) => fn(fresh === true)),
    videoLinkRemove: (id) => ipcRenderer.invoke(CHANNELS.videoLinkRemove, id),
    videoLinkRetry: (id) => ipcRenderer.invoke(CHANNELS.videoLinkRetry, id),
    videoLinkSpoken: (id) => ipcRenderer.invoke(CHANNELS.videoLinkSpoken, id),
    videoLinkVoicemail: (input) => ipcRenderer.invoke(CHANNELS.videoLinkVoicemail, input),
    videoLinkVoicemailStatus: (id, voicemailId) => ipcRenderer.invoke(CHANNELS.videoLinkVoicemailStatus, id, voicemailId),
    videoLinkCopy: (id) => ipcRenderer.invoke(CHANNELS.videoLinkCopy, id),
    videoLinkOpen: (id) => ipcRenderer.invoke(CHANNELS.videoLinkOpen, id),
    videoLinkAudio: ((id: string, action: "save" | "share") => ipcRenderer.invoke(CHANNELS.videoLinkAudio, id, action)) as SettingsApi["videoLinkAudio"],
    teachSign: (signId) => ipcRenderer.invoke(CHANNELS.mySignTeach, signId),
    mySignClipsLeft: () => ipcRenderer.invoke(CHANNELS.mySignClipsLeft),
    onMySignClipsLeft: (fn) => listen(CHANNELS.mySignClipsLeftChanged, (left: boolean) => fn(left === true)),
  },
};

contextBridge.exposeInMainWorld("stt", stt);
