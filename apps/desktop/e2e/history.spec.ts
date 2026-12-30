// The history on this computer, in the built app: off by default, and then nothing about a result reaches the disk;
// on, the last results as text, encrypted (the e2e run's stand-in for safeStorage), with Copy, Delete and Delete all;
// turning it off asks, then deletes. A practice sample is never kept. Made-up English only.
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { strings } from "@signtype/core";
import { fakeServer, TOKEN } from "./fakeServer";
import { hook, launch, pageOf, recordedFor, stageOf, tapSignKey, watchRecorder } from "./launch";
import type { Launched } from "./launch";

const ENGLISH = "I can meet on Friday. Please send the forms before then.";

let run: Launched | undefined;
let server: Awaited<ReturnType<typeof fakeServer>> | undefined;
test.afterEach(async () => {
  await run?.close();
  await server?.close();
  run = undefined;
  server = undefined;
});

// A slow camera can enable Done before the recorder starts. Measure the sample from its first start event.
async function recordSample(r: Launched) {
  await watchRecorder(r.page);
  await tapSignKey(r.app);
  await expect(r.page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  await recordedFor(r.page);
  await tapSignKey(r.app);
}

async function signOnce(r: Launched) {
  await recordSample(r);
  await expect.poll(() => hook(r.app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  await expect.poll(() => stageOf(r.page)).toBe("idle");
}

/**
 * Every file in the data folder and below (Chromium's own included), as UTF-8 and as UTF-16 text. While the app runs,
 * Windows keeps some of Chromium's files locked (EBUSY): those are passed over then, and each test reads the folder
 * again, whole, once the app has quit (`allRead`).
 */
function everything(dir: string, allRead = false): string {
  return readdirSync(dir)
    .map((f) => {
      const path = join(dir, f);
      const kind = lstatSync(path);
      if (kind.isDirectory()) return everything(path, allRead);
      // Chromium's singleton links point at its socket: not data.
      if (!kind.isFile()) return "";
      let bytes: Buffer;
      try {
        bytes = readFileSync(path);
      } catch (e) {
        if (!allRead && (e as NodeJS.ErrnoException).code === "EBUSY") return "";
        throw e;
      }
      return `${bytes.toString("latin1")}\n${bytes.toString("utf16le")}`;
    })
    .join("\n");
}

test("Delete my data from this computer: asked first (Keep has the keyboard); yes deletes the invitation, keys, history and settings, and the app starts as at a first run", async () => {
  run = await launch({ settings: { history: true, names: ["Jahn"] }, secrets: { invitationToken: TOKEN, signSpeakKey: "made-up-key", modelKey: "made-up-key" } });
  await signOnce(run);
  expect(readdirSync(run.data)).toEqual(expect.arrayContaining(["settings.json", "secrets.json", "history.bin"]));
  const p = strings.settings.privacy;
  const page = await privacy(run);
  const forget = page.locator("[data-forget]");
  await expect(forget.getByRole("heading", { name: p.forgetHeading })).toBeVisible();
  await expect(forget.getByText(p.forgetInvitation)).toBeVisible();

  // No keeps everything.
  await forget.getByRole("button", { name: p.forget }).click();
  await expect(forget.getByText(p.forgetQuestion)).toBeVisible();
  await expect(forget.getByRole("button", { name: p.forgetKeep })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(forget.getByText(p.forgetQuestion)).toBeHidden();
  expect(readdirSync(run.data)).toEqual(expect.arrayContaining(["settings.json", "secrets.json", "history.bin"]));

  // Yes: the app ends, and starts again on the same folder (a real run starts itself again).
  await forget.getByRole("button", { name: p.forget }).click();
  const closed = run.app.waitForEvent("close");
  await forget.getByRole("button", { name: p.forget }).click();
  await closed;
  const left = readdirSync(run.data);
  for (const ours of ["settings.json", "secrets.json", "history.bin"]) expect(left).not.toContain(ours);
  expect(everything(run.data, true)).not.toContain("Jahn");

  const data = run.data;
  run = await launch({ data });
  const first = await pageOf(run.app, "first-run");
  await expect(first.getByRole("heading", { name: strings.firstRun.title })).toBeVisible();
  // Nothing written back: the new run's settings are the first run's, and no invitation or keys came back.
  expect(readdirSync(data)).not.toContain("secrets.json");
});

test("a delete of my data that leaves something says what is left, and nothing is saved after it", async () => {
  test.skip(process.platform === "win32", "a folder made read-only by its mode is a Mac's and Linux's");
  run = await launch({ settings: { history: true, names: ["Jahn"] }, secrets: { invitationToken: TOKEN } });
  await signOnce(run);
  const p = strings.settings.privacy;
  const page = await privacy(run);
  const forget = page.locator("[data-forget]");
  // Nothing in the folder can be deleted now.
  chmodSync(run.data, 0o500);
  try {
    await forget.getByRole("button", { name: p.forget }).click();
    await forget.getByRole("button", { name: p.forget }).click();
    const parts = [p.forgetParts.secrets, p.forgetParts.history, p.forgetParts.settings].join(", ");
    await expect(forget.getByRole("alert")).toHaveText(p.forgetFailed(parts));
    await expect(forget.getByRole("button", { name: p.tryAgain })).toBeVisible();
    expect(run.app.process().exitCode).toBeNull();
  } finally {
    chmodSync(run.data, 0o700);
  }
  // Writing stays stopped: a change is not kept, and the page says so.
  const before = readFileSync(join(run.data, "settings.json"), "utf8");
  await page.getByRole("switch", { name: p.history }).click();
  await page.getByRole("button", { name: p.turnOff }).click();
  await expect(page.getByText(strings.settings.saveFailed)).toBeVisible();
  expect(readFileSync(join(run.data, "settings.json"), "utf8")).toBe(before);
});

async function privacy(r: Launched): Promise<Page> {
  await hook(r.app, "openSettings", "privacy");
  const page = await pageOf(r.app, "settings");
  await page.waitForSelector("main[data-section='privacy']");
  return page;
}

test("with history off, nothing about a result is written to disk", async () => {
  run = await launch();
  await signOnce(run);
  expect(readdirSync(run.data)).not.toContain("history.bin");
  expect(everything(run.data)).not.toContain("send the forms");
  const page = await privacy(run);
  await expect(page.getByRole("switch", { name: strings.settings.privacy.history })).toHaveAttribute("aria-checked", "false");
  await expect(page.getByRole("list", { name: strings.settings.privacy.historyLabel })).toHaveCount(0);
  // Once the app has quit, nothing holds a file open: every file is read.
  await run.app.close();
  expect(everything(run.data, true)).not.toContain("send the forms");
});

test("history on: the result is kept, encrypted, with Copy, Delete and Delete all; turning it off asks, then deletes", async () => {
  run = await launch({ settings: { history: true } });
  const { app, data } = run;
  await signOnce(run);
  expect(readdirSync(data)).toContain("history.bin");
  expect(everything(data)).not.toContain("send the forms");
  const page = await privacy(run);
  const list = page.getByRole("list", { name: strings.settings.privacy.historyLabel });
  await expect(list.getByText(ENGLISH)).toBeVisible();
  await expect(list.getByText(strings.settings.privacy.entryIn("TextEdit", ""), { exact: false })).toBeVisible();
  await list.getByRole("button", { name: new RegExp(`^${strings.settings.privacy.copy} `) }).click();
  await expect(list.getByText(strings.settings.privacy.copied)).toBeVisible();
  expect(await hook(app, "clipboard")).toEqual([[{ type: "text/plain", data: ENGLISH }]]);

  // A second take shows at the top, while the window is open.
  await signOnce(run);
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await list.getByRole("listitem").first().getByRole("button", { name: new RegExp(`^${strings.settings.privacy.delete} `) }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);

  // Turning it off asks first; Keep it on changes nothing.
  const history = page.getByRole("switch", { name: strings.settings.privacy.history });
  await history.click();
  await expect(page.getByText(strings.settings.privacy.turnOffQuestion)).toBeVisible();
  await page.getByRole("button", { name: strings.settings.privacy.keepOn }).click();
  await expect(history).toHaveAttribute("aria-checked", "true");
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await history.click();
  await page.getByRole("button", { name: strings.settings.privacy.turnOff }).click();
  await expect(history).toHaveAttribute("aria-checked", "false");
  await expect.poll(() => readdirSync(data).includes("history.bin")).toBe(false);
  await app.close();
  expect(everything(data, true)).not.toContain("send the forms");
});

test("Delete all asks first, then leaves nothing", async () => {
  run = await launch({ settings: { history: true } });
  await signOnce(run);
  const page = await privacy(run);
  await page.getByRole("button", { name: strings.settings.privacy.deleteAll }).click();
  await expect(page.getByText(strings.settings.privacy.deleteAllQuestion)).toBeVisible();
  await page.getByRole("button", { name: strings.settings.privacy.deleteAll }).last().click();
  await expect(page.getByText(strings.settings.privacy.historyEmpty)).toBeVisible();
  expect(readdirSync(run.data)).not.toContain("history.bin");
});

test("a practice sample is never kept, with history on", async () => {
  server = await fakeServer({ practice: true });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN }, settings: { history: true } });
  await recordSample(run);
  await expect.poll(() => stageOf(run!.page), { timeout: 15_000 }).toBe("check");
  await run.page.getByRole("button", { name: strings.destinations.type.full }).click();
  await expect.poll(() => hook(run!.app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  expect(readdirSync(run.data)).not.toContain("history.bin");
});

test("each entry says what happened to its English, and each button names its entry", async () => {
  run = await launch({ settings: { history: true } });
  // The app typed into has quit before the English is ready: it is left on the clipboard. (Not "not allowed to
  // type": that is a Mac's permission only, and Windows has none.)
  await hook(run.app, "setExists", false);
  await recordSample(run);
  await expect(run.page.getByRole("heading", { name: strings.done.clipboard })).toBeVisible({ timeout: 15_000 });
  const page = await privacy(run);
  const item = page.getByRole("list", { name: strings.settings.privacy.historyLabel }).getByRole("listitem");
  await expect(item).toHaveCount(1);
  await expect(item.getByText(strings.settings.privacy.entryClipboard(""), { exact: false })).toBeVisible();
  await expect(item.getByText("TextEdit", { exact: false })).toHaveCount(0);
  const start = ENGLISH.slice(0, 20);
  await expect(item.getByRole("button", { name: new RegExp(`^${strings.settings.privacy.copy} .*${start}`) })).toHaveCount(1);
  await expect(item.getByRole("button", { name: new RegExp(`^${strings.settings.privacy.delete} .*${start}`) })).toHaveCount(1);
});

test("Undo removes the entry of the text it took out", async () => {
  run = await launch({ settings: { history: true } });
  await signOnce(run);
  const page = await privacy(run);
  await expect(page.getByRole("list", { name: strings.settings.privacy.historyLabel }).getByRole("listitem")).toHaveCount(1);
  await expect.poll(() => hook(run!.app, "noteVisible"), { timeout: 15_000 }).toBe(true);
  const note = await pageOf(run.app, "note");
  await note.getByRole("button", { name: strings.note.undo }).click();
  await expect(note.getByRole("heading", { name: strings.note.undone })).toBeVisible();
  await expect(page.getByText(strings.settings.privacy.historyEmpty)).toBeVisible();
});

test("a history that cannot be deleted: the switch shows off, the window says so, and Try again deletes it", async () => {
  run = await launch({ settings: { history: true } });
  await signOnce(run);
  const page = await privacy(run);
  // Something holds the file: here, a folder where the file was, which a plain delete refuses.
  const file = join(run.data, "history.bin");
  rmSync(file);
  mkdirSync(join(file, "held"), { recursive: true });
  const history = page.getByRole("switch", { name: strings.settings.privacy.history });
  await history.click();
  await page.getByRole("button", { name: strings.settings.privacy.turnOff }).click();
  await expect(history).toHaveAttribute("aria-checked", "false");
  await expect(page.getByRole("alert")).toHaveText(strings.settings.privacy.clearFailed);
  rmSync(file, { recursive: true });
  await page.getByRole("button", { name: strings.settings.privacy.tryAgain }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("turned on again after a delete that failed, the window still says the old history is there, until a delete works", async () => {
  run = await launch({ settings: { history: true } });
  await signOnce(run);
  const page = await privacy(run);
  const file = join(run.data, "history.bin");
  // The file is held: a folder beside it in its place makes the delete fail, and the old file's entries stay readable.
  const kept = readFileSync(file);
  rmSync(file);
  mkdirSync(join(file, "held"), { recursive: true });
  const history = page.getByRole("switch", { name: strings.settings.privacy.history });
  await history.click();
  await page.getByRole("button", { name: strings.settings.privacy.turnOff }).click();
  await expect(page.getByRole("alert")).toHaveText(strings.settings.privacy.clearFailed);
  // The hold changes: the old entries can be read again, but they were never deleted.
  rmSync(file, { recursive: true });
  writeFileSync(file, kept);
  await history.click();
  await expect(history).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("alert")).toHaveText(strings.settings.privacy.clearFailedOn);
  await expect(page.getByRole("list", { name: strings.settings.privacy.historyLabel }).getByRole("listitem")).toHaveCount(1);
  await page.locator("[data-history-left]").getByRole("button", { name: strings.settings.privacy.deleteAll }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByText(strings.settings.privacy.historyEmpty)).toBeVisible();
});
