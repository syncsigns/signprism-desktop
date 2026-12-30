// The app with neither an invitation nor keys, an invitation's code typed or brought by a link, and translation through
// our server, in the built app (src/main/connection.ts, backendHost.ts, deepLink.ts). Our server is a fake one of the
// test's own, on this computer's loopback: nothing here reaches a real host. The token is made up, and it is kept with
// the e2e run's stand-in for the system's safeStorage, never in the real keychain.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { strings } from "@signtype/core";
import { hook, launch, pageOf, panelMode, stageOf, tapSignKey } from "./launch";
import type { Launched } from "./launch";
import { ENGLISH, fakeServer, TOKEN } from "./fakeServer";

const KEYS = { signSpeakKey: "s8k_sk_made_up_for_e2e_000", modelKey: "sk-ant-made-up-for-e2e-000" };

let run: Launched | undefined;
let server: Awaited<ReturnType<typeof fakeServer>> | undefined;
test.afterEach(async () => {
  await run?.close();
  await server?.close();
  run = undefined;
  server = undefined;
});

const claims = () => server!.seen.filter((s) => s.path === "/api/invitations/claim");

test("with neither an invitation nor keys, the sign key opens the code box, never the camera; each refusal has its own words", async () => {
  server = await fakeServer({ practice: false });
  run = await launch({ hosted: server.url });
  const { page } = run;
  await tapSignKey(run.app);
  await expect(page.locator("[data-invitation='ask']")).toBeVisible();
  await expect(page.getByRole("heading", { name: strings.invitation.title })).toBeVisible();
  expect(await stageOf(page)).toBe("idle");
  await expect.poll(() => panelMode(run!.app)).toBe("focused");
  // The field has the keyboard.
  await expect(page.getByLabel(strings.invitation.label)).toBeFocused();

  const field = page.getByLabel(strings.invitation.label);
  const use = page.getByRole("button", { name: strings.invitation.use });
  for (const [code, words] of [
    ["ABCD", strings.invitation.refused.format],
    ["WXYZ-WXYZ", strings.invitation.refused.wrong],
    ["UXYZ-WXYZ", strings.invitation.refused.used],
    ["TXYZ-WXYZ", strings.invitation.refused.too_many_tries],
  ] as const) {
    await field.fill(code);
    await use.click();
    await expect(page.locator("[data-refused]")).toHaveText(words);
  }
  // A code that is not one never reached the server.
  expect(claims().map((c) => JSON.parse(c.body).code)).toEqual(["WXYZ-WXYZ", "UXYZ-WXYZ", "TXYZ-WXYZ"]);
  // Escape closes it; nothing was kept.
  await page.keyboard.press("Escape");
  await expect.poll(() => panelMode(run!.app)).toBe("hidden");
  expect(() => readFileSync(join(run!.data, "secrets.json"))).toThrow();
});

test("no connection says so", async () => {
  run = await launch({ hosted: true });
  await tapSignKey(run.app);
  await run.page.getByLabel(strings.invitation.label).fill("abcd efgh");
  await run.page.getByRole("button", { name: strings.invitation.use }).click();
  await expect(run.page.locator("[data-refused]")).toHaveText(strings.invitation.refused.network);
});

test("a typed code is claimed, its token kept encrypted, and a take then goes to our server with it and is typed", async () => {
  server = await fakeServer({ practice: false });
  run = await launch({ hosted: server.url });
  const { page, app } = run;
  await tapSignKey(app);
  await page.getByLabel(strings.invitation.label).fill("abcd efgh");
  await page.getByRole("button", { name: strings.invitation.use }).click();
  await expect(page.locator("[data-invitation='added']")).toBeVisible();
  expect(claims().map((c) => JSON.parse(c.body).code)).toEqual(["ABCD-EFGH"]);
  // Kept, and not as plain text.
  const kept = readFileSync(join(run.data, "secrets.json"), "utf8");
  expect(kept).not.toContain(TOKEN);
  expect(kept).not.toContain(Buffer.from(TOKEN).toString("base64"));
  // The page never holds it.
  expect(await page.evaluate(() => JSON.stringify(Object.keys(window.stt)))).not.toContain("token");
  await expect(page.locator("#panel")).toHaveAttribute("data-mode", "invitation");

  await page.getByRole("button", { name: strings.invitation.sign }).click();
  const done = page.getByRole("button", { name: strings.camera.done });
  await expect(done).toBeEnabled();
  // From Sign now the keyboard is on Done, as from the sign key.
  await expect(done).toBeFocused();
  await expect(page.locator("[data-practice]")).toHaveCount(0);
  await page.waitForTimeout(600);
  await tapSignKey(app);
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 20_000 }).toHaveLength(1);
  const [paste] = await hook(app, "keystrokes");
  expect(paste!.clipboard).toBe(ENGLISH);

  // Every request after the claim carried the token, from the main process: no page origin, no cookie.
  const after = server.seen.filter((s) => s.path !== "/api/invitations/claim");
  expect(after.map((s) => s.path)).toEqual(expect.arrayContaining(["/api/me", "/api/takes/translate", "/api/shape"]));
  for (const s of after) {
    expect(s.auth).toBe(`Bearer ${TOKEN}`);
    expect(s.origin).toBeNull();
  }
  // The claim itself went without one.
  expect(claims()[0]!.auth).toBeNull();
});

test("a link asks before anything is claimed, and asks again before it replaces an invitation in use", async () => {
  server = await fakeServer({ practice: false });
  run = await launch({ hosted: server.url });
  const { page, app } = run;
  // Not a link to an invitation: nothing shows.
  await hook(app, "link", "signprism://other?code=ABCD-EFGH");
  await page.waitForTimeout(300);
  expect(await panelMode(app)).toBe("hidden");

  await hook(app, "link", "signprism://claim?code=abcd-efgh");
  await expect(page.locator("[data-invitation='link']")).toBeVisible();
  await expect(page.getByText(strings.invitation.link.body)).toBeVisible();
  await expect(page.locator("[data-code]")).toHaveText("ABCD-EFGH");
  await expect.poll(() => panelMode(app)).toBe("focused");
  expect(claims()).toHaveLength(0);
  // With none in use, nothing is replaced: the keyboard is on Yes, as before.
  await expect(page.getByRole("button", { name: strings.invitation.link.yes })).toBeFocused();
  await page.getByRole("button", { name: strings.invitation.link.yes }).click();
  await expect(page.locator("[data-invitation='added']")).toBeVisible();
  expect(claims()).toHaveLength(1);
  await page.getByRole("button", { name: strings.invitation.close }).click();
  await expect.poll(() => panelMode(app)).toBe("hidden");

  // Another link, with an invitation in use: it says it replaces it, the keyboard is on Not now (the safe choice),
  // so a stray Enter keeps the invitation in use, and Not now claims nothing.
  await hook(app, "link", "signprism://claim?code=AXYZ-WXYZ");
  await expect(page.getByText(strings.invitation.link.replaces)).toBeVisible();
  await expect(page.getByRole("button", { name: strings.invitation.link.no })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => panelMode(app)).toBe("hidden");
  expect(claims()).toHaveLength(1);
  await hook(app, "link", "signprism://claim?code=AXYZ-WXYZ");
  await expect(page.getByText(strings.invitation.link.replaces)).toBeVisible();
  await page.getByRole("button", { name: strings.invitation.link.no }).click();
  await expect.poll(() => panelMode(app)).toBe("hidden");
  expect(claims()).toHaveLength(1);
});

for (const classic of [false, true]) {
  // Windows' classic scrollbars take room beside the words; a Mac's do not. The box and its button hold still either way.
  test(`the first run has the code box when there is neither an invitation nor keys${classic ? ", with Windows' classic scrollbars" : ""}`, async () => {
    server = await fakeServer({ practice: false });
    run = await launch({ hosted: server.url, settings: { firstRunDone: false }, classicScrollbars: classic });
    const { pageOf } = await import("./launch");
    const first = await pageOf(run.app, "first-run");
    await expect(first.getByRole("heading", { name: strings.invitation.firstRun.heading })).toBeVisible();
    await first.getByLabel(strings.invitation.label).fill("ABCD-EFGH");
    await first.getByRole("button", { name: strings.invitation.use }).click({ timeout: 5_000 });
    await expect(first.getByText(strings.invitation.added)).toBeVisible();
    await expect(run.page.locator("#panel")).toHaveAttribute("data-mode", "invitation");
    // One height while the code box was there: the window did not go round resizing itself.
    expect(new Set(await hook(run.app, "firstRunSizes")).size).toBeLessThanOrEqual(2);
  });
}

test("in practice the sample goes to the check with the note, never typed, whatever the setting", async () => {
  server = await fakeServer({ practice: true });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  const { page, app } = run;
  await tapSignKey(app);
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  // Known to be practice: the camera panel says so.
  await expect(page.locator("[data-practice]")).toHaveText(strings.invitation.practice);
  await page.waitForTimeout(600);
  await tapSignKey(app);
  await expect.poll(() => stageOf(page), { timeout: 20_000 }).toBe("check");
  await expect(page.locator("[data-practice]")).toBeVisible();
  expect(await hook(app, "keystrokes")).toHaveLength(0);
});

test("while the allowance has not answered the panel claims neither way; a practice sample still gets the note and is not typed", async () => {
  // The first read fails, the next is slow: the take ends before any allowance is known.
  server = await fakeServer({ practice: true, meFails: 1 });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  const { page, app } = run;
  await expect.poll(() => server!.seen.filter((s) => s.path === "/api/me").length).toBeGreaterThan(0);
  server.state.meDelayMs = 30_000;
  await tapSignKey(app);
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  // Not known: no note, and no English while signing.
  await expect(page.locator("[data-practice]")).toHaveCount(0);
  await page.waitForTimeout(600);
  await tapSignKey(app);
  await expect.poll(() => stageOf(page), { timeout: 20_000 }).toBe("check");
  await expect(page.locator("[data-practice]")).toHaveText(strings.invitation.practice);
  expect(await hook(app, "keystrokes")).toHaveLength(0);
  expect(server.seen.filter((s) => s.path === "/api/live")).toHaveLength(0);
});

test("a refused invitation shows the code box in the panel, and a new code replaces it with no question", async () => {
  server = await fakeServer({ practice: false });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  const { page, app } = run;
  await tapSignKey(app);
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  // Revoked while the take is under way: its English is refused.
  server.state.revoked = true;
  await page.waitForTimeout(600);
  await tapSignKey(app);
  await expect(page.locator("[data-invitation='ask'][data-why='ended']")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel(strings.invitation.label)).toBeFocused();
  await expect(page.getByText(strings.invitation.ended.title)).toBeVisible();
  // Kept until a new code is accepted; a wrong one changes nothing.
  await page.getByLabel(strings.invitation.label).fill("WXYZ-WXYZ");
  await page.getByRole("button", { name: strings.invitation.use }).click();
  await expect(page.locator("[data-refused]")).toHaveText(strings.invitation.refused.wrong);
  server.state.revoked = false;
  await page.getByLabel(strings.invitation.label).fill("ABCD-EFGH");
  await page.getByRole("button", { name: strings.invitation.use }).click();
  await expect(page.locator("[data-invitation='added']")).toBeVisible();
  expect(await page.getByText(strings.invitation.refused.inUse).count()).toBe(0);
});

test("an invitation with no time left says so plainly at the next open, with the same box", async () => {
  server = await fakeServer({ practice: false, remaining: 0 });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  const { page, app } = run;
  await expect.poll(() => server!.seen.filter((s) => s.path === "/api/me").length).toBeGreaterThan(0);
  await tapSignKey(app);
  await expect(page.locator("[data-invitation='ask'][data-why='spent']")).toBeVisible();
  await expect(page.getByText(strings.invitation.spent.title)).toBeVisible();
  await expect(page.getByLabel(strings.invitation.label)).toBeFocused();
  expect(server.seen.filter((s) => s.path === "/api/takes/translate")).toHaveLength(0);
  server.state.remaining = 300;
  await page.getByLabel(strings.invitation.label).fill("ABCD-EFGH");
  await page.getByRole("button", { name: strings.invitation.use }).click();
  await expect(page.locator("[data-invitation='added']")).toBeVisible();
});

test("a link while on own keys says the keys stay in use, and they do once the invitation is added", async () => {
  server = await fakeServer({ practice: false });
  run = await launch({ hosted: server.url, secrets: KEYS, settings: { mode: "ownKeys" } });
  const { page, app } = run;
  await expect(page.locator("#panel")).toHaveAttribute("data-mode", "ownKeys");
  await hook(app, "link", "signprism://claim?code=ABCD-EFGH");
  await expect(page.getByText(strings.invitation.link.replacesKeys)).toBeVisible();
  await page.getByRole("button", { name: strings.invitation.link.yes }).click();
  await expect(page.locator("[data-invitation='added']")).toBeVisible();
  // The panel was made again with the invitation added: still on the keys.
  await expect.poll(() => server!.seen.filter((s) => s.path === "/api/me").length).toBeGreaterThan(0);
  await expect(page.locator("#panel")).toHaveAttribute("data-mode", "ownKeys");
  expect(claims()).toHaveLength(1);
  expect(server.seen.filter((s) => /^\/api\/(takes|live)(\/|$)/.test(s.path))).toHaveLength(0);
});

/**
 * Sign-Speak and the model provider, made up, in the app's main process: every request to them is kept and answered
 * here, so nothing reaches either. A take sent to Sign-Speak is recognized as SIGNED; anything else is answered 503 (no
 * live session). Our fake server's requests go on as before.
 */
async function stubProviders(app: Launched["app"]) {
  await app.evaluate(() => {
    const real = globalThis.fetch;
    const asked: string[] = [];
    (globalThis as { providersAsked?: string[] }).providersAsked = asked;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.host !== "api.sign-speak.com" && url.host !== "api.anthropic.com") return real(input, init);
      const at = `${init?.method ?? (input instanceof Request ? input.method : "GET")} ${url.host}${url.pathname}`;
      asked.push(at);
      if (at === "POST api.sign-speak.com/v1/sign/translations") {
        return Response.json({ id: "slrtx_e2e_1", status: "completed", segments: [{ id: "seg_1", text: "Signed on my own key.", start: 0.2, end: 1.2 }], confidence: 0.92, usage: { input_seconds: 2 } });
      }
      return new Response(JSON.stringify({ error: { message: "made up" } }), { status: 503, headers: { "content-type": "application/json" } });
    };
  });
}
const providersAsked = (app: Launched["app"]) => app.evaluate(() => (globalThis as { providersAsked?: string[] }).providersAsked ?? []);

test("an invitation with no time left and no key saved: the box says a person's own Sign-Speak key works too, and leads to that setting", async () => {
  server = await fakeServer({ practice: false, remaining: 0 });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  const { page, app } = run;
  await expect.poll(() => server!.seen.filter((s) => s.path === "/api/me").length).toBeGreaterThan(0);
  await tapSignKey(app);
  await expect(page.locator("[data-invitation='ask'][data-why='spent']")).toBeVisible();
  await expect(page.locator("[data-own-key-instead]")).toContainText(strings.ownKeys.instead.line);
  await page.getByRole("button", { name: strings.ownKeys.instead.open }).click();
  const settings = await pageOf(app, "settings");
  await expect(settings.getByRole("heading", { name: strings.settings.sections.ownKeys, level: 1 })).toBeVisible();
  await expect(page.locator("[data-invitation]")).toHaveCount(0);
});

test("with neither an invitation nor keys: the code box says a person's own Sign-Speak key works too, and leads to that setting", async () => {
  server = await fakeServer({ practice: false });
  run = await launch({ hosted: server.url });
  const { page, app } = run;
  await tapSignKey(app);
  await expect(page.locator("[data-invitation='ask']")).toBeVisible();
  await expect(page.locator("[data-invitation='ask']")).not.toHaveAttribute("data-why");
  await expect(page.locator("[data-own-key-instead]")).toContainText(strings.ownKeys.instead.line);
  await page.getByRole("button", { name: strings.ownKeys.instead.open }).click();
  const settings = await pageOf(app, "settings");
  await expect(settings.getByRole("heading", { name: strings.settings.sections.ownKeys, level: 1 })).toBeVisible();
  await expect(page.locator("[data-invitation]")).toHaveCount(0);
});

test("with a Sign-Speak key saved and no invitation: the sign key opens the camera, with no code box and no line about a key", async () => {
  server = await fakeServer({ practice: false });
  run = await launch({ hosted: server.url, secrets: { signSpeakKey: KEYS.signSpeakKey } });
  const { page, app } = run;
  await stubProviders(app);
  await expect(page.locator("#panel")).toHaveAttribute("data-mode", "ownKeys");
  await tapSignKey(app);
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  expect(await page.locator("[data-invitation]").count()).toBe(0);
  expect(await page.locator("[data-own-key-instead]").count()).toBe(0);
  await page.keyboard.press("Escape");
});

test("an invitation with no time left and a Sign-Speak key saved: the key takes over, no box shows, and our server is asked for no take", async () => {
  server = await fakeServer({ practice: false, remaining: 0 });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN, signSpeakKey: KEYS.signSpeakKey } });
  const { page, app } = run;
  await stubProviders(app);
  // The invitation's answer comes at load: the panel moves to the key by itself.
  await expect(page.locator("#panel")).toHaveAttribute("data-mode", "ownKeys");
  await tapSignKey(app);
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  expect(await page.locator("[data-invitation]").count()).toBe(0);
  // English as the person signs goes to Sign-Speak on the key (made up here, and refused), never by our server.
  await expect.poll(() => providersAsked(app)).toContain("POST api.sign-speak.com/v1/realtime/client_secrets");
  await page.keyboard.press("Escape");
  expect(server.seen.filter((s) => /^\/api\/(takes|live)(\/|$)/.test(s.path))).toHaveLength(0);
});

const credit = () => server!.seen.filter((s) => /^\/api\/(takes|live)(\/|$)/.test(s.path)).map((s) => s.path);
const recognized = async (app: Launched["app"]) => (await providersAsked(app)).filter((a) => a === "POST api.sign-speak.com/v1/sign/translations");

test("an invitation chosen over a saved key runs out as the camera opens: the take goes on the key with no box, and is typed once", async () => {
  server = await fakeServer({ practice: false, remaining: 300 });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN, signSpeakKey: KEYS.signSpeakKey }, settings: { mode: "invitation" } });
  const { page, app } = run;
  await stubProviders(app);
  await expect(page.locator("#panel")).toHaveAttribute("data-mode", "invitation");
  await expect.poll(() => server!.seen.filter((s) => s.path === "/api/me").length).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  // Two seconds left: too few for a live session, which our server refuses; that refusal moves the app to the key.
  server.state.remaining = 2;
  await tapSignKey(app);
  await expect(page.locator("#panel")).toHaveAttribute("data-mode", "ownKeys");
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  expect(await page.locator("[data-invitation]").count()).toBe(0);
  await page.waitForTimeout(600);
  await tapSignKey(app);
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  // The recording went to Sign-Speak once, on the key; our server was asked for a live session once, and no take.
  expect(await recognized(app)).toHaveLength(1);
  expect(credit()).toEqual(["/api/live"]);
  await page.waitForTimeout(1000);
  expect(await hook(app, "keystrokes")).toHaveLength(1);
});

/** The panel's events (e2eHooks.ts) from `from` on: stages reported to main, camera on and off, focus, keystrokes. */
const eventsFrom = async (app: Launched["app"], from: number) => (await hook(app, "events")).slice(from);
const eventCount = async (app: Launched["app"]) => (await hook(app, "events")).length;

test("a take refused for time after Done, with a key saved: no error stage, no camera, the panel never takes the keyboard; the same recording goes once on the key and is typed once", async () => {
  server = await fakeServer({ practice: false, remaining: 300 });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN, signSpeakKey: KEYS.signSpeakKey }, settings: { mode: "invitation" } });
  const { page, app } = run;
  await stubProviders(app);
  await expect.poll(() => server!.seen.filter((s) => s.path === "/api/me").length).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await tapSignKey(app);
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  await page.waitForTimeout(600);
  // Used up elsewhere while signing: our server refuses the recording after Done.
  server.state.remaining = 0;
  const done = await eventCount(app);
  await tapSignKey(app);
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  await page.waitForTimeout(1000);
  const after = await eventsFrom(app, done);
  const untilTyped = after.slice(0, after.indexOf("key"));
  // Every stage main was told after Done (each report, a resize's too), in order with repeats folded: the take's own
  // camera panel while its recording stops, then translating once, through the refusal and the resend, and on to the
  // English typed. Never the error, and never the camera panel again.
  const stages = untilTyped.filter((e) => e.startsWith("stage:")).filter((e, i, all) => e !== all[i - 1]);
  const fromTranslating = stages.slice(stages.indexOf("stage:translating"));
  expect(fromTranslating[0]).toBe("stage:translating");
  expect(fromTranslating.filter((e) => e === "stage:translating")).toHaveLength(1);
  expect(fromTranslating.filter((e) => !["stage:translating", "stage:shaping", "stage:sending"].includes(e))).toEqual([]);
  expect(after).not.toContain("stage:error");
  expect(after.filter((e, i) => e === "stage:camera" || (e === "stage:signing" && after.slice(0, i).includes("stage:translating")))).toEqual([]);
  // The camera never opened again after Done, and the window was never given the keyboard before the English was typed.
  expect(after.filter((e) => e === "camera:on")).toEqual([]);
  expect(untilTyped.filter((e) => e === "focus")).toEqual([]);
  expect(after.filter((e) => e === "key")).toHaveLength(1);
  await expect(page.locator("#panel")).toHaveAttribute("data-mode", "ownKeys");
  // The invitation was asked once for the recording, and refused; the key got it once.
  expect(credit().filter((p) => p === "/api/takes/translate")).toHaveLength(1);
  expect(await recognized(app)).toHaveLength(1);
  expect(await page.locator("[data-invitation]").count()).toBe(0);
  expect(await hook(app, "tray")).toMatchObject({ camera: false });
  expect(await hook(app, "keystrokes")).toHaveLength(1);
});

for (const withKey of [false, true]) {
  test(`${withKey ? "a key saved" : "no key"}: a read of 0 made at the open while our server holds the clip's seconds neither ends the clip nor cuts it; it runs to the 8 seconds known before`, async () => {
    server = await fakeServer({ practice: false, remaining: 8 });
    run = await launch({ hosted: server.url, secrets: withKey ? { invitationToken: TOKEN, signSpeakKey: KEYS.signSpeakKey } : { invitationToken: TOKEN }, ...(withKey ? { settings: { mode: "invitation" } } : {}) });
    const { page, app } = run;
    await stubProviders(app);
    const reads = () => server!.seen.filter((s) => s.path === "/api/me").length;
    await expect.poll(reads).toBeGreaterThan(0);
    await page.waitForTimeout(500);
    const readsBefore = reads();
    // The live session's request is slow, and while it waits our server holds the clip's seconds. The read the tap
    // makes is answered a moment late, while that request is under way: it says 0.
    server.state.liveDelayMs = 3000;
    server.state.liveHolds = true;
    server.state.meDelayMs = 500;
    const from = await eventCount(app);
    const tapped = Date.now();
    await tapSignKey(app);
    await expect.poll(reads).toBeGreaterThan(readsBefore);
    server.state.meDelayMs = 0;
    // No Done: the clip ends by itself at its cap, the 8 seconds known before it began, and is typed.
    await expect.poll(() => hook(app, "keystrokes"), { timeout: 30_000 }).toHaveLength(1);
    expect(Date.now() - tapped).toBeGreaterThan(7000);
    const after = await eventsFrom(app, from);
    // No box (it shows as the notice does), no error, and the clip was not ended and opened again.
    expect(after.filter((e) => e === "stage:notice" || e === "stage:error")).toEqual([]);
    expect(after.filter((e) => e === "camera:on")).toHaveLength(1);
    await expect(page.locator("#panel")).toHaveAttribute("data-mode", "invitation");
    expect(credit()).toEqual(["/api/live", "/api/takes/translate"]);
    expect(await providersAsked(app)).toEqual([]);
  });
}

test("a key saved and 2 seconds left, as read with nothing open: the tap still opens the camera, our server refuses the live session, and the clip goes on the key, no longer held to 3 seconds", async () => {
  server = await fakeServer({ practice: false, remaining: 2 });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN, signSpeakKey: KEYS.signSpeakKey }, settings: { mode: "invitation" } });
  const { page, app } = run;
  await stubProviders(app);
  await expect.poll(() => server!.seen.filter((s) => s.path === "/api/me").length).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  // 2 seconds is not used up: the app stays on the invitation until our server itself refuses it.
  await expect(page.locator("#panel")).toHaveAttribute("data-mode", "invitation");
  // Our server's refusal of the live session comes once the hands are up, so the clip itself goes on to the key.
  server.state.liveDelayMs = 1500;
  const from = await eventCount(app);
  await tapSignKey(app);
  // The 3-second floor: with 2 seconds read and no floor, the tap would open nothing.
  await expect.poll(() => eventsFrom(app, from)).toContain("camera:on");
  await expect(page.locator("#panel")).toHaveAttribute("data-mode", "ownKeys");
  // The clip goes on, on the key: past the 3 seconds it began with, it is still being signed.
  await page.waitForTimeout(4500);
  expect(await hook(app, "keystrokes")).toHaveLength(0);
  expect(await stageOf(page)).toBe("signing");
  await tapSignKey(app);
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  expect(await recognized(app)).toHaveLength(1);
  expect(credit()).toEqual(["/api/live"]);
  expect((await eventsFrom(app, from)).filter((e) => e === "camera:on")).toHaveLength(1);
});

test("a take refused for time after Done with no key saved: as before, nothing is typed and the code box says the time is used up", async () => {
  server = await fakeServer({ practice: false, remaining: 300 });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  const { page, app } = run;
  await stubProviders(app);
  await expect.poll(() => server!.seen.filter((s) => s.path === "/api/me").length).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await tapSignKey(app);
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  await page.waitForTimeout(600);
  server.state.remaining = 0;
  await tapSignKey(app);
  await expect(page.locator("[data-invitation='ask'][data-why='spent']")).toBeVisible();
  await expect.poll(() => panelMode(app)).toBe("focused");
  expect(credit().filter((p) => p === "/api/takes/translate")).toHaveLength(1);
  expect(await providersAsked(app)).toEqual([]);
  expect(await hook(app, "keystrokes")).toHaveLength(0);
});

test("with a key saved, a clip on the invitation is still cut at the invitation's seconds, and goes to our server, not the key", async () => {
  server = await fakeServer({ practice: false, remaining: 4 });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN, signSpeakKey: KEYS.signSpeakKey }, settings: { mode: "invitation" } });
  const { page, app } = run;
  await stubProviders(app);
  await expect.poll(() => server!.seen.filter((s) => s.path === "/api/me").length).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await tapSignKey(app);
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  const opened = Date.now();
  // No Done: the clip ends by itself at the 4 seconds left, as it would with no key.
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  expect(Date.now() - opened).toBeLessThan(12_000);
  await expect(page.locator("#panel")).toHaveAttribute("data-mode", "invitation");
  expect(credit()).toEqual(["/api/live", "/api/takes/translate"]);
  expect(await providersAsked(app)).toEqual([]);
});

test("with the hand tracker and no hands in the picture, a tap-tap shows no hands and sends nothing", async () => {
  test.setTimeout(120_000);
  server = await fakeServer({ practice: false });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN }, hands: true });
  const { page, app } = run;
  // The tracker is made while the page is idle, before the first tap.
  await page.waitForTimeout(8_000);
  await tapSignKey(app);
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  await expect(page.locator("[data-hands='watching']")).toBeVisible({ timeout: 2_000 });
  // A tap-tap as a person makes it by accident: shorter than that, the recording holds no video at all.
  await page.waitForTimeout(600);
  await tapSignKey(app);
  await expect.poll(() => stageOf(page)).toBe("noHands");
  await expect(page.getByRole("heading", { name: strings.noHands.title })).toBeVisible();
  // The panel's open asked for a live grant only (the fake gives none); no take was sent, and no live call made.
  expect(server.seen.filter((s) => s.path === "/api/takes/translate" || (s.path.startsWith("/api/live") && s.path !== "/api/live"))).toHaveLength(0);
  expect(await hook(app, "keystrokes")).toHaveLength(0);
});

/** No window of the app is shown or has the keyboard. */
const nothingShown = (app: Launched["app"]) =>
  app.evaluate(({ BrowserWindow }) => ({
    visible: BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length,
    focused: BrowserWindow.getFocusedWindow() !== null,
  }));

for (const [name, change] of [
  ["refused (401)", { revoked: true }],
  ["with no time left", { remaining: 0 }],
] as const) {
  test(`an invitation ${name} at launch shows nothing and takes no keyboard until the tap`, async () => {
    server = await fakeServer({ practice: false, ...change });
    run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
    const { page, app } = run;
    await expect.poll(() => server!.seen.filter((s) => s.path === "/api/me").length).toBeGreaterThan(0);
    await page.waitForTimeout(1500);
    expect(await panelMode(app)).toBe("hidden");
    expect(await nothingShown(app)).toEqual({ visible: 0, focused: false });
    // At the tap the server is asked again, once, and the box shows.
    const reads = server.seen.filter((s) => s.path === "/api/me").length;
    await tapSignKey(app);
    await expect(page.locator("[data-invitation='ask'][data-why]")).toBeVisible();
    expect(server.seen.filter((s) => s.path === "/api/me").length).toBe(reads + 1);
  });
}

for (const [name, bad, good] of [
  ["time added after it was used up", { remaining: 0 }, { remaining: 300 }],
  ["a refusal that later turns good", { revoked: true }, { revoked: false }],
] as const) {
  // Once with the answer as quick as the server gives it, and once held past the second the tap waits for it.
  for (const late of [false, true]) {
    test(`${name}: the next tap gives the camera${late ? ", the answer coming after the tap's wait" : ""}`, async () => {
      server = await fakeServer({ practice: false, ...bad });
      run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
      const { page, app } = run;
      // The first tap is for an invitation known to have ended: the launch's read has been answered. A tap before that
      // answer opens the camera and then shows the remaining time. The main process tells the panel of the end before it answers
      // anything after it, so once it says so here, the panel knows.
      await expect.poll(() => page.evaluate(() => window.stt.connection().then((c) => c.ended)), { timeout: 10_000 }).not.toBeNull();
      await tapSignKey(app);
      await expect(page.locator("[data-invitation='ask'][data-why]")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect.poll(() => panelMode(app)).toBe("hidden");
      Object.assign(server.state, good, late ? { meDelayMs: 2_500 } : {});
      await tapSignKey(app);
      // The tap asks our server again. Under load its answer can come after the second the tap waits: the box with the
      // last known state shows first, and the good answer then offers Sign (the late-answer tests below). Either way the
      // camera comes.
      const done = page.getByRole("button", { name: strings.camera.done });
      const sign = page.locator("[data-invitation='added']").getByRole("button", { name: strings.invitation.sign });
      if (late) {
        // Held past the wait: the last known state's box first, then Sign once the answer comes.
        await expect(page.locator("[data-invitation='ask'][data-why]")).toBeVisible();
        await expect(sign).toBeVisible({ timeout: 10_000 });
      } else await expect(done.or(sign)).toBeVisible({ timeout: 10_000 });
      if (await sign.isVisible()) await sign.click();
      await expect(done).toBeEnabled();
      expect(await page.locator("[data-invitation]").count()).toBe(0);
    });
  }
}

test("while practice is not known, the camera panel promises neither typing nor the check", async () => {
  server = await fakeServer({ practice: true, meDelayMs: 30_000 });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN }, settings: { fallback: { style: "message", after: "type", language: "en" } } });
  const { page, app } = run;
  await tapSignKey(app);
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  await expect(page.getByText(strings.camera.then.either, { exact: false })).toBeVisible();
});

test("known used up and the server slow to answer: the tap shows the box with the last known state within about a second", async () => {
  server = await fakeServer({ practice: false, remaining: 0 });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  const { page, app } = run;
  await expect.poll(() => server!.seen.filter((s) => s.path === "/api/me").length).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  server.state.meDelayMs = 30_000;
  const tapped = Date.now();
  await tapSignKey(app);
  await expect(page.locator("[data-invitation='ask'][data-why='spent']")).toBeVisible({ timeout: 3_000 });
  expect(Date.now() - tapped).toBeLessThan(2_500);
});

test("the hand tracker is made ahead only once the app can translate", async () => {
  server = await fakeServer({ practice: false });
  run = await launch({ hosted: server.url, hands: true });
  const { page, app } = run;
  // Neither an invitation nor keys: nothing is loaded ahead.
  await page.waitForTimeout(4_000);
  expect(await hook(app, "handsAsked")).toBe(0);
  await tapSignKey(app);
  await page.getByLabel(strings.invitation.label).fill("ABCD-EFGH");
  await page.getByRole("button", { name: strings.invitation.use }).click();
  await expect(page.locator("[data-invitation='added']")).toBeVisible();
  // An invitation: it is made while the page is idle, before any take.
  await expect.poll(() => hook(app, "handsAsked"), { timeout: 10_000 }).toBeGreaterThan(0);
});

for (const how of ["Escape", "Cancel"] as const) {
  test(`a tap on an invitation known to have ended shows the panel at once while it asks again; after ${how} the answer opens nothing`, async () => {
    server = await fakeServer({ practice: false, remaining: 0 });
    run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
    const { page, app } = run;
    await expect.poll(() => server!.seen.filter((s) => s.path === "/api/me").length).toBeGreaterThan(0);
    await page.waitForTimeout(500);
    // The answer will be good, but late: past the second the tap waits.
    Object.assign(server.state, { meDelayMs: 2_000, remaining: 300 });
    const tapped = Date.now();
    await tapSignKey(app);
    await expect(page.locator("[data-invitation='checking']")).toBeVisible();
    expect(Date.now() - tapped).toBeLessThan(700);
    await expect(page.getByText(strings.invitation.checkingLine)).toBeVisible();
    await expect.poll(() => panelMode(app)).toBe("focused");
    if (how === "Escape") await page.keyboard.press("Escape");
    else await page.getByRole("button", { name: strings.panel.cancel }).click();
    await expect.poll(() => panelMode(app)).toBe("hidden");
    // The timer and the late answer both pass: nothing opens, and no camera.
    await page.waitForTimeout(2_600);
    expect(await panelMode(app)).toBe("hidden");
    expect(await stageOf(page)).toBe("idle");
    expect(await page.locator("[data-invitation]").count()).toBe(0);
  });
}

test("the box shown because no answer came in time says so and offers Sign when the late answer is good", async () => {
  server = await fakeServer({ practice: false, remaining: 0 });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  const { page, app } = run;
  await expect.poll(() => server!.seen.filter((s) => s.path === "/api/me").length).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  Object.assign(server.state, { meDelayMs: 2_500, remaining: 300 });
  await tapSignKey(app);
  await expect(page.locator("[data-invitation='ask'][data-why='spent']")).toBeVisible();
  // The answer comes: the invitation is good after all.
  await expect(page.locator("[data-invitation='added']")).toBeVisible({ timeout: 4_000 });
  server.state.meDelayMs = 0;
  await page.getByRole("button", { name: strings.invitation.sign }).click();
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
});

test("a code typed in the box shown because no answer came in time is claimed as a replacement, with no question", async () => {
  server = await fakeServer({ practice: false, remaining: 0 });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  const { page, app } = run;
  await expect.poll(() => server!.seen.filter((s) => s.path === "/api/me").length).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  // What the page asks main for, seen at main's door: the claim is answered there, and nothing else changes.
  await app.evaluate(({ ipcMain }) => {
    const asked: unknown[][] = [];
    (globalThis as { claimsAsked?: unknown[][] }).claimsAsked = asked;
    ipcMain.removeHandler("stt:claim");
    ipcMain.handle("stt:claim", (_event, ...args: unknown[]) => {
      asked.push(args);
      return { ok: true };
    });
  });
  Object.assign(server.state, { meDelayMs: 20_000 });
  await tapSignKey(app);
  await expect(page.locator("[data-invitation='ask'][data-why='spent']")).toBeVisible();
  await page.getByLabel(strings.invitation.label).fill("abcd efgh");
  await page.getByRole("button", { name: strings.invitation.use }).click();
  await expect.poll(() => app.evaluate(() => (globalThis as { claimsAsked?: unknown[][] }).claimsAsked)).toEqual([["abcd efgh", true]]);
});
