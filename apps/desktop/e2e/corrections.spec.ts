// Corrections, in the built app, against our server faked on loopback. For now they go only on the person's own keys
// (connection.ts, tested there with a made-up fetch, since own keys reach Sign-Speak itself): with an invitation none
// is posted and Privacy shows no switch for them. Made-up English only.
import { expect, test } from "@playwright/test";
import { strings } from "@signtype/core";
import { ENGLISH, fakeServer, TOKEN } from "./fakeServer";
import { hook, launch, pageOf, stageOf, tapSignKey } from "./launch";
import type { Launched } from "./launch";

let run: Launched | undefined;
let server: Awaited<ReturnType<typeof fakeServer>> | undefined;
test.afterEach(async () => {
  await run?.close();
  await server?.close();
  run = undefined;
  server = undefined;
});

const CHECKED = { fallback: { style: "message", after: "check", language: "en" } };
const posted = () => server!.seen.filter((s) => s.path === "/api/feedback");

/** One take to the check panel; edited when `edit` is given; then Type it. */
async function take(r: Launched, edit?: string) {
  await tapSignKey(r.app);
  await expect(r.page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  await r.page.waitForTimeout(600);
  await tapSignKey(r.app);
  await expect.poll(() => stageOf(r.page), { timeout: 15_000 }).toBe("check");
  if (edit) {
    await r.page.getByRole("button", { name: strings.check.edit }).click();
    await r.page.getByRole("textbox", { name: strings.check.editLabel }).fill(edit);
    await r.page.getByRole("button", { name: strings.check.editDone }).click();
  }
  const before = (await hook(r.app, "keystrokes")).length;
  await r.page.getByRole("button", { name: strings.destinations.type.full }).click();
  await expect.poll(async () => (await hook(r.app, "keystrokes")).length, { timeout: 15_000 }).toBe(before + 1);
  await expect.poll(() => stageOf(r.page)).toBe("idle");
}

test("with an invitation no correction is posted, whatever the stored setting, and Privacy shows no switch for it", async () => {
  server = await fakeServer({ practice: false });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN }, settings: { ...CHECKED, feedbackOptIn: true } });
  await take(run, "Hello from Jahn.");
  await take(run);
  await run.page.waitForTimeout(800);
  expect(posted()).toEqual([]);
  expect(ENGLISH).not.toBe("Hello from Jahn.");
  await hook(run.app, "openSettings", "privacy");
  const page = await pageOf(run.app, "settings");
  await page.waitForSelector("main[data-section='privacy']");
  await expect(page.getByRole("switch", { name: strings.settings.privacy.history })).toBeVisible();
  await expect(page.getByRole("switch", { name: strings.settings.privacy.corrections })).toHaveCount(0);
});

test("on own keys Privacy shows the corrections switch, off, with what is sent", async () => {
  // Made-up keys; nothing is signed, so nothing goes to Sign-Speak or the model provider.
  run = await launch({ hosted: true, secrets: { signSpeakKey: "s8k_sk_made_up_for_e2e_000", modelKey: "sk-ant-made-up-for-e2e-000" }, settings: { mode: "ownKeys" } });
  await hook(run.app, "openSettings", "privacy");
  const page = await pageOf(run.app, "settings");
  await page.waitForSelector("main[data-section='privacy']");
  const corrections = page.getByRole("switch", { name: strings.settings.privacy.corrections });
  await expect(corrections).toHaveAttribute("aria-checked", "false");
  await expect(page.getByText(strings.settings.privacy.correctionsLine)).toBeVisible();
  if (process.env.SIGNTYPE_SHOTS) {
    const win = await run.app.browserWindow(page);
    await win.evaluate((w) => w.setContentSize(860, 900));
    await page.screenshot({ path: `${process.env.SIGNTYPE_SHOTS}/settings-privacy-own-keys.png` });
  }
});
