// Starts the built app for a test, in its e2e mode (src/main/e2eHooks.ts): a made-up app in front, keys pressed by
// the test, global keys kept inside the app, and Chromium's fake camera. Each run has its own data folder.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron, expect, test } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import { refuseUnlessThrowaway } from "../scripts/windows/throwaway";

const APP_DIR = resolve(__dirname, "..");

/** Only what Electron needs from the environment: nothing else from the shell (no keys) reaches the app. */
function plainEnv(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  // Windows' own (windir, ComSpec and the rest): PowerShell, which the app asks to bring a window to the front, needs them.
  for (const key of [
    "PATH", "HOME", "TMPDIR", "USER", "LANG", "SHELL", "SYSTEMROOT", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA",
    "windir", "ComSpec", "PATHEXT", "SystemDrive", "ProgramFiles", "ProgramData", "PSModulePath", "USERNAME", "HOMEDRIVE", "HOMEPATH",
  ]) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return { ...env, ...extra };
}

/**
 * Starts a second copy of the app on the same data folder, as a person starting it again would (with a link, when
 * given). It finds the first copy running, hands over its arguments, and quits; this waits for it to end.
 */
export function startAgain(data: string, ...extra: string[]): Promise<number | null> {
  const binary = createRequire(__filename)("electron") as unknown as string;
  const child = spawn(binary, [APP_DIR, ...extra], { env: plainEnv({ SIGNTYPE_E2E: "1", SIGNTYPE_E2E_DATA: data }), stdio: "ignore" });
  return new Promise((done, fail) => {
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error("the second copy did not quit"));
    }, 15_000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      done(code);
    });
  });
}

export interface Launched {
  app: ElectronApplication;
  page: Page;
  /** The run's own data folder (settings.json, secrets.json). */
  data: string;
  close(): Promise<void>;
}

export async function launch(
  o: {
    settings?: object;
    material?: "on" | "off";
    appName?: string;
    canType?: boolean;
    /** Translate for real, against a fake server of the test's own on this computer (or one where nothing answers). */
    hosted?: string | true;
    /** With the hand tracker (left out otherwise: the fake camera shows no hands). */
    hands?: boolean;
    /** Values already stored, sealed as the e2e run's stand-in for safeStorage seals them (made-up values only). */
    secrets?: Partial<Record<"invitationToken" | "signSpeakKey" | "modelKey", string>>;
    /**
     * The real keyboard, clipboard, app in front and DPAPI, on GitHub's throwaway Windows machine only (the app checks
     * too: e2eReal in src/main/e2eHooks.ts). Translation stays the saved example.
     */
    real?: boolean;
    /** Windows' classic scrollbars (15 px, always taking room), on any system. */
    classicScrollbars?: boolean;
    /** The screen's work area is no taller than this (the room a smaller screen, or GitHub's Windows machine, gives). */
    workAreaHeight?: number;
    /** A data folder from an earlier run, used as it is (nothing written into it first). */
    data?: string;
    /** The key listener's upkeep restart this often, in ms, not once a minute (listenerKeeper.ts). */
    upkeepMs?: number;
  } = {},
): Promise<Launched> {
  if (o.real) refuseUnlessThrowaway(process.platform, process.env);
  const data = o.data ?? mkdtempSync(join(tmpdir(), "signtype-e2e-"));
  if (!o.data) writeFileSync(join(data, "settings.json"), JSON.stringify({ noticeSeen: true, firstRunDone: true, ...o.settings }));
  if (o.secrets && !o.data) {
    const seal = (v: string) => Buffer.concat([Buffer.from("E2E1"), Buffer.from(Buffer.from(v, "utf8").map((x) => x ^ 0xa5))]).toString("base64");
    writeFileSync(join(data, "secrets.json"), JSON.stringify(Object.fromEntries(Object.entries(o.secrets).map(([k, v]) => [k, seal(v)]))), { mode: 0o600 });
  }
  const launchedAt = Date.now();
  const app = await electron.launch({
    args: [APP_DIR, "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    env: plainEnv({
      SIGNTYPE_E2E: "1",
      SIGNTYPE_E2E_DATA: data,
      SIGNTYPE_E2E_APP: o.appName ?? "TextEdit",
      ...(o.material ? { SIGNTYPE_E2E_MATERIAL: o.material } : {}),
      ...(o.canType === false ? { SIGNTYPE_E2E_CAN_TYPE: "0" } : {}),
      ...(o.hands ? { SIGNTYPE_E2E_HANDS: "1" } : {}),
      ...(o.classicScrollbars ? { SIGNTYPE_E2E_SCROLLBARS: "classic" } : {}),
      ...(o.workAreaHeight ? { SIGNTYPE_E2E_WORK_AREA_HEIGHT: String(o.workAreaHeight) } : {}),
      ...(o.upkeepMs ? { SIGNTYPE_E2E_UPKEEP_MS: String(o.upkeepMs) } : {}),
      ...(o.real ? { SIGNTYPE_E2E_REAL: "1", GITHUB_ACTIONS: process.env.GITHUB_ACTIONS ?? "", RUNNER_ENVIRONMENT: process.env.RUNNER_ENVIRONMENT ?? "" } : {}),
      ...(o.hosted ? { SIGNTYPE_E2E_MODE: "real", ...(typeof o.hosted === "string" ? { SIGNTYPE_E2E_HOSTED: o.hosted } : {}) } : {}),
    }),
  });
  const startedMs = Date.now() - launchedAt;
  const page = await pageOf(app, "panel");
  const pageMs = Date.now() - launchedAt;
  // What the page says from now on, for the record below.
  const said: string[] = [];
  page.on("console", (m) => void said.push(`${m.type()}: ${m.text()}`.slice(0, 400)));
  page.on("pageerror", (e) => void said.push(`pageerror: ${String(e)}`.slice(0, 400)));
  try {
    await page.waitForSelector("#panel [data-stage]");
  } catch (e) {
    // Run dc13f1c (Windows, connect.spec.ts:603): the panel's page was there and its stage never came in 30 s, with
    // nothing recorded of why. What the page and the app were doing is kept with the test, then it fails as before.
    const record = await whyNoStage(app, page, said, { startedMs, pageMs, failedMs: Date.now() - launchedAt });
    throw new Error(`the panel's stage never came (${JSON.stringify(record)})`, { cause: e });
  }
  return {
    app,
    page,
    data,
    close: async () => {
      // A test may have closed it already, to read the data folder with nothing holding a file open. A video still on its
      // way would hold the quit for its question: the test's close answers Quit anyway.
      await app.evaluate(() => (globalThis as unknown as { signtypeE2E?: Hooks }).signtypeE2E?.setQuitAnswer("quit")).catch(() => {});
      await app.close().catch(() => {});
      rmSync(data, { recursive: true, force: true });
    },
  };
}

/** Gives up on a call to a page or process that may be stuck. */
const within = <T,>(ms: number, p: Promise<T>): Promise<T | string> =>
  Promise.race([p.catch((e: unknown) => `(failed: ${String(e).slice(0, 300)})`), new Promise<string>((done) => setTimeout(() => done(`(no answer in ${ms} ms)`), ms))]);

/**
 * When the panel's stage never comes at launch: whether the page loaded and drew anything, whether the main process
 * answers and has its handlers (the page's first act is to ask it for panelInfo and settings: if that ask fails, the
 * page draws nothing, ever), whether the page's own ask is answered now, and how busy each process was. Kept in the
 * test's output folder (launch.json, launch.png), which the Windows job uploads, and returned for the error.
 */
async function whyNoStage(app: ElectronApplication, page: Page, said: string[], times: Record<string, number>) {
  const inPage = await within(
    5_000,
    page.evaluate(() => {
      const root = document.getElementById("root");
      return { url: location.href, readyState: document.readyState, rootChildren: root?.childElementCount ?? null, bodyText: document.body?.innerText.length ?? null, bridge: typeof (window as unknown as { stt?: unknown }).stt };
    }),
  );
  const askNow = await within(
    5_000,
    page.evaluate(() => {
      const stt = (window as unknown as { stt: { panelInfo(): Promise<unknown>; settings(): Promise<unknown> } }).stt;
      return Promise.all([stt.panelInfo(), stt.settings()]).then(() => "answered", (e: unknown) => `refused: ${String(e).slice(0, 300)}`);
    }),
  );
  const inMain = await within(
    5_000,
    app.evaluate(({ app: a, BrowserWindow, ipcMain }) => {
      const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, unknown> })._invokeHandlers;
      return {
        uptimeMs: Math.round(process.uptime() * 1000),
        hooks: typeof (globalThis as unknown as { signtypeE2E?: unknown }).signtypeE2E,
        handlers: handlers ? { count: handlers.size, panelInfo: handlers.has("stt:panel-info"), settings: handlers.has("stt:settings") } : "(not readable)",
        windows: BrowserWindow.getAllWindows().map((w) => ({
          url: w.webContents.getURL().replace(/^.*\/([^/]+\/index\.html).*$/, "$1"),
          visible: w.isVisible(),
          loading: w.webContents.isLoading(),
          crashed: w.webContents.isCrashed(),
        })),
        metrics: a.getAppMetrics().map((m) => ({ type: m.type, cpu: Math.round(m.cpu.percentCPUUsage), idleWakeups: m.cpu.idleWakeupsPerSecond, memoryKb: m.memory.workingSetSize })),
      };
    }),
  );
  const record = { times, inPage, askNow, inMain, said };
  try {
    writeFileSync(test.info().outputPath("launch.json"), JSON.stringify(record, null, 2));
    await within(5_000, page.screenshot({ path: test.info().outputPath("launch.png") }));
  } catch {
    // Outside a test, or the folder cannot be written: the error still carries the record.
  }
  return record;
}

/** One of the app's pages (panel, note, first-run), once it has opened. */
export async function pageOf(app: ElectronApplication, name: string): Promise<Page> {
  for (let i = 0; i < 200; i++) {
    // A window just closed can stay in the list for a moment (seen on Windows): it is passed over.
    const page = app.windows().find((w) => !w.isClosed() && w.url().split("#")[0]!.endsWith(`/${name}/index.html`));
    if (page) return page;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`no ${name} page`);
}

export interface Hooks {
  tap(key: string): void;
  press(key: string, down: boolean): void;
  registered(): string[];
  shortcut(key: string): void;
  frontmostCalls(): number;
  panelMode(): string;
  setFront(next: { name: string; pid: number } | null): void;
  setCanType(b: boolean): void;
  setExists(b: boolean): void;
  clipboard(): { type: string; data: unknown }[][];
  copy(text: string): void;
  keystrokes(): { key: number; modifiers: number[]; clipboard: string | null }[];
  /** The panel's stages as reported to main, camera on and off, focus given and keystrokes, in order (e2eHooks.ts). */
  events(): string[];
  noteVisible(): boolean;
  firstRunShown(): boolean;
  firstRunSizes(): number[];
  opened(): string[];
  link(url: string): void;
  handsAsked(): number;
  takeKey(key: string): void;
  openSettings(section?: string): void;
  trayClick(label: string): void;
  tray(): { items: Array<{ type?: string; label?: string; enabled?: boolean }>; camera: boolean };
  /** Each step of typing, with its time in ms since the app started: what was done and how it went, never the text. */
  typingSteps(): { ms: number; step: string; detail?: Record<string, string | number | boolean> }[];
  /** How the question before Quit (while a video is on its way) is answered, and how often it was asked. */
  setQuitAnswer(answer: "keep" | "quit"): void;
  quitAsked(): number;
  /** What the app tells the person of its key listener now, and how often the stand-in was started (null when real). */
  listener(): { seeing: { kind: string; why?: string; code?: string; quit?: boolean } | null; starts: number | null; silenced: boolean | null };
  /** The listener stops giving anything while the app still counts it running (e2eHooks.ts). */
  stopListener(): void;
  refuseListenerStarts(n: number): void;
  /** Keys and clicks reaching the app's own windows taken as a look at the listener, as outside a test run. */
  watchWindows(on: boolean): void;
  windowInput(kind: "key" | "mouse"): void;
  /** The spoken version's files saved and shared through the stand-in dialog and share menu (Message mix). */
  audioFiles(): { saved: string[]; shared: { path: string; bytes: number }[] };
  closeAudioDialog(on: boolean): void;
}

/** Calls one of the e2e hooks in the main process. */
export function hook<K extends keyof Hooks>(app: ElectronApplication, name: K, ...args: Parameters<Hooks[K]>): Promise<ReturnType<Hooks[K]>> {
  return app.evaluate(
    (_electron, [n, a]) => {
      const hooks = (globalThis as unknown as { signtypeE2E: Record<string, (...x: unknown[]) => unknown> }).signtypeE2E;
      return hooks[n as string]!(...(a as unknown[]));
    },
    [name, args] as const,
  ) as Promise<ReturnType<Hooks[K]>>;
}

/**
 * The sign key, tapped: the lone key through the key listener, or, where the listener has not started (a Mac that does
 * not yet allow it), the fallback shortcut.
 */
export const tapSignKey = (app: ElectronApplication) =>
  app.evaluate(() => {
    const hooks = (globalThis as unknown as { signtypeE2E: Hooks }).signtypeE2E;
    if (hooks.registered().includes("Alt+Shift+S")) hooks.shortcut("Alt+Shift+S");
    // Each system's default sign key: Right Option on a Mac, Right Control on Windows (settingsStore.ts).
    else hooks.tap(process.platform === "darwin" ? "RightOption" : "RightControl");
  });
/** The global keys the app holds now. */
export const registeredKeys = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as unknown as { signtypeE2E: Hooks }).signtypeE2E.registered());
/** A key going down or up, as the key listener gives it ("Modifier", "Other", "Mouse" or a tap key). */
export const pressKey = (app: ElectronApplication, key: string, down: boolean) =>
  app.evaluate((_electron, [k, d]) => (globalThis as unknown as { signtypeE2E: Hooks }).signtypeE2E.press(k as string, d as boolean), [key, down] as const);
/** A global key the app holds, pressed. */
export const pressGlobalKey = (app: ElectronApplication, key: string) =>
  app.evaluate((_electron, k) => (globalThis as unknown as { signtypeE2E: Hooks }).signtypeE2E.shortcut(k), key);
/** How often the app asked which app is in front. */
export const frontmostCalls = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as unknown as { signtypeE2E: Hooks }).signtypeE2E.frontmostCalls());

/** How the app last asked the panel window to behave: hidden, inactive or focused. */
export const panelMode = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as unknown as { signtypeE2E: Hooks }).signtypeE2E.panelMode());

/** A window of the app, by its page, as the main process sees it. */
export function windowOf(app: ElectronApplication, name: string) {
  return app.evaluate(({ BrowserWindow }, n) => {
    // A window being closed is passed over: it can still be listed while its page is already gone.
    const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && !x.webContents.isDestroyed() && x.webContents.getURL().split("#")[0]!.endsWith(`/${n}/index.html`));
    return w ? { visible: w.isVisible(), focused: w.isFocused(), focusable: w.isFocusable(), bounds: w.getBounds() } : null;
  }, name);
}

/** The panel window as the main process sees it. */
export function panelWindow(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow }) => {
    const all = BrowserWindow.getAllWindows().filter((x) => x.webContents.getURL().endsWith("/panel/index.html"));
    const w = all[0]!;
    // The system's handle for the window (on Windows its HWND), to tell it from any other window in front.
    const raw = w.getNativeWindowHandle();
    const handle = raw.length >= 8 ? Number(raw.readBigUInt64LE(0)) : raw.readUInt32LE(0);
    return {
      count: all.length,
      visible: w.isVisible(),
      focused: w.isFocused(),
      /** Whether the page itself has the keyboard, which the window having it does not settle. */
      contentsFocused: w.webContents.isFocused(),
      focusable: w.isFocusable(),
      bounds: w.getBounds(),
      handle,
    };
  });
}

export const stageOf = (page: Page) => page.locator("#panel [data-stage]").getAttribute("data-stage");

/**
 * Watches the panel's recorder from the test: each take's MediaRecorder notes when its "start" event comes, which is
 * where the take's length counts from (takeRecorder.ts). Once per page, before the tap that starts the take.
 */
export async function watchRecorder(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __recorderWatched?: boolean; __takeBegun?: number | null };
    if (w.__recorderWatched) return;
    w.__recorderWatched = true;
    w.__takeBegun = null;
    const Real = window.MediaRecorder;
    window.MediaRecorder = class extends Real {
      constructor(...args: ConstructorParameters<typeof MediaRecorder>) {
        super(...args);
        w.__takeBegun = null;
        this.addEventListener("start", () => (w.__takeBegun = performance.now()), { once: true });
      }
    };
  });
}

/**
 * Waits until the take being recorded has run `ms` by the recorder's own clock (from its start event): a take under the
 * recorder's least is no take, and under load the start event can come late, which a fixed sleep does not see.
 */
export async function recordedFor(page: Page, ms = 600): Promise<void> {
  const ran = () => page.evaluate(() => {
    const begun = (window as unknown as { __takeBegun?: number | null }).__takeBegun;
    return begun == null ? 0 : performance.now() - begun;
  });
  await expect.poll(ran, { timeout: 15_000 }).toBeGreaterThanOrEqual(ms);
}
