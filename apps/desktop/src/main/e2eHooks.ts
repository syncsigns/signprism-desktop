// For the e2e run only (e2e/*.spec.ts), and only in an app run from source: a packaged app never reads these
// variables. The real keyboard is not watched, no global key is registered with the system, the app in front is made
// up, the clipboard is one in memory and keystrokes go nowhere: a test run asks this Mac for no permission, takes no
// key from the person using it, and never reads or changes their clipboard. The test drives it all through
// `globalThis.signtypeE2E` in the main process.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { createFakeListener } from "./keyListener";
import type { Frontmost } from "./frontmost";
import type { Shortcuts } from "./shortcuts";
import type { PostChoice } from "./destinations";
import type { SafeStorageLike } from "./secrets";
import type { ClipboardSnapshot, TypeClipboard } from "./typeAtCursor";

/**
 * Stands in for the system's safeStorage in the e2e run: the real keychain is never touched by a test. It still never
 * writes a value as it is: each byte is turned, behind a mark.
 */
export function e2eSafeStorage(): SafeStorageLike {
  const turn = (b: Buffer) => Buffer.from(b.map((x) => x ^ 0xa5));
  return {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.concat([Buffer.from("E2E1"), turn(Buffer.from(text, "utf8"))]),
    decryptString: (data) => {
      if (data.subarray(0, 4).toString() !== "E2E1") throw new Error("not ours");
      return turn(data.subarray(4)).toString("utf8");
    },
  };
}

export function e2eMode(env: NodeJS.ProcessEnv, packaged: boolean): boolean {
  return !packaged && env.SIGNTYPE_E2E === "1";
}

/**
 * The e2e run on GitHub's Windows machine, which is thrown away after each run (e2e/windows-real.spec.ts): the real key
 * listener, clipboard, keystrokes, app in front and DPAPI, so a real tap and a real paste into Notepad can be checked.
 * Translation stays the saved example. Never on any other machine, whatever the environment asks.
 */
export function e2eReal(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
  return env.SIGNTYPE_E2E_REAL === "1" && platform === "win32" && env.GITHUB_ACTIONS === "true" && env.RUNNER_ENVIRONMENT === "github-hosted";
}

/** What was on the made-up clipboard before a test: a line of text and a small picture. */
export const E2E_CLIPBOARD: ClipboardSnapshot = {
  items: [[
    { type: "text/plain", data: "What was on the clipboard" },
    { type: "image/png", data: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]) },
  ]],
};

/** A snapshot as plain data, for the test to read across the process boundary. */
const plain = (s: ClipboardSnapshot) => s.items.map((item) => item.map((e) => ({ type: e.type, data: e.data instanceof Uint8Array ? [...e.data] : e.data })));
const textOf = (s: ClipboardSnapshot) => {
  const entry = s.items[0]?.find((e) => e.type === "text/plain");
  return typeof entry?.data === "string" ? entry.data : null;
};

export function createE2E(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform) {
  const real = e2eReal(env, platform);
  let canType = env.SIGNTYPE_E2E_CAN_TYPE !== "0";
  const fake = createFakeListener(() => performance.now());
  // As the real one on a Mac: it does not start until typing (Accessibility) is allowed, and says that is why.
  let noPermission = false;
  const listener = {
    ...fake,
    start: (fn: Parameters<typeof fake.start>[0]) => {
      noPermission = process.platform === "darwin" && !canType;
      return noPermission ? false : fake.start(fn);
    },
    trouble: () => (noPermission ? { why: "permission" as const } : fake.trouble()),
  };
  const registered = new Map<string, () => void>();
  /** Keys another app holds, as a test says. */
  const taken = new Set<string>();
  const shortcuts: Shortcuts = {
    register: (key, fn) => {
      if (registered.has(key) || taken.has(key)) return false;
      registered.set(key, fn);
      return true;
    },
    unregister: (key) => void registered.delete(key),
  };
  let frontmostCalls = 0;
  let panelMode: () => string = () => "none";
  let handsAsked = 0;
  let front: Frontmost | null = { name: env.SIGNTYPE_E2E_APP ?? "TextEdit", pid: 999_999 };
  const getFrontmost = async (): Promise<Frontmost | null> => {
    frontmostCalls++;
    // On a Mac, as get-windows there: the id is the app's topmost window of any kind (a dropdown, a hover card, a
    // popover), so it may differ from one look to the next. Elsewhere one window, as Windows' foreground window.
    return front && platform === "darwin" ? { ...front, windowId: frontmostCalls } : front;
  };

  // The clipboard, in memory.
  let board: ClipboardSnapshot = structuredClone(E2E_CLIPBOARD);
  /** What the app itself wrote last, as its marks tell it on a real system: a copy of the same words is another. */
  let own: ClipboardSnapshot | null = null;
  const holds = async (text: string) => board.items.length === 1 && board.items[0]!.length === 1 && board.items[0]![0]!.data === text;
  const clipboard: TypeClipboard = {
    snapshot: async () => structuredClone(board),
    restore: async (s) => void (board = structuredClone(s)),
    restorePlain: async (s) => void (board = structuredClone(s)),
    writeText: async (text) => void (board = own = { items: [[{ type: "text/plain", data: text }]] }),
    holds,
    ours: async (text) => board === own && (await holds(text)),
    ownMarked: () => own !== null,
  };

  /**
   * What the panel did, in order, as main saw it: each stage the page reported ("stage:<stage>"), the camera on or off
   * as the page told it ("camera:on", "camera:off"), each time the window was given the keyboard ("focus"), and each
   * keystroke sent ("key"). A test counts these rather than sampling the page.
   */
  const events: string[] = [];
  // Keystrokes: recorded with what the clipboard held then, and given back to the key listener as the system would.
  const keystrokes: { key: number; modifiers: number[]; clipboard: string | null }[] = [];
  const keyTap = (key: number, modifiers: number[]) => {
    events.push("key");
    keystrokes.push({ key, modifiers, clipboard: textOf(board) });
    fake.press("Modifier", true);
    fake.press("Other", true);
    fake.press("Other", false);
    fake.press("Modifier", false);
  };

  let exists = true;
  /** Addresses the app asked the system to open (a mail draft, a compose window): recorded, never opened. */
  const opened: string[] = [];
  /**
   * The spoken version's files (Message mix): the save dialog and the share menu are stand-ins. A save "chooses" a file
   * in a folder the run made (SIGNTYPE_E2E_DATA), or is closed when the test says; a share records the file it was given,
   * and its bytes, then closes.
   */
  const audio = { closeDialog: false, saved: [] as string[], shared: [] as { path: string; bytes: number }[] };
  let link: (url: string) => void = () => {};
  let openSettings: (section?: string) => void = () => {};
  let tray: () => unknown = () => null;
  let trayClick: (label: string) => void = () => {};
  let noteVisible: () => boolean = () => false;
  let firstRunShown: () => boolean = () => false;
  /** Each height the first run's page asked for, in order. */
  const firstRunSizes: number[] = [];

  /** The answer the question before Quit gets (while a video is on its way), and how often it was asked. */
  let quitAnswer: "keep" | "quit" = "keep";
  let quitAsked = 0;

  /** Whether a key or click reaching the app's own windows is taken as a look at the key listener (watchWindows). */
  let watchingWindows = false;
  let listenerHooks: { seeing(): unknown; ourInput(kind: "key" | "mouse"): void; stopRealHook(): void } | null = null;

  /** Each step of typing, with its time: what was done and how it went, never the text (typeAtCursor.ts). */
  const typingSteps: { ms: number; step: string; detail?: Record<string, string | number | boolean> }[] = [];
  const startedAt = performance.now();

  const hooks = {
    tap: (key: string) => fake.tap(key),
    typingSteps: () => structuredClone(typingSteps),
    press: (key: string, down: boolean) => fake.press(key, down),
    /** The global keys registered now. */
    registered: () => [...registered.keys()],
    /** Presses a registered global key. */
    shortcut: (key: string) => registered.get(key)?.(),
    frontmostCalls: () => frontmostCalls,
    /** How the panel window was last asked to behave: hidden, inactive or focused. */
    panelMode: () => panelMode(),
    /** Another app comes to the front (or none, with null). */
    setFront: (next: Frontmost | null) => void (front = next),
    setCanType: (b: boolean) => void (canType = b),
    setExists: (b: boolean) => void (exists = b),
    clipboard: () => plain(board),
    /** The person copies something. */
    copy: (text: string) => void (board = { items: [[{ type: "text/plain", data: text }]] }),
    keystrokes: () => structuredClone(keystrokes),
    /** The panel's stages, camera, keyboard and keystrokes, in order (events above). */
    events: () => [...events],
    noteVisible: () => noteVisible(),
    firstRunShown: () => firstRunShown(),
    firstRunSizes: () => [...firstRunSizes],
    opened: () => [...opened],
    /** The spoken version's files saved and shared, and whether the next save dialog is closed. */
    audioFiles: () => structuredClone({ saved: audio.saved, shared: audio.shared }),
    closeAudioDialog: (on: boolean) => void (audio.closeDialog = on),
    /** A link to the app arrives, as the system would hand it over. */
    link: (url: string) => link(url),
    /** The hand tracker's files the page has asked for. */
    handsAsked: () => handsAsked,
    /** Another app holds this key. */
    takeKey: (key: string) => void taken.add(key),
    /** The settings window, as the menu opens it. */
    openSettings: (section?: string) => openSettings(section),
    /** The tray menu's items and whether its icon shows the camera on. */
    tray: () => tray(),
    /** Chooses the tray menu's item with this label, as a click would. */
    trayClick: (label: string) => trayClick(label),
    /** How the question before Quit is answered from now on, and how often it was asked. */
    setQuitAnswer: (answer: "keep" | "quit") => void (quitAnswer = answer),
    quitAsked: () => quitAsked,
    /** What the app tells the person of its key listener now (listenerKeeper.ts Seeing), and how often it was started. */
    listener: () => ({ seeing: listenerHooks?.seeing() ?? null, starts: real ? null : fake.starts, silenced: real ? null : fake.silenced }),
    /**
     * The key listener stops giving anything while the app still counts it running, as Windows takes away a hook too
     * slow to answer: the stand-in is silenced until started again; on the throwaway Windows machine the real hook is
     * stopped under the app.
     */
    stopListener: () => {
      // In the record, so a test can tell what the listener did after the stop from what it did before.
      typingSteps.push({ ms: Math.round(performance.now() - startedAt), step: "listener stopped by the test" });
      return real ? listenerHooks?.stopRealHook() : fake.silence();
    },
    /** The stand-in listener's next `n` starts fail (it cannot be had). */
    refuseListenerStarts: (n: number) => fake.refuseStarts(n),
    /**
     * A key or click reaching the app's own windows is taken as a look at the key listener, as outside a test run. Off
     * at first: a test's keys and clicks go to the pages without the system, so no listener could see them.
     */
    watchWindows: (on: boolean) => void (watchingWindows = on),
    /** A key or click reached one of the app's own windows, as the system would have delivered it. */
    windowInput: (kind: "key" | "mouse") => listenerHooks?.ourInput(kind),
  };
  (globalThis as { signtypeE2E?: typeof hooks }).signtypeE2E = hooks;
  /** On the throwaway Windows machine the system's own: the stand-in is left out, and the app uses the real one. */
  const unlessReal = <T>(standIn: T): T | undefined => (real ? undefined : standIn);
  return {
    /** The real keyboard, clipboard, app in front and DPAPI (e2eReal). */
    real,
    listener: unlessReal(listener),
    shortcuts: unlessReal(shortcuts),
    getFrontmost: unlessReal(getFrontmost),
    clipboard: unlessReal(clipboard),
    keyTap: unlessReal(keyTap),
    canType: () => canType,
    exists: unlessReal(() => exists),
    safeStorage: unlessReal(e2eSafeStorage()),
    openExternal: async (url: string) => void opened.push(url),
    chooseAudioFile: async (name: string): Promise<string | null> => {
      if (audio.closeDialog || !env.SIGNTYPE_E2E_DATA) return null;
      const path = join(env.SIGNTYPE_E2E_DATA, name);
      audio.saved.push(path);
      return path;
    },
    shareAudio: async (path: string): Promise<void> => {
      audio.shared.push({ path, bytes: (await stat(path)).size });
    },
    trace: (step: string, detail?: Record<string, string | number | boolean>) =>
      void typingSteps.push({ ms: Math.round(performance.now() - startedAt), step, ...(detail ? { detail } : {}) }),
    /** The question before Quit, answered as the test said: no system dialog in a test run. */
    askQuit: async () => {
      quitAsked++;
      return quitAnswer === "quit";
    },
    /** The post menu: the first network's compose window is picked. */
    choosePost: async (_english: string, links: { url: string }[]): Promise<PostChoice> => (links[0] ? { kind: "link", url: links[0].url } : null),
    /**
     * Our server, in the e2e run: a fake one on this computer (SIGNTYPE_E2E_HOSTED, loopback only), or an address where
     * nothing answers. A test never reaches the real one.
     */
    hostedUrl: /^http:\/\/127\.0\.0\.1:\d+$/.test(env.SIGNTYPE_E2E_HOSTED ?? "") ? env.SIGNTYPE_E2E_HOSTED! : "http://127.0.0.1:9",
    replay: env.SIGNTYPE_E2E_MODE !== "real",
    /** Adds to the panel's events, in order. */
    note: (event: string) => void events.push(event),
    /** Counts a request for one of the hand tracker's files. */
    askedForHands: () => void handsAsked++,
    /**
     * The hand tracker, only when a test asks (SIGNTYPE_E2E_HANDS=1): Chromium's fake camera shows no hands, so with it
     * every take would end at "no hands". Without it the tracker's files are not served, and takes run as with none.
     */
    hands: env.SIGNTYPE_E2E_HANDS === "1",
    onLink: (fn: (url: string) => void) => void (link = fn),
    onOpenSettings: (fn: (section?: string) => void) => void (openSettings = fn),
    onTray: (fn: () => unknown) => void (tray = fn),
    onListener: (h: NonNullable<typeof listenerHooks>) => void (listenerHooks = h),
    watchingWindows: () => watchingWindows,
    /** Upkeep's restart sooner than once a minute (SIGNTYPE_E2E_UPKEEP_MS), so a run can show it. */
    upkeepMs: Number(env.SIGNTYPE_E2E_UPKEEP_MS) > 0 ? Number(env.SIGNTYPE_E2E_UPKEEP_MS) : undefined,
    onTrayClick: (fn: (label: string) => void) => void (trayClick = fn),
    /** "off" makes the window behave as one with no blur material, "on" as one with it; unset, the system decides. */
    material: env.SIGNTYPE_E2E_MATERIAL === "off" ? false : env.SIGNTYPE_E2E_MATERIAL === "on" ? true : null,
    /** A work area no taller than this (SIGNTYPE_E2E_WORK_AREA_HEIGHT), as a smaller screen has; null for the screen's own. */
    workAreaHeight: Number(env.SIGNTYPE_E2E_WORK_AREA_HEIGHT) > 0 ? Number(env.SIGNTYPE_E2E_WORK_AREA_HEIGHT) : null,
    /** The first run's page asked for this height. */
    firstRunSized: (height: number) => void firstRunSizes.push(height),
    /**
     * Windows' classic scrollbars, 15 px wide and always taking room, on any system (SIGNTYPE_E2E_SCROLLBARS=classic):
     * a Mac hides its scrollbars, so a layout that only goes wrong beside a real one is tried here too. Put in as the
     * system's own (below the page's styles): where a page styles its scrollbars, its own win, as on Windows.
     */
    scrollbarCss:
      env.SIGNTYPE_E2E_SCROLLBARS === "classic"
        ? "::-webkit-scrollbar { width: 15px; height: 15px; } ::-webkit-scrollbar-thumb { background: #c1c1c1; } ::-webkit-scrollbar-track { background: #f1f1f1; }"
        : null,
    watch: (panel: { readonly mode: string }, note: { readonly visible: boolean }, firstRun: () => boolean) => {
      panelMode = () => panel.mode;
      noteVisible = () => note.visible;
      firstRunShown = firstRun;
    },
  };
}
