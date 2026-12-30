// Video messages from the desktop app, in the built app (src/main/videoLinks.ts, videoPut.ts, backendHost.ts,
// renderer/panel/videoLink.ts, renderer/settings/VideoMessages.tsx). Our server and the video host are one fake of the
// test's own, on this computer's loopback; the clip is the fake camera's drawn picture. The clipboard is one in memory,
// keystrokes go nowhere, and Quit's question is answered by the test: nothing here touches this computer's own.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import { strings } from "@signtype/core";
import { ENGLISH, FAKE_MP3, fakeServer, TOKEN } from "./fakeServer";
import type { FakeState } from "./fakeServer";
import { hook, launch, pageOf, panelMode, stageOf, tapSignKey } from "./launch";
import type { Launched } from "./launch";

/** uiohook-napi's code for V: the paste. */
const V = 0x2f;
const t = strings.video;

let run: Launched | undefined;
let server: Awaited<ReturnType<typeof fakeServer>> | undefined;
test.afterEach(async () => {
  await run?.close();
  await server?.close();
  run = undefined;
  server = undefined;
});

/** The app with an invitation, every take going to the check, against a fake server that makes video messages. */
async function start(state: Partial<FakeState> = {}) {
  server = await fakeServer({ practice: false, videoMessages: true, ...state });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN }, settings: { fallback: { style: "message", after: "check", language: "en" } } });
  // The allowance has said whether video messages are made before the first take.
  await expect.poll(() => server!.seen.some((s) => s.path === "/api/me")).toBe(true);
  return { app: run.app, page: run.page };
}

/** One take, to the check panel. */
async function toCheck(app: ElectronApplication, page: Page, openLink = true) {
  await tapSignKey(app);
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  await page.waitForTimeout(600);
  await tapSignKey(app);
  await expect.poll(() => stageOf(page), { timeout: 20_000 }).toBe("check");
  // Message link opens the choices without sending. Direct voicemail never needs to open them.
  await expect(videoButton(page)).toHaveCount(0);
  await expect(page.getByRole("group", { name: strings.mix.heading })).toHaveCount(0);
  if (!openLink || (await opener(page).count()) === 0) return;
  await opener(page).click();
  await expect(page.getByRole("group", { name: strings.mix.heading })).toBeVisible();
  await expect(opener(page)).toHaveAttribute("aria-expanded", "true");
}

/** A picture for a person to judge, only when SIGNTYPE_SHOTS names a folder. */
const picture = async (p: Page, name: string) => {
  if (process.env.SIGNTYPE_SHOTS) await p.screenshot({ path: `${process.env.SIGNTYPE_SHOTS}/${name}.png` });
};

/** Message link among the destinations: it opens the link's choices, and sends nothing. */
function opener(page: Page) {
  return page.getByRole("button", { name: strings.destinations.video.full });
}
/** The button under the link's choices that makes the link. */
function videoButton(page: Page) {
  return page.getByRole("button", { name: strings.mix.make });
}

test("Video message makes one message, its clip goes from the app to the video host, and its link is typed with nothing after it", async () => {
  const { app, page } = await start();
  await toCheck(app, page);
  await videoButton(page).click();
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  const [message] = server!.messages;
  // One paste of the link, and no other key: no Enter.
  expect(await hook(app, "keystrokes")).toEqual([{ key: V, modifiers: [expect.any(Number)], clipboard: message!.url }]);
  expect(message!.english).toBe(ENGLISH);
  // Made with the invitation's token from the main process; the clip went to its upload address with no token.
  const made = server!.seen.find((s) => s.method === "POST" && s.path === "/api/messages")!;
  expect(made).toMatchObject({ auth: `Bearer ${TOKEN}`, origin: null });
  expect(JSON.parse(made.body)).toMatchObject({ english: ENGLISH, voiceId: null, takes: [{ phrases: [{ text: ENGLISH }] }] });
  await expect.poll(() => message!.received[0] ?? 0).toBeGreaterThan(1000);
  expect(server!.seen.find((s) => s.path === "/upload/0/0")).toMatchObject({ method: "PUT", auth: null });
  // The note says a link was typed, with Undo; never a style, and never a change of signs.
  await expect.poll(() => hook(app, "noteVisible")).toBe(true);
  const note = await pageOf(app, "note");
  await expect(note.getByRole("heading", { name: strings.note.linkTypedInto("TextEdit") })).toBeVisible();
  await expect(note.getByText(strings.note.linkDetail)).toBeVisible();
  await expect(note.getByRole("button", { name: strings.note.undo })).toBeVisible();
  expect(await panelMode(app)).toBe("hidden");
  // Only one message was made.
  expect(server!.seen.filter((s) => s.method === "POST" && s.path === "/api/messages")).toHaveLength(1);
});

test("a link that cannot be typed (another app came to the front) is on the clipboard, and the done panel says the link is", async () => {
  const { app, page } = await start();
  await toCheck(app, page);
  await hook(app, "setFront", { name: "Slack", pid: 4242 });
  await videoButton(page).click();
  await expect(page.getByRole("heading", { name: strings.done.linkClipboard })).toBeVisible({ timeout: 15_000 });
  expect(await hook(app, "keystrokes")).toEqual([]);
  expect(await hook(app, "clipboard")).toEqual([[{ type: "text/plain", data: server!.messages[0]!.url }]]);
});

test("with no video messages at our server (none set up, or practice), the check panel has no Video message", async () => {
  const { app, page } = await start({ videoMessages: false });
  await toCheck(app, page);
  await expect(page.getByRole("button", { name: strings.destinations.email.full })).toBeVisible();
  await expect(opener(page)).toHaveCount(0);
});

test("a spoken version: off at first; on, the voice list shows lines only, Video message waits for a voice, and the voice is kept for next time", async () => {
  const sp = strings.spoken;
  const { app, page } = await start({ spokenVoices: ["woman-3", "man-4"] });
  await toCheck(app, page);
  const control = page.getByRole("switch", { name: sp.add });
  await expect(control).toHaveAttribute("aria-checked", "false");
  await expect(page.getByRole("radiogroup")).toHaveCount(0);
  await control.click();
  // The lines, grouped; only the voices offered; nothing to play, and no sound anywhere.
  await expect(page.getByRole("heading", { name: sp.question })).toBeVisible();
  await expect(page.getByText(sp.voices["woman-3"].description)).toBeVisible();
  await expect(page.getByText(sp.voices["man-4"].description)).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(2);
  expect(await page.locator("audio").count()).toBe(0);
  await expect(videoButton(page)).toBeDisabled();
  await page.getByRole("radio", { name: sp.voices["man-4"].label }).click();
  await expect(videoButton(page)).toBeEnabled();
  // The link cannot be typed (another app came to the front), so the done panel shows, with the spoken version's line.
  await hook(app, "setFront", { name: "Slack", pid: 4242 });
  await videoButton(page).click();
  await expect(page.getByRole("heading", { name: strings.done.linkClipboard })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(sp.done.added)).toBeVisible({ timeout: 15_000 });
  const [message] = server!.messages;
  expect(message!.voiceIds).toEqual(["man-4"]);
  // The voice went with the message; the spoken version was asked for by the main process, with the invitation's token, and no text.
  const made = server!.seen.find((s) => s.method === "POST" && s.path === "/api/messages")!;
  expect(JSON.parse(made.body)).toMatchObject({ voiceId: "man-4" });
  const asked = server!.seen.find((s) => s.path === `/api/messages/${message!.id}/spoken`)!;
  expect(asked).toMatchObject({ method: "POST", auth: `Bearer ${TOKEN}` });
  expect(JSON.parse(asked.body)).toEqual({ voiceId: "man-4" });

  // The next message starts with it off; on again, the voice chosen last is chosen, and past the cap the panel says so.
  server!.state.spokenAnswer = "spent";
  await hook(app, "setFront", { name: "TextEdit", pid: 4141 });
  await toCheck(app, page);
  await expect(page.getByRole("switch", { name: sp.add })).toHaveAttribute("aria-checked", "false");
  await page.getByRole("switch", { name: sp.add }).click();
  await expect(page.getByRole("radio", { name: sp.voices["man-4"].label })).toHaveAttribute("aria-checked", "true");
  await hook(app, "setFront", { name: "Slack", pid: 4242 });
  await videoButton(page).click();
  await expect(page.getByText(sp.done.spent)).toBeVisible({ timeout: 15_000 });
  expect(server!.messages).toHaveLength(2);
});

test("typed path: the link is typed at once and the panel is free for the next tap while the spoken version is made; the note says how it went, none left included", async () => {
  const sp = strings.spoken;
  const { app, page } = await start({ spokenVoices: ["man-4"], spokenHeld: true });
  await toCheck(app, page);
  await page.getByRole("switch", { name: sp.add }).click();
  await page.getByRole("radio", { name: sp.voices["man-4"].label }).click();
  await videoButton(page).click();
  // The link is typed while the spoken version is still being made: nothing waits for it.
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  await expect.poll(() => server!.heldSpoken()).toBe(1);
  await expect.poll(() => hook(app, "noteVisible")).toBe(true);
  const note = await pageOf(app, "note");
  await expect(note.getByRole("heading", { name: strings.note.linkTypedInto("TextEdit") })).toBeVisible();
  await expect(note.locator('[data-spoken-state="making"]')).toHaveText(sp.state.making);
  await picture(note, "desktop-note-making");
  // The panel is down and its page is no longer sending: the next tap finds it free.
  expect(await panelMode(app)).toBe("hidden");
  expect(await stageOf(page)).not.toBe("sending");
  // It comes after, on the note that is still up.
  server!.letSpokenGo();
  await expect(note.locator('[data-spoken-state="added"]')).toHaveText(sp.state.added);
  await picture(note, "desktop-note-added");
  await expect(note.getByRole("heading", { name: strings.note.linkTypedInto("TextEdit") })).toBeVisible();
  // Its file, from the note (Message mix): Save audio file gives the MP3 through the stand-in dialog, and on a Mac
  // Share audio file is there too. The keyboard stays with the app typed into.
  await note.getByRole("button", { name: strings.mix.save }).click();
  await expect(note.getByText(strings.mix.saved)).toBeVisible();
  const files = await hook(app, "audioFiles");
  expect(files.saved).toHaveLength(1);
  expect(readFileSync(files.saved[0]!).equals(FAKE_MP3)).toBe(true);
  await expect(note.getByRole("button", { name: strings.mix.share })).toHaveCount(process.platform === "darwin" ? 1 : 0);
  expect(await hook(app, "noteVisible")).toBe(true);

  // The next message, past the cap: while its spoken version is held, the next tap opens the camera at once.
  server!.state.spokenAnswer = "spent";
  await toCheck(app, page);
  await page.getByRole("switch", { name: sp.add }).click();
  await expect(page.getByRole("radio", { name: sp.voices["man-4"].label })).toHaveAttribute("aria-checked", "true");
  await videoButton(page).click();
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(2);
  await expect.poll(() => server!.heldSpoken()).toBe(1);
  await expect(note.locator('[data-spoken-state="making"]')).toBeVisible();
  // None left: said in plain words on the note, once the server answers.
  server!.letSpokenGo();
  await expect(note.locator('[data-spoken-state="spent"]')).toHaveText(sp.state.spent);
  await picture(note, "desktop-note-spent");

  // A third, held: the tap that follows is never held by it.
  server!.state.spokenAnswer = "failed";
  await toCheck(app, page);
  await page.getByRole("switch", { name: sp.add }).click();
  await videoButton(page).click();
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(3);
  await expect.poll(() => server!.heldSpoken()).toBe(1);
  await tapSignKey(app);
  // The tap is taken: the camera opens, or signing is already under way by the first look (run 50354514620, on Windows:
  // "signing" at every look). Never "sending" or "done": nothing of the held one comes back into the panel.
  await expect.poll(() => stageOf(page), { timeout: 3_000 }).toMatch(/^(camera|signing)$/);
  expect(server!.heldSpoken()).toBe(1);
  server!.letSpokenGo();

  // Settings lists each one's outcome; only the one that could not be made offers Add a spoken version, and it works.
  const [first, second, third] = server!.messages;
  await hook(app, "openSettings", "invitation");
  const settings = await pageOf(app, "settings");
  const row = (id: string) => settings.locator(`[data-video-link="${id}"]`);
  await expect(row(first!.id).locator("[data-spoken-state]")).toHaveText(sp.state.added);
  await expect(row(second!.id).locator("[data-spoken-state]")).toHaveText(sp.state.spent);
  await expect(row(third!.id).locator("[data-spoken-state]")).toHaveText(sp.state.failed);
  await expect(row(first!.id).getByRole("button", { name: sp.state.retry })).toHaveCount(0);
  await expect(row(second!.id).getByRole("button", { name: sp.state.retry })).toHaveCount(0);
  await picture(settings, "desktop-settings-list");
  server!.state.spokenAnswer = "added";
  server!.state.spokenHeld = false;
  await row(third!.id).getByRole("button", { name: sp.state.retry }).click();
  await expect(row(third!.id).locator("[data-spoken-state]")).toHaveText(sp.state.added);
  expect(third!.voiceIds).toEqual(["man-4"]);
  expect(server!.messages).toHaveLength(3);
});

test("with no voices offered (an older server, or none confirmed), the check panel has no spoken version", async () => {
  const { app, page } = await start();
  await toCheck(app, page);
  await expect(videoButton(page)).toBeEnabled();
  await expect(page.getByRole("switch", { name: strings.spoken.add })).toHaveCount(0);
  await videoButton(page).click();
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  expect(server!.seen.some((s) => s.path.endsWith("/spoken"))).toBe(false);
  expect(JSON.parse(server!.seen.find((s) => s.method === "POST" && s.path === "/api/messages")!.body)).toMatchObject({ voiceId: null });
});

test("settings lists the link; Copy link and Open the link use it; Delete this link asks first, and deletes it at our server", async () => {
  const { app, page } = await start();
  await toCheck(app, page);
  await videoButton(page).click();
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  const message = server!.messages[0]!;
  await expect.poll(() => message.received[0] ?? 0).toBeGreaterThan(0);
  await hook(app, "openSettings", "invitation");
  const settings = await pageOf(app, "settings");
  const row = settings.locator(`[data-video-link="${message.id}"]`);
  await expect(row).toBeVisible();
  await expect(row.getByText(ENGLISH)).toBeVisible();
  await expect(row.locator("[data-video-state]")).toHaveText(new RegExp(`${t.sent}|${t.state.ready}`));
  await expect(row.getByLabel(t.link)).toHaveValue(message.url);

  await row.getByRole("button", { name: t.copy }).click();
  await expect(row.getByText(t.copied)).toBeVisible();
  expect(await hook(app, "clipboard")).toEqual([[{ type: "text/plain", data: message.url }]]);
  await row.getByRole("button", { name: t.open }).click();
  await expect.poll(() => hook(app, "opened")).toContain(message.url);

  // Asks first, with the keyboard on Keep it; Keep it changes nothing.
  await row.getByRole("button", { name: t.delete }).click();
  await expect(row.getByText(t.confirm)).toBeVisible();
  await expect(row.getByRole("button", { name: t.keep })).toBeFocused();
  await row.getByRole("button", { name: t.keep }).click();
  await expect(row.getByRole("button", { name: t.delete })).toBeFocused();
  expect(server!.seen.some((s) => s.method === "DELETE")).toBe(false);
  await row.getByRole("button", { name: t.delete }).click();
  await row.getByRole("button", { name: t.confirmYes }).click();
  await expect(settings.getByText(t.deleted)).toBeVisible();
  await expect(row).toHaveCount(0);
  expect(server!.seen.find((s) => s.method === "DELETE")).toMatchObject({ path: `/api/messages/${message.id}`, auth: `Bearer ${TOKEN}` });
  expect(message.deleted).toBe(true);
  // The list is empty; it says the link was deleted, not "no video messages yet".
  await expect(settings.getByRole("list", { name: t.listTitle })).toHaveCount(0);
  await expect(settings.getByText(strings.settings.invitation.videosNone)).toHaveCount(0);
});

/** The Mac app menu's Quit: the system's own item (its key is Cmd+Q), which a test cannot press. */
const menuQuitRole = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) => (Menu.getApplicationMenu()?.items ?? []).flatMap((i) => i.submenu?.items ?? []).some((i) => i.role?.toLowerCase() === "quit"));

test("while a video is on its way the tray says how far; every quit by hand asks first (the tray, and the system's quit that Cmd+Q, the app menu and the Dock send), and Keep sending keeps the app running", async () => {
  const { app, page } = await start({ uploadHeld: true });
  await toCheck(app, page);
  await videoButton(page).click();
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  // On its way until the test lets it go: no fixed wait can run out first on a slow machine.
  await expect.poll(() => server!.heldUploads(), { timeout: 15_000 }).toBe(1);
  const trayLabels = async () => (await hook(app, "tray")).items.map((i) => i.label ?? "");
  await expect.poll(async () => (await trayLabels()).some((l) => /^Sending your video: \d+%$/.test(l))).toBe(true);
  await hook(app, "setQuitAnswer", "keep");
  // The tray's Quit.
  await hook(app, "trayClick", strings.menu.quit);
  await expect.poll(() => hook(app, "quitAsked")).toBe(1);
  // The Mac's app menu has the system's Quit (Cmd+Q). It, the Dock's Quit and a quit sent by another app all come to
  // the app as the system's request to quit, which Electron hands on as before-quit, as app.quit() does: a test cannot
  // press Cmd+Q, so app.quit() stands in for all three. Windows has no app menu: the tray's Quit is the only one there.
  if (process.platform === "darwin") expect(await menuQuitRole(app)).toBe(true);
  await app.evaluate(({ app: a }) => a.quit());
  await expect.poll(() => hook(app, "quitAsked")).toBe(2);
  // Still running: the main process answers, and the clip arrives once the host answers.
  server!.letUploadsGo();
  await expect.poll(() => server!.messages[0]!.received[0] ?? 0, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect.poll(async () => (await trayLabels()).some((l) => l.startsWith("Sending"))).toBe(false);
});

// Final desktop review M6: Delete my data starts the app again, which ends the clips on their way as a quit does.
// Run 32a3450 (Windows): with the upload answered after a fixed 6 s, the video was no longer on its way at the second
// click, so the data was deleted unasked and the app started again: the test's race, not the app's. Held until let go.
test("Delete my data while a video is on its way asks first; Keep sending deletes nothing, and the clip still arrives", async () => {
  const { app, page } = await start({ uploadHeld: true });
  await toCheck(app, page);
  await videoButton(page).click();
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  await expect.poll(() => server!.heldUploads(), { timeout: 15_000 }).toBe(1);
  await hook(app, "setQuitAnswer", "keep");
  const p = strings.settings.privacy;
  await hook(app, "openSettings", "privacy");
  const settings = await pageOf(app, "settings");
  const forget = settings.locator("[data-forget]");
  await forget.getByRole("button", { name: p.forget }).click();
  await forget.getByRole("button", { name: p.forget }).click();
  await expect.poll(() => hook(app, "quitAsked")).toBe(1);
  // Nothing deleted, nothing said to have been left, and the app still running: the clip arrives.
  await expect(forget.getByRole("button", { name: p.forget })).toBeEnabled();
  await expect(forget.getByRole("alert")).toHaveCount(0);
  expect(readdirSync(run!.data)).toEqual(expect.arrayContaining(["settings.json", "secrets.json"]));
  server!.letUploadsGo();
  await expect.poll(() => server!.messages[0]!.received[0] ?? 0, { timeout: 15_000 }).toBeGreaterThan(0);
});

/**
 * How the app's process ends, from its own exit event. The process is taken now, while the app runs: once it has gone,
 * Playwright's handle on it is gone too, and reading it throws (run 50225071355, on Windows).
 */
function exited(app: ElectronApplication): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  const proc = app.process();
  return new Promise((resolve) => proc.once("exit", (code, signal) => resolve({ code, signal })));
}

test("Quit anyway, while a video is on its way, quits the app", async () => {
  const { app, page } = await start({ uploadHeld: true });
  await toCheck(app, page);
  await videoButton(page).click();
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  await expect.poll(async () => (await hook(app, "tray")).items.some((i) => (i.label ?? "").startsWith("Sending"))).toBe(true);
  await hook(app, "setQuitAnswer", "quit");
  const gone = exited(app);
  await hook(app, "trayClick", strings.menu.quit).catch(() => {});
  expect(await gone).toEqual({ code: 0, signal: null });
});

test("a quit by the system (shut down, restart, log out) is never held by the question, though a video is on its way", async () => {
  const { app, page } = await start({ uploadHeld: true });
  await toCheck(app, page);
  await videoButton(page).click();
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  await expect.poll(async () => (await hook(app, "tray")).items.some((i) => (i.label ?? "").startsWith("Sending"))).toBe(true);
  await hook(app, "setQuitAnswer", "keep");
  const gone = exited(app);
  // The Mac's notice that the system is about to power off or log out, then its quit.
  await app.evaluate(({ app: a, powerMonitor }) => {
    powerMonitor.emit("shutdown");
    a.quit();
  }).catch(() => {});
  // Quit on its own, unasked: the question's stand-in answers Keep sending, which would have kept it running.
  expect(await gone).toEqual({ code: 0, signal: null });
});

test("a video that does not finish says so in the tray and in settings, with Send again", async () => {
  const { app, page } = await start({ uploadRefused: true });
  await toCheck(app, page);
  await videoButton(page).click();
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  await expect.poll(async () => (await hook(app, "tray")).items.some((i) => i.label === t.menuFailed), { timeout: 15_000 }).toBe(true);
  await hook(app, "trayClick", t.menuFailed);
  const settings = await pageOf(app, "settings");
  const row = settings.locator(`[data-video-link="${server!.messages[0]!.id}"]`);
  await expect(row.locator("[data-video-state]")).toHaveText(t.failed);
  server!.state.uploadRefused = false;
  await row.getByRole("button", { name: t.sendAgain }).click();
  await expect.poll(() => server!.messages[0]!.received[0] ?? 0, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(row.locator("[data-video-state]")).toHaveText(new RegExp(`${t.sent}|${t.state.ready}`));
});

test("Leave it as a voicemail, from a row in settings: only on one whose spoken version is made; the numbers go once, whole, to our server, and only the videophone number is kept", async () => {
  const vm = strings.voicemail;
  const { app, page } = await start({ spokenVoices: ["man-4"], voicemail: true });
  // One message with its spoken version made, and one without.
  await toCheck(app, page);
  await page.getByRole("switch", { name: strings.spoken.add }).click();
  await page.getByRole("radio", { name: strings.spoken.voices["man-4"].label }).click();
  await videoButton(page).click();
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  await expect.poll(() => server!.messages[0]?.voiceIds ?? []).toEqual(["man-4"]);
  await toCheck(app, page);
  await videoButton(page).click();
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(2);
  const [withSpoken, without] = server!.messages;

  await hook(app, "openSettings", "invitation");
  const settings = await pageOf(app, "settings");
  const row = (id: string) => settings.locator(`[data-video-link="${id}"]`);
  await expect(row(withSpoken!.id)).toBeVisible();
  await expect(row(without!.id)).toBeVisible();
  await expect(row(without!.id).getByRole("button", { name: vm.open })).toHaveCount(0);
  await row(withSpoken!.id).getByRole("button", { name: vm.open }).click();
  const card = row(withSpoken!.id).locator("[data-voicemail]");
  await expect(card.getByRole("heading", { name: vm.title })).toBeFocused();
  await expect(card.getByText(vm.intro)).toBeVisible();
  await expect(card.locator("[data-voicemail-english]")).toHaveText(ENGLISH);
  // Send waits for a whole number.
  await card.getByLabel(vm.phone).fill("416 555 014");
  await expect(card.getByText(vm.blocked.phone)).toBeVisible();
  await card.getByLabel(vm.phone).fill("(416) 555-0142");
  await card.getByRole("switch", { name: vm.videophone.add }).click();
  await card.getByLabel(vm.videophone.field).fill("212 555 0134");
  await expect(card.locator("[data-voicemail-line]")).toContainText("212-555-0134");
  await picture(settings, "desktop-voicemail-card");
  expect(server!.seen.some((s) => s.path.endsWith("/voicemail"))).toBe(false);
  await card.getByRole("button", { name: vm.send }).click();
  await expect(card.locator("[data-voicemail-state]")).toContainText(vm.state.sending);
  await expect(card.locator('[data-voicemail-caller="account"]')).toHaveText(vm.callerId.account);
  // Asked for by the main process, with the invitation's token: the two numbers, whole, and nothing else.
  const sent = server!.seen.filter((s) => s.method === "POST" && s.path.endsWith("/voicemail"));
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ path: `/api/messages/${withSpoken!.id}/voicemail`, auth: `Bearer ${TOKEN}`, origin: null });
  expect(JSON.parse(sent[0]!.body)).toEqual({ phone: "4165550142", videophone: "2125550134" });
  // How it went, asked about by the card.
  await expect(card.locator('[data-voicemail-state="delivered"]')).toContainText(vm.state.delivered, { timeout: 15_000 });
  await picture(settings, "desktop-voicemail-delivered");
  await expect(card.getByRole("button", { name: vm.send })).toHaveCount(0);

  // The app quits first, and its process is gone: nothing holds a file open (Windows locks some while it runs), and
  // what it writes as it quits is read too.
  await hook(app, "setQuitAnswer", "quit");
  const proc = app.process();
  const gone = proc.exitCode !== null || proc.signalCode !== null ? Promise.resolve() : exited(app).then(() => {});
  await app.close();
  await gone;
  // The videophone number and its switch are kept in the settings file; their number is in no file of the app's.
  const kept = JSON.parse(readFileSync(join(run!.data, "settings.json"), "utf8")) as { videophone?: unknown };
  expect(kept.videophone).toEqual({ on: true, number: "212 555 0134" });
  const files = readdirSync(run!.data, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  expect(files.length).toBeGreaterThan(0);
  for (const f of files) {
    const path = join(f.parentPath, f.name);
    let text: string;
    try {
      text = readFileSync(path).toString("latin1");
    } catch (e) {
      // Never passed over: a file not read is a file not checked.
      throw new Error(`could not read ${path} after the app quit (${(e as NodeJS.ErrnoException).code ?? String(e)})`, { cause: e });
    }
    for (const theirs of ["4165550142", "416) 555-0142", "416-555-0142"]) expect(text.includes(theirs), path).toBe(false);
  }
});

test("Message mix: a link with only its spoken version sends no clip and uploads nothing; Save audio file and, on a Mac, Share audio file give its MP3; settings shows each link's parts", async () => {
  const mx = strings.mix;
  const { app, page } = await start({ spokenVoices: ["man-4"] });
  // The first: the default (video and text), as today.
  await toCheck(app, page);
  await expect(page.getByRole("switch", { name: mx.video })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("switch", { name: mx.text })).toHaveAttribute("aria-checked", "true");
  await videoButton(page).click();
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  const plain = JSON.parse(server!.seen.find((s) => s.method === "POST" && s.path === "/api/messages")!.body) as Record<string, unknown>;
  expect(Object.keys(plain).sort()).toEqual(["english", "takes", "voiceId"]);
  await expect.poll(() => server!.messages[0]!.received[0] ?? 0).toBeGreaterThan(0);

  // The second: the spoken version alone. Both off waits, with its line.
  await toCheck(app, page);
  await page.getByRole("switch", { name: mx.video }).click();
  await expect(page.getByText(mx.waiting)).toBeVisible();
  await expect(videoButton(page)).toBeDisabled();
  await page.getByRole("switch", { name: strings.spoken.add }).click();
  await page.getByRole("radio", { name: strings.spoken.voices["man-4"].label }).click();
  await page.getByRole("switch", { name: mx.text }).click();
  await expect(page.getByText(mx.waiting)).toHaveCount(0);
  const uploadsBefore = server!.seen.filter((s) => s.path.startsWith("/upload/")).length;
  await hook(app, "setFront", { name: "Slack", pid: 4242 });
  await videoButton(page).click();
  // The link is on the clipboard (Slack is in front): the done panel, which does not call it a video message.
  await expect(page.getByRole("heading", { name: strings.done.linkClipboard })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(strings.spoken.doneAlone.added)).toBeVisible({ timeout: 15_000 });
  const posts = server!.seen.filter((s) => s.method === "POST" && s.path === "/api/messages");
  expect(JSON.parse(posts[1]!.body)).toEqual({ english: ENGLISH, takes: [], voiceId: "man-4", text: false });
  const alone = server!.messages[1]!;
  expect(alone).toMatchObject({ video: false, text: false, uploads: 0 });
  // Nothing went to the video host for it.
  expect(server!.seen.filter((s) => s.path.startsWith("/upload/")).length).toBe(uploadsBefore);
  await picture(page, "desktop-done-spoken-alone");

  // Save audio file: the stand-in dialog's file holds the MP3, from the link's own route.
  await page.getByRole("button", { name: mx.save }).click();
  await expect(page.getByText(mx.saved)).toBeVisible();
  const files = await hook(app, "audioFiles");
  expect(files.saved).toEqual([join(run!.data, mx.audioFile)]);
  expect(readFileSync(files.saved[0]!).equals(FAKE_MP3)).toBe(true);
  expect(server!.seen.filter((s) => s.path === `${new URL(alone.url).pathname}/audio`)).toHaveLength(1);
  // A dialog closed saves nothing and says nothing.
  await hook(app, "closeAudioDialog", true);
  await page.getByRole("button", { name: mx.save }).click();
  await expect(page.getByText(mx.saved)).toHaveCount(0);
  await hook(app, "closeAudioDialog", false);
  // Share audio file: only on a Mac; the stand-in share menu gets a file of the MP3's size, named as saved.
  const share = page.getByRole("button", { name: mx.share });
  if (process.platform === "darwin") {
    await share.click();
    await expect.poll(async () => (await hook(app, "audioFiles")).shared).toHaveLength(1);
    const [shared] = (await hook(app, "audioFiles")).shared;
    expect(shared!.bytes).toBe(FAKE_MP3.length);
    expect(shared!.path.endsWith(`/${mx.audioFile}`)).toBe(true);
    expect(shared!.path.startsWith(run!.data)).toBe(false);
  } else await expect(share).toHaveCount(0);

  // Settings: each row says what its link has; the one without video has no video line, and offers its file.
  await hook(app, "openSettings", "invitation");
  const settings = await pageOf(app, "settings");
  const row = (id: string) => settings.locator(`[data-video-link="${id}"]`);
  await expect(row(alone.id).locator("[data-parts]")).toHaveText(mx.parts([mx.names.spoken]));
  await expect(row(alone.id).locator("[data-video-state]")).toHaveCount(0);
  // A row without video is never called a video message, in its words or in any control's name.
  await expect(row(alone.id)).not.toContainText(/video message/i);
  const labels = await row(alone.id).locator("[aria-label]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
  expect(labels.filter((l) => /video message/i.test(l))).toEqual([]);
  expect(labels).toContain(t.linkNoVideo);
  await expect(row(server!.messages[0]!.id).locator("[data-parts]")).toHaveText(mx.parts([mx.names.video, mx.names.text]));
  await expect(row(server!.messages[0]!.id).getByRole("button", { name: mx.save })).toHaveCount(0);
  await row(alone.id).getByRole("button", { name: mx.save }).click();
  await expect(row(alone.id).getByText(mx.saved)).toBeVisible();
  await expect(row(alone.id).getByRole("button", { name: mx.share })).toHaveCount(process.platform === "darwin" ? 1 : 0);
  await picture(settings, "desktop-list-mixes");
  // Delete asks in words for a link without video.
  await row(alone.id).getByRole("button", { name: t.delete }).click();
  await expect(row(alone.id).getByText(t.confirmNoVideo)).toBeVisible();
});

test("Voicemail from the check waits for Send and the audio, delivers once, and never types or uploads the take", async () => {
  const vm = strings.voicemail;
  const sp = strings.spoken;
  const { app, page } = await start({ spokenVoices: ["man-4"], voicemail: true, spokenHeld: true });
  await toCheck(app, page, false);
  await page.getByRole("button", { name: vm.destination }).click();
  const card = page.locator("[data-direct-voicemail]");
  await expect(card.locator("[data-voicemail-english]")).toHaveText(ENGLISH);
  await card.getByLabel(vm.phone).fill("4165550142");
  const send = card.getByRole("button", { name: vm.send });
  await expect(send).toBeDisabled();
  await card.getByRole("radio", { name: sp.voices["man-4"].label }).click();
  await card.getByRole("button", { name: sp.keep }).click();
  await expect(send).toBeEnabled();
  // Closing the voice picker shrinks the native window. Check the button is still on screen.
  await expect(card).toHaveCount(1);
  await expect(send).toBeInViewport({ ratio: 1 });
  await expect.poll(() => page.evaluate(() => Math.abs(window.innerHeight - document.querySelector("#panel")!.getBoundingClientRect().height))).toBeLessThan(2);
  await picture(page, "desktop-direct-voicemail");
  expect(server!.messages).toHaveLength(0);
  const sent = () => server!.seen.filter((s) => s.method === "POST" && s.path.endsWith("/voicemail"));
  await send.click();
  await expect.poll(() => server!.heldSpoken()).toBe(1);
  expect(sent()).toHaveLength(0);
  server!.letSpokenGo();
  await expect(card.locator('[data-voicemail-state="delivered"]')).toContainText(vm.state.delivered, { timeout: 15_000 });
  expect(server!.messages).toEqual([expect.objectContaining({
    english: ENGLISH, video: false, text: false, uploads: 0, voiceIds: ["man-4"],
  })]);
  expect(sent()).toHaveLength(1);
  expect(sent()[0]).toMatchObject({ path: `/api/messages/${server!.messages[0]!.id}/voicemail`, auth: `Bearer ${TOKEN}` });
  expect(JSON.parse(sent()[0]!.body)).toEqual({ phone: "4165550142", videophone: null });
  expect(await hook(app, "keystrokes")).toEqual([]);
  await card.getByRole("button", { name: vm.close }).click();
  await expect(page.getByRole("button", { name: vm.destination })).toBeVisible();
});
