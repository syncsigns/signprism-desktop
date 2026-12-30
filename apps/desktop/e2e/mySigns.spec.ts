// My signs, adding a sign by signing it, in the built app: the settings window asks what the sign means, the panel
// teaches it over 3 video clips of Chromium's fake camera, and the saved example's English comes back for each (replay
// mode: nothing leaves this computer). Nothing is typed or copied; the clips are kept in the run's own data folder,
// sealed with the e2e run's stand-in for safeStorage, and go when the sign is removed. Made-up meanings only.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import { strings } from "@signtype/core";
import { hook, launch, pageOf, stageOf, tapSignKey } from "./launch";
import type { Launched } from "./launch";

let run: Launched | undefined;
test.afterEach(async () => {
  await run?.close();
  run = undefined;
});

const t = strings.addSign;
const saved = (data: string) => JSON.parse(readFileSync(join(data, "settings.json"), "utf8"));
const clipsOf = (data: string, id: string) => {
  const dir = join(data, "my-signs", id);
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".bin")) : [];
};

async function openNames(app: ElectronApplication): Promise<Page> {
  await hook(app, "openSettings", "names");
  const page = await pageOf(app, "settings");
  await page.waitForSelector("main[data-section='names']");
  return page;
}

/** One video clip: the sign key starts it, the sign key ends it, and the words come back to choose from. */
async function clip(r: Launched) {
  await expect(r.page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  await r.page.waitForTimeout(600);
  await tapSignKey(r.app);
  await expect.poll(() => stageOf(r.page), { timeout: 15_000 }).toBe("check");
  await expect(r.page.locator("[data-add-sign='choose']")).toBeVisible();
}

test("a sign added by signing it: 3 video clips, the words chosen are learned, nothing is typed or copied, and the clips are kept sealed until the sign is removed", async () => {
  run = await launch();
  const { app, page, data } = run;
  const settings = await openNames(app);
  await settings.getByLabel(strings.settings.signs.addLabel).fill("Acme Tools");
  await settings.getByRole("button", { name: strings.settings.signs.addStart }).click();
  await expect(settings.getByText(strings.settings.signs.addOpened)).toBeVisible();
  // The meaning is on the list, with a sign of no readings yet.
  const sign = () => saved(data).signs.find((s: { meaning: string }) => s.meaning === "Acme Tools");
  await expect.poll(() => saved(data).names).toEqual(["Acme Tools"]);
  const id: string = sign().id;

  // Before the first video clip: what happens, and Start.
  await expect(page.locator("[data-add-sign='intro']")).toBeVisible();
  await expect(page.getByRole("heading", { name: t.title("Acme Tools") })).toBeVisible();
  const typedBefore = (await hook(app, "keystrokes")).length;
  const copiedBefore = (await hook(app, "clipboard")).length;
  await page.getByRole("button", { name: t.start }).click();

  // Clip 1: "forms" chosen by hand.
  await clip(run);
  const chooser = page.locator("[data-add-sign='choose']");
  await chooser.getByRole("button", { name: "forms", exact: true }).click();
  await chooser.getByRole("button", { name: t.next }).click();
  // Clip 2: It is missing.
  await clip(run);
  await chooser.getByRole("button", { name: t.missing }).click();
  await chooser.getByRole("button", { name: t.next }).click();
  // Clip 3: the word learned before is found again and chosen already.
  await clip(run);
  await expect(chooser.getByRole("button", { name: "forms", exact: true })).toHaveAttribute("aria-pressed", "true");
  await chooser.getByRole("button", { name: t.finish }).click();

  await expect(page.locator("[data-add-sign='learned']")).toBeVisible();
  await expect(page.getByRole("heading", { name: t.learnedTitle("Acme Tools") })).toBeVisible();
  await expect.poll(() => sign().readings.map((r: { text: string }) => r.text)).toEqual(["forms"]);
  await page.getByRole("button", { name: strings.panel.close }).click();
  await expect.poll(() => stageOf(page)).toBe("idle");

  // Nothing typed at the cursor, nothing on the clipboard.
  expect((await hook(app, "keystrokes")).length).toBe(typedBefore);
  expect((await hook(app, "clipboard")).length).toBe(copiedBefore);

  // The 3 video clips, kept sealed: no clip's kind or bytes in the open.
  await expect.poll(() => clipsOf(data, id).length, { timeout: 10_000 }).toBe(3);
  for (const f of clipsOf(data, id)) {
    const bytes = readFileSync(join(data, "my-signs", id, f));
    expect(bytes.subarray(0, 4).toString()).toBe("E2E1");
    expect(bytes.toString("latin1")).not.toContain("video/");
  }

  // Removing the name removes what was learned and the clips.
  await settings.getByRole("button", { name: strings.settings.names.remove("Acme Tools") }).click();
  await expect.poll(() => saved(data).signs).toEqual([]);
  await expect.poll(() => existsSync(join(data, "my-signs", id)), { timeout: 10_000 }).toBe(false);
});

test("with no invitation and no own keys, the settings window says a sign cannot be added, and the panel stays down", async () => {
  // Translating for real (no saved example), to an address where nothing answers, with no invitation and no keys.
  run = await launch({ hosted: true });
  const settings = await openNames(run.app);
  await settings.getByLabel(strings.settings.signs.addLabel).fill("Grandma Rose");
  await settings.getByRole("button", { name: strings.settings.signs.addStart }).click();
  await expect(settings.getByText(strings.settings.signs.addNoWay)).toBeVisible();
  expect(await stageOf(run.page)).toBe("idle");
  await expect(run.page.locator("[data-add-sign]")).toHaveCount(0);
});
