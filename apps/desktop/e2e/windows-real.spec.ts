// The built app on real Windows, with the real key listener, clipboard, keystrokes, app in front and DPAPI: GitHub's
// Windows machine, thrown away after each run, is the only place this runs (e2eReal in src/main/e2eHooks.ts, and
// scripts/windows/throwaway.ts). Real keys are sent through the system (e2e/windows/desktop.ps1); Notepad is real;
// translation is the saved example, and the camera is Chromium's made-up one.
//
// The built app, not the installed one: the installed app refuses a debugger (its fuses, src/main/debug-switches.ts),
// so it cannot be driven. scripts/windows/installed.mts checks the installed app from outside.
//
// The run starts with a probe: Notepad brought to the front, a line typed into it through the system, and read back.
// If the runner's desktop takes neither, the tests that need it are skipped, saying so, and are left to a person.
// Pictures and the probe's answer go to SIGNTYPE_WINDOWS_OUT.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { strings } from "@signtype/core";
import { onThrowaway } from "../scripts/windows/throwaway";
import { PASTE_SETTLE_MS } from "../src/main/typeAtCursor";
import { fakeServer, TOKEN } from "./fakeServer";
import { hook, launch, pageOf, panelWindow, stageOf } from "./launch";
import type { Launched } from "./launch";
import { below, chord, clipboardFormats, clipboardText, close, focus, front, hold, holdAtPaste, keyboard, openBusy, openNotepad, openOther, setClipboard, shot, tap, textOf, typeText } from "./windows/desktop";
import type { Win } from "./windows/desktop";

test.skip(!onThrowaway(process.platform, process.env), "uses the real keyboard and clipboard: only on GitHub's throwaway Windows machine");

const OUT = process.env.SIGNTYPE_WINDOWS_OUT ?? join(tmpdir(), "signtype-windows");
const ENGLISH = "I can meet on Friday. Please send the forms before then.";
/** The English as the person edits it at the check. */
const EDITED = "I can meet on Saturday. Please send the forms before then.";
/** What the runner has on the clipboard before a take: it must be there again after. */
const KNOWN = "Copied before the take, 7Q4";
const SS_KEY = "s8k_sk_made_up_for_windows_dpapi_0001";
const MODEL_KEY = "sk-ant-made-up-for-windows-dpapi-0001";

interface Probe {
  /** Focus and keys sent through the system reach Notepad. A picture plays no part in it. */
  ok: boolean;
  /** Why the probe's own picture could not be taken, if it could not. */
  pictureError?: string;
  focus?: string;
  front?: Win;
  text?: string;
  error?: string;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/**
 * A picture of the whole screen, and, when given, one of the app's own window as its page draws it. A picture that
 * cannot be taken is listed as a soft failure: it never stops a test, and never decides whether one runs.
 */
async function picture(name: string, page?: Page) {
  mkdirSync(OUT, { recursive: true });
  const screen = await shot(join(OUT, `${name}.png`)).then(
    () => "",
    (e: unknown) => (e instanceof Error ? e.message : String(e)),
  );
  expect.soft(screen, `the screen picture ${name}`).toBe("");
  if (!page) return;
  const own = await page.screenshot({ path: join(OUT, `${name}-window.png`) }).then(
    () => "",
    (e: unknown) => (e instanceof Error ? e.message : String(e)),
  );
  expect.soft(own, `the window picture ${name}`).toBe("");
}

/** Can this desktop take focus and keys sent through the system? Asked once per run (kept in probe.json). */
async function probeDesktop(): Promise<Probe> {
  const file = join(OUT, "probe.json");
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as Probe;
  mkdirSync(OUT, { recursive: true });
  const probe: Probe = { ok: false };
  let pad: Win | undefined;
  try {
    pad = await openNotepad();
    const f = await focus(pad);
    probe.focus = f.how;
    probe.front = f.front;
    await typeText("probe 42");
    await sleep(500);
    probe.text = await textOf(pad);
    probe.ok = f.how !== "refused" && probe.text.includes("probe 42");
    await shot(join(OUT, "0-probe.png")).catch((e: unknown) => void (probe.pictureError = e instanceof Error ? e.message : String(e)));
  } catch (e) {
    probe.error = e instanceof Error ? e.message : String(e);
  } finally {
    if (pad) await close(pad.pid);
  }
  writeFileSync(file, JSON.stringify(probe, null, 2));
  return probe;
}

let probe: Probe = { ok: false };
const NO_DESKTOP = "the runner's desktop did not take focus or keys sent through the system (see probe.json): left to a person";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  probe = await probeDesktop();
});

let run: Launched | undefined;
let server: Awaited<ReturnType<typeof fakeServer>> | undefined;
const opened: Win[] = [];
test.afterEach(async () => {
  await run?.close().catch(() => {});
  await server?.close();
  for (const w of opened.splice(0)) await close(w.pid).catch(() => {});
  run = undefined;
  server = undefined;
});

/** A new, empty Notepad in front. Windows' newer Notepad can bring back an earlier window's text: it is cleared. */
async function notepad(): Promise<Win> {
  const pad = await openNotepad();
  opened.push(pad);
  expect((await focus(pad)).how).not.toBe("refused");
  if ((await textOf(pad)) !== "") {
    await chord("LControl", "A");
    await tap("Delete");
  }
  expect(await textOf(pad)).toBe("");
  return pad;
}

/** The sign key tapped through the system, then the camera panel up and ready. */
async function openPanel(r: Launched) {
  await tap("RControl");
  await expect(r.page.getByRole("button", { name: strings.camera.done })).toBeEnabled({ timeout: 15_000 });
}

const textNow = (w: Win) => textOf(w);

/**
 * The windows' texts, the clipboard, the app in front, the panel's stage, the note's heading, and each step of typing
 * as the app recorded it (with times, never the text), as they are now.
 */
async function whatHappened(r: Launched, windows: Win[]) {
  const texts: string[] = [];
  for (const w of windows) texts.push(await textOf(w).catch((e: unknown) => `(not read: ${String(e)})`));
  const noteVisible = await hook(r.app, "noteVisible").catch(() => null);
  const noteSaid = noteVisible
    ? await pageOf(r.app, "note")
        .then((n) => n.getByRole("heading").first().textContent({ timeout: 2_000 }))
        .catch(() => null)
    : null;
  return {
    texts,
    clipboard: await clipboardText().catch((e: unknown) => `(not read: ${String(e)})`),
    front: await front(),
    stage: await stageOf(r.page).catch(() => null),
    noteVisible,
    noteSaid,
    steps: await hook(r.app, "typingSteps").catch((e: unknown) => `(not read: ${String(e)})`),
  };
}

/** Saves what a typing test saw, one file for each of its repeats (the job runs each three times). */
function keep(name: string, record: object) {
  writeFileSync(join(OUT, `${name}-${test.info().repeatEachIndex + 1}.json`), JSON.stringify(record, null, 2));
}

/** From now on, the page notes each key that reaches it: its name and code, whether the system sent it, and the control it went to. */
function listenForKeys(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as { signtypeKeys?: object[] };
    if (w.signtypeKeys) return;
    const keys: object[] = [];
    w.signtypeKeys = keys;
    for (const type of ["keydown", "keyup"]) {
      window.addEventListener(
        type,
        (e) => {
          const k = e as KeyboardEvent;
          const on = k.target instanceof HTMLElement ? `${k.target.tagName.toLowerCase()} "${(k.target.getAttribute("aria-label") ?? k.target.innerText).trim().replace(/\s+/g, " ").slice(0, 60)}"` : String(k.target);
          keys.push({ type, key: k.key, code: k.code, trusted: k.isTrusted, on, ms: Math.round(performance.now()) });
        },
        true,
      );
    }
  });
}

/**
 * Where the keyboard is now, as each part sees it: the system (the window in front, and the window that has the
 * keyboard in its thread), the app (the panel's window, and its page), and the page itself (whether it has focus, which
 * control has it, and the keys it has received since listenForKeys).
 */
async function keyboardNow(r: Launched) {
  const system = await keyboard().catch((e: unknown) => `(not read: ${String(e)})`);
  const win = await panelWindow(r.app);
  const page = await r.page.evaluate(() => {
    const a = document.activeElement;
    const name = a instanceof HTMLElement ? (a.getAttribute("aria-label") ?? a.innerText).trim().replace(/\s+/g, " ").slice(0, 60) : "";
    return {
      hasFocus: document.hasFocus(),
      active: a ? `${a.tagName.toLowerCase()} "${name}"` : "(none)",
      keys: (window as unknown as { signtypeKeys?: object[] }).signtypeKeys ?? null,
    };
  });
  return { system, windowFocused: win.focused, contentsFocused: win.contentsFocused, ...page };
}

/**
 * Waits for the English in Notepad after the take, reading by reading. What was read, and the app's typing steps, are
 * kept (`<name>-N.json`) even when the English never comes; then also everything else whatHappened reads, which is
 * left out when it comes, since the note's six seconds are running.
 */
async function englishArrives(r: Launched, pad: Win, name: string, exactly: boolean) {
  const readings: { ms: number; text: string }[] = [];
  const from = Date.now();
  const read = async () => {
    const text = await textOf(pad).catch((e: unknown) => `(not read: ${String(e)})`);
    readings.push({ ms: Date.now() - from, text });
    return text;
  };
  let arrived = false;
  try {
    const poll = expect.poll(read, { timeout: 20_000, message: "the English arrives in Notepad" });
    await (exactly ? poll.toBe(ENGLISH) : poll.toContain(ENGLISH));
    arrived = true;
  } finally {
    const steps = await hook(r.app, "typingSteps").catch((e: unknown) => `(not read: ${String(e)})`);
    keep(name, { arrived, readings, steps, ...(arrived ? {} : await whatHappened(r, [pad])) });
  }
}

/** Notepad's text, read again and again for this long, with the time of each reading: what happened, step by step. */
async function watchText(w: Win, ms: number) {
  const seen: { ms: number; text: string }[] = [];
  const start = Date.now();
  while (Date.now() - start < ms) seen.push({ ms: Date.now() - start, text: await textOf(w).catch((e: unknown) => `(not read: ${String(e)})`) });
  return seen;
}

/**
 * What the panel shows, read every 150 ms from now until stop(): the page's stage, the headings it shows, and whether
 * its window is shown. Run 50176176318 read the panel only at the end, after its words had gone (or never came).
 */
function watchPanel(r: Launched) {
  const seen: { ms: number; stage: string | null; said: string[]; shown: boolean | null }[] = [];
  const start = Date.now();
  let on = true;
  const done = (async () => {
    while (on) {
      const said = await r.page
        .evaluate(() =>
          [...document.querySelectorAll("#panel h1, #panel h2, #panel h3, #panel [role=heading]")]
            .filter((h) => (h as HTMLElement).offsetParent !== null)
            .map((h) => (h as HTMLElement).innerText.trim()),
        )
        .catch(() => [] as string[]);
      seen.push({ ms: Date.now() - start, stage: await stageOf(r.page).catch(() => null), said, shown: await panelWindow(r.app).then((w) => w.visible).catch(() => null) });
      await sleep(150);
    }
  })();
  return {
    seen,
    async stop() {
      on = false;
      await done;
      return seen;
    },
    /** How long these words were shown, in the panel's shown window, from their first reading to their last. */
    shownMs(words: string) {
      const at = seen.filter((x) => x.shown === true && x.said.includes(words)).map((x) => x.ms);
      return at.length ? at.at(-1)! - at[0]! : 0;
    },
  };
}

/** The files under a folder (Chromium's own included) that hold this text as UTF-8 or UTF-16; a file Windows keeps locked is passed over. */
function filesHolding(dir: string, text: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const path = join(dir, f);
    const kind = lstatSync(path);
    if (kind.isDirectory()) return filesHolding(path, text);
    if (!kind.isFile()) return [];
    let bytes: Buffer;
    try {
      bytes = readFileSync(path);
    } catch {
      return [];
    }
    return bytes.includes(Buffer.from(text, "utf8")) || bytes.includes(Buffer.from(text, "utf16le")) ? [path] : [];
  });
}

test("@windows-real @windows-typing a tap of Right Control over Notepad: the English is typed there once with no Enter, the clipboard comes back, the history file holds no text, and Undo takes it out", async () => {
  test.skip(!probe.ok, NO_DESKTOP);
  test.setTimeout(120_000);
  const pad = await notepad();
  run = await launch({ real: true, settings: { history: true } });
  await setClipboard(KNOWN);
  expect((await focus(pad)).how).not.toBe("refused");

  await openPanel(run);
  // Over Notepad, without its keyboard. The chip shows Notepad's context, not its name (design: one context chip).
  // (Soft: the rest goes on, and the run lists each.)
  expect.soft((await front()).pid, "Notepad keeps the keyboard while the panel is up").toBe(pad.pid);
  await expect.soft(run.page.getByText(strings.contexts.fallback).first(), "the chip shows Notepad's context").toBeVisible();
  await picture("1-panel-over-notepad", run.page);
  await sleep(1000);
  await tap("RControl");

  await englishArrives(run, pad, "typing-arrives", false);
  const typedAt = Date.now();
  // While the English is still on the clipboard (three seconds after the paste): every format on it, as Windows lists
  // them, to tell whether the marks asking clipboard history and the cloud clipboard to skip it were written at all.
  const formats = await clipboardFormats().catch((e: unknown) => [`(not listed: ${String(e)})`]);
  const formatsAtMs = Date.now() - typedAt;
  // The note first, inside its six seconds: it shows, names Notepad, and the pointer is put on it, as a person who
  // wants Undo would, which keeps it up (the app closes it two seconds after the pointer leaves).
  await expect.poll(() => hook(run!.app, "noteVisible"), { timeout: 3_000, message: "the note shows after the paste" }).toBe(true);
  const note = await pageOf(run.app, "note");
  const noteBox = note.getByRole("region", { name: strings.note.typedInto("Notepad") });
  await expect.soft(noteBox, "the note names Notepad, as get-windows read it").toBeVisible({ timeout: 2_000 });
  await note.locator("section").first().hover();
  await sleep(600);
  await picture("2-note-over-notepad", note);

  // Once, and nothing after it: no Enter.
  await sleep(Math.max(0, 1500 - (Date.now() - typedAt)));
  expect(await textOf(pad)).toBe(ENGLISH);

  // The history (on for this run) is kept by DPAPI: its file holds no English as text.
  const historyFile = join(run.data, "history.bin");
  await expect.poll(() => existsSync(historyFile)).toBe(true);
  const kept = readFileSync(historyFile);
  for (const encoding of ["utf8", "utf16le"] as const) {
    expect.soft(kept.includes(Buffer.from(ENGLISH, encoding)), `the history file holds no English (${encoding})`).toBe(false);
    expect.soft(kept.includes(Buffer.from("Friday", encoding)), `the history file holds no English (${encoding})`).toBe(false);
  }
  // Nor does any other file of the app's, Chromium's own included.
  expect.soft(filesHolding(run.data, "send the forms"), "no file in the app's data folder holds the English").toEqual([]);

  // The person's clipboard comes back: read once the app's restore (PASTE_SETTLE_MS after the paste, tried again for
  // three seconds) is due, and each reading kept, with how long it took, so a slow or failing reading is told from a
  // clipboard not put back.
  await sleep(Math.max(0, PASTE_SETTLE_MS + 1000 - (Date.now() - typedAt)));
  const readings: { text: string; tookMs: number }[] = [];
  const clipboardNow = async () => {
    const at = Date.now();
    const text = await clipboardText().catch((e: unknown) => `(not read: ${String(e)})`);
    readings.push({ text, tookMs: Date.now() - at });
    return text;
  };
  try {
    await expect.soft.poll(clipboardNow, { timeout: 15_000, message: "the person's clipboard comes back" }).toBe(KNOWN);
  } finally {
    keep("typing", { formats, formatsAtMs, readings, sinceTypedMs: Date.now() - typedAt, ...(await whatHappened(run, [pad])) });
  }
  expect.soft((await front()).pid, "Notepad keeps the keyboard after the paste").toBe(pad.pid);

  // Undo on the note, still up under the pointer: one undo in Notepad takes the English out. The note says so first
  // (it closes a second and a half after), then Notepad is read.
  expect(await hook(run.app, "noteVisible"), "the note is still up under the pointer").toBe(true);
  await note.getByRole("button", { name: strings.note.undo }).click();
  await expect(note.getByRole("heading", { name: strings.note.undone })).toBeVisible();
  await expect.poll(() => textNow(pad), { timeout: 10_000 }).toBe("");
});

test("@windows-real @windows-typing Check on the note, then Type it with the English edited: the check panel takes the keyboard, Notepad gets it back, and the edited English replaces the first, once", async () => {
  test.skip(!probe.ok, NO_DESKTOP);
  test.setTimeout(120_000);
  const pad = await notepad();
  run = await launch({ real: true });
  await setClipboard(KNOWN);
  expect((await focus(pad)).how).not.toBe("refused");
  await openPanel(run);
  await sleep(1000);
  await tap("RControl");
  await englishArrives(run, pad, "check-arrives", true);
  await expect.poll(() => hook(run!.app, "noteVisible")).toBe(true);

  const note = await pageOf(run.app, "note");
  await note.getByRole("button", { name: strings.note.check }).click();
  await expect.poll(() => stageOf(run!.page)).toBe("check");
  // The check panel has the keyboard: the window in front is the app's own, owned by its main process. That process's
  // id is the one it gives itself: Playwright's own process may be a launcher before it (run 50145161348).
  const mainPid = await run.app.evaluate(() => process.pid);
  const panelHandle = (await panelWindow(run.app)).handle;
  let inFront = await front();
  for (const until = Date.now() + 5_000; inFront.hwnd !== panelHandle && Date.now() < until; ) {
    await sleep(250);
    inFront = await front();
  }
  const steps = (await hook(run.app, "typingSteps")).filter((s) => s.step === "check panel keyboard");
  keep("check-panel-front", { inFront, mainPid, notepadPid: pad.pid, panelHandle, steps });
  const who = `${inFront.name} (process ${inFront.pid}${inFront.pid === pad.pid ? ", Notepad's" : ""}), "${inFront.title}"; the panel's keyboard step: ${JSON.stringify(steps.map((s) => s.detail))}`;
  expect(inFront.pid, `the check panel, the app's own window, takes the keyboard (in front: ${who})`).toBe(mainPid);
  expect(inFront.hwnd, `the window in front is the panel's (in front: ${who})`).toBe(panelHandle);
  // A real Tab, through the system, reaches the panel: the keyboard moves on to another of its controls. The control
  // is compared as itself: the start of its HTML is the same for every button of the panel (run 50152521119).
  await listenForKeys(run.page);
  await run.page.evaluate(() => void ((window as unknown as { signtypeBeforeTab?: Element | null }).signtypeBeforeTab = document.activeElement));
  const beforeTab = await keyboardNow(run);
  await tap("Tab");
  const moved = () => run!.page.evaluate(() => document.activeElement !== (window as unknown as { signtypeBeforeTab?: Element | null }).signtypeBeforeTab);
  const tabMoved = await expect.poll(moved, { timeout: 5_000 }).toBe(true).then(
    () => true,
    () => false,
  );
  const afterTab = await keyboardNow(run);
  keep("check-panel-keys", { beforeTab, afterTab });
  expect(tabMoved, `a real Tab moves the keyboard within the check panel (from ${beforeTab.active} to ${afterTab.active}; the keys the page received: ${JSON.stringify(afterTab.keys)})`).toBe(true);
  await sleep(600);
  await picture("3-check-panel", run.page);

  // Edited first, so that Notepad left as it was cannot pass for a replacement.
  await run.page.getByRole("button", { name: strings.check.edit }).click();
  await run.page.getByRole("textbox", { name: strings.check.editLabel }).fill(EDITED);
  await run.page.getByRole("button", { name: strings.check.editDone }).click();
  // Type it by a real Enter, the key the panel shows on it: the test puts the keyboard on Type it (after Done it is on
  // Edit), and the key itself comes through the system.
  await run.page.getByRole("button", { name: new RegExp(strings.destinations.type.full) }).focus();
  const beforeEnter = await keyboardNow(run);
  // Runs 32a3450 and 127de01, the first of three repeats: the panel, made unfocusable as the page turned to sending,
  // handed the front to the next visible window under it (Chromium's Deactivate), an Explorer window, not Notepad, and
  // Type it left the edited English on the clipboard. The panel now keeps the keyboard until the typing asks for
  // Notepad; the windows under it are kept, to show which one the old way would have handed the front to, and why
  // only the first repeat.
  const under = await below({ hwnd: panelHandle }).catch((e: unknown) => `(not read: ${String(e)})`);
  // The panel read from the Enter on (run 50193773472: the typing stopped with no step recorded, and the record, read
  // later, could not show what the panel said).
  const panel = watchPanel(run);
  await tap("Enter");
  // Notepad's text, reading by reading, then what happened, whatever it was, written down before anything is asserted.
  const notepadText = await watchText(pad, PASTE_SETTLE_MS + 2000);
  await sleep(1000);
  const seen = await whatHappened(run, [pad]);
  const afterEnter = await keyboardNow(run).catch((e: unknown) => `(not read: ${String(e)})`);
  const panelSaw = await panel.stop();
  keep("check-type-it", { beforeEnter, under, afterEnter, notepadText, panelSaw, ...seen });
  // Run 50372451260: a second after the panel let go of the keyboard, Notepad was still not in front and nothing had
  // asked for it. The app now asks once more then, when no other app is in front. Noted when it happens.
  const typedSteps = Array.isArray(seen.steps) ? seen.steps : [];
  if (typedSteps.some((x) => x.step === "asked again for the target")) test.info().annotations.push({ type: "path", description: "asked again: Notepad was not in front a second after the panel let go" });
  // Run 50411820135: the hook reported the app's own paste 4.2 s late, and its Control was counted as the person's. The
  // app now tells its own keys by the system's stamp on each, and sends an Undo only once the hook has reported the
  // app's own last keystroke. Each is checked here, and never passes on no record (review of 327760e, Important 2):
  // - The stamps and the tick read agreed: the app did not put its stamps off ("own keys by arrival", third re-review). On
  //   clocks that disagree it tells its own keys by when they arrive, as before the stamps: safe, but not what this run
  //   is here to show, so it reads as "stamps off, arrival rule" and not as a pass. One switch-off is only noted: "stamp
  //   before its send" from Type it's Undo on. A hook slower than the ~100 ms from the test's Enter to the Undo reports
  //   that Enter after the Undo's tick read, which puts the stamps off for that run though the clocks agree (fourth
  //   re-review). Its record tells which: a real key reported late has a large lagMs and a small negative sinceMs.
  // - Type it asked whether the hook had reported the first paste, and it had. Its first own event's stamp was 0..500 ms
  //   after the tick read at the send (the system stamps a key as it is sent, after the read): the stamp and os.uptime()
  //   share a clock.
  // - At least one key since the paste was recorded (the test's own Tab and Enter, in the check panel), each with lagMs.
  // - Those keys, sent by the test, were reported within 2 s. On a machine not stalled a hook reports in milliseconds;
  //   2 s leaves room for a busy runner and still shows a clock off by seconds. A stalled hook can break this one, so it
  //   is soft, and the largest lag is noted either way.
  const undoAt = typedSteps.findIndex((x) => x.step === "undo");
  const offs = typedSteps.flatMap((x, i) => (x.step === "own keys by arrival" ? [{ ...x, fromUndo: undoAt >= 0 && i > undoAt }] : []));
  const noted = offs.filter((x) => x.fromUndo && x.detail?.why === "stamp before its send");
  const failing = offs.filter((x) => !noted.includes(x));
  if (noted.length) test.info().annotations.push({ type: "path", description: `stamps off for Type it's run, a key reported after the Undo's tick read: ${JSON.stringify(noted.map((x) => x.detail))}` });
  if (failing.length) test.info().annotations.push({ type: "path", description: `stamps off, arrival rule: ${JSON.stringify(failing.map((x) => x.detail))}` });
  expect.soft(failing.map((x) => x.detail), "stamps off, arrival rule: the hook's stamps and the tick read did not agree").toEqual([]);
  const listened = typedSteps.filter((x) => x.step === "listener since the paste");
  expect.soft(listened.length, `Type it asked whether the hook had reported the app's own last keystroke (steps: ${JSON.stringify(typedSteps.map((x) => x.step))})`).toBeGreaterThan(0);
  for (const l of listened) {
    expect.soft(l.detail?.ok, `the hook had reported the app's own last keystroke (${JSON.stringify(l.detail)})`).toBe(true);
    const fromSend = l.detail?.stampFromSendMs;
    expect.soft(typeof fromSend === "number" && fromSend >= 0 && fromSend <= 500, `its stamp is on the tick's clock: 0..500 ms after the send's tick read (${JSON.stringify(l.detail)})`).toBe(true);
  }
  const sinceKeys = typedSteps.filter((x) => x.step === "key since the paste");
  expect.soft(sinceKeys.length, "at least one key since the paste was recorded (the test's own Tab and Enter)").toBeGreaterThan(0);
  for (const k of sinceKeys) expect.soft(typeof k.detail?.lagMs, `a key since the paste carries how late the hook reported it (${JSON.stringify(k.detail)})`).toBe("number");
  const quick = sinceKeys.filter((x) => x.detail?.kind === "Other" && x.detail?.ours === true).map((x) => x.detail?.lagMs);
  const lags = quick.filter((l): l is number => typeof l === "number");
  if (lags.length) test.info().annotations.push({ type: "lag", description: `the test's own keys reported ${Math.min(...lags)}..${Math.max(...lags)} ms after their stamp` });
  for (const lag of lags) expect.soft(lag >= 0 && lag <= 2_000, `a key the test sent was reported within 2 s of its stamp, and not before it (${lag} ms)`).toBe(true);
  const lateOwn = typedSteps.filter((x) => x.step === "own key, reported late");
  if (lateOwn.length) test.info().annotations.push({ type: "path", description: `own keys reported late: ${JSON.stringify(lateOwn.map((x) => x.detail))}` });
  // The check panel kept the front until Type it asked Windows for Notepad, and Notepad came: the front is never left to
  // whichever window was under the panel.
  const askedFirst = typedSteps.find((x) => x.step === "asked for the target");
  expect.soft(askedFirst?.detail?.outcome, `Type it asked Windows for Notepad while the check panel still had the front, and was answered (steps: ${JSON.stringify(typedSteps.map((x) => [x.step, x.detail]))})`).toBe("answered");
  const keys = typeof afterEnter === "string" ? [] : ((afterEnter.keys ?? []) as { type: string; key: string; trusted: boolean }[]);
  expect(keys.some((k) => k.type === "keydown" && k.key === "Enter" && k.trusted), `a real Enter reaches the check panel's page (the keys it received: ${JSON.stringify(keys)})`).toBe(true);
  expect(seen.texts[0], "the first text undone and the edited English pasted in its place, once").toBe(EDITED);
  expect(seen.front.pid, `Notepad has the keyboard again (in front: ${seen.front.name}, "${seen.front.title}")`).toBe(pad.pid);
  expect(seen.clipboard, "the clipboard is the person's again").toBe(KNOWN);
});

// An app slow to take the paste. Run 50158822923: Notepad once held the text copied before the take, not the English
// (the app put the clipboard back half a second after the paste). Run 50165231241: a Notepad suspended from just before
// Type it until 1.5 s after the paste ended empty: the Undo took the first text out and the English never landed. Each
// case here writes down what happened, to tell a real fault from one of the stand-in: Notepad held still (its process
// suspended), and the test's own app busy in one of its messages, which logs every key, paste and undo it gets. Both
// are slowed from the moment the app writes the English (right before its keys) until 1.5 s after the paste's keys.
// Run once each (@windows-slow), not three times: each takes about half a minute.
type SlowKind = "held Notepad" | "busy app";

/** The target, slowed at the next paste: start() before the keys, then finish() for what it saw. */
async function slowTarget(kind: SlowKind, name: string) {
  const tag = `${name}-${test.info().repeatEachIndex + 1}`;
  if (kind === "held Notepad") {
    const target = await notepad();
    const armed = join(OUT, `${tag}.armed`);
    return {
      target,
      start: async () => {
        rmSync(armed, { force: true });
        const holding = holdAtPaste(target, armed).catch((e: unknown) => `(not held: ${String(e)})`);
        await expect.poll(() => existsSync(armed), { timeout: 20_000, message: "watching to hold Notepad" }).toBe(true);
        return async () => ({ held: await holding });
      },
    };
  }
  const log = join(OUT, `${tag}-busy-app.log`);
  rmSync(log, { force: true });
  for (const f of [`${log}.arm`, `${log}.armed`]) rmSync(f, { force: true });
  const target = await openBusy(log);
  opened.push(target);
  expect((await focus(target)).how).not.toBe("refused");
  return {
    target,
    start: async () => {
      writeFileSync(`${log}.arm`, "");
      await expect.poll(() => existsSync(`${log}.armed`), { timeout: 10_000, message: "the busy app is armed" }).toBe(true);
      const notes = () => (existsSync(log) ? readFileSync(log, "utf8").split(/\r?\n/).filter(Boolean) : []);
      return async () => {
        // Until it is free again, and a moment more for what it does then.
        await expect.poll(() => notes().some((n) => n.includes("busy no more")), { timeout: 30_000 }).toBe(true).catch(() => {});
        await sleep(1500);
        return { busyApp: notes() };
      };
    },
  };
}

for (const kind of ["held Notepad", "busy app"] as const) {
  const name = kind === "held Notepad" ? "slow-notepad" : "slow-busy";

  test(`@windows-real @windows-slow a take typed into an app slow to take the paste (${kind}): the English lands, never the person's clipboard`, async () => {
    test.skip(!probe.ok, NO_DESKTOP);
    test.setTimeout(120_000);
    const slow = await slowTarget(kind, `${name}-take`);
    run = await launch({ real: true });
    await setClipboard(KNOWN);
    expect((await focus(slow.target)).how).not.toBe("refused");
    await openPanel(run);
    await sleep(1000);
    const finish = await slow.start();
    await tap("RControl");
    // Nothing is asked of the target while it is slow: what it got is in what it saw, then its text is read.
    const saw = await finish();
    const readings = await watchText(slow.target, 2_000);
    const clipboardBack = await expect.poll(clipboardText, { timeout: 10_000 }).toBe(KNOWN).then(() => true, () => false);
    const seen = await whatHappened(run, [slow.target]);
    keep(`${name}-take`, { kind, saw, readings, clipboardBack, ...seen });
    expect(seen.texts[0], `the English in the slow app, not the person's clipboard (${kind})`).toBe(ENGLISH);
    expect(clipboardBack, "the person's clipboard comes back after the wait").toBe(true);
  });

  test(`@windows-real @windows-slow Check, then Type it into an app slow to take the Undo and the paste (${kind}): the edited English replaces the first`, async () => {
    test.skip(!probe.ok, NO_DESKTOP);
    test.setTimeout(120_000);
    const slow = await slowTarget(kind, `${name}-type-it`);
    run = await launch({ real: true });
    await setClipboard(KNOWN);
    expect((await focus(slow.target)).how).not.toBe("refused");
    await openPanel(run);
    await sleep(1000);
    await tap("RControl");
    await englishArrives(run, slow.target, `${name}-type-it-arrives`, true);
    await expect.poll(() => hook(run!.app, "noteVisible")).toBe(true);
    const note = await pageOf(run.app, "note");
    await note.getByRole("button", { name: strings.note.check }).click();
    await expect.poll(() => stageOf(run!.page)).toBe("check");
    await run.page.getByRole("button", { name: strings.check.edit }).click();
    await run.page.getByRole("textbox", { name: strings.check.editLabel }).fill(EDITED);
    await run.page.getByRole("button", { name: strings.check.editDone }).click();
    // The first take's restore is over, so the person's clipboard is what a late paste would find.
    await expect.poll(clipboardText, { timeout: 15_000 }).toBe(KNOWN);
    const finish = await slow.start();
    const panel = watchPanel(run);
    await run.page.getByRole("button", { name: new RegExp(strings.destinations.type.full) }).click();
    // Nothing is asked of the target while it is slow: what it got is in what it saw, then its text is read.
    const saw = await finish();
    const readings = await watchText(slow.target, 2_000);
    const clipboardNow = await clipboardText().catch((e: unknown) => `(not read: ${String(e)})`);
    // Until the done panel's words, if any, have had their time (six seconds) and gone.
    await expect.poll(() => panel.seen.at(-1)?.stage ?? null, { timeout: 15_000 }).toBe("idle").catch(() => {});
    const replaced = (await textOf(slow.target).catch(() => "")) === EDITED;
    const clipboardBack = replaced ? await expect.poll(clipboardText, { timeout: 10_000 }).toBe(KNOWN).then(() => true, () => false) : null;
    const panelSaw = await panel.stop();
    const seen = await whatHappened(run, [slow.target]);
    keep(`${name}-type-it`, { kind, saw, readings, clipboardNow, clipboardBack, panelSaw, ...seen });
    // Run 50181654553: keys sent to a window brought to the front while its app was not answering were not handled as
    // typed. Since then a target that does not answer when asked for gets no key: the first text untouched, the edited
    // English on the clipboard, and the panel saying so for long enough to read. The ask is made only when the check
    // panel still has the front as the typing begins. Before 2026-12-23 the panel gave up the keyboard as the page
    // turned to sending, and Chromium handed the front to the window under it, the target or not (run 50354514620, held
    // Notepad: no ask, the target in front at once); it now keeps it until the typing asks. The outcome is still read
    // from the app's own record, not from whether it asked. Never an empty or doubled text, never the person's old
    // clipboard in the field.
    const steps = Array.isArray(seen.steps) ? seen.steps : [];
    // The last ask: the first, as Type it begins, or the one more made when the wait for the front ends with nobody
    // else in front (run 50372451260).
    const asked = steps.filter((x) => x.step === "asked for the target" || x.step === "asked again for the target").at(-1);
    const notAnswering = steps.some((x) => x.step === "not typed" && x.detail?.reason === "not_answering");
    if (asked === undefined) test.info().annotations.push({ type: "path", description: `no ask: the target had the front when Type it began (${kind})` });
    // The busy app is busy from the English's writing, before any ask: an ask made is never answered.
    if (kind === "busy app" && asked !== undefined) expect(asked.detail?.ok, "the busy app, busy before the ask, does not answer").toBe(false);
    expect(notAnswering, "the app records a target that did not answer exactly when its ask was not answered").toBe(asked?.detail?.ok === false);
    if (notAnswering) {
      expect(seen.texts[0], `the first text untouched: no key goes to a target that does not answer (${kind})`).toBe(ENGLISH);
      // The busy app's own watch of the system's keys: none after it was armed (no Undo, no paste).
      if (kind === "busy app") {
        const log = (saw as { busyApp?: string[] }).busyApp ?? [];
        const armedAt = log.findIndex((l) => / armed/.test(l));
        expect(armedAt, "the busy app's log says when it was armed").toBeGreaterThanOrEqual(0);
        expect(log.slice(armedAt + 1).filter((l) => / key down /.test(l)), "no key reaches the busy app once it is armed").toEqual([]);
      }
      expect(clipboardNow, "the edited English is on the clipboard").toBe(EDITED);
      expect(panel.shownMs(strings.done.firstKept), "the panel says the first English is still there, long enough to read").toBeGreaterThan(4_500);
    } else {
      expect(seen.texts[0], `a target in front, or one that answered, gets the edited English in place of the first, once (${kind})`).toBe(EDITED);
      expect(clipboardBack, "the person's clipboard comes back after the wait").toBe(true);
    }
  });
}

// Run 50176176318: Windows keeps two of the app's marks. A copy the person makes of the same words inside the three
// seconds carries none, so it is theirs and stays; until this case, that was tried only on a Mac with stand-ins.
test("@windows-real @windows-slow the same words copied in Notepad inside the three seconds: the copy stays, the clipboard of before does not come back over it", async () => {
  test.skip(!probe.ok, NO_DESKTOP);
  test.setTimeout(120_000);
  const pad = await notepad();
  run = await launch({ real: true });
  await setClipboard(KNOWN);
  expect((await focus(pad)).how).not.toBe("refused");
  await openPanel(run);
  await sleep(1000);
  await tap("RControl");
  await englishArrives(run, pad, "same-words-arrives", false);
  const typedAt = Date.now();
  // The person's own copy of the very words: all of Notepad's text, Ctrl+A then Ctrl+C.
  await chord("LControl", "A");
  await chord("LControl", "C");
  const copiedAtMs = Date.now() - typedAt;
  const formats = await clipboardFormats().catch((e: unknown) => [`(not listed: ${String(e)})`]);
  // Past the app's restore (three seconds after the paste, tried again for three more), each reading kept.
  const readings: { ms: number; text: string }[] = [];
  while (Date.now() - typedAt < PASTE_SETTLE_MS + 4_000) {
    readings.push({ ms: Date.now() - typedAt, text: await clipboardText().catch((e: unknown) => `(not read: ${String(e)})`) });
    await sleep(300);
  }
  const seen = await whatHappened(run, [pad]);
  keep("same-words", { copiedAtMs, formats, readings, ...seen });
  expect(copiedAtMs, "copied inside the three seconds").toBeLessThan(PASTE_SETTLE_MS);
  expect(readings.map((x) => x.text).filter((t) => t !== ENGLISH), "the person's copy stays: the clipboard of before never comes back over it").toEqual([]);
});

test("@windows-real @windows-typing another app brought to the front before the English is ready: nothing is typed anywhere, and the English is on the clipboard", async () => {
  test.skip(!probe.ok, NO_DESKTOP);
  test.setTimeout(120_000);
  const pad = await notepad();
  run = await launch({ real: true });
  await setClipboard(KNOWN);
  expect((await focus(pad)).how).not.toBe("refused");
  await openPanel(run);
  await sleep(800);

  const other = await openOther();
  opened.push(other);
  expect((await focus(other)).how).not.toBe("refused");
  expect((await front()).pid).toBe(other.pid);
  await tap("RControl");

  // Both documents and the clipboard are read whatever the panel shows: where the English went matters most.
  const heading = run.page.getByRole("heading", { name: strings.done.clipboard });
  const panelSaid = await heading.waitFor({ timeout: 20_000 }).then(
    () => true,
    () => false,
  );
  if (panelSaid) {
    await sleep(600);
    await picture("4-done-on-clipboard", run.page);
  }
  const seen = await whatHappened(run, [pad, other]);
  keep("another-app", { panelSaid, ...seen });
  expect(seen.texts, "nothing typed into Notepad or the other app").toEqual(["", ""]);
  expect(seen.clipboard, "the English is on the clipboard").toBe(ENGLISH);
  expect(seen.front.pid, "the other app keeps the front").toBe(other.pid);
  expect(panelSaid, "the panel says the English is on the clipboard").toBe(true);
});

test("@windows-real Right Control with C, with V, or held: the panel stays down; tapped alone it opens, and a real Escape cancels", async () => {
  test.skip(!probe.ok, NO_DESKTOP);
  test.setTimeout(120_000);
  const pad = await notepad();
  run = await launch({ real: true });
  expect((await focus(pad)).how).not.toBe("refused");

  await chord("RControl", "C");
  await chord("RControl", "V");
  await hold("RControl", 1500);
  await sleep(1000);
  expect(await stageOf(run.page)).toBe("idle");
  expect((await panelWindow(run.app)).visible).toBe(false);

  // The same key alone does open it: the keys above reached the app and were told apart.
  await tap("RControl");
  await expect.poll(() => stageOf(run!.page), { timeout: 10_000 }).toMatch(/^(camera|signing)$/);
  await tap("Escape");
  await expect.poll(() => stageOf(run!.page), { timeout: 10_000 }).toBe("idle");
  await expect.poll(async () => (await panelWindow(run!.app)).visible).toBe(false);
  expect.soft((await front()).pid, "Notepad kept the keyboard throughout").toBe(pad.pid);
});

// The heal (src/main/listenerKeeper.ts). Windows takes away a low-level hook too slow to answer and says nothing; here
// the real hook is stopped under the app (uiohook-napi's own stop, e2eHooks.ts stopListener), which the app still counts
// as running, as it would one Windows took away. Each test keeps its record (heal-*.json): every step of the app's with
// its time in ms since the app started, and the test's own marks on the same clock (the stage changes, as the panel
// reported them). Times are generous: a slow runner makes these late, not red. What decides each test is only that the
// app noticed, restarted the hook by itself, and that a real tap of Right Control then opened the panel.

/** The app's steps about the key listener, and the panel's stages, for the record. */
async function healRecord(r: Launched, marks: Record<string, number>) {
  const steps = await hook(r.app, "typingSteps").catch(() => []);
  const ours = Array.isArray(steps) ? steps.filter((x) => /^listener |^undo asked|^undo not sent|^paste$|^restore|^not typed/.test(x.step)) : steps;
  // What the panel says at the end (its heading), so a take that ended in an error says which.
  const panelSays = await r.page.getByRole("heading").allTextContents().catch(() => []);
  return { marks, steps: ours, listener: await hook(r.app, "listener").catch((e: unknown) => String(e)), events: await hook(r.app, "events").catch(() => []), panelSays };
}
/** The app's own clock (ms since it started), as its steps are stamped. */
const appMs = async (r: Launched) => {
  const steps = await hook(r.app, "typingSteps");
  return steps.length ? steps[steps.length - 1]!.ms : null;
};

test("@windows-real @windows-heal the hook stopped under the app: its own paste shows it, it restarts the hook by itself, and a real Right Control opens the panel again", async () => {
  test.skip(!probe.ok, NO_DESKTOP);
  test.setTimeout(120_000);
  const pad = await notepad();
  run = await launch({ real: true });
  const r = run;
  const marks: Record<string, number> = {};
  const started = Date.now();
  const mark = (name: string) => void (marks[name] = Date.now() - started);
  try {
    expect((await focus(pad)).how).not.toBe("refused");
    await openPanel(r);
    mark("panel open by a real tap");
    await hook(r.app, "stopListener");
    mark("hook stopped");
    // A take with video in it, as the typing checks sign for a second: on the first Windows run (50554102904) Done came
    // 183 ms after the panel opened, the recorder had nothing yet, and the panel said "Nothing recorded" (not the hook).
    await sleep(1000);
    // Its own Done ends the take: no key needed.
    await r.page.getByRole("button", { name: strings.camera.done }).click();
    mark("Done");
    await expect.poll(() => textOf(pad), { timeout: 30_000, message: "the English arrives in Notepad, with the hook stopped" }).toContain(ENGLISH);
    mark("English in Notepad");
    // The paste's own keys went through the system and the stopped hook reported none of them.
    await expect
      .poll(async () => (await hook(r.app, "typingSteps")).map((x) => x.step), { timeout: 45_000, message: "the app noticed and restarted the hook" })
      .toEqual(expect.arrayContaining(["listener gave nothing", "listener restarted"]));
    mark("restarted");
    const steps = await hook(r.app, "typingSteps");
    const gave = steps.find((x) => x.step === "listener gave nothing");
    const restarted = steps.find((x) => x.step === "listener restarted");
    expect.soft(gave?.detail, "noticed from the app's own paste").toMatchObject({ for: "own" });
    expect(restarted?.detail, "restarted, and the hook started again").toMatchObject({ why: "gave nothing", ok: true });
    expect.soft(await hook(r.app, "listener").then((l) => l.seeing), "no notice: it healed quietly").toEqual({ kind: "ok" });
    await expect.poll(() => stageOf(r.page), { timeout: 15_000 }).toBe("idle");
    // The sign key works again: a real tap opens the panel; a real Escape puts it away.
    expect((await focus(pad)).how).not.toBe("refused");
    await openPanel(r);
    mark("panel open by a real tap, after the restart");
    await picture("heal-1-panel-again", r.page);
    await tap("Escape");
    await expect.poll(() => stageOf(r.page), { timeout: 15_000 }).toBe("idle");
  } finally {
    marks.appMsAtEnd = (await appMs(r).catch(() => null)) ?? -1;
    keep("heal-noticed", await healRecord(r, marks));
  }
});

test("@windows-real @windows-heal upkeep: a hook gone with nothing to show it, and nothing in flight, is restarted by itself; a real Right Control then opens the panel", async () => {
  test.skip(!probe.ok, NO_DESKTOP);
  test.setTimeout(120_000);
  const pad = await notepad();
  // Upkeep every 8 s for this run, not every minute (SIGNTYPE_E2E_UPKEEP_MS).
  run = await launch({ real: true, upkeepMs: 8_000 });
  const r = run;
  const marks: Record<string, number> = {};
  const started = Date.now();
  const mark = (name: string) => void (marks[name] = Date.now() - started);
  try {
    // Started and given at least one real key first, so the stop below is of a hook that was working.
    expect((await focus(pad)).how).not.toBe("refused");
    await openPanel(r);
    await tap("Escape");
    await expect.poll(() => stageOf(r.page), { timeout: 15_000 }).toBe("idle");
    const before = (await hook(r.app, "typingSteps")).filter((x) => x.step === "listener restarted").length;
    await hook(r.app, "stopListener");
    mark("hook stopped");
    await expect
      .poll(async () => (await hook(r.app, "typingSteps")).filter((x) => x.step === "listener restarted").slice(before).filter((x) => x.detail?.why === "upkeep").length, {
        timeout: 60_000,
        message: "upkeep restarted the hook",
      })
      .toBeGreaterThan(0);
    mark("restarted by upkeep");
    const restarts = (await hook(r.app, "typingSteps")).filter((x) => x.step === "listener restarted").slice(before);
    expect(restarts[0]?.detail, "the hook started again").toMatchObject({ why: "upkeep", ok: true });
    expect((await focus(pad)).how).not.toBe("refused");
    await openPanel(r);
    mark("panel open by a real tap, after the restart");
    await tap("Escape");
    await expect.poll(() => stageOf(r.page), { timeout: 15_000 }).toBe("idle");
  } finally {
    marks.appMsAtEnd = (await appMs(r).catch(() => null)) ?? -1;
    keep("heal-upkeep", await healRecord(r, marks));
  }
});

test("@windows-real the invitation's token and own keys are kept by DPAPI: secrets.json holds none of them as text", async () => {
  server = await fakeServer({ practice: false });
  run = await launch({ real: true, hosted: server.url });
  expect(await run.page.evaluate(() => window.stt.claim("ABCD-EFGH", false))).toEqual({ ok: true });
  await hook(run.app, "openSettings", "ownKeys");
  const settings: Page = await pageOf(run.app, "settings");
  await settings.waitForSelector("main[data-section]");
  await settings.evaluate(
    async ([ss, model]) => {
      await window.stt.settingsPage.saveKey("signSpeakKey", ss);
      await window.stt.settingsPage.saveKey("modelKey", model);
    },
    [SS_KEY, MODEL_KEY] as const,
  );

  const raw = readFileSync(join(run.data, "secrets.json"), "utf8");
  const stored = JSON.parse(raw) as Record<string, string>;
  expect(Object.keys(stored).sort()).toEqual(["invitationToken", "modelKey", "signSpeakKey"]);
  const kinds: string[] = [];
  for (const [name, sealed] of Object.entries(stored)) {
    const bytes = Buffer.from(sealed, "base64");
    for (const secret of [TOKEN, SS_KEY, MODEL_KEY]) {
      expect(raw).not.toContain(secret);
      for (const encoding of ["utf8", "utf16le"] as const) expect(bytes.includes(Buffer.from(secret, encoding))).toBe(false);
    }
    // Not the e2e run's stand-in: Chromium's key held by DPAPI ("v10"), or DPAPI itself.
    expect(bytes.subarray(0, 4).toString("latin1")).not.toBe("E2E1");
    const kind = bytes.subarray(0, 3).toString("latin1") === "v10" ? "v10" : bytes.subarray(0, 4).equals(Buffer.from([1, 0, 0, 0])) ? "dpapi" : "other";
    kinds.push(`${name}: ${kind}`);
    expect(kind).not.toBe("other");
  }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "dpapi.txt"), `${kinds.join("\n")}\n`);
});

test("@windows-real picture: the code box at the panel's first showing (a solid panel: no white corners around the round ones)", async () => {
  test.skip(!probe.ok, NO_DESKTOP);
  test.setTimeout(60_000);
  server = await fakeServer({ practice: false });
  run = await launch({ real: true, hosted: server.url });
  await sleep(1000);
  await tap("RControl");
  await expect(run.page.locator("[data-invitation='ask']")).toBeVisible({ timeout: 15_000 });
  await sleep(1000);
  await picture("7-code-box-first-showing", run.page);
});

test("@windows-real pictures: the first run (with its way to another key) and settings at the sign key, on real Windows", async () => {
  test.setTimeout(90_000);
  run = await launch({ real: true, settings: { firstRunDone: false } });
  const first = await pageOf(run.app, "first-run");
  await expect(first.getByRole("heading", { name: strings.firstRun.title })).toBeVisible();
  await expect(first.getByText(strings.firstRun.how.noKey(strings.keys.RightControl))).toBeVisible();
  await sleep(1000);
  await picture("5-first-run", first);
  await first.getByRole("button", { name: strings.firstRun.how.chooseKey }).click();
  const settings = await pageOf(run.app, "settings");
  await expect(settings.locator("main[data-section='general']")).toBeVisible();
  await sleep(1000);
  await picture("6-settings-general", settings);
});
