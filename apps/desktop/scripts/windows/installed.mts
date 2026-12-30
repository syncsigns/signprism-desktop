// The installed app, checked from outside on GitHub's throwaway Windows machine (the installed app refuses a debugger,
// so nothing drives it from inside). Installs the installer the first job made, silently, for this person, then checks:
// the files that must be beside the app, the Start menu entry, the link scheme in the registry, one main process that
// stays up, a second start that leaves one copy and opens settings, a link to an invitation that reaches the running
// copy, and a silent uninstall that removes the app, its Start menu entry and its scheme. Then the person's data: a
// silent uninstall and an update keep it; an uninstall done by hand asks (its buttons pressed through UI Automation, as
// a click would), keeps the data on No, says what it could not delete when a file is in use, and on Yes deletes this
// app's folder and nothing beside it or behind a link inside it. Each check reports on its
// own and the rest go on; the script fails at the end if any did. Pictures and installed.json go to the output folder.
//   tsx scripts/windows/installed.mts <folder with the installer> <output folder>
// It installs and starts programs and changes the registry, so it refuses anywhere but GitHub's Windows machine.
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brand, strings } from "@signtype/core";
import { mainCopies } from "./copies";
import type { AppProcess } from "./copies";
import { refuseUnlessThrowaway } from "./throwaway";

refuseUnlessThrowaway(process.platform, process.env);

const { asarEntries, handsProblems } = await import("../../build/hands");
const { dialogs, press, processes, shot, windowsOf } = await import("../../e2e/windows/desktop");
type Dialog = Awaited<ReturnType<typeof dialogs>>[number];

const [installerArg, outArg] = process.argv.slice(2);
if (!installerArg || !outArg) throw new Error("usage: installed.mts <folder with the installer> <output folder>");
const installerDir: string = installerArg;
const outDir: string = outArg;
mkdirSync(outDir, { recursive: true });

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const LOCAL = process.env.LOCALAPPDATA ?? "";
const ROAMING = process.env.APPDATA ?? "";
const INSTALL_DIR = join(LOCAL, "Programs", brand.name);
const EXE = join(INSTALL_DIR, `${brand.name}.exe`);
const UNINSTALLER = join(INSTALL_DIR, `Uninstall ${brand.name}.exe`);
const START_MENU = join(ROAMING, "Microsoft", "Windows", "Start Menu", "Programs", `${brand.name}.lnk`);
const SCHEME_KEY = `HKCU\\Software\\Classes\\${brand.scheme}`;
/** The app's own data folder (src/main/dataFolder.ts), and where Electron would have put it by the package's name. */
const DATA = join(ROAMING, brand.name);
const OLD_DATA = join(ROAMING, "@signtype", "desktop");
/** A file the checks put in the data folder, to see it kept. */
const KEPT = join(DATA, "kept-by-the-check.txt");
/** A folder beside the data folder, and one outside it that a junction inside it points to: neither may be touched. */
const NEIGHBOR = join(ROAMING, `${brand.name} neighbor`);
const OUTSIDE = join(ROAMING, "signtype-check-outside");

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}
const checks: Check[] = [];
function record(name: string, ok: boolean, detail = "") {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? `: ${detail}` : ""}`);
}
/** One check: a thrown error is a failure of this check only. */
async function check(name: string, fn: () => Promise<string | boolean> | string | boolean) {
  try {
    const out = await fn();
    if (out === false) record(name, false);
    else record(name, true, out === true ? "" : out);
  } catch (e) {
    record(name, false, e instanceof Error ? e.message : String(e));
  }
}

function run(file: string, args: string[], timeoutMs = 60_000): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true, encoding: "utf8" }, (error, stdout, stderr) =>
      done({ code: error ? ((error as { code?: number }).code ?? 1) : 0, stdout, stderr }),
    );
  });
}

const powershell = (command: string) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command]);

/** The app's processes, with parent and command line; which are copies of the app is copies.ts's to say. */
async function appProcesses(): Promise<AppProcess[]> {
  const { stdout } = await powershell(
    `@(Get-CimInstance Win32_Process -Filter "Name='${brand.name}.exe'" | ForEach-Object { [ordered]@{ pid = $_.ProcessId; parent = $_.ParentProcessId; line = "$($_.CommandLine)" } }) | ConvertTo-Json -Compress -Depth 3`,
  );
  const text = stdout.trim();
  if (!text) return [];
  const parsed = JSON.parse(text) as { pid: number; parent: number; line: string } | { pid: number; parent: number; line: string }[];
  return (Array.isArray(parsed) ? parsed : [parsed]).map((p) => ({ pid: p.pid, parent: p.parent, line: p.line ?? "" }));
}
/** The copies of the app running now (copies.ts). `ours`: SignPrism processes this check started, which may have quit. */
const mainPids = async (ours: readonly number[] = []) => mainCopies(await appProcesses(), { ours });

async function regDefault(key: string): Promise<string | null> {
  const { code, stdout } = await run("reg.exe", ["query", key, "/ve"]);
  if (code !== 0) return null;
  const line = stdout.split(/\r?\n/).find((l) => l.includes("REG_SZ"));
  return line ? line.slice(line.indexOf("REG_SZ") + "REG_SZ".length).trim() : "";
}
const schemeCommand = () => regDefault(`${SCHEME_KEY}\\shell\\open\\command`);
const regExists = async (key: string) => (await run("reg.exe", ["query", key])).code === 0;

async function waitFor(ms: number, ready: () => Promise<boolean> | boolean): Promise<boolean> {
  const until = Date.now() + ms;
  for (;;) {
    if (await ready()) return true;
    if (Date.now() >= until) return false;
    await sleep(500);
  }
}

const titles = async (pid: number) => (await windowsOf(pid)).map((w) => w.title);
const picture = (name: string) => shot(join(outDir, `${name}.png`)).catch(() => undefined);
const startApp = (...args: string[]) => spawn(EXE, args, { detached: true, stdio: "ignore", windowsHide: false });

// ---------------------------------------------------------------- install
const installer = readdirSync(installerDir).find((f) => f.toLowerCase().endsWith(".exe"));
await check("the installer is there", () => (installer ? installer : false));

/** The app's entry in Settings, Apps (its uninstall key), by its name; null when there is none. */
async function appsEntry(): Promise<string | null> {
  const { stdout } = await powershell(
    `Get-ChildItem "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall" | Get-ItemProperty | Where-Object { "$($_.DisplayName)" -like "${brand.name} *" } | Select-Object -First 1 -ExpandProperty DisplayName`,
  );
  return stdout.trim() || null;
}

/** A silent install for this person; resolves once the app and its Settings entry are there. */
async function install(): Promise<string> {
  if (!installer) throw new Error("no installer");
  const started = Date.now();
  const { code, stderr } = await run(join(installerDir, installer), ["/S", "/currentuser"], 240_000);
  if (code !== 0) throw new Error(`exit code ${String(code)} ${stderr.trim()}`);
  if (!(await waitFor(30_000, async () => existsSync(EXE) && (await appsEntry()) !== null))) throw new Error(`no ${EXE}, or no entry in Settings, Apps`);
  return `${INSTALL_DIR}, in ${Math.round((Date.now() - started) / 1000)} s`;
}

/**
 * A silent uninstall. The uninstaller copies itself away and goes on in the background after the one started here has
 * quit: it is done when the app's entry in Settings, Apps is gone, which it removes last.
 */
async function uninstall(): Promise<string> {
  if (!existsSync(UNINSTALLER)) throw new Error(`no ${UNINSTALLER}`);
  const started = Date.now();
  await run(UNINSTALLER, ["/S", "/currentuser"], 120_000);
  if (!(await waitFor(120_000, async () => (await appsEntry()) === null))) throw new Error("the uninstaller had not finished after 2 minutes");
  const seconds = Math.round((Date.now() - started) / 1000);
  if (existsSync(EXE)) throw new Error(`${EXE} is still there after ${seconds} s`);
  return `finished in ${seconds} s; ${existsSync(INSTALL_DIR) ? "its folder is still there" : "its folder is gone"}`;
}

/** The buttons that move an uninstaller's pages on, in the order they are looked for. Never Cancel. */
const PAGE_BUTTONS = ["Uninstall", "Next >", "Finish", "Close"];
/** How long the uninstaller's first window is waited for, and the whole uninstall. */
const FIRST_WINDOW_MS = 30_000;
const UNINSTALL_MS = 120_000;

/**
 * What was on the screen when an uninstall by hand went wrong: a picture, every visible top-level window, and the
 * processes that look like an uninstaller (NSIS copies itself to the temp folder and goes on there under another
 * name and process id). Then whatever the check started is stopped, and nothing else.
 */
async function uninstallDiagnosis(tag: string, started: number | undefined): Promise<string> {
  await picture(`installed-x-uninstall-${tag}`);
  const windows = await windowsOf(0).catch((e: unknown) => String(e));
  const procs = [...(await processes("Un_").catch(() => [])), ...(await processes("Uninstall").catch(() => [])), ...(await processes("~nsu").catch(() => []))];
  const ours = procs.filter((p) => p.pid === started || p.parent === started);
  for (const p of ours) await run("taskkill.exe", ["/PID", String(p.pid), "/T", "/F"]);
  const shown = typeof windows === "string" ? windows : windows.map((w) => `${w.pid} ${w.name} ${w.class} "${w.title}"`).join("; ");
  const record = { windows, processes: procs, stopped: ours.map((p) => p.pid) };
  writeFileSync(join(outDir, `uninstall-${tag}.json`), JSON.stringify(record, null, 2));
  return `windows: ${shown || "none"}; uninstaller processes: ${procs.map((p) => `${p.pid}<-${p.parent} ${p.name} ${p.line}`).join("; ") || "none"}`;
}

/**
 * An uninstall as a person does it: the uninstaller started with the command Settings, Apps uses (its file with
 * /currentuser, not waited for), each page's button pressed, the question about the data answered, and the box about
 * what could not be deleted closed with OK (each box in a picture first). Windows are found by their window handles,
 * their text and buttons read from the windows inside them. Done when the app's entry in Settings, Apps is gone and no
 * window of it is left.
 */
async function uninstallByHand(answer: "Yes" | "No", tag: string): Promise<{ asked: boolean; told: string | null; steps: string[] }> {
  if (!existsSync(UNINSTALLER)) throw new Error(`no ${UNINSTALLER}`);
  const question = strings.uninstall.question;
  const [leftStart = ""] = strings.uninstall.notDeleted("\u0000").split("\u0000");
  const steps: string[] = [];
  let asked = false;
  let told: string | null = null;
  let seenAny = false;
  /** The last look that failed, said when no window comes. */
  let lookError: string | undefined;
  const child = spawn(UNINSTALLER, ["/currentuser"], { detached: true, stdio: "ignore" });
  child.unref();
  const started = Date.now();
  let quietSince = 0;
  const button = (d: Dialog, name: string) => d.buttons.find((b) => b.enabled && b.name === name);
  while (Date.now() - started < UNINSTALL_MS) {
    let found: Dialog[] = [];
    try {
      found = await dialogs(brand.name);
    } catch (e) {
      lookError = e instanceof Error ? e.message : String(e);
    }
    seenAny ||= found.length > 0;
    const box = found.find((d) => d.texts.some((t) => t.includes(question)));
    const left = found.find((d) => d.texts.some((t) => t.includes(leftStart)));
    if (box) {
      if (!asked) await picture(`installed-5-uninstall-asks-${tag}`);
      asked = true;
      const b = button(box, answer);
      steps.push(`the question, buttons ${box.buttons.map((x) => x.name).join("/")}: ${answer}`);
      if (b) steps.push(`pressed by ${(await press(b.hwnd)).how}`);
    } else if (left) {
      told = left.texts.join(" ");
      await picture(`installed-6-could-not-delete-${tag}`);
      const b = button(left, "OK");
      steps.push(`the box on what is left: OK`);
      if (b) steps.push(`pressed by ${(await press(b.hwnd)).how}`);
    } else {
      for (const d of found) {
        const name = PAGE_BUTTONS.find((n) => button(d, n));
        if (!name) continue;
        steps.push(`page "${d.title}" (${d.name}, ${d.texts[0] ?? ""}): ${name}`);
        steps.push(`pressed by ${(await press(button(d, name)!.hwnd)).how}`);
        break;
      }
    }
    if (!seenAny && Date.now() - started > FIRST_WINDOW_MS) {
      const gone = (await appsEntry()) === null;
      throw new Error(
        `no window of the uninstaller in ${FIRST_WINDOW_MS / 1000} s (its entry in Settings, Apps ${gone ? "is gone" : "is still there"}${lookError ? `; looking failed: ${lookError}` : ""}); ${await uninstallDiagnosis(tag, child.pid)}`,
      );
    }
    if (seenAny && found.length === 0 && (await appsEntry()) === null) {
      quietSince ||= Date.now();
      if (Date.now() - quietSince > 3000) return { asked, told, steps };
    } else quietSince = 0;
    await sleep(700);
  }
  throw new Error(`not finished after ${UNINSTALL_MS / 1000} s; steps: ${steps.join("; ") || "none"}; ${await uninstallDiagnosis(tag, child.pid)}`);
}

/** A junction inside the data folder to a folder outside it, with a file there. */
async function linkOut() {
  mkdirSync(OUTSIDE, { recursive: true });
  writeFileSync(join(OUTSIDE, "outside.txt"), "not the app's");
  const made = await run("cmd.exe", ["/c", "mklink", "/J", join(DATA, "outside-link"), OUTSIDE]);
  if (made.code !== 0) throw new Error(`no junction: ${made.stdout.trim()} ${made.stderr.trim()}`);
}

async function stopApp() {
  await run("taskkill.exe", ["/IM", `${brand.name}.exe`, "/T", "/F"]);
  await waitFor(10_000, async () => (await mainPids()).length === 0);
}

if (installer) await check("it installs silently, for this person only, and is listed in Settings, Apps", install);
await sleep(3000);
const startedByInstaller = await mainPids();
if (startedByInstaller.length) {
  record("the silent installer left the app alone", false, `it started it (pids ${startedByInstaller.join(", ")}); stopped before going on`);
  await run("taskkill.exe", ["/IM", `${brand.name}.exe`, "/T", "/F"]);
  await sleep(2000);
}

// ---------------------------------------------------------------- the files beside the app
const RESOURCES = join(INSTALL_DIR, "resources");
await check("the app-in-front addon is there (resources\\get-windows\\node-get-windows.node)", () =>
  existsSync(join(RESOURCES, "get-windows", "node-get-windows.node")),
);
await check("the key listener for win32-x64 is there, unpacked, and no other system's", () => {
  const prebuilds = join(RESOURCES, "app.asar.unpacked", "node_modules", "uiohook-napi", "prebuilds");
  const systems = readdirSync(prebuilds);
  const own = readdirSync(join(prebuilds, "win32-x64")).filter((f) => f.endsWith(".node"));
  if (own.length === 0) throw new Error("no .node file in prebuilds\\win32-x64");
  if (systems.some((s) => s !== "win32-x64")) throw new Error(`others there too: ${systems.join(", ")}`);
  return own.join(", ");
});
await check("the hand tracker's files are in the app, byte for byte the pinned ones", () => {
  const problems = handsProblems(asarEntries(readFileSync(join(RESOURCES, "app.asar"))));
  if (problems.length) throw new Error(problems.join(" "));
  return true;
});
await check("the Start menu entry is there", () => (existsSync(START_MENU) ? START_MENU : false));
/** The scheme's command points at the installed app, as the installer and the app both write it. */
const pointsHere = (command: string | null) => command !== null && command.toLowerCase() === `"${EXE}" "%1"`.toLowerCase();
await check("the installer registers the signprism link scheme, before the app's first start", async () => {
  const command = await schemeCommand();
  if (!pointsHere(command)) throw new Error(command ?? "no scheme in the registry");
  return command!;
});

// ---------------------------------------------------------------- start, and start again
let main: number | undefined;
await check("it starts and stays up, with one main process", async () => {
  startApp();
  await sleep(10_000);
  const pids = await mainPids();
  if (pids.length !== 1) throw new Error(`${pids.length} main processes`);
  main = pids[0];
  const all = await appProcesses();
  return `main ${String(main)}, ${all.length} processes in all`;
});
await check("the first run shows at the first start", async () => {
  if (main === undefined) throw new Error("not running");
  const seen = await waitFor(10_000, async () => (await titles(main!)).includes(strings.firstRun.title));
  await picture("installed-1-first-run");
  if (!seen) throw new Error(`windows: ${JSON.stringify(await titles(main))}`);
  return true;
});
await check("the app keeps its data in its own folder, named as the app (not by the package's name)", async () => {
  if (!(await waitFor(10_000, () => existsSync(DATA)))) throw new Error(`no ${DATA}`);
  if (existsSync(OLD_DATA)) throw new Error(`${OLD_DATA} is there too`);
  return `${DATA}: ${readdirSync(DATA).length} entries`;
});
await check("the signprism link scheme points at the installed app", async () => {
  const command = await schemeCommand();
  if (!command) throw new Error("no scheme in the registry");
  if (!command.toLowerCase().includes(EXE.toLowerCase())) throw new Error(command);
  return command;
});
await check("a second start leaves one copy and opens settings", async () => {
  if (main === undefined) throw new Error("not running");
  const second = startApp();
  const quit = await new Promise<boolean>((done) => {
    const timer = setTimeout(() => done(false), 20_000);
    second.once("exit", () => {
      clearTimeout(timer);
      done(true);
    });
  });
  if (!quit) throw new Error("the second copy did not quit within 20 seconds");
  // One look, kept whole: the count and the record come from the same snapshot (the second Windows run, 50558754956,
  // counted one "main" more here, gone by the next check; run 50951774424's record showed it a child of the second
  // copy with an unreadable command line, which copies.ts no longer counts). The clock starts before it.
  const lookedAt = Date.now();
  const all = await appProcesses();
  const ours = second.pid === undefined ? [] : [second.pid];
  const pids = mainCopies(all, { ours });
  if (pids.length !== 1 || pids[0] !== main) {
    // Every process in that snapshot, with its parent and full command line (empty when it could not be read): an extra
    // pid equal to the second copy's is that copy still leaving; one whose parent is the first copy, the first copy
    // started; any other, a copy started from outside.
    const snapshot = all.map((p) => `${p.pid} (parent ${p.parent})${pids.includes(p.pid) ? " main" : ""}: "${p.line}"`).join("; ");
    const gone = await waitFor(15_000, async () => {
      const now = await mainPids(ours);
      return now.length === 1 && now[0] === main;
    });
    throw new Error(
      `main processes now: ${pids.join(", ")}; the first copy is ${String(main)}, the second was ${String(second.pid)}; the snapshot: ${snapshot}; ${gone ? `one main left by ${Date.now() - lookedAt} ms after the snapshot began` : "still more than one 15 s later"}`,
    );
  }
  const opened = await waitFor(10_000, async () => (await titles(main!)).includes(strings.settings.windowTitle));
  await picture("installed-2-settings");
  if (!opened) throw new Error(`windows: ${JSON.stringify(await titles(main))}`);
  return true;
});
await check("a link to an invitation reaches the running copy (the panel asks), with no second copy left", async () => {
  if (main === undefined) throw new Error("not running");
  await powershell(`Start-Process "${brand.scheme}://claim?code=ABCD-EFGH"`);
  await sleep(6000);
  await picture("installed-3-link");
  const pids = await mainPids();
  if (pids.length !== 1 || pids[0] !== main) throw new Error(`main processes now: ${pids.join(", ")}`);
  const windows = await windowsOf(main);
  const panelUp = windows.some((w) => w.title === brand.name);
  if (!panelUp) throw new Error(`no panel window; windows: ${JSON.stringify(windows.map((w) => w.title))}`);
  return "the panel is up (its question is in the picture)";
});

// ---------------------------------------------------------------- uninstall
await stopApp();
if (existsSync(DATA)) writeFileSync(KEPT, "kept");
await check("a silent uninstall removes the app", uninstall);
await check("a silent uninstall asks nothing and keeps the data folder", () => {
  if (!existsSync(KEPT)) throw new Error(`${KEPT} is gone${existsSync(DATA) ? "" : ", and the folder"}`);
  return DATA;
});
await check("the Start menu entry is gone", () => !existsSync(START_MENU));
await check("the link scheme is gone from the registry", async () => {
  if (await regExists(SCHEME_KEY)) throw new Error(`${SCHEME_KEY} is still there: ${(await schemeCommand()) ?? "no command"}`);
  return true;
});

// ---------------------------------------------------------------- again: a link starts the app, an update, another app's scheme
if (installer) {
  await check("installed again", install);
  await check("a link with the app not running starts it, and the panel asks", async () => {
    await powershell(`Start-Process "${brand.scheme}://claim?code=ABCD-EFGH"`);
    if (!(await waitFor(20_000, async () => (await mainPids()).length === 1))) throw new Error(`main processes: ${(await mainPids()).join(", ") || "none"}`);
    const pid = (await mainPids())[0]!;
    const up = await waitFor(15_000, async () => (await windowsOf(pid)).some((w) => w.title === brand.name));
    await picture("installed-4-link-starts-the-app");
    if (!up) throw new Error(`no panel window; windows: ${JSON.stringify(await titles(pid))}`);
    if ((await mainPids()).length !== 1) throw new Error("more than one copy");
    return "the panel is up (its question is in the picture)";
  });
  await check("the first run's window steps aside for the link's panel: neither covers the other", async () => {
    const pid = (await mainPids())[0];
    if (pid === undefined) throw new Error("the app is not running");
    const shown = (await windowsOf(pid)).filter((w) => w.width > 0 && w.height > 0);
    const overlap = (a: (typeof shown)[number], b: (typeof shown)[number]) =>
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    const rects = shown.map((w) => `${w.width}x${w.height} at ${w.x},${w.y}`).join("; ");
    if (shown.length < 2) return `only ${shown.length} window up (${rects}): nothing to cover`;
    for (const [i, a] of shown.entries()) for (const b of shown.slice(i + 1)) if (overlap(a, b)) throw new Error(`two windows overlap: ${rects}`);
    return rects;
  });
  await stopApp();
  await check("an update (the installer run again over it) keeps the scheme and the Start menu entry", async () => {
    await install();
    const command = await schemeCommand();
    if (!pointsHere(command)) throw new Error(`scheme: ${command ?? "gone"}`);
    if (!existsSync(START_MENU)) throw new Error("the Start menu entry is gone");
    return command!;
  });
  await check("the update asks nothing and keeps the data folder", () => {
    if (!existsSync(KEPT)) throw new Error(`${KEPT} is gone${existsSync(DATA) ? "" : ", and the folder"}`);
    return DATA;
  });
  const OTHER = `"C:\\Other\\other.exe" "%1"`;
  await check("the uninstall leaves the scheme alone when another app has taken it", async () => {
    const set = await run("reg.exe", ["add", `${SCHEME_KEY}\\shell\\open\\command`, "/ve", "/d", OTHER, "/f"]);
    if (set.code !== 0) throw new Error(`could not point it elsewhere: ${set.stderr.trim()}`);
    await uninstall();
    const command = await schemeCommand();
    if (command !== OTHER) throw new Error(`scheme now: ${command ?? "gone"}`);
    if (existsSync(START_MENU)) throw new Error("the Start menu entry is still there");
    return command;
  });
  await run("reg.exe", ["delete", SCHEME_KEY, "/f"]);

  // ---------------------------------------------------------------- the person's data, uninstalling by hand
  mkdirSync(NEIGHBOR, { recursive: true });
  writeFileSync(join(NEIGHBOR, "neighbor.txt"), "not the app's");
  await check("uninstalled by hand and answered No: the question shows, and the data folder stays", async () => {
    await install();
    await stopApp();
    if (!existsSync(KEPT)) throw new Error(`no ${KEPT} before the uninstall`);
    const r = await uninstallByHand("No", "no");
    if (!r.asked) throw new Error(`no question; steps: ${r.steps.join("; ")}`);
    if (existsSync(EXE)) throw new Error("the app is still there");
    if (!existsSync(KEPT)) throw new Error(`${KEPT} is gone`);
    return r.steps.join("; ");
  });
  let lock: ReturnType<typeof spawn> | undefined;
  await check("answered Yes with a file in use: the uninstaller says what it could not delete, and where", async () => {
    await install();
    await stopApp();
    const locked = join(DATA, "in-use.txt");
    lock = spawn("powershell.exe", ["-NoProfile", "-Command", `$f = [IO.File]::Open('${locked}', 'OpenOrCreate', 'ReadWrite', 'None'); Start-Sleep 180`], { stdio: "ignore" });
    if (!(await waitFor(10_000, () => existsSync(locked)))) throw new Error("the file was not opened");
    await sleep(1000);
    const r = await uninstallByHand("Yes", "in-use");
    if (!r.asked) throw new Error(`no question; steps: ${r.steps.join("; ")}`);
    if (!r.told) throw new Error(`nothing said about what was left; steps: ${r.steps.join("; ")}`);
    if (!r.told.includes(DATA)) throw new Error(`the box does not name the folder: ${r.told}`);
    if (!existsSync(locked)) throw new Error("the file in use is gone after all");
    return `${r.told} (steps: ${r.steps.join("; ")})`;
  });
  lock?.kill();
  await sleep(2000);
  await check("answered Yes: the data folder goes; a folder beside it and one a junction inside it points to stay", async () => {
    await install();
    await stopApp();
    mkdirSync(DATA, { recursive: true });
    writeFileSync(KEPT, "kept");
    await linkOut();
    const r = await uninstallByHand("Yes", "yes");
    if (!r.asked) throw new Error(`no question; steps: ${r.steps.join("; ")}`);
    if (r.told) throw new Error(`said something was left: ${r.told}`);
    if (existsSync(DATA)) throw new Error(`${DATA} is still there: ${readdirSync(DATA).join(", ")}`);
    if (!existsSync(join(NEIGHBOR, "neighbor.txt"))) throw new Error("the folder beside it lost its file");
    if (!existsSync(join(OUTSIDE, "outside.txt"))) throw new Error("the folder the junction pointed to lost its file");
    return r.steps.join("; ");
  });
  rmSync(NEIGHBOR, { recursive: true, force: true });
  rmSync(OUTSIDE, { recursive: true, force: true });
}

writeFileSync(join(outDir, "installed.json"), JSON.stringify(checks, null, 2));
const failed = checks.filter((c) => !c.ok);
console.log(failed.length ? `installed: ${failed.length} of ${checks.length} checks failed` : `installed: all ${checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);
