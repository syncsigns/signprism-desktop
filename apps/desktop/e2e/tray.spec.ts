// The tray menu in the built app: its order, its key, the camera's line and icon following the real camera, and the
// invitation's line from the last answer. Read through the e2e run's hook (the menu itself is the system's).
import { expect, test } from "@playwright/test";
import { strings } from "@signtype/core";
import { fakeServer, TOKEN } from "./fakeServer";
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

const labels = async (app: Launched["app"]) => (await hook(app, "tray")).items.filter((i) => i.type !== "separator").map((i) => i.label);

test("the menu: Sign with its key, Undo, Check, the camera, the invitation, Settings…, Quit; the camera line and icon follow the camera", async () => {
  server = await fakeServer({ practice: false, remaining: 102 });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  const { app, page } = run;
  await expect.poll(() => labels(app)).toEqual([
    strings.menu.signWith(process.platform === "darwin" ? strings.keys.RightOption : strings.keys.RightControl),
    strings.menu.undoLast,
    strings.menu.checkLast,
    strings.panel.cameraOff,
    strings.menu.left("1:42"),
    strings.menu.settings,
    strings.menu.quit,
  ]);
  expect((await hook(app, "tray")).camera).toBe(false);
  await tapSignKey(app);
  await expect(page.getByRole("button", { name: "Done" })).toBeEnabled();
  await expect.poll(async () => (await hook(app, "tray")).camera).toBe(true);
  expect(await labels(app)).toContain(strings.panel.cameraOn);
  await page.keyboard.press("Escape");
  await expect.poll(() => stageOf(page)).toBe("idle");
  await expect.poll(async () => (await hook(app, "tray")).camera).toBe(false);
  expect(await labels(app)).toContain(strings.panel.cameraOff);
});

test("Settings… in the menu opens the settings window", async () => {
  run = await launch();
  await hook(run.app, "trayClick", strings.menu.settings);
  const settings = await pageOf(run.app, "settings");
  await expect(settings.getByRole("heading", { level: 1, name: strings.settings.sections.general })).toBeVisible();
});
