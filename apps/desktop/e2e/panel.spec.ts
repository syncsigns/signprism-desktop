// The panel window and its keys, in the built app (src/main/panel.ts, src/main/shortcuts.ts). Run with
// `pnpm --filter @signtype/desktop e2e`.
import { expect, test } from "@playwright/test";
import { strings } from "@signtype/core";
import { frontmostCalls, hook, launch, panelMode, panelWindow, pressGlobalKey, pressKey, recordedFor, registeredKeys, stageOf, tapSignKey, watchRecorder } from "./launch";
import type { Launched } from "./launch";
import { fakeServer } from "./fakeServer";

const ALWAYS_CHECK = { fallback: { style: "message", after: "check", language: "en" } };

let run: Launched | undefined;
test.afterEach(async () => {
  await run?.close();
  run = undefined;
});

/** Taps the sign key and waits for the camera panel's recording to be on (Done enabled). */
async function openCamera(r: Launched) {
  await tapSignKey(r.app);
  await expect(r.page.locator("#panel [data-stage]")).toHaveAttribute("data-stage", /^(camera|signing)$/);
  await expect(r.page.getByRole("button", { name: "Done" })).toBeEnabled();
}

test("before any key the panel is hidden", async () => {
  run = await launch();
  expect(await stageOf(run.page)).toBe("idle");
  expect((await panelWindow(run.app)).visible).toBe(false);
  expect(await registeredKeys(run.app)).toEqual([]);
});

test("the sign action shows the panel and the panel is not focused", async () => {
  run = await launch();
  await openCamera(run);
  await expect.poll(async () => (await panelWindow(run!.app)).visible).toBe(true);
  const w = await panelWindow(run.app);
  expect(w.focused).toBe(false);
  expect(w.focusable).toBe(false);
  expect(await panelMode(run.app)).toBe("inactive");
  // The window is exactly the camera panel, 380 wide.
  expect(w.bounds.width).toBe(380);
  const panelHeight = await run.page.locator("#panel").evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
  expect(w.bounds.height).toBe(panelHeight);
  expect(await frontmostCalls(run.app)).toBe(1);
});

test("with the system's material the camera panel drops its own blur and takes the window's corners", async () => {
  run = await launch({ material: "on" });
  await openCamera(run);
  expect(await run.page.locator("html").getAttribute("data-glass")).toBe("on");
  const glass = run.page.locator("#panel section.st-glass");
  await expect(glass).toHaveAttribute("data-glass", "on");
  const style = await glass.evaluate((el) => {
    const s = getComputedStyle(el);
    return { blur: s.backdropFilter, radius: s.borderTopLeftRadius };
  });
  expect(style).toEqual({ blur: "none", radius: process.platform === "darwin" ? "9px" : "8px" });
});

test("where the material stays behind every stage (Windows), a solid panel takes the window's corners too, and does not rise", async () => {
  // On a Mac the main process says "own"; the page is told "window" here, as Windows with its material would be.
  const server = await fakeServer({ practice: false });
  try {
    run = await launch({ material: "on", hosted: server.url });
    expect(await run.page.locator("html").getAttribute("data-corners")).toBe(process.platform === "win32" ? "window" : "own");
    await tapSignKey(run.app);
    const box = run.page.locator("#panel .st-panel").first();
    await expect(box).toBeVisible();
    const own = await box.evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
    expect(own).not.toBe("9px");
    await run.page.evaluate(() => (document.documentElement.dataset.corners = "window"));
    const style = await box.evaluate((el) => ({ radius: getComputedStyle(el).borderTopLeftRadius, rise: getComputedStyle(el).animationName }));
    expect(style.radius).toBe(process.platform === "darwin" ? "9px" : "8px");
    expect(style.rise).toBe("none");
  } finally {
    await server.close();
  }
});

test("Escape during the camera stage hides the panel and releases the temporary keys", async () => {
  run = await launch();
  await openCamera(run);
  await expect.poll(() => registeredKeys(run!.app)).toContain("Escape");
  await pressGlobalKey(run.app, "Escape");
  await expect.poll(() => stageOf(run!.page)).toBe("idle");
  await expect.poll(async () => (await panelWindow(run!.app)).visible).toBe(false);
  expect(await registeredKeys(run.app)).not.toContain("Escape");
});

test("Escape is let go once the camera is off: the done panel leaves it to the app in front", async () => {
  // The app typed into has quit, so the done panel shows (to say the English is on the clipboard). On both systems:
  // "not allowed to type" is a Mac's permission only.
  run = await launch();
  await hook(run.app, "setExists", false);
  await watchRecorder(run.page);
  await openCamera(run);
  await expect.poll(() => registeredKeys(run!.app)).toContain("Escape");
  await recordedFor(run.page);
  await tapSignKey(run.app);
  await expect.poll(() => stageOf(run!.page), { timeout: 15_000 }).toBe("done");
  expect(await panelMode(run.app)).toBe("inactive");
  expect(await registeredKeys(run.app)).not.toContain("Escape");
});

test("two taps in quick succession open the panel and do not end the take at once", async () => {
  run = await launch();
  await Promise.all([tapSignKey(run.app), tapSignKey(run.app)]);
  await expect(run.page.getByRole("button", { name: "Done" })).toBeEnabled();
  await run.page.waitForTimeout(500);
  expect(await stageOf(run.page)).toMatch(/^(camera|signing)$/);
});

test("a crashed page lets Escape go, hides the panel, and the next tap opens a working panel", async () => {
  run = await launch();
  await run.page.waitForTimeout(500);
  await openCamera(run);
  await expect.poll(() => registeredKeys(run!.app)).toContain("Escape");
  // The page loaded again learns its mode from main a while after it is there. Made slow here, as it was once on
  // GitHub's Windows machine: a tap given before the mode is known must still open the panel.
  await run.app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const answer = handlers.get("stt:connection")!;
    handlers.set("stt:connection", async (...a: unknown[]) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return answer(...a);
    });
  });
  await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/panel/index.html"))!.webContents.forcefullyCrashRenderer());
  await expect.poll(() => registeredKeys(run!.app)).not.toContain("Escape");
  await expect.poll(async () => (await panelWindow(run!.app)).visible).toBe(false);
  // The page is loaded again (here, as it crashed soon after loading, by this tap); then the tap opens the panel.
  // Playwright gives up on a crashed page, so the new page is read from the main process.
  await tapSignKey(run.app);
  const stageNow = () =>
    run!.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/panel/index.html"))!.webContents.executeJavaScript(
        `document.querySelector("#panel [data-stage]")?.getAttribute("data-stage") ?? null`,
      ) as Promise<string | null>,
    );
  await expect.poll(stageNow, { timeout: 15_000 }).toMatch(/^(camera|signing)$/);
  await expect.poll(async () => (await panelWindow(run!.app)).visible).toBe(true);
  await expect.poll(() => registeredKeys(run!.app)).toContain("Escape");
  expect((await panelWindow(run.app)).count).toBe(1);
});

test("closing the panel (Cmd+W, Alt+F4) at the check cancels the take, and the next tap opens it again", async () => {
  run = await launch({ settings: ALWAYS_CHECK });
  await watchRecorder(run.page);
  await openCamera(run);
  await recordedFor(run.page);
  await tapSignKey(run.app);
  await expect.poll(() => stageOf(run!.page), { timeout: 15_000 }).toBe("check");
  await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/panel/index.html"))!.close());
  await expect.poll(() => stageOf(run!.page)).toBe("idle");
  await expect.poll(async () => (await panelWindow(run!.app)).visible).toBe(false);
  expect((await panelWindow(run.app)).count).toBe(1);
  await openCamera(run);
  await expect.poll(async () => (await panelWindow(run!.app)).visible).toBe(true);
});

test("closing the panel while the camera is on cancels the take: the camera goes off with the panel", async () => {
  run = await launch();
  await openCamera(run);
  await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/panel/index.html"))!.close());
  await expect.poll(() => stageOf(run!.page)).toBe("idle");
  await expect.poll(async () => (await panelWindow(run!.app)).visible).toBe(false);
  expect(await run.page.evaluate(() => document.querySelectorAll("video").length)).toBe(0);
});

test("the app's menu has an Edit menu and nothing that closes or reloads the panel", async () => {
  run = await launch();
  const menu = await run.app.evaluate(({ Menu }) => {
    const walk = (items: Electron.MenuItem[]): string[] => items.flatMap((i) => [i.role ?? i.label, ...(i.submenu ? walk(i.submenu.items) : [])]);
    return walk(Menu.getApplicationMenu()?.items ?? []);
  });
  for (const role of ["undo", "redo", "cut", "copy", "paste", "selectall"]) expect(menu.map((r) => r.toLowerCase())).toContain(role);
  for (const role of ["close", "reload", "forcereload"]) expect(menu.map((r) => r.toLowerCase())).not.toContain(role);
});

test("a key whose release was missed while the screen was locked does not leave the sign key dead", async () => {
  run = await launch();
  // A modifier goes down and its release is never seen (Ctrl+Alt+Del, a lock screen password).
  await pressKey(run.app, "Modifier", true);
  await tapSignKey(run.app);
  await run.page.waitForTimeout(300);
  expect(await stageOf(run.page)).toBe("idle");
  // The screen unlocks: the keys start clean, and the tap opens the panel.
  await run.app.evaluate(({ powerMonitor }) => void powerMonitor.emit("unlock-screen"));
  await openCamera(run);
});

test("the panel takes focus at the check stage", async () => {
  run = await launch({ settings: ALWAYS_CHECK });
  await watchRecorder(run.page);
  await openCamera(run);
  // A take shorter than the recorder's least is no take: sign a moment first, by the recorder's own clock.
  await recordedFor(run.page);
  await tapSignKey(run.app);
  await expect.poll(() => stageOf(run!.page), { timeout: 15_000 }).toBe("check");
  // The window is made able to take the keyboard and asked for it. (Whether macOS gives a background app the
  // keyboard depends on system focus rules.)
  await expect.poll(() => panelMode(run!.app)).toBe("focused");
  expect((await panelWindow(run.app)).focusable).toBe(true);
  // The keyboard is the panel's now: Escape is its own again, not held for the whole system.
  expect(await registeredKeys(run.app)).not.toContain("Escape");
  // The check panel is 700 wide and solid.
  expect((await panelWindow(run.app)).bounds.width).toBe(700);
});

test("a second sign action while the panel is up ends the take instead of opening another", async () => {
  run = await launch({ settings: ALWAYS_CHECK });
  await watchRecorder(run.page);
  await openCamera(run);
  await recordedFor(run.page);
  await tapSignKey(run.app);
  await expect.poll(() => stageOf(run!.page)).toMatch(/^(translating|shaping|check)$/);
  await expect.poll(() => stageOf(run!.page), { timeout: 15_000 }).toBe("check");
  expect(await frontmostCalls(run.app)).toBe(1);
  expect((await panelWindow(run.app)).count).toBe(1);
});

test("when hasMaterial() is false the panel root carries data-glass='off'", async () => {
  run = await launch({ material: "off" });
  expect(await run.page.locator("html").getAttribute("data-glass")).toBe("off");
  await openCamera(run);
  await expect(run.page.locator("#panel")).toHaveAttribute("data-glass", "off");
  await expect(run.page.locator("#panel section.st-glass")).toHaveAttribute("data-glass", "off");
});

test("the page's policy lets a worker and WebAssembly run from the app's own files, and nothing from elsewhere", async () => {
  run = await launch();
  const result = await run.page.evaluate(async () => {
    // The smallest WebAssembly module there is: compiled under 'wasm-unsafe-eval'.
    const wasm = await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])).then(() => "ok", (e: Error) => e.name);
    // The live session's frame encoder, a worker from the app's own files: it answers its first message.
    const worker = await new Promise<string>((done) => {
      const w = new Worker("/frame-encoder.js");
      w.onmessage = (e: MessageEvent<{ id: number }>) => done(e.data.id === 0 ? "answered" : "wrong");
      w.onerror = () => done("refused");
      w.postMessage({ id: 0 });
    });
    const origin = location.origin;
    const remote = await fetch("https://example.com/").then(() => "fetched", () => "blocked");
    return { wasm, worker, origin, remote };
  });
  expect(result).toEqual({ wasm: "ok", worker: "answered", origin: "app://panel", remote: "blocked" });
});

test("the camera panel's language list is worked by the pointer alone: the window stays unfocused, and a key then reaches no field in it", async () => {
  run = await launch({ settings: { fallback: { style: "message", after: "check", language: "es" }, recentLanguages: ["fr"] } });
  await openCamera(run);
  const chip = run.page.getByRole("button", { name: strings.camera.languageLabel("Spanish") });
  await chip.click();
  await expect(run.page.getByRole("option", { name: /German/ })).toBeVisible();
  // Nothing to type into, and nothing took the focus.
  await expect(run.page.locator("#panel input, #panel textarea, #panel [role=combobox], #panel [contenteditable]")).toHaveCount(0);
  await run.page.getByRole("option", { name: /German/ }).click();
  await expect(run.page.getByRole("button", { name: strings.camera.languageLabel("German") })).toBeVisible();
  const w = await panelWindow(run.app);
  expect(w.focused).toBe(false);
  expect(w.focusable).toBe(false);
  expect(await panelMode(run.app)).toBe("inactive");
  // The clip's clock goes on counting while the keys are typed, so it is left out of what is compared.
  const words = async () => (await run!.page.locator("#panel").innerText()).replace(/\d+:\d{2} \/ \d+:\d{2}/g, "");
  const before = await words();
  await run.page.keyboard.type("hola");
  expect(await run.page.evaluate(() => document.activeElement?.tagName ?? "")).not.toMatch(/^(INPUT|TEXTAREA)$/);
  expect(await words()).toBe(before);
  expect(await run.page.locator("#panel").innerText()).not.toContain("hola");
});
