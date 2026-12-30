// Launches the app and checks it, then quits it by process id. Needs a display, so it is not part of `pnpm check`.
//   pnpm build && pnpm smoke      the unpackaged build, run by Electron and driven through remote debugging:
//                                 window title, page isolated from node and served from app://panel, window.stt as the
//                                 preload gives it
//   pnpm smoke <app executable>   a packaged build, for example release/mac-arm64/SignPrism.app/Contents/MacOS/SignPrism.
//                                 A packaged app refuses remote debugging, so this checks only that it launches and
//                                 stays up, that it quits by pid, and that it refuses both debugging switches.
// Add `--shot <file.png>` (unpackaged only) to save a picture of the window, taken by the page itself.
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { brand } from "@signtype/core";

const args = process.argv.slice(2);
const shotAt = args.includes("--shot") ? resolve(args[args.indexOf("--shot") + 1] ?? "") : undefined;
const executable = args.find((arg, i) => !arg.startsWith("--") && args[i - 1] !== "--shot");

const freePort = () =>
  new Promise<number>((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });

/** What the preload gives the page, and nothing more (src/preload/index.ts). */
const BRIDGE = "backend,camera,claim,connection,context,firstRun,keys,note,offerLost,onCancel,onClaimLink,onConnection,onReview,onSettings,onSign,onTakeOffer,openSettings,panelInfo,report,saveSettings,send,settings,settingsPage";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

interface Page {
  title: string;
  url: string;
  type: string;
  webSocketDebuggerUrl: string;
}

async function findPage(port: number): Promise<Page | undefined> {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as Page[];
      // The panel's page (the note's and the first run's are pages of the app too).
      const page = pages.find((p) => p.type === "page" && p.title === brand.name && p.url.endsWith("/panel/index.html"));
      if (page) return page;
    } catch {
      // not listening yet
    }
    await sleep(250);
  }
  return undefined;
}

/** Calls one DevTools command on the page and returns its result. */
function ask(page: Page, method: string, params: object = {}): Promise<Record<string, unknown>> {
  return new Promise((done, fail) => {
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    socket.onerror = () => fail(new Error("could not reach the page"));
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method, params }));
    socket.onmessage = (message) => {
      const reply = JSON.parse(String(message.data)) as { id: number; result?: Record<string, unknown>; error?: { message: string } };
      if (reply.id !== 1) return;
      socket.close();
      if (reply.error) fail(new Error(reply.error.message));
      else done(reply.result ?? {});
    };
  });
}

const evaluate = async (page: Page, expression: string) =>
  ((await ask(page, "Runtime.evaluate", { expression, returnByValue: true })) as { result: { value: unknown } }).result.value;

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((done) => child.once("exit", done));
  child.kill("SIGTERM");
  await Promise.race([exited, sleep(5000)]);
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
}

const tempDirs: string[] = [];
function launch(extra: string[]): ChildProcess {
  const userData = mkdtempSync(join(tmpdir(), "signtype-smoke-"));
  tempDirs.push(userData);
  return spawn(executable ? resolve(executable) : unpackagedElectron, [...(executable ? [] : ["."]), `--user-data-dir=${userData}`, ...extra], {
    stdio: "ignore",
  });
}

const unpackagedElectron = executable ? "" : ((await import("electron")) as unknown as { default: string }).default;
const running = (child: ChildProcess) => child.exitCode === null && child.signalCode === null;

async function checkUnpackaged() {
  const port = await freePort();
  const child = launch([`--remote-debugging-port=${port}`]);
  try {
    const page = await findPage(port);
    if (!page) throw new Error(`no window titled "${brand.name}" within 20 seconds`);
    console.log(`smoke: window titled "${page.title}"`);

    const isolated = await evaluate(page, `typeof require === "undefined" && typeof process === "undefined"`);
    if (isolated !== true) throw new Error("the page can reach node");
    const bridge = await evaluate(page, `Object.keys(window.stt).sort().join(",")`);
    if (bridge !== BRIDGE) throw new Error(`window.stt should hold ${BRIDGE}, got ${String(bridge)}`);
    const origin = await evaluate(page, "location.origin");
    if (origin !== "app://panel") throw new Error(`the page should come from app://panel, got ${String(origin)}`);
    console.log(`smoke: the page is isolated from node, comes from ${String(origin)}, and window.stt holds ${BRIDGE}`);

    if (shotAt) {
      const { data } = (await ask(page, "Page.captureScreenshot", { format: "png" })) as { data: string };
      writeFileSync(shotAt, Buffer.from(data, "base64"));
      console.log(`smoke: picture of the window saved to ${shotAt}`);
    }
  } finally {
    await stop(child);
  }
}

async function checkPackaged() {
  const child = launch([]);
  try {
    await sleep(5000);
    if (!running(child)) throw new Error("the packaged app did not stay up");
    console.log("smoke: the packaged app launched and is running");
  } finally {
    await stop(child);
  }
  if (running(child)) throw new Error("the packaged app did not quit");
  console.log("smoke: it quit by process id");

  const port = await freePort();
  for (const flag of [`--remote-debugging-port=${port}`, "--remote-debugging-pipe"]) {
    const refused = launch([flag]);
    try {
      const exited = new Promise<void>((done) => refused.once("exit", () => done()));
      await Promise.race([exited, sleep(10000)]);
      if (running(refused)) throw new Error(`the packaged app did not quit when given ${flag.split("=")[0]}`);
      console.log(`smoke: it refuses ${flag.split("=")[0]} (exit code ${String(refused.exitCode)})`);
    } finally {
      await stop(refused);
    }
  }
  const listening = await fetch(`http://127.0.0.1:${port}/json`).then(() => true, () => false);
  if (listening) throw new Error("something is still listening on the debugging port");
}

let failure: string | undefined;
try {
  await (executable ? checkPackaged() : checkUnpackaged());
} catch (error) {
  failure = error instanceof Error ? error.message : String(error);
} finally {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
}

if (failure) {
  console.error(`smoke: FAIL: ${failure}`);
  process.exit(1);
}
console.log("smoke: ok");
