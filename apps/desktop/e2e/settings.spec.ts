// The settings window, in the built app (src/renderer/settings, src/main/settingsWindow.ts, keyChange.ts,
// connection.ts). The keys are made up, kept with the e2e run's stand-in for safeStorage, never the real keychain; our
// server is a fake one on loopback, or an address where nothing answers. Nothing here reaches a real host.
import { chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import { strings } from "@signtype/core";
import { sectionTitle } from "../src/shared/sections";
import { fakeServer, type Seen, TOKEN } from "./fakeServer";
import { hook, launch, pageOf, panelMode, registeredKeys, stageOf, startAgain, tapSignKey, windowOf } from "./launch";
import type { Launched } from "./launch";

const SS_KEY = "s8k_sk_made_up_for_e2e_settings_000";
const MODEL_KEY = "sk-ant-made-up-for-e2e-settings-000";

let run: Launched | undefined;
let server: Awaited<ReturnType<typeof fakeServer>> | undefined;
test.afterEach(async () => {
  if (run) chmodSync(run.data, 0o700);
  await run?.close();
  await server?.close();
  run = undefined;
  server = undefined;
});

async function openSettings(app: ElectronApplication, section?: string): Promise<Page> {
  await hook(app, "openSettings", section);
  const page = await pageOf(app, "settings");
  await page.waitForSelector("main[data-section]");
  return page;
}

const saved = (data: string) => JSON.parse(readFileSync(join(data, "settings.json"), "utf8"));
const section = (page: Page, name: string) => page.getByRole("navigation").getByRole("button", { name });

test("settings is an ordinary window that takes the keyboard; the sections are reached by keyboard; closing it leaves the app running", async () => {
  run = await launch();
  const { app } = run;
  const page = await openSettings(app);
  await expect.poll(() => windowOf(app, "settings")).toMatchObject({ visible: true, focusable: true });
  // The page has the keyboard. (Whether the system brings the app forward is checked by a person: a run started by the
  // test is never let take the front from the app the person is using.)
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
  expect(await page.title()).toBe(strings.settings.windowTitle);
  await expect(page.getByRole("heading", { level: 1, name: strings.settings.sections.general })).toBeVisible();
  await section(page, strings.settings.sections.general).focus();
  for (const name of ["contexts", "names", "invitation", "ownKeys", "privacy"] as const) {
    await page.keyboard.press("ArrowDown");
    await expect(page.locator("main")).toHaveAttribute("data-section", name);
    await expect(section(page, sectionTitle(name))).toBeFocused();
    await expect(section(page, sectionTitle(name))).toHaveAttribute("aria-current", "page");
  }
  // Asked for again at a section: the same window, at that section.
  await hook(app, "openSettings", "names");
  await expect(page.locator("main")).toHaveAttribute("data-section", "names");
  expect(app.windows().filter((w) => w.url().split("#")[0]!.endsWith("/settings/index.html"))).toHaveLength(1);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("/settings/index.html"))!.close());
  await expect.poll(() => windowOf(app, "settings")).toBeNull();
  expect(await panelMode(app)).toBe("hidden");
  // Playwright may list the closed page for a moment longer (on Windows): the new one is a page of its own.
  await expect.poll(() => page.isClosed()).toBe(true);
  // Still running: it opens again.
  await openSettings(app, "privacy");
});

test("the sign key is set by pressing it; while it waits the sign key does nothing; a taken key says so and the old one stays", async () => {
  run = await launch();
  const { app, data } = run;
  const page = await openSettings(app);
  const change = page.getByRole("button", { name: strings.settings.general.changeLabel });
  await change.click();
  await expect(page.getByText(strings.settings.general.waiting)).toBeVisible();
  // The old key (each system's default), tapped while it waits, opens nothing.
  const mac = process.platform === "darwin";
  await hook(app, "tap", mac ? "RightOption" : "RightControl");
  await page.waitForTimeout(300);
  expect(await panelMode(app)).toBe("hidden");
  // A new one: Right Control on a Mac; on Windows, where that is already the key, Right Shift.
  const next = mac ? { press: "ControlRight", label: strings.keys.RightControl, setting: "RightControl" } : { press: "ShiftRight", label: strings.keys.RightShift, setting: "RightShift" };
  await page.keyboard.press(next.press);
  await expect(page.getByRole("status").filter({ hasText: strings.settings.general.got(next.label) })).toBeVisible();
  expect(saved(data).signKey).toBe(next.setting);
  await expect(change).toBeFocused();

  // A key that types is not offered.
  await change.click();
  await page.keyboard.press("s");
  await expect(page.getByText(strings.settings.general.refused.notOffered)).toBeVisible();
  expect(saved(data).signKey).toBe(next.setting);

  // Escape stops waiting, and changes nothing.
  await change.click();
  await page.keyboard.press("Escape");
  await expect(change).toBeFocused();
  expect(saved(data).signKey).toBe(next.setting);

  // A combination another app holds.
  await hook(app, "takeKey", "Control+Alt+S");
  await change.click();
  await page.keyboard.press("Control+Alt+KeyS");
  await expect(page.getByText(strings.settings.general.refused.taken)).toBeVisible();
  expect(saved(data).signKey).toBe(next.setting);
  // A free one is registered at once, in place of the tap key.
  await change.click();
  await page.keyboard.press("Control+Alt+KeyD");
  await expect(page.getByText(strings.settings.general.got(process.platform === "darwin" ? "Control+Option+D" : "Control+Alt+D"))).toBeVisible();
  expect(await registeredKeys(app)).toContain("Control+Alt+D");
  expect(saved(data).signKey).toBe("Control+Alt+D");
});

test("when the sign key cannot be seen yet (no permission), General says so, where the switch is, what works until then, and offers the permission step", async () => {
  test.skip(process.platform !== "darwin", "the permission is a Mac's");
  run = await launch({ canType: false });
  const page = await openSettings(run.app);
  const notice = page.locator("[data-fallback][data-seeing='permission']");
  await expect(notice).toContainText(strings.seeing.title);
  await expect(notice).toContainText(strings.seeing.macPermission);
  await expect(notice).toContainText(strings.seeing.settingsUntil("Option+Shift+S", "menuBar"));
  await expect(page.getByRole("button", { name: strings.firstRun.permission.open })).toBeVisible();
  // No key is held for Sign this to me.
  expect(await registeredKeys(run.app)).toEqual(["Alt+Shift+S"]);
});

test("own keys go in once and never come back; a saved key shows as dots with Replace and Remove; who pays is said, and switching is one press", async () => {
  run = await launch({ hosted: true, secrets: { invitationToken: TOKEN } });
  const { app, data } = run;
  const page = await openSettings(app, "ownKeys");
  await expect(page.getByText(strings.ownKeys.needSignSpeak)).toBeVisible();
  const ss = page.locator("[data-key-box='signSpeakKey'] input");
  await expect(ss).toHaveAttribute("type", "password");
  await ss.fill(SS_KEY);
  await page.locator("[data-key-box='signSpeakKey']").getByRole("button", { name: strings.ownKeys.show }).click();
  await expect(ss).toHaveAttribute("type", "text");
  await page.locator("[data-key-box='signSpeakKey']").getByRole("button", { name: strings.ownKeys.save }).click();
  await expect(page.locator("[data-key-saved='signSpeakKey']")).toBeVisible();
  await expect(page.getByText(strings.ownKeys.saved)).toBeVisible();
  await page.locator("[data-key-box='modelKey'] input").fill(MODEL_KEY);
  await page.locator("[data-key-box='modelKey']").getByRole("button", { name: strings.ownKeys.save }).click();
  await expect(page.locator("[data-key-saved='modelKey']")).toBeVisible();
  await expect(page.locator("[data-key-saved='modelKey']").getByRole("button", { name: strings.ownKeys.replace })).toBeVisible();
  await expect(page.locator("[data-key-saved='modelKey']").getByRole("button", { name: strings.ownKeys.remove })).toBeVisible();
  // The page holds neither key, and the file holds neither as text.
  const html = await page.content();
  expect(html).not.toContain(SS_KEY);
  expect(html).not.toContain(MODEL_KEY);
  const file = readFileSync(join(data, "secrets.json"), "utf8");
  for (const k of [SS_KEY, MODEL_KEY]) {
    expect(file).not.toContain(k);
    expect(file).not.toContain(Buffer.from(k).toString("base64"));
  }
  // The invitation is in use until the person switches; then the keys, with who bills said plainly.
  await expect(page.locator("[data-in-use]")).toHaveCount(0);
  await page.getByRole("button", { name: strings.ownKeys.use }).click();
  await expect(page.locator("[data-in-use]")).toBeVisible();
  await expect(page.locator("[data-pays]")).toHaveText(strings.ownKeys.paysBoth);
  expect(saved(data).mode).toBe("ownKeys");
  await expect(page.locator("[data-tidied]")).toHaveText(strings.ownKeys.tidiedByModel);
  // The line on local models: under the model key, in words, with nothing to press.
  const local = page.locator("[data-local-line]");
  await expect(local).toHaveText(strings.ownKeys.local);
  expect(await local.evaluate((el) => el.tagName)).toBe("P");
  expect(await local.locator("button, a, input").count()).toBe(0);
  expect(await local.evaluate((el, model) => el.closest("section")?.querySelector("h2")?.textContent === model, strings.ownKeys.model)).toBe(true);
  // And back to the invitation, in one press.
  await section(page, strings.settings.sections.invitation).click();
  await page.getByRole("button", { name: strings.settings.invitation.use }).click();
  await expect(page.locator("[data-in-use]")).toBeVisible();
  expect(saved(data).mode).toBe("invitation");
  // Removing a key: nothing of it is left.
  await section(page, strings.settings.sections.ownKeys).click();
  await page.locator("[data-key-saved='modelKey']").getByRole("button", { name: strings.ownKeys.remove }).click();
  await expect(page.locator("[data-key-box='modelKey'] input")).toBeVisible();
  expect(readFileSync(join(data, "secrets.json"), "utf8")).not.toContain("modelKey");
  // With no model key, the invitation tidies the English.
  await expect(page.locator("[data-tidied]")).toHaveText(strings.ownKeys.tidiedByInvitation);
});

test("a Sign-Speak key alone saves and translates: the model key's box says it is not needed, and the line says nothing tidies the English", async () => {
  run = await launch({ hosted: true });
  const { app, data } = run;
  const page = await openSettings(app, "ownKeys");
  await expect(page.getByRole("heading", { name: strings.ownKeys.model })).toBeVisible();
  await expect(page.getByText(strings.ownKeys.modelLine)).toBeVisible();
  await page.locator("[data-key-box='signSpeakKey'] input").fill(SS_KEY);
  await page.locator("[data-key-box='signSpeakKey']").getByRole("button", { name: strings.ownKeys.save }).click();
  await expect(page.locator("[data-key-saved='signSpeakKey']")).toBeVisible();
  // Nothing else in use: the key is used at once.
  await expect(page.locator("[data-in-use]")).toBeVisible();
  await expect(page.locator("[data-pays]")).toHaveText(strings.ownKeys.pays);
  await expect(page.locator("[data-tidied]")).toHaveText(strings.ownKeys.untidied);
  await expect(page.locator("[data-no-video]")).toHaveText(strings.ownKeys.noVideo);
  expect(readFileSync(join(data, "secrets.json"), "utf8")).not.toContain("modelKey");
});

test("the invitation section shows the time left as last answered, and a new code takes the place of the one in use", async () => {
  server = await fakeServer({ practice: false, remaining: 102 });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  const page = await openSettings(run.app, "invitation");
  await expect(page.locator("[data-invitation-state]")).toHaveText(strings.settings.invitation.left("1:42"));
  await expect(page.locator("[data-in-use]")).toBeVisible();
  await expect(page.getByText(strings.settings.invitation.replaces)).toBeVisible();
  await page.getByLabel(strings.invitation.label).fill("ABCD-EFGH");
  await page.getByRole("button", { name: strings.invitation.use }).click();
  await expect(page.getByText(strings.invitation.added)).toBeVisible();
});

test("contexts: an app is moved by keyboard, a context is added, renamed and removed, and General cannot be removed", async () => {
  run = await launch();
  const { app, data } = run;
  const page = await openSettings(app, "contexts");
  await page.getByRole("button", { name: strings.settings.contexts.edit(strings.contexts.chat) }).click();
  const move = page.getByLabel(strings.settings.contexts.moveTo("Slack"));
  await move.focus();
  await move.selectOption("email");
  await expect.poll(() => saved(data).contexts.find((c: { id: string }) => c.id === "email").apps).toContain("Slack");
  expect(saved(data).contexts.find((c: { id: string }) => c.id === "chat").apps).not.toContain("Slack");
  // After signing, in words.
  await page.getByRole("radio", { name: strings.settings.contexts.afterChoices.check }).click();
  await expect.poll(() => saved(data).contexts.find((c: { id: string }) => c.id === "chat").settings.after).toBe("check");

  await page.getByRole("button", { name: strings.settings.contexts.add }).click();
  const name = page.locator("[data-context-name]");
  await expect(name).toBeFocused();
  await name.fill("Work");
  await name.press("Enter");
  await expect.poll(() => saved(data).contexts.at(-1).label).toBe("Work");
  await page.getByPlaceholder(strings.settings.contexts.addApp).fill("Notion");
  await page.getByRole("button", { name: strings.settings.contexts.addAppButton, exact: true }).click();
  await expect.poll(() => saved(data).contexts.at(-1).apps).toEqual(["Notion"]);
  await page.getByRole("button", { name: strings.settings.contexts.remove }).click();
  await expect.poll(() => saved(data).contexts.map((c: { label: string }) => c.label)).not.toContain("Work");

  await page.getByRole("button", { name: strings.settings.contexts.edit(strings.contexts.fallback) }).click();
  await expect(page.getByText(strings.settings.contexts.fallbackLine)).toBeVisible();
  await expect(page.getByRole("button", { name: strings.settings.contexts.remove })).toHaveCount(0);
});

test("names are added and removed, a repeat is refused, and the change reaches the panel's settings", async () => {
  run = await launch();
  const { app, data } = run;
  const page = await openSettings(app, "names");
  const field = page.getByLabel(strings.settings.names.label);
  await field.fill("Jahn");
  await field.press("Enter");
  await expect(page.getByRole("button", { name: strings.settings.names.remove("Jahn") })).toBeVisible();
  await field.fill("jahn");
  await field.press("Enter");
  await expect(page.getByText(strings.settings.names.already)).toBeVisible();
  expect(saved(data).names).toEqual(["Jahn"]);
  expect(await run.page.evaluate(() => window.stt.settings().then((s) => s.names))).toEqual(["Jahn"]);
  await page.getByRole("button", { name: strings.settings.names.remove("Jahn") }).click();
  await expect(page.getByText(strings.settings.names.empty)).toBeVisible();
});

test("my signs: each name shows what its sign came back as; one of those, or the name with all of them, can be removed", async () => {
  const signs = [
    { id: "s1", meaning: "Grandma Rose", readings: [{ text: "water", putBack: 0 }, { text: "the rose bush", putBack: 1 }] },
    { id: "s2", meaning: "Acme Tools", readings: [{ text: "the XT", putBack: 0 }] },
  ];
  run = await launch({ settings: { names: ["Jahn", "Grandma Rose", "Acme Tools"], signs } });
  const { app, data } = run;
  const page = await openSettings(app, "names");
  await expect(page.getByRole("heading", { level: 1, name: sectionTitle("names") })).toBeVisible();
  await expect(page.getByText(strings.settings.signs.intro)).toBeVisible();
  await page.getByRole("button", { name: strings.settings.signs.removeReading("water", "Grandma Rose") }).click();
  await expect.poll(() => saved(data).signs[0].readings).toEqual([{ text: "the rose bush", putBack: 1 }]);
  await page.getByRole("button", { name: strings.settings.names.remove("Acme Tools") }).click();
  await expect.poll(() => saved(data).names).toEqual(["Jahn", "Grandma Rose"]);
  expect(saved(data).signs.map((s: { meaning: string }) => s.meaning)).toEqual(["Grandma Rose"]);
  expect(await run.page.evaluate(() => window.stt.settings().then((s) => s.signs.length))).toBe(1);
});

test("a change that could not be kept goes back and says so", async () => {
  test.skip(process.platform === "win32", "folder modes are a Mac's and Linux's");
  run = await launch();
  const { app, data } = run;
  const page = await openSettings(app, "privacy");
  chmodSync(data, 0o500);
  const history = page.getByRole("switch", { name: strings.settings.privacy.history });
  await history.click();
  await expect(page.getByRole("alert")).toHaveText(strings.settings.saveFailed);
  await expect(history).toHaveAttribute("aria-checked", "false");
});

test("starting the app again while it runs opens settings (the way back on Windows, where tray icons hide); the second copy quits", async () => {
  run = await launch();
  expect(await windowOf(run.app, "settings")).toBeNull();
  expect(await startAgain(run.data)).toBe(0);
  const page = await pageOf(run.app, "settings");
  await expect(page.getByRole("heading", { level: 1, name: strings.settings.sections.general })).toBeVisible();
  // Again, with settings open: the same window, at the front.
  expect(await startAgain(run.data)).toBe(0);
  await expect.poll(() => windowOf(run!.app, "settings")).toMatchObject({ visible: true });
  expect(run.app.windows().filter((w) => w.url().includes("/settings/index.html"))).toHaveLength(1);
});

test("on the check panel: a name typed in is offered and kept on the list; the gear opens settings and the check stays", async () => {
  run = await launch({ settings: { fallback: { style: "message", after: "check", language: "en" } } });
  const { app, page, data } = run;
  await tapSignKey(app);
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  await page.waitForTimeout(600);
  await tapSignKey(app);
  await expect.poll(() => stageOf(page), { timeout: 15_000 }).toBe("check");
  await page.getByRole("button", { name: strings.check.edit }).click();
  await page.getByRole("textbox", { name: strings.check.editLabel }).fill("I can meet Jahn on Friday. Please send the forms before then.");
  await page.getByRole("button", { name: strings.check.editDone }).click();
  await expect(page.getByText(strings.check.remember("Jahn"))).toBeVisible();
  await page.getByRole("button", { name: strings.check.rememberYes }).click();
  await expect(page.getByText(strings.check.remembered("Jahn"))).toBeVisible();
  expect(saved(data).names).toEqual(["Jahn"]);

  await page.getByRole("button", { name: strings.check.settings }).click();
  const settings = await pageOf(app, "settings");
  await expect(settings.getByRole("heading", { level: 1, name: strings.settings.sections.general })).toBeVisible();
  expect(await stageOf(page)).toBe("check");
  await expect(page.getByText("I can meet Jahn on Friday.", { exact: false })).toBeVisible();
  // The list in settings has the name.
  await settings.getByRole("button", { name: sectionTitle("names") }).click();
  await expect(settings.getByRole("button", { name: strings.settings.names.remove("Jahn") })).toBeVisible();
});

test("the first run, for a keyboard without the sign key: one button opens settings at the sign key, and the first run stays", async () => {
  // canType: on a Mac the lone key needs the permission first; Windows needs none.
  run = await launch({ settings: { firstRunDone: false } });
  const first = await pageOf(run.app, "first-run");
  const key = process.platform === "darwin" ? strings.keys.RightOption : strings.keys.RightControl;
  await expect(first.getByText(strings.firstRun.how.noKey(key))).toBeVisible();
  await first.getByRole("button", { name: strings.firstRun.how.chooseKey }).click();
  const page = await pageOf(run.app, "settings");
  await expect(page.locator("main[data-section='general']")).toBeVisible();
  await expect(page.getByRole("button", { name: strings.settings.general.changeLabel })).toBeVisible();
  expect(await hook(run.app, "firstRunShown")).toBe(true);
});

test("the first run's question: Type right away is chosen, a choice is kept at once as the General context's After signing, and the settings window shows it", async () => {
  run = await launch({ settings: { firstRunDone: false } });
  const first = await pageOf(run.app, "first-run");
  // The question is the second step: the first has how to sign, and Next goes on.
  await first.getByRole("button", { name: strings.firstRun.next }).click();
  const group = first.getByRole("radiogroup", { name: strings.firstRun.after.heading });
  const choice = (name: string) => group.getByRole("radio", { name });
  const names = strings.settings.contexts.afterChoices;
  await expect(choice(names.type)).toHaveAttribute("aria-checked", "true");
  await expect(choice(names.check)).toHaveAttribute("aria-checked", "false");
  // Closing it midway leaves the default: nothing was asked for twice, and the app still works.
  expect(saved(run.data).fallback?.after ?? "type").toBe("type");
  await choice(names.check).click();
  await expect(choice(names.check)).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => saved(run!.data).fallback.after).toBe("check");
  // The keyboard: arrows choose, as in any radio group.
  await choice(names.check).focus();
  await first.keyboard.press("ArrowUp");
  await expect(choice(names.checkWhenUnsure)).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => saved(run!.data).fallback.after).toBe("checkWhenUnsure");
  // Settings shows what the first run kept.
  const settings = await openSettings(run.app, "contexts");
  await settings.getByRole("button", { name: strings.settings.contexts.edit(strings.contexts.fallback) }).click();
  await expect(settings.getByText(names.checkWhenUnsure).first()).toBeVisible();
  // Done ends the first run for good.
  await first.getByRole("button", { name: strings.firstRun.done }).click();
  await expect.poll(() => saved(run!.data).firstRunDone).toBe(true);
});

test("the first run's two steps by keyboard: Enter on Next goes on with focus on the new heading, Tab reaches the choices, Back and Done, Back returns, and Escape closes at either step with Type right away in force", async () => {
  run = await launch({ settings: { firstRunDone: false } });
  const first = await pageOf(run.app, "first-run");
  const heading = (name: string) => first.getByRole("heading", { name });
  // Step 1: the main button has the keyboard, and is named in words ("Step 1 of 2" is the heading's description).
  await expect(heading(strings.firstRun.title)).toHaveAccessibleDescription(strings.firstRun.stepOf(1, 2));
  await expect(first.getByRole("button", { name: strings.firstRun.next })).toBeFocused();
  await first.keyboard.press("Enter");
  // Step 2: the heading has the keyboard, then Tab: the choice that is on, Back, Done. The heading is no control, and
  // shows no focus ring.
  await expect(heading(strings.firstRun.after.heading)).toBeFocused();
  await expect(heading(strings.firstRun.after.heading)).toHaveCSS("outline-style", "none");
  await expect(heading(strings.firstRun.after.heading)).toHaveAccessibleDescription(strings.firstRun.stepOf(2, 2));
  await first.keyboard.press("Tab");
  await expect(first.getByRole("radio", { checked: true })).toBeFocused();
  await first.keyboard.press("Tab");
  await expect(first.getByRole("button", { name: strings.firstRun.back })).toBeFocused();
  await first.keyboard.press("Tab");
  await expect(first.getByRole("button", { name: strings.firstRun.done })).toBeFocused();
  // Back by keyboard: step 1 again, its heading focused, and what was chosen on step 2 kept.
  await first.getByRole("button", { name: strings.firstRun.back }).focus();
  await first.keyboard.press("Enter");
  await expect(heading(strings.firstRun.title)).toBeFocused();
  // Escape at step 1 closes the window; nothing was asked twice, and the app types right away.
  // The window closes under the key press, so the press itself may report the page gone.
  await first.keyboard.press("Escape").catch(() => undefined);
  await expect.poll(() => hook(run!.app, "firstRunShown")).toBe(false);
  expect(saved(run.data).fallback?.after ?? "type").toBe("type");
});

test("the first run closed at step 2 keeps the choice made there", async () => {
  run = await launch({ settings: { firstRunDone: false } });
  const first = await pageOf(run.app, "first-run");
  await first.getByRole("button", { name: strings.firstRun.next }).click();
  await first.getByRole("radio", { name: strings.settings.contexts.afterChoices.check }).click();
  await expect.poll(() => saved(run!.data).fallback.after).toBe("check");
  // The window closes under the key press, so the press itself may report the page gone.
  await first.keyboard.press("Escape").catch(() => undefined);
  await expect.poll(() => hook(run!.app, "firstRunShown")).toBe(false);
  expect(saved(run.data).fallback.after).toBe("check");
});

test("the first run's question after Back and Next shows what is kept: a choice made, then Back and Next, then the app started again", async () => {
  run = await launch({ settings: { firstRunDone: false } });
  let first = await pageOf(run.app, "first-run");
  const names = strings.settings.contexts.afterChoices;
  const choice = (name: string) => first.getByRole("radiogroup").getByRole("radio", { name });
  await first.getByRole("button", { name: strings.firstRun.next }).click();
  await choice(names.check).click();
  await expect.poll(() => saved(run!.data).fallback.after).toBe("check");
  await first.getByRole("button", { name: strings.firstRun.back }).click();
  await expect(first.getByRole("heading", { name: strings.firstRun.title })).toBeFocused();
  await first.getByRole("button", { name: strings.firstRun.next }).click();
  await expect(choice(names.check)).toHaveAttribute("aria-checked", "true");
  await expect(choice(names.type)).toHaveAttribute("aria-checked", "false");
  expect(saved(run.data).fallback.after).toBe("check");
  // Once more around, and then the app ended and started again on the same folder, the first run not finished.
  await first.getByRole("button", { name: strings.firstRun.back }).click();
  await first.getByRole("button", { name: strings.firstRun.next }).click();
  await expect(choice(names.check)).toHaveAttribute("aria-checked", "true");
  const data = run.data;
  await run.app.close();
  run = await launch({ data });
  first = await pageOf(run.app, "first-run");
  await first.getByRole("button", { name: strings.firstRun.next }).click();
  await expect(choice(names.check)).toHaveAttribute("aria-checked", "true");
  expect(saved(run.data).firstRunDone).toBe(false);
});

test("the first run's question after a choice that could not be kept, Back and Next: it shows what is really kept", async () => {
  test.skip(process.platform === "win32", "folder modes are a Mac's and Linux's");
  run = await launch({ settings: { firstRunDone: false } });
  const first = await pageOf(run.app, "first-run");
  const names = strings.settings.contexts.afterChoices;
  const choice = (name: string) => first.getByRole("radiogroup").getByRole("radio", { name });
  await first.getByRole("button", { name: strings.firstRun.next }).click();
  await choice(names.check).click();
  await expect.poll(() => saved(run!.data).fallback.after).toBe("check");
  // Now the folder cannot be written: the next choice goes back, and says so.
  chmodSync(run.data, 0o500);
  await choice(names.checkWhenUnsure).click();
  await expect(choice(names.check)).toHaveAttribute("aria-checked", "true");
  await expect(choice(names.checkWhenUnsure)).toHaveAttribute("aria-checked", "false");
  await first.getByRole("button", { name: strings.firstRun.back }).click();
  await first.getByRole("button", { name: strings.firstRun.next }).click();
  await expect(choice(names.check)).toHaveAttribute("aria-checked", "true");
  await expect(choice(names.checkWhenUnsure)).toHaveAttribute("aria-checked", "false");
  expect(saved(run.data).fallback.after).toBe("check");
});

test("on a Mac, when typing is allowed while the first run is open, the keyboard stays with the step's main button, and is not taken from a person who moved it", async () => {
  test.skip(process.platform !== "darwin", "the permission is a Mac's");
  // The main button was "Open Accessibility settings" and is now Next: another element, so the focus must follow.
  run = await launch({ canType: false, settings: { firstRunDone: false } });
  let first = await pageOf(run.app, "first-run");
  await expect(first.getByRole("button", { name: strings.firstRun.permission.open })).toBeFocused();
  await hook(run.app, "setCanType", true);
  await expect(first.getByText(strings.firstRun.permission.granted)).toBeVisible({ timeout: 5_000 });
  await expect(first.getByRole("button", { name: strings.firstRun.next })).toBeFocused();
  await first.keyboard.press("Enter");
  await expect(first.getByRole("heading", { name: strings.firstRun.after.heading })).toBeFocused();
  await run.close();
  // A person who moved the keyboard into the code box keeps it there (the box shows with neither an invitation nor keys).
  server = await fakeServer({ practice: false });
  run = await launch({ hosted: server.url, canType: false, settings: { firstRunDone: false } });
  first = await pageOf(run.app, "first-run");
  const code = first.locator("[data-first-run-code] input");
  await code.focus();
  await hook(run.app, "setCanType", true);
  await expect(first.getByText(strings.firstRun.permission.granted)).toBeVisible({ timeout: 5_000 });
  await expect(code).toBeFocused();
  // And on the second step, the grant takes nothing from the heading.
  await first.getByRole("button", { name: strings.firstRun.next }).click();
  await expect(first.getByRole("heading", { name: strings.firstRun.after.heading })).toBeFocused();
  await hook(run.app, "setCanType", false);
  await expect(first.getByRole("heading", { name: strings.firstRun.after.heading })).toBeFocused();
  await hook(run.app, "setCanType", true);
  await first.waitForTimeout(500);
  await expect(first.getByRole("heading", { name: strings.firstRun.after.heading })).toBeFocused();
});

const CLIP_PATHS = ["notice", "how-1", "how-2", "how-3", "after-type", "after-unsure", "after-check"].map((id) => `/api/clips/${id}`);
const clipRequests = (s: { seen: Seen[] }) => s.seen.filter((r) => /\/clips?\b/.test(r.path));

test("the signed clips: with own keys and no invitation, no request for one is made at all, and the words stand alone", async () => {
  server = await fakeServer({ practice: false });
  run = await launch({ hosted: server.url, secrets: { signSpeakKey: SS_KEY, modelKey: MODEL_KEY }, settings: { firstRunDone: false, noticeSeen: false, mode: "ownKeys" } });
  const first = await pageOf(run.app, "first-run");
  // Step 1 has the how-to-sign clips; the question and its clips are step 2's, asked for when Next is pressed.
  await expect(first.getByText(strings.firstRun.how.step1)).toBeVisible();
  await first.getByRole("button", { name: strings.firstRun.next }).click();
  await expect(first.getByRole("heading", { name: strings.firstRun.after.heading })).toBeVisible();
  // The notice too: the panel asks for its clip when the notice shows.
  await tapSignKey(run.app);
  await expect(run.page.locator("#panel [data-stage]")).toHaveAttribute("data-stage", "notice");
  // Long enough for the page to have asked, were it going to.
  await first.waitForTimeout(1500);
  expect(clipRequests(server)).toEqual([]);
  expect(await first.locator("video").count()).toBe(0);
  await expect(first.getByRole("button", { name: /signed clip/ })).toHaveCount(0);
  await expect(first.getByText(strings.firstRun.after.check)).toBeVisible();
});

test("the signed clips: with an invitation the seven are asked for with its proof and no key, and with no files there the words stand alone", async () => {
  server = await fakeServer({ practice: false });
  // An invitation, and a person's own keys alongside it: the request carries the invitation's token and neither key.
  run = await launch({
    hosted: server.url,
    secrets: { invitationToken: TOKEN, signSpeakKey: SS_KEY, modelKey: MODEL_KEY },
    settings: { firstRunDone: false, noticeSeen: false, mode: "invitation" },
  });
  const first = await pageOf(run.app, "first-run");
  // Step 1 has the how-to-sign clips; the question and its clips are step 2's, asked for when Next is pressed.
  await expect(first.getByText(strings.firstRun.how.step1)).toBeVisible();
  await first.getByRole("button", { name: strings.firstRun.next }).click();
  await expect(first.getByRole("heading", { name: strings.firstRun.after.heading })).toBeVisible();
  await tapSignKey(run.app);
  await expect(run.page.locator("#panel [data-stage]")).toHaveAttribute("data-stage", "notice");
  await expect.poll(() => new Set(clipRequests(server!).map((r) => r.path)).size).toBe(7);
  const asked = clipRequests(server);
  expect([...new Set(asked.map((r) => r.path))].sort()).toEqual([...CLIP_PATHS].sort());
  for (const r of asked) {
    expect(r.method).toBe("GET");
    expect(r.auth).toBe(`Bearer ${TOKEN}`);
    expect(r.auth).not.toContain(SS_KEY);
    expect(r.auth).not.toContain(MODEL_KEY);
    expect(r.origin).toBeNull();
  }
  // No file there: no video, no button for one, no broken box; the words are all there.
  expect(await first.locator("video").count()).toBe(0);
  await expect(first.getByRole("button", { name: /signed clip/ })).toHaveCount(0);
  await expect(first.getByText(strings.firstRun.after.check)).toBeVisible();
});

test("the signed clips: with an invitation that is used up (no seconds left) the seven are still asked for, with its proof and no key", async () => {
  server = await fakeServer({ practice: false, remaining: 0 });
  // An invitation, and a person's own keys alongside it: the request carries the invitation's token and neither key.
  run = await launch({
    hosted: server.url,
    secrets: { invitationToken: TOKEN, signSpeakKey: SS_KEY, modelKey: MODEL_KEY },
    settings: { firstRunDone: false, noticeSeen: false, mode: "invitation" },
  });
  // The app has been told the invitation has no seconds left before the notice is asked for.
  await expect.poll(() => server!.seen.some((r) => r.path === "/api/me")).toBe(true);
  const first = await pageOf(run.app, "first-run");
  // Step 1 has the how-to-sign clips; the question and its clips are step 2's, asked for when Next is pressed.
  await expect(first.getByText(strings.firstRun.how.step1)).toBeVisible();
  await first.getByRole("button", { name: strings.firstRun.next }).click();
  await expect(first.getByRole("heading", { name: strings.firstRun.after.heading })).toBeVisible();
  await tapSignKey(run.app);
  await expect(run.page.locator("#panel [data-stage]")).toHaveAttribute("data-stage", "notice");
  await expect.poll(() => new Set(clipRequests(server!).map((r) => r.path)).size).toBe(7);
  const asked = clipRequests(server);
  expect([...new Set(asked.map((r) => r.path))].sort()).toEqual([...CLIP_PATHS].sort());
  for (const r of asked) {
    expect(r.method).toBe("GET");
    expect(r.auth).toBe(`Bearer ${TOKEN}`);
    expect(r.auth).not.toContain(SS_KEY);
    expect(r.auth).not.toContain(MODEL_KEY);
    expect(r.origin).toBeNull();
  }
  // No file there: no video, no button for one, no broken box; the words are all there.
  expect(await first.locator("video").count()).toBe(0);
  await expect(first.getByRole("button", { name: /signed clip/ })).toHaveCount(0);
  await expect(first.getByText(strings.firstRun.after.check)).toBeVisible();
});

test("the signed clips: with an invitation our server has refused, no clip is asked for, and the notice stands alone", async () => {
  server = await fakeServer({ practice: false, revoked: true });
  run = await launch({
    hosted: server.url,
    secrets: { invitationToken: TOKEN, signSpeakKey: SS_KEY, modelKey: MODEL_KEY },
    settings: { firstRunDone: true, noticeSeen: false, mode: "invitation" },
  });
  // The refusal comes with the first answer of the run (the allowance, asked at the start), before the notice is drawn.
  await expect.poll(() => server!.seen.some((r) => r.path === "/api/me")).toBe(true);
  await tapSignKey(run.app);
  await expect(run.page.locator("#panel [data-stage]")).toHaveAttribute("data-stage", /^(notice|error)$/);
  await run.page.waitForTimeout(1500);
  expect(clipRequests(server)).toEqual([]);
  expect(await run.page.locator("video").count()).toBe(0);
});
