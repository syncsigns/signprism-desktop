// First: a packaged app runs with the brand it was built with (builtBrand.ts), before anything reads it.
import "./builtBrand.run";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { release, tmpdir, uptime } from "node:os";
import { join } from "node:path";
import {
  BrowserWindow,
  ClipboardItem,
  Menu,
  Tray,
  app,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  nativeTheme,
  powerMonitor,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  ShareMenu,
  systemPreferences,
} from "electron";
import type { Rectangle } from "electron";
import { brand, createClipSource, strings } from "@signtype/core";
import appIconPath from "../../resources/icon.png?asset";
import trayColorPath from "../../resources/tray.png?asset";
import trayTemplatePath from "../../resources/trayTemplate.png?asset";
import trayCameraColorPath from "../../resources/trayCamera.png?asset";
import trayCameraTemplatePath from "../../resources/trayCameraTemplate.png?asset";
import { CHANNELS } from "../shared/channels";
import { contentSecurityPolicy } from "../shared/csp";
import type { FirstRunStatus } from "../preload/api";
import { createAfterTyping, createOurKeyboard, UNDO_MS } from "./afterTyping";
import { createConnection, replayAllowed } from "./connection";
import type { Connection } from "./connection";
import { deepLinkFromArgv, parseDeepLink } from "./deepLink";
import { sendTo } from "./destinations";
import { createLinkAudio } from "./linkAudio";
import type { PostChoice, SendDeps } from "./destinations";
import { createSecrets } from "./secrets";
import { clearOfPanel, FIRST_RUN_WIDTH, firstRunBounds, firstRunOptions, wantsFirstRun } from "./firstRunWindow";
import { createNoteWindow, noteQuitting } from "./noteWindow";
import { createListenerKeeper } from "./listenerKeeper";
import type { ListenerKeeper } from "./listenerKeeper";
import { createOwnKeys, OWN_KEYS_WAIT_MS, waitHeard } from "./ownKeys";
import { askToType, canType, keysAgainDue, watchTyping } from "./permissions";
import { dataFolder, moveOldData, OLD_FOLDER } from "./dataFolder";
import { forgetData, restartArgs } from "./forgetData";
import { askForWindow, createClipboard, createKeySender, MAC_LAYOUT_ID_ARGS, parseLayout, takeKeyboard, typingDeps } from "./platform";
import type { KeyLayout } from "./platform";
import type { KeyEvent } from "./taps";
import { createTyper, restoreOnQuit } from "./typeAtCursor";
import { ClipboardBusyError, createTypingFlow } from "./typingFlow";
import { APP_ORIGIN, createAppHandler, isAppUrl, SCHEME, SCHEME_PRIVILEGES } from "./appProtocol";
import { refusesDebugging } from "./debug-switches";
import { createE2E, e2eMode } from "./e2eHooks";
import { createFrontmost, createOursInFront, MAC_TIMEOUT_MS } from "./frontmost";
import type { FrontmostDeps } from "./frontmost";
import { registerIpc } from "./ipc";
import { createUiohookListener } from "./keyListener";
import type { Hook } from "./keyListener";
import { menuDefaults, menuTemplate } from "./appMenu";
import { allowsCheck, allowsRequest } from "./mediaPermissions";
import { watchPower } from "./power";
import { createPanel } from "./panel";
import { createQuitGate } from "./quitGate";
import type { Panel } from "./panel";
import { hasMaterial, windowCornersEverywhere, windowRadius } from "./panelWindow";
import { lockDownNavigation } from "./security";
import { createSettingsStore, firstRunChoice } from "./settingsStore";
import type { DesktopSettings } from "./settingsStore";
import { changeSignKey } from "./keyChange";
import { createSettingsWindow, isSection, settingsOptions } from "./settingsWindow";
import type { Section } from "../shared/sections";
import { registerKeys } from "./shortcuts";
import { secondStart } from "./secondStart";
import { createHistory, createHistoryKeeper } from "./history";
import { CLIPS_FOLDER, createMySignClips } from "./mySignClips";
import { leftClickOpensMenu, trayIconName, trayMenu } from "./tray";
import { createVideoLinks, typeVideoLink } from "./videoLinks";
import { createQuitQuestion } from "./quitQuestion";
import { nodePut } from "./videoPut";
import type { TrayItem } from "./tray";
import { keyLabel } from "../shared/keyLabel";
import { seeingWords } from "../shared/seeingWords";
import type { KeysInUse, Shortcuts } from "./shortcuts";

// First thing, before anything else runs: a packaged app never runs with remote debugging, since a
// debugger attached to it could drive its camera.
const refuseToRun = refusesDebugging({
  packaged: app.isPackaged,
  argv: process.argv,
  hasSwitch: (name) => app.commandLine.hasSwitch(name),
});
if (refuseToRun) app.exit(1);

const nodeRequire = createRequire(__filename);
const e2e = e2eMode(process.env, app.isPackaged) ? createE2E(process.env) : null;
if (e2e && process.env.SIGNTYPE_E2E_DATA) app.setPath("userData", process.env.SIGNTYPE_E2E_DATA);
else if (!refuseToRun && !e2e) {
  // The app's own folder, named as the app is (dataFolder.ts); the uninstaller deletes this one when asked.
  moveOldData(app.getPath("appData"), brand.name);
  app.setPath("userData", dataFolder(app.getPath("appData"), brand.name));
}

/** The dev server's address, when run with `pnpm dev`; never in a packaged app. */
const devUrl = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined;
const isOurs = (url: string) => isAppUrl(url) || (devUrl !== undefined && url.startsWith(`${devUrl}/`));

// Held for the life of the app: a tray that is garbage collected disappears.
let tray: Tray | undefined;
let panel: (Panel & { window: Electron.BrowserWindow }) | undefined;
let keys: KeysInUse | undefined;
/** Whether the key listener is working, and making it work again (listenerKeeper.ts); made with the keys. */
let listenerKeep: ListenerKeeper | undefined;
/** Holds the first Quit while what the app started finishes (quitGate.ts). */
let quitGate: ReturnType<typeof createQuitGate> | undefined;
/** Asks first before a quit by the person's hand while a video is on its way (quitQuestion.ts). */
let quitQuestion: ReturnType<typeof createQuitQuestion> | undefined;
/** The shared audio files' folders still there, removed as the app quits (linkAudio.ts). */
let linkAudioLeft: (() => string[]) | undefined;
/** A link to an invitation that came before the app could show it: shown at the panel's next idle. */
let pendingLink: string | null = null;
/** Shows a link's question on the panel, once the app has started. */
let showLink: (url: string) => void = (url) => void (pendingLink = url);
/** A second start that came before the app could open settings: they open once it can. */
let settingsAsked = false;
let showSettings: () => void = () => void (settingsAsked = true);

/** The tray's mark: plain, or filled while the camera is on (tray.ts). */
function trayImage(camera: boolean) {
  const name = trayIconName(camera);
  if (process.platform === "darwin") {
    // One 32 pixel file, read as 16 points at 2x; macOS tints a template image for a light or dark menu bar.
    const image = nativeImage.createFromBuffer(readFileSync(name === "trayCamera" ? trayCameraTemplatePath : trayTemplatePath), { scaleFactor: 2 });
    image.setTemplateImage(true);
    return image;
  }
  return nativeImage.createFromPath(name === "trayCamera" ? trayCameraColorPath : trayColorPath);
}

/** get-windows' binaries: beside the app when packaged (builder-config.ts), in node_modules when run from source. */
function getWindowsFile(packaged: string, source: string): string {
  return app.isPackaged ? join(process.resourcesPath, "get-windows", packaged) : join(app.getAppPath(), "node_modules", "get-windows", source);
}

/** get-windows' Mac helper and Windows addon, as frontmost.ts reads them; the addon is loaded once. */
function realFrontmostDeps(): FrontmostDeps {
  let addon: { getActiveWindow(): unknown } | null | undefined;
  return {
    platform: process.platform,
    selfPid: process.pid,
    run: (args) =>
      new Promise((resolve, reject) => {
        execFile(getWindowsFile("main", "main"), [...args], { timeout: MAC_TIMEOUT_MS, encoding: "utf8" }, (error, stdout) =>
          error ? reject(error) : resolve(stdout),
        );
      }),
    loadAddon: () => {
      if (addon === undefined) {
        try {
          addon = nodeRequire(getWindowsFile("node-get-windows.node", `lib/binding/napi-9-win32-unknown-${process.arch}/node-get-windows.node`)) as typeof addon;
        } catch {
          addon = null;
        }
      }
      return addon ?? null;
    },
  };
}

const realShortcuts: Shortcuts = {
  register: (key, fn) => {
    try {
      return globalShortcut.register(key, fn);
    } catch {
      return false;
    }
  },
  unregister: (key) => globalShortcut.unregister(key),
};

function start() {
  // The camera, for our own page only, and never the microphone; nothing else is ever granted.
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_contents, permission, callback, details) =>
    callback(allowsRequest(permission, details as { mediaTypes?: string[]; requestingUrl?: string }, isOurs)),
  );
  ses.setPermissionCheckHandler((_contents, permission, _origin, details) =>
    allowsCheck(permission, details as { mediaType?: string; requestingUrl?: string }, isOurs),
  );
  ses.setDevicePermissionHandler(() => false);

  // An Edit menu, so copy and paste work in the check panel's field on a Mac; nothing that closes or reloads the panel.
  // First, the defaults that keep macOS from adding Start Dictation and Emoji & Symbols to it.
  const defaults = menuDefaults(process.platform);
  if (defaults) systemPreferences.registerDefaults(defaults);
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate({ platform: process.platform, packaged: app.isPackaged, appName: brand.name })));

  const serve = createAppHandler(join(__dirname, "../renderer"), contentSecurityPolicy({ dev: false }));
  // The e2e run leaves the hand tracker out unless a test asks for it (e2eHooks.ts).
  const noHands = e2e && !e2e.hands;
  protocol.handle(SCHEME, (request) => {
    if (!e2e || !new URL(request.url).pathname.startsWith("/hands/")) return serve(request);
    e2e.askedForHands();
    return noHands ? Promise.resolve(new Response(null, { status: 404 })) : serve(request);
  });

  // False once the person deleted their data and something was left: nothing is written until the app starts again
  // (forgetData.ts), so nothing still in memory puts the old data back.
  let writing = true;
  const canWrite = () => writing;
  const store = createSettingsStore(join(app.getPath("userData"), "settings.json"), process.platform, { canWrite });
  const shortcuts = e2e?.shortcuts ?? realShortcuts;
  const frontmostDeps = realFrontmostDeps();
  const getFrontmost = e2e?.getFrontmost ?? createFrontmost(frontmostDeps);
  /** A window of this app's own is in front: one with the keyboard, or one the addon names (the tray's menu has none). */
  const addonSaysOurs = e2e?.getFrontmost ? async () => false : createOursInFront(frontmostDeps);
  const oursInFront = async () => BrowserWindow.getFocusedWindow() !== null || (await addonSaysOurs());
  const material =
    e2e?.material ?? hasMaterial({ platform: process.platform, release: release(), reducedTransparency: nativeTheme.prefersReducedTransparency });

  const pageUrl = (page: string) => (devUrl ? `${devUrl}/${page}/index.html` : `${APP_ORIGIN}/${page}/index.html`);
  const preload = join(__dirname, "../preload/index.js");
  // The check panel's keyboard: Electron's focus; on Windows, whether it took is traced (platform.ts).
  const takePanelKeyboard = (focus: () => void) => {
    if (process.platform !== "win32" || (e2e && !e2e.real)) return focus();
    void takeKeyboard({ platform: process.platform, focus, ours: addonSaysOurs, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) })
      .then((how) => e2e?.trace("check panel keyboard", { how }))
      .catch(() => {});
  };
  panel = createPanel({
    preload,
    url: pageUrl("panel"),
    platform: process.platform,
    material,
    shortcuts,
    takeKeyboard: takePanelKeyboard,
    // The panel giving up the keyboard by the app's own doing starts the grace for a late key (afterTyping.ts).
    lettingGo: () => ourKeyboard.left(),
    focused: () => e2e?.note("focus"),
  });
  const note = createNoteWindow({ preload, url: pageUrl("note"), platform: process.platform });
  let firstRun: BrowserWindow | null = null;
  // A link (or the code box) while the first run is open: its window steps aside, so the panel never covers its Done.
  const keepFirstRunClear = () => {
    const p = panel?.window;
    if (!firstRun || firstRun.isDestroyed() || !firstRun.isVisible() || !p || p.isDestroyed() || !p.isVisible()) return;
    const bounds = p.getBounds();
    const moved = clearOfPanel(firstRun.getBounds(), bounds, screen.getDisplayMatching(bounds).workArea);
    if (moved) firstRun.setBounds(moved);
  };
  panel.window.on("show", keepFirstRunClear);
  panel.window.on("resize", keepFirstRunClear);
  panel.window.on("move", keepFirstRunClear);
  // ---------------------------------------------------------------- the settings window
  /** The settings window is waiting for a new key: the sign key does nothing meanwhile. */
  let capturing = false;
  const settingsWin = createSettingsWindow({
    url: pageUrl("settings"),
    make: () => {
      const win = new BrowserWindow(settingsOptions(preload, process.platform, appIconPath));
      // Back at the window (from System Settings, say): the keys are taken again if typing has since been allowed.
      win.on("focus", () => {
        keysAgain();
        tellKeys();
      });
      return win;
    },
    // On a Mac, a place in the app switcher (and the Dock) while it is open; a menu bar app again once it closes.
    inSwitcher: (on) => {
      if (process.platform !== "darwin") return;
      if (on) {
        app.focus({ steal: true });
        void app.dock?.show().then(() => app.focus({ steal: true }));
      } else app.dock?.hide();
    },
    // A wait for a new key ends when the window loses the keyboard, closes or its page goes: the sign key works again.
    away: () => {
      capturing = false;
    },
  });
  /** Tells each open page that shows them that something changed. */
  const tellPages = (channel: string, value: unknown, pages: (BrowserWindow | null | undefined)[]) => {
    for (const w of pages) if (w && !w.isDestroyed()) w.webContents.send(channel, value);
  };
  const settingsPageWindow = () => settingsWin.window() as BrowserWindow | null;
  const tellKeys = () => tellPages(CHANNELS.keysChanged, keysStatus(), [settingsPageWindow()]);
  const keysStatus = () => {
    const { sign: s, signToMe, using, keys: k } = keys!;
    return { sign: s, signToMe, using, keys: k, seeing: seeingNow() };
  };
  /** Whether the sign key can be seen now, for the notice; "ok" when it is a shortcut, which needs no listener. */
  const seeingNow = () => (keys?.tapKeys && listenerKeep ? listenerKeep.seeing() : ({ kind: "ok" } as const));
  /** The settings window, at a section; what the invitation has left is asked for again in the background. */
  const openSettings = (section?: Section) => {
    void connection.readAllowance().catch(() => {});
    settingsWin.open(section);
  };
  e2e?.onOpenSettings((section) => openSettings(isSection(section) ? section : undefined));
  showSettings = () => openSettings();
  if (settingsAsked) openSettings();
  // A Mac opens no second copy: opening the app again from Finder, Spotlight or Launchpad tells the running one to
  // reopen (applicationShouldHandleReopen), which Electron calls activate. Settings opens, as at a second start.
  app.on("activate", () => showSettings());
  /** The apps seen in front in this run, for the contexts editor to offer: in memory only, never in a file. */
  const seenApps = new Set<string>();
  /** The panel's camera is on, as the page last told (watchCamera.ts): the tray's line and icon follow it. */
  let cameraOn = false;
  /** What the tray's icon shows now, and its menu as it stands (for the e2e run's hook). */
  let trayCamera = false;
  let trayItems: TrayItem[] = [];
  e2e?.watch(panel, note, () => firstRun !== null && !firstRun.isDestroyed() && firstRun.isVisible());

  // ---------------------------------------------------------------- typing at the cursor
  const now = () => performance.now();
  /** The permission typing needs: Accessibility on a Mac, asked without a prompt (never, in the e2e run). */
  const perm = {
    platform: process.platform,
    isTrusted: (prompt: boolean) => (e2e ? e2e.canType() : systemPreferences.isTrustedAccessibilityClient(prompt)),
  };
  // On Windows, with the real key hook (not the e2e stand-in), the system's tick: the clock of the hook's stamp on each
  // key, by which the app's own keystrokes are told however late the hook reports them (ownKeys.ts). Node's uptime is
  // GetTickCount64() / 1000, unrounded, on Windows in libuv 1.52.1, the libuv of the Node (24.23.0) in Electron 45.7.0;
  // read from the sources, not yet seen on a Windows run. Taken to the whole millisecond, as the stamps are. The run
  // shows whether the two agree: "listener since the paste" stampFromSendMs is 0 or a few ms, and each "key since the
  // paste" lagMs is 0 or more. When they do not, the app's own keys go by when they arrive, as before the stamps, and
  // "own keys by arrival" says why (ownKeys.ts).
  const sysNow = process.platform === "win32" && !e2e?.listener ? () => Math.round(uptime() * 1000) : undefined;
  const own = createOwnKeys(now, {
    sysNow,
    late: e2e ? (k) => e2e.trace("own key, reported late", k) : undefined,
    off: e2e ? (k) => e2e.trace("own keys by arrival", k) : undefined,
  });
  const ourWindowHasKeyboard = () => BrowserWindow.getFocusedWindow() !== null;
  /** Asked at a click, and kept nowhere: is the pointer on one of the app's windows or its tray icon? */
  const pointerOnOurs = () => {
    const at = screen.getCursorScreenPoint();
    const inside = (b: Rectangle) => at.x >= b.x && at.x < b.x + b.width && at.y >= b.y && at.y < b.y + b.height;
    const windows = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisible());
    return windows.some((w) => inside(w.getBounds())) || (tray !== undefined && !tray.isDestroyed() && inside(tray.getBounds()));
  };
  // A key the listener reports a moment after one of the app's own windows gave up the keyboard was pressed there.
  const ourKeyboard = createOurKeyboard({ now, focusedNow: ourWindowHasKeyboard });
  /** A paste or an Undo is going out: the listener is not restarted meanwhile. */
  let sendingKeys = 0;
  const whileSending = <T>(p: Promise<T>): Promise<T> => {
    sendingKeys++;
    return p.finally(() => void sendingKeys--);
  };
  /** The undo shortcut of the app typed into, in words, for the note when Undo is off because keys cannot be seen. */
  const undoKey = keyLabel(process.platform === "darwin" ? "Command+Z" : "Control+Z", process.platform);
  app.on("browser-window-blur", () => ourKeyboard.left());
  // Each key and click while Undo is open, by kind, with whether ours had the keyboard: in the e2e run's record only
  // (run 50225071355: one key counted, and the record could not say which).
  const after = createAfterTyping({
    now,
    oursHasKeyboard: ourKeyboard.had,
    pointerOnOurs,
    seen: e2e ? (k) => e2e.trace("key since the paste", { ...k, ...ourKeyboard.state() }) : undefined,
  });
  /** The keyboard layout as a page last told it, and on a Mac the layout's id: the shortcuts' keys follow them. */
  let layout: KeyLayout | null = null;
  let macLayoutId: string | null = null;
  const readMacLayout = async () => {
    if (e2e || process.platform !== "darwin") return;
    macLayoutId = await new Promise<string | null>((resolve) =>
      execFile("defaults", [...MAC_LAYOUT_ID_ARGS], { timeout: 1000, encoding: "utf8" }, (error, stdout) => resolve(error ? null : stdout.trim())),
    );
  };
  const keyTap =
    e2e?.keyTap ??
    ((key: number, modifiers: number[]) => (nodeRequire("uiohook-napi") as { uIOhook: { keyTap(k: number, m: number[]): void } }).uIOhook.keyTap(key, modifiers));
  const typing = typingDeps({
    platform: process.platform,
    clipboard: e2e?.clipboard ?? createClipboard({ clipboard, Item: ClipboardItem, platform: process.platform }),
    // Each keystroke of the app's own is also a look at the key listener: it should report it (listenerKeeper.ts).
    keys: createKeySender({ platform: process.platform, keyTap, own: { ...own, expect: (events) => (own.expect(events), listenerKeep?.sent()) }, layout: () => ({ layout, macLayoutId }) }),
    hidePanel: async () => {
      if (ourWindowHasKeyboard()) ourKeyboard.left();
      panel?.hideForTyping();
      // On a Mac the app has the keyboard at the check: hiding the app gives it back to the last app.
      if (!e2e && process.platform === "darwin" && ourWindowHasKeyboard()) app.hide();
    },
    getFrontmost,
    canSendKeys: () => canType(perm),
    keysHeld: () => keys?.held() ?? false,
    heldKeys: () => keys?.heldKeys() ?? [],
    quietKey: () => keys?.quietKey() ?? null,
    oursInFront,
    ourWindowChosen: () => {
      const w = BrowserWindow.getFocusedWindow();
      return w !== null && !w.isDestroyed() && w.isVisible();
    },
    trace: e2e?.trace,
    activateByPid: async (pid) =>
      e2e && !e2e.real
        ? { outcome: "answered", startMs: 0, askMs: 0 }
        : askForWindow(pid, { spawn: (file, args) => spawn(file, args, { stdio: ["ignore", "pipe", "ignore"], windowsHide: true }), now }),
    exists: e2e?.exists,
  });

  const typer = createTyper(typing);

  // ---------------------------------------------------------------- translation: invitation, own keys, or neither
  // The token and the keys stay in this process: kept encrypted by the system (secrets.ts), used here, never sent to a
  // page. The e2e run keeps them with a stand-in, never in the real keychain.
  const secrets = createSecrets({ file: join(app.getPath("userData"), "secrets.json"), safeStorage: e2e?.safeStorage ?? safeStorage, canWrite });
  // The history on this computer: off until turned on in Privacy; encrypted as the secrets are (history.ts).
  const history = createHistory({
    file: join(app.getPath("userData"), "history.bin"),
    safeStorage: e2e?.safeStorage ?? safeStorage,
    isOn: () => store.load().history,
    now: () => Date.now(),
    newId: () => randomUUID(),
    canWrite,
  });
  // The video clips of signs added by signing them: on this computer only, encrypted as the history is, never sent
  // anywhere again (mySignClips.ts). Those of a sign no longer in the settings go, here at the start and at each save.
  // Clips that could not be deleted are said in the settings window, and tried again at the next save and start.
  const mySignClips = createMySignClips({
    folder: join(app.getPath("userData"), CLIPS_FOLDER),
    safeStorage: e2e?.safeStorage ?? safeStorage,
    canWrite,
    listed: (id) => store.load().signs.some((s) => s.id === id),
  });
  let clipsLeft = false;
  const keepSignClips = (signs: { id: string }[]) =>
    void mySignClips
      .keepOnly(signs.map((s) => s.id))
      .catch(() => {})
      .then(() => {
        if (mySignClips.left() === clipsLeft) return;
        clipsLeft = mySignClips.left();
        tellPages(CHANNELS.mySignClipsLeftChanged, clipsLeft, [settingsPageWindow()]);
      });
  keepSignClips(store.load().signs);
  // Each result kept as it goes, best effort: the history never changes what a send did (history.ts).
  /** Takes sent in this run, for main's own number for each. */
  let takesSent = 0;
  /** The link the note shows now, when it shows one typed: its spoken version's outcome goes on it while it is up. */
  let noteLink: string | null = null;
  const keeper = createHistoryKeeper({ history, tell: () => tellPages(CHANNELS.historyChanged, null, [settingsPageWindow()]) });
  // The invitation's video messages: this run's, their videos on the way from here (videoPut.ts), and the server's list.
  // Settings shows them; the tray says how far a video has got.
  const videoLinks = createVideoLinks({
    // Our server's own address: every link kept, typed, copied or opened is from it.
    origin: () => {
      try {
        return new URL(e2e ? e2e.hostedUrl : store.load().hostedUrl).origin;
      } catch {
        return null;
      }
    },
    access: () => connection.videoMessages(),
    changed: (fresh) => {
      tellPages(CHANNELS.videoLinksChanged, fresh, [settingsPageWindow()]);
      refreshTray();
    },
    // A spoken version is made here, apart from the send: the note says how it went while it is up for that link.
    // Once made, the note offers its file (Message mix), and stays its full time from then so that can be reached.
    onSpoken: (url, outcome) => {
      if (noteLink === url) note.update({ spoken: outcome }, { renew: outcome === "added" });
    },
    voice: () => store.load().voiceId,
  });
  // A link's spoken version as a file (Message mix): from our server's own link page route, saved where the person
  // chooses, or on a Mac shared from a folder of its own that is removed afterwards. In the e2e run the dialog and the
  // share menu are stand-ins (e2eHooks.ts): no test opens either.
  const linkAudio = createLinkAudio({
    urlOf: (id) => videoLinks.urlOf(id),
    fetch: (url, init) => fetch(url, init),
    canShare: process.platform === "darwin",
    fileName: strings.mix.audioFile,
    chooseFile:
      e2e?.chooseAudioFile ??
      (async (name, at) => {
        // From the note: a dialog of its own, brought to the front at that press (the note cannot hold one, and the
        // panel is hidden then). Otherwise at the window it was asked from.
        const win = at === "note" ? null : (BrowserWindow.getFocusedWindow() ?? panel?.window ?? null);
        const options = { defaultPath: join(app.getPath("downloads"), name), filters: [{ name: strings.mix.audioFilter, extensions: ["mp3"] }] };
        if (!win && process.platform === "darwin") app.focus({ steal: true });
        const chosen = win && !win.isDestroyed() && win.isVisible() ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
        return chosen.canceled || !chosen.filePath ? null : chosen.filePath;
      }),
    writeFile: (path, bytes) => writeFile(path, bytes),
    makeFolder: () => mkdtemp(join(tmpdir(), `${brand.scheme}-share-`)),
    removeFolder: (folder) => rm(folder, { recursive: true, force: true }),
    join,
    share:
      e2e?.shareAudio ??
      ((path, at) =>
        new Promise<void>((resolve, reject) => {
          // At the note when asked from it; otherwise the window it was asked from. With none, nothing can show, and
          // the row or the note says it could not be shared.
          const win = at === "note" ? note.window : (BrowserWindow.getFocusedWindow() ?? panel?.window ?? null);
          if (!win || win.isDestroyed() || !win.isVisible()) return reject(new Error("no window for the share menu"));
          new ShareMenu({ filePaths: [path] }).popup({ window: win, callback: () => resolve() });
        })),
    later: (fn, ms) => void setTimeout(fn, ms).unref?.(),
  });
  linkAudioLeft = () => linkAudio.leftOver();
  // The signed clips beside the notice and the first run's words, from our own site, which gives them to an invitation
  // only: the request carries the invitation's token, the same proof every other call to the site carries, and never a
  // person's own key. With no invitation, or one our server has refused (revoked), no request is made and the words stand
  // alone. A valid invitation can still access these clips after its translation allowance runs out.
  const clips = createClipSource({
    base: e2e ? e2e.hostedUrl : store.load().hostedUrl,
    proof: () => {
      const token = secrets.has("invitationToken") ? secrets.get("invitationToken") : null;
      return token && !connection.invitationRefused() ? { Authorization: `Bearer ${token}` } : null;
    },
    fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) }),
  });
  const connection: Connection = createConnection({
    secrets,
    canSave: canWrite,
    put: nodePut,
    onInvitationChanged: () => {
      noteLink = null;
      videoLinks.reset();
    },
    onVideoMade: (made, english, leftOut) => videoLinks.add(made, english, leftOut),
    settings: {
      // The e2e run's server is a fake one on this computer; the page can never change this address (ipc.ts).
      load: () => {
        const { mode, hostedUrl } = store.load();
        return { mode, hostedUrl: e2e ? e2e.hostedUrl : hostedUrl };
      },
      save: (change) => void store.save(change),
    },
    // The saved example: only in an app run from source that asks for it, and in the e2e run. Never when packaged.
    replay: replayAllowed({ packaged: app.isPackaged, e2e, env: process.env }),
    // A correction goes only while the person has corrections on (Privacy), checked as each one goes.
    mayCorrect: () => store.load().feedbackOptIn,
  });
  /** What the panel and the first run are told of how the app translates now; never a token or a key. */
  const connectionInfo = () => ({ mode: connection.mode(), ended: connection.ended(), keyReady: connection.keyReady(), timeLeft: connection.status().remainingSeconds });
  let keyReadyTold = false;
  const tellConnection = () => {
    const info = connectionInfo();
    keyReadyTold = info.keyReady;
    for (const w of [panel?.window, firstRun]) if (w && !w.isDestroyed()) w.webContents.send(CHANNELS.connectionChanged, info);
  };
  connection.onChange(() => {
    tellConnection();
    tellPages(CHANNELS.accountChanged, connection.status(), [settingsPageWindow()]);
    refreshTray();
  });
  connection.onStatus(() => {
    // A Sign-Speak key saved or removed with the way to translate unchanged: the panel is told, for its box.
    if (connectionInfo().keyReady !== keyReadyTold) tellConnection();
    // The time left, as read with nothing open, and the invitation's end: the panel's caps and its box follow them.
    const { timeLeft, ended } = connectionInfo();
    if (panel && !panel.window.isDestroyed()) panel.window.webContents.send(CHANNELS.timeLeftChanged, { timeLeft, ended });
    tellPages(CHANNELS.accountChanged, connection.status(), [settingsPageWindow()]);
    refreshTray();
  });
  // The page gone or loaded again: the calls it opened are hung up from here.
  panel.window.webContents.on("render-process-gone", () => {
    void connection.hangUpAll();
    // A page that is gone holds no camera.
    cameraOn = false;
    refreshTray();
  });
  panel.window.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) void connection.hangUpAll();
  });

  // The person's clipboard comes back three seconds after a paste: a Quit inside that waits for it (restoreOnQuit).
  // Live calls still open are hung up, and a "finished" mark under way still goes out: two seconds at most.
  quitGate = createQuitGate({
    waits: [
      restoreOnQuit(typer),
      {
        pending: () => connection.busy(),
        wait: async () => {
          await connection.hangUpAll();
          await connection.settled();
        },
        limitMs: 2000,
      },
    ],
    quit: () => app.quit(),
  });

  // ---------------------------------------------------------------- a link to an invitation
  // Any web page can open such a link: it only puts the question on the panel, and nothing is claimed until the
  // person says yes there (and agrees to replace an invitation in use).
  showLink = (url) => {
    const link = parseDeepLink(url);
    if (!link) return;
    pendingLink = url;
    if (panel?.claimLink({ code: link.code, replacing: connection.replacing() })) pendingLink = null;
  };
  e2e?.onLink((url) => showLink(url));
  const flow = createTypingFlow({
    typer,
    trace: e2e?.trace,
    keys: typing,
    after,
    panel: {
      typingDone: (outcome) => panel?.typingDone(outcome),
      review: (context, id) => panel?.review(context, id) ?? false,
      takeOffer: (id) => panel?.takeOffer(id) ?? false,
    },
    note,
    changed: () => {
      refreshTray();
      clearTimeout(undoTimer);
      // The menu's Undo turns off when the minute is up.
      undoTimer = setTimeout(refreshTray, UNDO_MS);
    },
    beforeKeys: readMacLayout,
    tookOut: (run) => keeper.undone(run),
    // An Undo goes only when no trouble with the key listener was noticed since the paste (the take's mark), it reported
    // the app's own last keystroke (ownKeys.ts), and nothing it should have reported is still waiting, a key or click
    // around the ask included (listenerKeeper.ts). It cannot know of a keyboard hook gone quietly since, with nothing
    // expected of it. On both systems; never before typing.
    listenerHeard: async (of) => {
      const unbroken = listenerKeep?.unbroken(of.listenerMark) ?? false;
      if (!unbroken) {
        e2e?.trace("listener since the paste", { ok: false, unbroken });
        return false;
      }
      // A listener known not to run is refused at once.
      const heard = await waitHeard(own, { now, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }, () => keys?.listening() ?? false);
      const settled = heard.ok ? await listenerKeep!.settled(OWN_KEYS_WAIT_MS) : false;
      const ok = heard.ok && settled && listenerKeep!.unbroken(of.listenerMark);
      e2e?.trace("listener since the paste", { ...heard, heard: heard.ok, settled, ok });
      return ok;
    },
    listenerMark: () => listenerKeep?.mark() ?? -1,
    // Each way to ask for an Undo is a click or a key the listener should report; if it does not, that Undo is refused,
    // and nothing else (it is never taken as evidence: listenerKeeper.ts). A test's clicks never reach the listener.
    asked: () => {
      if (!e2e || e2e.watchingWindows()) listenerKeep?.asked();
    },
    undoKey,
  });
  let undoTimer: ReturnType<typeof setTimeout> | undefined;

  let opening = false;
  const sign = async () => {
    // Quitting, perhaps held while the person's clipboard comes back: a take opened now would be cut short, and its
    // paste would leave the English on the clipboard.
    if (!panel || quitGate?.quitting()) return;
    // A second tap while a take is open ends it: the page's tap does that.
    if (panel.up) return panel.sign(null);
    if (opening) return;
    opening = true;
    try {
      const front = await getFrontmost();
      if (front?.name && seenApps.size < 100) seenApps.add(front.name);
      flow.opened(front);
      note.hide();
      // A keychain locked at login may have opened since: the stored values are looked at again at each open.
      connection.recheck();
      panel.sign({ appName: front?.name ?? null });
    } finally {
      opening = false;
    }
  };

  // ---------------------------------------------------------------- the first run
  const firstRunStatus = (): FirstRunStatus => ({ platform: process.platform, canType: canType(perm), signKey: keys?.keys.sign ?? "" });
  /** The lone sign key needs the permission on a Mac: once it is there, the keys are taken again and it comes in. */
  const keysAgain = () => {
    if (!keys || !keysAgainDue({ platform: process.platform, using: keys.using, listening: keys.listening(), canType: canType(perm) })) return;
    keys.release();
    keys = registerKeys(store.load(), keyHandlers, keyDeps);
    // In the record: a start of the listener outside the keeper's own (a Mac's first run, or settings, at the focus).
    e2e?.trace("keys taken again", { listening: keys.listening() });
    listenerKeep?.keysChanged();
    refreshTray();
  };
  const tellFirstRun = () => {
    keysAgain();
    if (firstRun && !firstRun.isDestroyed()) firstRun.webContents.send(CHANNELS.firstRunStatus, firstRunStatus());
  };
  const openFirstRun = () => {
    if (firstRun && !firstRun.isDestroyed()) return firstRun.show();
    const win = new BrowserWindow(firstRunOptions(preload, process.platform, appIconPath));
    firstRun = win;
    // Looked at again whenever the window comes back to the front (from System Settings), and every second.
    const stopWatching = watchTyping(perm, tellFirstRun);
    win.on("focus", tellFirstRun);
    win.on("closed", () => {
      stopWatching();
      if (firstRun === win) firstRun = null;
    });
    win.once("ready-to-show", () => win.show());
    win.on("show", keepFirstRunClear);
    void win.loadURL(pageUrl("first-run")).catch(() => {});
  };

  /** Where email drafts and posts go: the system opens them, and the person sends or posts, never the app. */
  const sendDeps: SendDeps = {
    type: async () => ({ ok: true }),
    openExternal: e2e?.openExternal ?? ((url) => shell.openExternal(url)),
    // Never said to be on the clipboard when it could not be written: the page keeps the English and offers to try again.
    leave: async (english) => {
      if (!(await typer.leave(english))) throw new ClipboardBusyError();
    },
    choosePost: e2e?.choosePost ?? ((english, links) => choosePost(english, links)),
  };
  /** A menu at the panel: each network's compose window and, on a Mac, the system's share menu. */
  const choosePost = (english: string, links: { label: string; url: string }[]) =>
    new Promise<PostChoice>((resolve) => {
      const win = panel?.window;
      if (!win || win.isDestroyed()) return resolve(null);
      let picked = false;
      const pick = (choice: PostChoice) => {
        picked = true;
        resolve(choice);
      };
      const items: Electron.MenuItemConstructorOptions[] = links.map((l) => ({ label: strings.post.on(l.label), click: () => pick({ kind: "link", url: l.url }) }));
      if (process.platform === "darwin") {
        items.push({ type: "separator" }, {
          label: strings.post.share,
          click: () => {
            picked = true;
            new ShareMenu({ texts: [english] }).popup({ window: win, callback: () => resolve({ kind: "shared" }) });
          },
        });
      }
      // The menu closes before its click is handled on some systems: a close is a "nothing picked" only after a moment.
      Menu.buildFromTemplate(items).popup({ window: win, callback: () => setTimeout(() => !picked && resolve(null), 200) });
    });

  registerIpc(
    ipcMain,
    {
      panelInfo: () => ({
        glass: material ? "on" : "off",
        live: true,
        radius: windowRadius(process.platform),
        windowCorners: windowCornersEverywhere(process.platform, material),
      }),
      context: () => ({ appName: flow.front()?.name ?? null }),
      settings: () => store.load(),
      saveSettings: (change) => {
        const saved = store.save(change);
        // History turned off: what was kept goes, at once (the window asked first). If it cannot be deleted, the
        // window says so from history.left(), with a way to try again.
        if (change.history === false && !saved.history) history.clear();
        // A sign removed (its name, or pushed off the list): its video clips go with it.
        keepSignClips(saved.signs);
        tellPages(CHANNELS.settingsChanged, saved, [panel?.window, settingsPageWindow()]);
        return saved;
      },
      keys: keysStatus,
      account: () => connection.status(),
      saveKey: (name, value) => connection.saveKey(name, value),
      useMode: (mode) => connection.useMode(mode),
      capturing: (on) => void (capturing = on),
      setSignKey: (setting) => {
        const out = changeSignKey({
          setting,
          settings: store.load(),
          current: keys!,
          register: (s: DesktopSettings) => registerKeys(s, keyHandlers, keyDeps),
          save: (change) => void store.save(change),
        });
        keys = out.keys;
        // The same listener runs on: what is known of it stays, the notice and its stand-in shortcut too.
        listenerKeep?.keysChanged({ kept: out.kept });
        refreshTray();
        tellKeys();
        return out.result;
      },
      openAccessibility: () => void askToType({ ...perm, openExternal: e2e ? async () => {} : (url) => shell.openExternal(url) }),
      seenApps: () => [...seenApps],
      history: () => history.list(),
      historyRemove: (id) => history.remove(id),
      historyClear: () => {
        const cleared = history.clear();
        tellPages(CHANNELS.historyChanged, null, [settingsPageWindow()]);
        return cleared;
      },
      historyLeft: () => history.left(),
      forgetData: () =>
        forgetData({
          folder: app.getPath("userData"),
          // Clips left in the folder an earlier version used (dataFolder.ts). Never in the e2e run: that folder is the
          // installed app's.
          ...(e2e ? {} : { oldFolder: join(app.getPath("appData"), ...OLD_FOLDER) }),
          stopWriting: () => void (writing = false),
          clearBrowser: async () => {
            await session.defaultSession.clearStorageData();
            await session.defaultSession.clearCache();
          },
          clipboardBack: () => typer.settled(),
          // The restart ends this run, and a video on its way with it: asked first, as a quit is (quitQuestion.ts).
          sending: () => videoLinks.sending(),
          askWhileSending: () => (e2e?.askQuit ?? askWhileSending)({ body: strings.video.deleteBody, anyway: strings.video.deleteAnyway }),
          // A fresh process, as at a first run. The e2e run ends here, and starts the app again itself on the same folder.
          restart: () => {
            if (!e2e) app.relaunch({ args: restartArgs(process.argv, brand.scheme) });
            app.exit(0);
          },
        }),
      historyCopy: (id) => {
        const entry = history.list().find((e) => e.id === id);
        if (!entry) return;
        if (e2e?.clipboard) void e2e.clipboard.writeText(entry.english);
        else clipboard.writeText(entry.english);
      },
      openSettings: (section) => openSettings(section),
      videoLinks: (fresh) => videoLinks.view(fresh),
      videoLinkRemove: (id) => videoLinks.remove(id),
      videoLinkRetry: (id) => videoLinks.retry(id),
      videoLinkSpoken: (id) => videoLinks.addSpoken(id),
      videoLinkVoicemail: ({ messageId, phone, videophone }) => videoLinks.leaveVoicemail(messageId, { phone, videophone }),
      videoLinkVoicemailStatus: (id, voicemailId) => videoLinks.voicemailStatus(id, voicemailId),
      videoLinkCopy: async (id) => {
        const url = videoLinks.urlOf(id);
        if (!url) return false;
        // The e2e run's clipboard is one in memory; the person's is never touched by a test.
        if (e2e?.clipboard) await e2e.clipboard.writeText(url);
        else clipboard.writeText(url);
        return true;
      },
      videoLinkAudio: (id, action) => (action === "save" ? linkAudio.save(id) : linkAudio.share(id)),
      linkAudio: async (url, action) => {
        const id = videoLinks.made(url);
        if (!id) return "failed";
        return action === "save" ? linkAudio.save(id) : linkAudio.share(id);
      },
      // From the note, for the link it shows: it stays up while the dialog or the share menu is.
      noteAudio: async (action) => {
        const id = noteLink ? videoLinks.made(noteLink) : null;
        if (!id) return "failed";
        note.hold(true);
        try {
          return action === "save" ? await linkAudio.save(id, "note") : await linkAudio.share(id, "note");
        } finally {
          note.hold(false);
        }
      },
      videoLinkOpen: (id) => {
        const url = videoLinks.urlOf(id);
        if (url) void (e2e?.openExternal ?? ((u: string) => shell.openExternal(u)))(url).catch(() => {});
      },
      // Adding a sign by signing it: the panel teaches the sign, by its meaning from the settings. Nothing is typed,
      // copied or sent from there; its video clips come back here only to be kept.
      mySignTeach: (signId) => {
        const sign = store.load().signs.find((s) => s.id === signId);
        if (!sign) return "gone";
        if (connection.mode() === "none") return "noWay";
        return panel?.teach({ signId, meaning: sign.meaning }) ? "opened" : "busy";
      },
      mySignClip: async (signId, clip, mimeType) => {
        // Only for a sign still in the settings: one removed meanwhile keeps nothing.
        if (!store.load().signs.some((s) => s.id === signId)) return false;
        try {
          return await mySignClips.save(signId, clip, mimeType);
        } catch {
          return false;
        }
      },
      mySignClipsLeft: () => mySignClips.left(),
      camera: (on) => {
        e2e?.note(on ? "camera:on" : "camera:off");
        cameraOn = on;
        refreshTray();
      },
      // Typing at the cursor; an email draft or a new post, opened for the person to send or post (destinations.ts).
      send: async (destination, english, meta, take, subject, practice) => {
        const appName = flow.front()?.name ?? null;
        // Main's own number for the take: the page's restart when it loads again, so the history keys on this one.
        const run = ++takesSent;
        noteLink = null;
        if (destination === "type") {
          const typed = await whileSending(flow.type(english, meta, { ...take, run }));
          keeper.kept({ english, run, practice, how: typed?.onClipboard ? "clipboard" : "typed", app: appName });
          return typed;
        }
        // A video message's link, made by then (the page asked the backend host): typed as English is, after any
        // English typed before it and never in its place. Only a link made in this run; not kept in the history.
        // Its spoken version, if one was asked for, is made apart: the note says how far it has got, and how it went.
        if (destination === "video") {
          const spoken = videoLinks.spokenOf(english);
          const typed = await typeVideoLink({ made: (url) => videoLinks.made(url), type: (url, m, t) => whileSending(flow.type(url, m, t)) }, english, { ...meta, spoken }, { ...take, run });
          if (!typed?.onClipboard && spoken) {
            noteLink = english;
            // An outcome that came while the link was being typed.
            const now = videoLinks.spokenOf(english);
            if (now !== spoken) note.update({ spoken: now }, { renew: now === "added" });
          }
          return typed;
        }
        const sent = await sendTo(sendDeps, destination, english, flow.front(), subject);
        const how = !sent.ok || destination === "copy" ? "clipboard" : destination === "email" ? "email" : destination === "post" ? "post" : null;
        if (how) keeper.kept({ english, run, practice, how, app: null });
        if (sent.ok) return undefined;
        panel?.typingDone("clipboard");
        return { onClipboard: true };
      },
      report: (r) => {
        e2e?.note(`stage:${r.stage}`);
        const wasUp = panel?.up;
        panel?.apply(r);
        if (r.stage === "idle" && !panel?.up) {
          flow.idle();
          // The take is over: any live call the page left open is hung up from here.
          void connection.hangUpAll();
          if (pendingLink) showLink(pendingLink);
        }
        if (panel?.up !== wasUp) refreshTray();
      },
      backend: async (method, args) => {
        const host = connection.host();
        if (!host) return { ok: false, code: "invitation_needed", unbilled: true };
        return host.handle(method, args);
      },
      connection: () => connectionInfo(),
      released: () => connection.released(),
      claim: (code, replace) => connection.claim(code, replace),
      layout: (raw) => {
        layout = parseLayout(raw) ?? layout;
      },
      noteHover: (inside) => note.hover(inside),
      noteSize: (height) => note.size(height),
      noteUndo: () => void whileSending(flow.undo(false)),
      noteCheck: () => flow.check(),
      noteOffer: () => flow.offer(),
      offerLost: (id) => flow.offerLost(id),
      firstRunStatus,
      firstRunOpen: () => void askToType({ ...perm, openExternal: e2e ? async () => {} : (url) => shell.openExternal(url) }),
      firstRunDone: () => {
        store.save({ firstRunDone: true });
        firstRun?.close();
      },
      firstRunKey: () => openSettings("general"),
      firstRunAfter: () => store.load().fallback.after,
      firstRunSetAfter: (after) => {
        try {
          const saved = store.save(firstRunChoice(store.load(), after));
          tellPages(CHANNELS.settingsChanged, saved, [panel?.window, settingsPageWindow()]);
          return true;
        } catch {
          return false;
        }
      },
      clip: async (id) => {
        const file = await clips(id);
        return file ? file.arrayBuffer() : null;
      },
      firstRunSize: (height) => {
        e2e?.firstRunSized(height);
        if (!firstRun || firstRun.isDestroyed()) return;
        // In the middle, and clear of the panel if it is up: the height can come after the panel showed.
        const p = panel?.window;
        const panelUp = p && !p.isDestroyed() && p.isVisible() ? p.getBounds() : null;
        const shown = screen.getDisplayMatching(firstRun.getBounds()).workArea;
        const workArea = e2e?.workAreaHeight ? { ...shown, height: Math.min(shown.height, e2e.workAreaHeight) } : shown;
        firstRun.setBounds(firstRunBounds({ width: FIRST_RUN_WIDTH, height: Math.ceil(height) }, workArea, panelUp));
      },
    },
    isOurs,
  );

  const listener =
    e2e?.listener ??
    createUiohookListener({
      platform: process.platform,
      // Asked without a prompt: the listener never makes macOS ask (the first run walks the person to it).
      trusted: () => systemPreferences.isTrustedAccessibilityClient(false),
      load: () => (nodeRequire("uiohook-napi") as { uIOhook: Hook }).uIOhook,
      now,
      sysNow,
    });
  // Sign this to me has no handler yet, so no key is held for it.
  const keyHandlers = {
    sign: () => {
      if (!capturing) void sign();
    },
    key: (e: KeyEvent) => {
      const offered = after.undoOffered();
      after.key(e);
      if (offered && !after.undoOffered()) {
        note.update({ canUndo: false });
        refreshTray();
      }
    },
  };
  // Every event the listener gives, the app's own too, is proof that it gives events of that kind (listenerKeeper.ts).
  const keyDeps = { listener, shortcuts, own, now, seen: (e: KeyEvent, isOwn: boolean) => listenerKeep?.delivered(e.key === "Mouse" ? "mouse" : "key", { own: isOwn }) };
  listenerKeep = createListenerKeeper({
    platform: process.platform,
    keys: () => keys ?? null,
    trouble: () => listener.trouble?.() ?? null,
    trusted: process.platform === "darwin" ? () => canType(perm) : undefined,
    now,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
    sending: () => sendingKeys > 0,
    busy: () => sendingKeys > 0 || capturing || panel?.up === true || after.undoOffered() || after.last()?.undoing === true,
    changed: () => {
      refreshTray();
      tellKeys();
    },
    // An Undo still offered is not safe any more: the note and the menu stop offering it, and the note says why.
    broke: () => {
      if (!after.keysUnseen()) return;
      note.update({ canUndo: false, keysUnseen: { undoKey } });
      refreshTray();
    },
    trace: e2e?.trace,
    upkeepMs: e2e?.upkeepMs,
  });
  keys = registerKeys(store.load(), keyHandlers, keyDeps);
  listenerKeep.start();
  e2e?.onListener({
    seeing: () => listenerKeep!.seeing(),
    ourInput: (kind) => listenerKeep?.ourInput(kind),
    // On the throwaway Windows machine, the real hook stopped under the app, as Windows takes away one too slow to answer:
    // the app still counts it running.
    stopRealHook: () => (nodeRequire("uiohook-napi") as { uIOhook: Hook }).uIOhook.stop(),
  });
  // A key or a click that reached one of the app's own windows: the listener should have reported it too. Not in the e2e
  // run, whose keys and clicks go to the pages without the system unless a test asks (e2eHooks.ts watchWindows).
  const watchWindow = (contents: Electron.WebContents) => {
    contents.on("before-input-event", (_event, input) => {
      if (input.type === "keyDown" && !input.isAutoRepeat && (!e2e || e2e.watchingWindows())) listenerKeep?.ourInput("key");
    });
    contents.on("before-mouse-event", (_event, mouse) => {
      if (mouse.type === "mouseDown" && (!e2e || e2e.watchingWindows())) listenerKeep?.ourInput("mouse");
    });
  };
  for (const w of BrowserWindow.getAllWindows()) watchWindow(w.webContents);
  app.on("browser-window-created", (_event, w) => watchWindow(w.webContents));
  // A lock, a wake or a change of user starts the keys clean: a release missed meanwhile must not leave them dead.
  watchPower(powerMonitor, () => keys?.reset());

  /**
   * The question before Quit, or Delete my data, while a video is on its way: Keep sending (the default, and Escape)
   * or Quit anyway (Delete anyway). With no icon, so no system sound goes with it. The app has no window in front to
   * hold it when asked from the tray, so it is brought forward first.
   */
  async function askWhileSending(words: { body: string; anyway: string }) {
    if (process.platform === "darwin") app.focus({ steal: true });
    const { response } = await dialog.showMessageBox({
      type: "none",
      message: strings.video.quitTitle,
      detail: words.body,
      buttons: [strings.video.quitKeep, words.anyway],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    return response === 1;
  }
  const askQuit = () => askWhileSending({ body: strings.video.quitBody, anyway: strings.video.quitAnyway });

  // Every quit by the person's hand asks first while a video is on its way; one by the system never does. A Mac tells
  // of a shut down, restart or log out before its quit comes (Windows sends no before-quit for those at all).
  quitQuestion = createQuitQuestion({ sending: () => videoLinks.sending(), ask: e2e?.askQuit ?? askQuit, quit: () => app.quit() });
  powerMonitor.on("shutdown", () => quitQuestion?.systemEnding());

  // ---------------------------------------------------------------- the tray
  tray = new Tray(trayImage(false));
  tray.setToolTip(brand.name);
  // On Windows a left click opens the same menu a right click does (tray.ts).
  if (leftClickOpensMenu(process.platform)) tray.on("click", () => tray?.popUpContextMenu());
  /** The menu, made again whenever what it offers changes (tray.ts). */
  function refreshTray() {
    if (!tray || tray.isDestroyed()) return;
    const held = keys?.keys.sign ?? "";
    trayItems = trayMenu(
      {
        signKey: held ? keyLabel(held, process.platform) : "",
        canUndo: after.undoOffered(),
        canCheck: after.last() !== null && !panel?.up,
        camera: cameraOn,
        account: connection.status(),
        video: videoLinks.trayLine(),
        notice: seeingWords(seeingNow(), process.platform, "menu", keys?.using === "fallback" && keys.sign ? keyLabel(keys.keys.sign, process.platform) : null),
      },
      {
        sign: () => void sign(),
        undo: () => void whileSending(flow.undo(false)),
        check: () => flow.check(),
        settings: () => openSettings(),
        videos: () => openSettings("invitation"),
        // While a video is on its way, the quit asks first (quitQuestion.ts, in before-quit), as every other quit does.
        quit: () => app.quit(),
        accessibility: () => void askToType({ ...perm, openExternal: e2e ? async () => {} : (url) => shell.openExternal(url) }),
      },
    );
    const menu = Menu.buildFromTemplate(trayItems);
    menu.on("menu-will-show", () => {
      // Keys pressed while the menu is open go to it, not to the app typed into.
      after.menuOpen(true);
      // The time left is asked for again in the background; the menu shows the last answer and never waits.
      void connection.readAllowance().catch(() => {});
    });
    menu.on("menu-will-close", () => after.menuOpen(false));
    tray.setContextMenu(menu);
    tray.setToolTip(seeingNow().kind === "down" ? strings.seeing.tooltip : brand.name);
    if (trayCamera !== cameraOn) {
      trayCamera = cameraOn;
      tray.setImage(trayImage(cameraOn));
    }
  }
  refreshTray();
  e2e?.onTrayClick((label) => trayItems.find((i) => i.label === label && i.enabled !== false)?.click?.());
  e2e?.onTray(() => ({ items: trayItems.map(({ type, label, enabled }) => ({ type, label, enabled })), camera: trayCamera }));

  if (wantsFirstRun({ platform: process.platform, firstRunDone: store.load().firstRunDone, canType: canType(perm) })) openFirstRun();
}

if (refuseToRun) {
  // app.exit(1) above ends the process; nothing below runs.
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // The page's own scheme: standard and secure, so the camera, workers and WebAssembly work there.
  protocol.registerSchemesAsPrivileged([SCHEME_PRIVILEGES]);
  app.setName(brand.name);

  // The app lives in the menu bar or tray: no Dock icon. (The packaged Mac app also sets LSUIElement, so the Dock
  // icon never flashes up.)
  app.dock?.hide();

  // Every window and webview the app ever makes gets the lockdown, not only the first.
  app.on("web-contents-created", (_event, contents) => {
    lockDownNavigation(contents);
    const css = e2e?.scrollbarCss;
    if (css) contents.on("dom-ready", () => void contents.insertCSS(css, { cssOrigin: "user" }).catch(() => {}));
  });

  // A second launch starts nothing. On Windows a link to the app comes this way: as an argument of the second copy,
  // which hands its arguments here and quits. With no link, settings opens (secondStart.ts).
  app.on("second-instance", (_event, argv) => secondStart(argv, brand.scheme, { link: (url) => showLink(url), settings: () => showSettings() }));
  // On a Mac the system hands the link to the running app (registered by the packaged app's Info.plist only).
  app.on("open-url", (event, url) => {
    event.preventDefault();
    showLink(url);
  });
  // Windows: a link that started the app is among its own arguments. The packaged app registers the scheme for this
  // person (the installer's job on a Mac); an app run from source never registers anything.
  if (process.platform === "win32") {
    const first = deepLinkFromArgv(process.argv);
    if (first) pendingLink = `${brand.scheme}://claim?code=${first.code}`;
    if (app.isPackaged) app.setAsDefaultProtocolClient(brand.scheme);
  }

  // The tray keeps the app running with the panel hidden; Quit in its menu ends it.
  app.on("window-all-closed", () => {});

  // Quitting closes the panel window; any other close of it is Cancel (panel.ts).
  app.on("before-quit", (event) => {
    // Held for the question while a video is on its way: nothing below has begun.
    if (quitQuestion?.beforeQuit(event)) return;
    panel?.quitting();
    noteQuitting();
    quitGate?.beforeQuit(event);
  });

  app.on("will-quit", () => {
    // Shared audio files not yet removed go now (linkAudio.ts).
    for (const folder of linkAudioLeft?.() ?? []) rmSync(folder, { recursive: true, force: true });
    listenerKeep?.stop();
    keys?.release();
    globalShortcut.unregisterAll();
  });

  void app.whenReady().then(start);
}
