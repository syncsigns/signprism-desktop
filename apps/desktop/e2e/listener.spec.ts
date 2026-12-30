// The key listener that stops giving keys, in the built app (src/main/listenerKeeper.ts): the app notices from what it
// has anyway (its own paste, a click in its own window), restarts the listener quietly, and when that does not help
// says so in the tray menu and settings, with what to do, until it works again. The stand-in listener is silenced or
// made to refuse its starts by the test (e2eHooks.ts); nothing here watches this computer's keyboard.
import { expect, test } from "@playwright/test";
import { strings } from "@signtype/core";
import { hook, launch, pageOf, stageOf, tapSignKey } from "./launch";
import type { Launched } from "./launch";

const mac = process.platform === "darwin";
const SIGN_KEY = mac ? strings.keys.RightOption : strings.keys.RightControl;
const STAND_IN = mac ? "Option+Shift+S" : "Alt+Shift+S";

let run: Launched | undefined;
test.afterEach(async () => {
  await run?.close();
  run = undefined;
});

const steps = async (r: Launched) => (await hook(r.app, "typingSteps")).map((s) => s.step);
const labels = async (r: Launched) => (await hook(r.app, "tray")).items.filter((i) => i.type !== "separator").map((i) => i.label);
const seeing = async (r: Launched) => (await hook(r.app, "listener")).seeing;

/** One take begun by the sign key (or Sign in the menu), ended by the panel's own Done. */
async function signOnce(r: Launched, how: "key" | "menu") {
  if (how === "key") await tapSignKey(r.app);
  else {
    const sign = [strings.menu.signWith(STAND_IN), strings.menu.signWith(SIGN_KEY), strings.menu.sign];
    await hook(r.app, "trayClick", (await labels(r)).find((l) => l !== undefined && sign.includes(l))!);
  }
  const done = r.page.getByRole("button", { name: strings.camera.done });
  await expect(done).toBeEnabled();
  await r.page.waitForTimeout(600);
  await done.click();
}

test("the listener gives nothing after a paste: Undo is taken off the note with why; Windows restarts it quietly and the sign key works again; a Mac never stops a running listener, and says to quit and open again, with the stand-in key working", async () => {
  run = await launch();
  const { app } = run;
  await tapSignKey(app);
  await expect(run.page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  await run.page.waitForTimeout(600);
  // As Windows takes away a hook too slow to answer: still counted as running, giving nothing.
  await hook(app, "stopListener");
  const startsBefore = (await hook(app, "listener")).starts!;
  await run.page.getByRole("button", { name: strings.camera.done }).click();
  await expect.poll(() => hook(app, "noteVisible"), { timeout: 15_000 }).toBe(true);
  const note = await pageOf(app, "note");
  // The pointer on it keeps it up, as a person who wants Undo would.
  await note.locator("section").first().hover();
  // The paste's own keystroke was never reported: within a few seconds the note offers no Undo, and says why.
  await expect(note.locator("[data-keys-unseen='why']")).toHaveText(strings.note.keysUnseen.why, { timeout: 10_000 });
  await expect(note.locator("[data-keys-unseen='how']")).toHaveText(strings.note.keysUnseen.how(mac ? "Command+Z" : "Control+Z"));
  await expect(note.getByRole("button", { name: strings.note.undo })).toHaveCount(0);
  expect((await labels(run)).includes(strings.menu.undoLast)).toBe(true);
  expect((await hook(app, "tray")).items.find((i) => i.label === strings.menu.undoLast)?.enabled).toBe(false);
  await expect.poll(() => steps(run!)).toContain("listener gave nothing");
  await expect.poll(() => stageOf(run!.page)).toBe("idle");
  if (mac) {
    // Never stopped: no restart; the notice says to quit and open again, and the stand-in key opens the panel.
    expect(await steps(run)).not.toContain("listener restarted");
    expect((await hook(app, "listener")).starts).toBe(startsBefore);
    expect(await seeing(run)).toEqual({ kind: "down", why: "silent", quit: true });
    const items = (await hook(app, "tray")).items;
    expect(items.slice(0, 3).map((i) => i.label)).toEqual([strings.seeing.title, strings.seeing.stuck, strings.seeing.menuUntil(STAND_IN)]);
    expect(items.some((i) => i.label === strings.seeing.openAccessibility)).toBe(false);
    await hook(app, "shortcut", STAND_IN.replace("Option", "Alt"));
    await expect(run.page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
    return;
  }
  // Windows: healed quietly: restarted once, no notice.
  await expect.poll(() => steps(run!)).toContain("listener restarted");
  expect((await hook(app, "listener")).starts).toBe(startsBefore + 1);
  expect(await seeing(run)).toEqual({ kind: "ok" });
  expect((await labels(run))[0]).toBe(strings.menu.signWith(SIGN_KEY));
  // The sign key works again.
  await tapSignKey(app);
  await expect(run.page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
});

test("the menu's Undo after the listener went quiet since the paste: the menu's own click is never reported, so no Undo goes over the person's typing", async () => {
  run = await launch();
  const { app } = run;
  await signOnce(run, "key");
  // The paste's own keys were reported; then at once the listener goes quiet, as a hook taken away would, and the
  // menu's Undo is chosen. So the paste's own keys come just before the ask, as on the first Windows run (50554102904),
  // where they stood for the click that asked and the Undo went out: they are the app's, never the person's.
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000, intervals: [20] }).toHaveLength(1);
  await hook(app, "stopListener");
  // As outside a test: each Undo asked for is an input the listener must report. (Turned on only now: the test's own
  // click on Done above never reached the stand-in listener, and would count as a click it missed.)
  await hook(app, "watchWindows", true);
  await expect.poll(async () => (await hook(app, "tray")).items.find((i) => i.label === strings.menu.undoLast)?.enabled, { intervals: [20] }).toBe(true);
  await hook(app, "trayClick", strings.menu.undoLast);
  const at = (await hook(app, "typingSteps")).filter((s) => s.step === "paste" || s.step === "undo asked").map((s) => s.ms);
  console.log(`the menu's Undo asked ${at[1]! - at[0]!} ms after the paste`);
  await expect.poll(() => steps(run!), { timeout: 10_000 }).toContain("undo not sent");
  expect(await hook(app, "keystrokes")).toHaveLength(1);
  const record = await hook(app, "typingSteps");
  expect(record.find((s) => s.step === "listener since the paste")?.detail).toMatchObject({ ok: false });
  const note = await pageOf(app, "note");
  await expect(note.getByRole("heading", { name: strings.note.notUndone })).toBeVisible();
  expect(record.find((s) => s.step === "undo asked")?.detail).toMatchObject({ checked: true });
  // An Undo asked for by an input the listener did not report is refused, and is no evidence: nothing is restarted and
  // nothing is shown (it may have been a touch, or VoiceOver, which no listener sees).
  await run.page.waitForTimeout(6_000);
  expect(await steps(run)).not.toContain("listener gave nothing");
  expect(await steps(run)).not.toContain("listener restarted");
  expect(await seeing(run)).toEqual({ kind: "ok" });
});

test("it cannot be made to run: the menu and settings say so with what to do, Sign in the menu and Done still make a take, and the notice goes by itself once it runs", async () => {
  test.setTimeout(90_000);
  // Windows: the listener gives nothing and its restarts are refused. A Mac never restarts a running listener, so there
  // it is one that never started: no permission at first, then every start refused until the test lets one through.
  // (On a Mac more than the keeper start it: the keys are taken again when the first run sees the permission come, and
  // again when the settings window takes the focus (index.ts keysAgain), so how many starts come before settings shows
  // the notice depends on when macOS gives that window the focus. Two refusals were sometimes too few.)
  run = await launch(mac ? { canType: false } : {});
  const { app } = run;
  if (mac) {
    await expect.poll(() => seeing(run!)).toEqual({ kind: "down", why: "permission" });
    await hook(app, "refuseListenerStarts", 1000);
    await hook(app, "setCanType", true);
  } else {
    // Its next two starts fail: the quiet restart and the first retry.
    await hook(app, "refuseListenerStarts", 2);
    await hook(app, "stopListener");
    // A key in the app's own window that the listener did not report.
    await hook(app, "windowInput", "key");
  }
  await expect.poll(() => seeing(run!), { timeout: 10_000 }).toEqual({ kind: "down", why: "start" });
  const items = (await hook(app, "tray")).items;
  expect(items.slice(0, 3).map((i) => [i.label, i.enabled])).toEqual([
    [strings.seeing.title, false],
    [strings.seeing.keepsTrying, false],
    [strings.seeing.menuUntil(STAND_IN), false],
  ]);
  expect(items.some((i) => i.label === strings.seeing.openAccessibility)).toBe(false);
  // Settings says the same, in its own words for where the menu is.
  await hook(app, "openSettings");
  const settings = await pageOf(app, "settings");
  const notice = settings.locator("[data-seeing='start']");
  await expect(notice).toContainText(strings.seeing.title);
  await expect(notice).toContainText(strings.seeing.settingsUntil(STAND_IN, mac ? "menuBar" : "taskbar"));
  // The fallback key stands in, and Sign in the menu with the panel's Done makes a take with no listener at all.
  expect(await hook(app, "registered")).toContain("Alt+Shift+S");
  await signOnce(run, "menu");
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  // A Mac: from now on a start works.
  if (mac) await hook(app, "refuseListenerStarts", 0);
  // It keeps trying: then a start, and the notice is gone by itself, in settings too.
  await expect.poll(() => seeing(run!), { timeout: 20_000, intervals: [500] }).toEqual({ kind: "ok" });
  await expect.poll(async () => (await labels(run!))[0]).toBe(strings.menu.signWith(SIGN_KEY));
  await expect(settings.locator("[data-seeing]")).toHaveCount(0);
  expect(await hook(app, "registered")).not.toContain("Alt+Shift+S");
  const record = await hook(app, "typingSteps");
  // A Mac: the start may also come from the keys taken again when the permission comes (index.ts keysAgain), so only
  // Windows' record is exact. Neither stopped a running listener on a Mac: there was none.
  if (!mac) expect(record.filter((s) => s.step === "listener restarted").map((s) => s.detail?.ok)).toEqual([false, false, true]);
});

test("a click in the app's own window that the listener never reports (watched as outside a test): the Undo is off, and nothing is restarted or shown, since the sign key is a key", async () => {
  run = await launch();
  const { app } = run;
  await hook(app, "openSettings");
  const settings = await pageOf(app, "settings");
  await expect(settings.getByRole("heading", { level: 1, name: strings.settings.sections.general })).toBeVisible();
  await hook(app, "watchWindows", true);
  // The stand-in sees no click a test makes, as a listener whose mouse hook is gone would not.
  await settings.getByRole("heading", { level: 1 }).click();
  await expect.poll(() => steps(run!), { timeout: 10_000 }).toContain("listener gave nothing");
  const gave = (await hook(app, "typingSteps")).find((s) => s.step === "listener gave nothing");
  expect(gave?.detail).toMatchObject({ for: "mouse" });
  expect(await steps(run)).not.toContain("listener restarted");
  expect(await seeing(run)).toEqual({ kind: "ok" });
});

test("a Mac whose tap gives nothing, then a new sign key in settings: the notice and the stand-in shortcut stay (the same tap runs on)", async () => {
  test.skip(!mac, "a Mac's tap is never stopped; Windows heals by itself (listenerKeeper.test.ts holds both)");
  run = await launch();
  const { app } = run;
  await tapSignKey(app);
  await expect(run.page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  await run.page.waitForTimeout(600);
  await hook(app, "stopListener");
  await run.page.getByRole("button", { name: strings.camera.done }).click();
  await expect.poll(() => seeing(run!), { timeout: 15_000 }).toEqual({ kind: "down", why: "silent", quit: true });
  await expect.poll(() => stageOf(run!.page)).toBe("idle");
  // Change, right above the notice: a new tap key.
  await hook(app, "openSettings");
  const settings = await pageOf(app, "settings");
  await expect(settings.locator("[data-seeing='silent']")).toContainText(strings.seeing.stuck);
  await settings.getByRole("button", { name: strings.settings.general.changeLabel }).click();
  await expect(settings.getByText(strings.settings.general.waiting)).toBeVisible();
  await settings.keyboard.press("ControlRight");
  await expect(settings.getByRole("status").filter({ hasText: strings.settings.general.got(strings.keys.RightControl) })).toBeVisible();
  await settings.waitForTimeout(6_000);
  expect(await seeing(run)).toEqual({ kind: "down", why: "silent", quit: true });
  await expect(settings.locator("[data-seeing='silent']")).toContainText(strings.seeing.stuck);
  expect(await hook(app, "registered")).toContain("Alt+Shift+S");
  expect((await hook(app, "tray")).items[1]?.label).toBe(strings.seeing.stuck);
  expect(await steps(run)).not.toContain("listener restarted");
  // The stand-in opens the panel.
  await hook(app, "shortcut", "Alt+Shift+S");
  await expect(run.page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
});

test("upkeep, Windows only: with nothing in flight the listener is restarted now and then, and a hook gone with nothing to show it works again; on a Mac never (a stop there can hang the app)", async () => {
  run = await launch({ upkeepMs: 3_000 });
  const { app } = run;
  await hook(app, "stopListener");
  if (mac) {
    await run.page.waitForTimeout(8_000);
    expect(await steps(run)).not.toContain("listener restarted");
    return;
  }
  // A restart after the stop: an upkeep restart can come before it too (upkeep is every 3 s here, counted from the
  // keeper's start, before the test has the app), and one before the stop leaves the listener stopped. Which way the
  // second Windows run (50558754956) went, where the tap after "listener restarted" opened nothing, is not known: the
  // record below is printed on every run, and is in the message if the panel does not open.
  const STOP = "listener stopped by the test";
  const afterStop = async () => {
    const all = (await hook(app, "typingSteps")).map((s) => s.step);
    expect(all, "the stop is in the record").toContain(STOP);
    return all.slice(all.indexOf(STOP)).includes("listener restarted");
  };
  await expect.poll(afterStop, { timeout: 10_000 }).toBe(true);
  const all = await hook(app, "typingSteps");
  const restarted = all.slice(all.findIndex((s) => s.step === STOP)).find((s) => s.step === "listener restarted");
  expect(restarted?.detail).toMatchObject({ why: "upkeep", ok: true });
  const listenerSteps = (await hook(app, "typingSteps")).filter((s) => s.step.startsWith("listener ")).map((s) => `${s.ms} ${s.step}${s.detail ? ` ${JSON.stringify(s.detail)}` : ""}`);
  const at = `the listener before the tap: ${JSON.stringify(await hook(app, "listener"))}; its steps (app ms): ${listenerSteps.join(" | ")}`;
  console.log(at);
  await tapSignKey(app);
  try {
    await expect(run.page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  } catch (e) {
    throw new Error(`the tap opened no panel; ${at}; the panel's stages and the record after the tap: ${JSON.stringify(await hook(app, "events"))} ${JSON.stringify((await hook(app, "typingSteps")).map((x) => [x.ms, x.step]))}`, { cause: e });
  }
});
