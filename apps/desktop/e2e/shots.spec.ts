// Pictures of the panel over another window, for a person to judge: run only when SIGNTYPE_SHOTS names a folder, e.g.
//   SIGNTYPE_SHOTS=/tmp/shots pnpm --filter @signtype/desktop exec playwright test e2e/shots.spec.ts
// The window behind the panel is a made-up app of the test's own. The picture is put together from each window's own
// picture (webContents.capturePage), not taken from the screen: no screen recording is asked for, and nothing else on
// the screen is in it. Verify system materials and window shadows manually.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { ElectronApplication } from "@playwright/test";
import { strings } from "@signtype/core";
import { fakeServer, TOKEN } from "./fakeServer";
import { hook, launch, pageOf, panelWindow, pressKey, stageOf, tapSignKey } from "./launch";

const OUT = process.env.SIGNTYPE_SHOTS ?? "";
test.skip(!OUT, "pictures only when SIGNTYPE_SHOTS is set");

/** A made-up app window, colorful enough to see through the glass. */
const BACKDROP = `<!doctype html><html><body style="margin:0;height:100vh;overflow:hidden;font:15px system-ui;background:#F4F6FB;color:#1C2438">
<div style="position:absolute;right:-120px;bottom:-160px;width:640px;height:640px;border-radius:50%;background:radial-gradient(circle,#FF7A59,transparent 68%)"></div>
<div style="position:absolute;left:-160px;top:-180px;width:620px;height:620px;border-radius:50%;background:radial-gradient(circle,#4CABE2,transparent 68%)"></div>
<div style="position:absolute;left:300px;top:260px;width:420px;height:420px;border-radius:50%;background:radial-gradient(circle,#F6C344,transparent 68%)"></div>
<div style="position:relative;padding:20px 28px;display:flex;flex-direction:column;gap:14px">
<div style="font-weight:600;color:#4B556B">Notes</div>
${["Friday planning", "Forms to send before the meeting", "Ask about the room", "Lunch order", "Agenda: budget, schedule, hiring", "Follow up with the design team"].map((t) => `<div style="padding:12px 16px;border-radius:10px;background:rgba(255,255,255,.75)">${t}</div>`).join("")}
</div></body></html>`;

/** Opens the made-up app over the whole screen: the panel is at its top, in the middle, and the note at its bottom right. */
async function openBackdrop(app: ElectronApplication) {
  await app.evaluate(async ({ BrowserWindow, screen }, html) => {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const w = new BrowserWindow({ width: area.width, height: area.height, x: area.x, y: area.y, show: false, focusable: false });
    await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    w.showInactive();
  }, BACKDROP);
}

/** A window of the app (the panel, the note) over the made-up app, with a margin of the app around it, as one PNG. */
async function shoot(app: ElectronApplication, name: string, page = "panel") {
  await new Promise((r) => setTimeout(r, 900));
  await panelWindow(app);
  const png = await app.evaluate(async ({ BrowserWindow }, which) => {
    const all = BrowserWindow.getAllWindows();
    const panel = all.find((w) => w.webContents.getURL().endsWith(`/${which}/index.html`))!;
    const back = all.find((w) => w.webContents.getURL().startsWith("data:"))!;
    const [p, b] = [panel.getBounds(), back.getBounds()];
    const [pi, bi] = await Promise.all([panel.webContents.capturePage(), back.webContents.capturePage()]);
    const m = 48;
    const area = { x: p.x - m, y: p.y - m, width: p.width + 2 * m, height: p.height + m + 8 };
    const page = `<!doctype html><body style="margin:0;width:${area.width}px;height:${area.height}px;position:relative;overflow:hidden">
<img src="${bi.toDataURL()}" style="position:absolute;left:${b.x - area.x}px;top:${b.y - area.y}px;width:${b.width}px;height:${b.height}px">
<img src="${pi.toDataURL()}" style="position:absolute;left:${p.x - area.x}px;top:${p.y - area.y}px;width:${p.width}px;height:${p.height}px"></body>`;
    const sheet = new BrowserWindow({ width: area.width, height: area.height, show: false, webPreferences: { offscreen: true } });
    await sheet.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
    await new Promise((r) => setTimeout(r, 300));
    const shot = await sheet.webContents.capturePage();
    sheet.destroy();
    return shot.toPNG().toString("base64");
  }, page);
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(png, "base64"));
}

for (const material of ["system", "on"] as const) {
  test(`the camera panel and the check panel over another window, material ${material}`, async () => {
    const run = await launch({ settings: { fallback: { style: "message", after: "check", language: "en" } }, ...(material === "on" ? { material } : {}) });
    try {
      await openBackdrop(run.app);
      await tapSignKey(run.app);
      await expect(run.page.getByRole("button", { name: "Done" })).toBeEnabled();
      await shoot(run.app, `camera-material-${material}`);
      await tapSignKey(run.app);
      await expect.poll(() => stageOf(run.page), { timeout: 15_000 }).toBe("check");
      await shoot(run.app, `check-material-${material}`);
    } finally {
      await run.close();
    }
  });
}

test("the note after typing, over the app it typed into", async () => {
  const run = await launch({ settings: { contexts: [], fallback: { style: "message", after: "type", language: "en" } } });
  try {
    await openBackdrop(run.app);
    await tapSignKey(run.app);
    await expect(run.page.getByRole("button", { name: "Done" })).toBeEnabled();
    await run.page.waitForTimeout(600);
    await tapSignKey(run.app);
    await expect.poll(() => hook(run.app, "noteVisible"), { timeout: 15_000 }).toBe(true);
    await shoot(run.app, "note", "note");
    // Not undone (Windows, an app not answering): the note as the main process would send it.
    const notUndone = { appName: "TextEdit", style: "message", unsure: 0, mayBeWrong: false, canUndo: false, undone: false, notUndone: true };
    await run.app.evaluate(({ BrowserWindow }, info) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith("/note/index.html"))!;
      w.webContents.send("stt:note", info);
    }, notUndone);
    await shoot(run.app, "note-not-undone", "note");
    await run.app.evaluate(({ BrowserWindow }, info) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith("/note/index.html"))!;
      w.webContents.send("stt:note", info);
    }, { ...notUndone, canUndo: true, notUndone: false });
    const note = await pageOf(run.app, "note");
    await note.getByRole("button", { name: strings.note.undo }).click();
    await shoot(run.app, "note-undone", "note");
  } finally {
    await run.close();
  }
});

for (const [name, canType] of [["first-run-mac-waiting", false], ["first-run-mac-allowed", true]] as const) {
  test(`the first run, ${name}`, async () => {
    test.skip(process.platform !== "darwin", "the Mac's first run");
    const run = await launch({ canType, settings: { firstRunDone: false } });
    try {
      const first = await pageOf(run.app, "first-run");
      await expect(first.getByRole("heading", { name: strings.firstRun.title })).toBeVisible();
      await new Promise((r) => setTimeout(r, 900));
      const png = await run.app.evaluate(async ({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith("/first-run/index.html"))!;
        const image = await w.webContents.capturePage();
        // On the page's own navy surround, so the rounded corners read as they would over a dark desktop.
        const page = `<!doctype html><body style="margin:0;padding:32px;background:#3a4256;display:inline-block"><img src="${image.toDataURL()}" style="display:block;width:${w.getBounds().width}px"></body>`;
        const sheet = new BrowserWindow({ width: w.getBounds().width + 64, height: w.getBounds().height + 64, show: false, webPreferences: { offscreen: true } });
        await sheet.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
        await new Promise((r) => setTimeout(r, 300));
        const shot = await sheet.webContents.capturePage();
        sheet.destroy();
        return shot.toPNG().toString("base64");
      });
      writeFileSync(join(OUT, `${name}.png`), Buffer.from(png, "base64"));
    } finally {
      await run.close();
    }
  });
}

test("the done panel when Check could not replace the first text", async () => {
  const run = await launch({ settings: { contexts: [], fallback: { style: "message", after: "type", language: "en" } } });
  try {
    await openBackdrop(run.app);
    await tapSignKey(run.app);
    await expect(run.page.getByRole("button", { name: "Done" })).toBeEnabled();
    await run.page.waitForTimeout(600);
    await tapSignKey(run.app);
    await expect.poll(() => hook(run.app, "noteVisible"), { timeout: 15_000 }).toBe(true);
    await pressKey(run.app, "Other", true);
    await pressKey(run.app, "Other", false);
    await (await pageOf(run.app, "note")).getByRole("button", { name: strings.note.check }).click();
    await expect.poll(() => stageOf(run.page)).toBe("check");
    await run.page.getByRole("button", { name: new RegExp(strings.destinations.type.full) }).click();
    await expect(run.page.getByRole("heading", { name: strings.done.firstKept })).toBeVisible({ timeout: 15_000 });
    await shoot(run.app, "done-first-kept");
  } finally {
    await run.close();
  }
});

test("the done panel when the English stays on the clipboard (another app came to the front)", async () => {
  const run = await launch({ settings: { contexts: [], fallback: { style: "message", after: "type", language: "en" } } });
  try {
    await openBackdrop(run.app);
    await tapSignKey(run.app);
    await expect(run.page.getByRole("button", { name: "Done" })).toBeEnabled();
    await run.page.waitForTimeout(600);
    await hook(run.app, "setFront", { name: "Notes", pid: 4242 });
    await tapSignKey(run.app);
    await expect(run.page.getByRole("heading", { name: strings.done.clipboard })).toBeVisible({ timeout: 15_000 });
    await shoot(run.app, "done-clipboard");
  } finally {
    await run.close();
  }
});

test("the invitation's code box, and a link's question, before the app can translate", async () => {
  // Our server is an address where nothing answers: the pictures need no answer.
  const run = await launch({ hosted: true });
  try {
    await openBackdrop(run.app);
    await tapSignKey(run.app);
    await expect(run.page.locator("[data-invitation='ask']")).toBeVisible();
    await shoot(run.app, "invitation-code");
    await run.page.getByLabel(strings.invitation.label).fill("ABCD-EFGH");
    await run.page.getByRole("button", { name: strings.invitation.use }).click();
    await expect(run.page.locator("[data-refused]")).toHaveText(strings.invitation.refused.network);
    await shoot(run.app, "invitation-code-refused");
    await run.page.keyboard.press("Escape");
    await expect.poll(() => stageOf(run.page)).toBe("idle");
    await new Promise((r) => setTimeout(r, 400));
    await hook(run.app, "link", "signprism://claim?code=ABCD-EFGH");
    await expect(run.page.locator("[data-invitation='link']")).toBeVisible();
    await shoot(run.app, "invitation-link");
  } finally {
    await run.close();
  }
});

test("the first run with the invitation's code box", async () => {
  const run = await launch({ hosted: true, canType: true, settings: { firstRunDone: false } });
  try {
    const first = await pageOf(run.app, "first-run");
    await expect(first.getByRole("heading", { name: strings.invitation.firstRun.heading })).toBeVisible();
    await new Promise((r) => setTimeout(r, 900));
    const png = await run.app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith("/first-run/index.html"))!;
      return (await w.webContents.capturePage()).toPNG().toString("base64");
    });
    writeFileSync(join(OUT, "first-run-code.png"), Buffer.from(png, "base64"));
  } finally {
    await run.close();
  }
});

test("the camera panel when our server is in practice", async () => {
  const server = await fakeServer({ practice: true });
  const run = await launch({ hosted: server.url });
  try {
    await openBackdrop(run.app);
    await tapSignKey(run.app);
    await run.page.getByLabel(strings.invitation.label).fill("ABCD-EFGH");
    await run.page.getByRole("button", { name: strings.invitation.use }).click();
    await run.page.getByRole("button", { name: strings.invitation.sign }).click();
    await expect(run.page.getByRole("button", { name: "Done" })).toBeEnabled();
    await expect(run.page.locator("[data-practice]")).toBeVisible();
    // From Sign now the keyboard is on Done, as from the sign key.
    await expect(run.page.getByRole("button", { name: "Done" })).toBeFocused();
    await shoot(run.app, "camera-practice");
    // The sample at the check panel, with the note: in practice it is never typed by itself.
    await new Promise((r) => setTimeout(r, 600));
    await tapSignKey(run.app);
    await expect.poll(() => stageOf(run.page), { timeout: 20_000 }).toBe("check");
    await expect(run.page.locator("[data-practice]")).toBeVisible();
    await shoot(run.app, "check-practice");
  } finally {
    await run.close();
    await server.close();
  }
});

test("an invitation refused while in use, and one with no time left: the code box, in the same panel", async () => {
  const server = await fakeServer({ practice: false });
  const run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  try {
    await openBackdrop(run.app);
    await tapSignKey(run.app);
    await expect(run.page.getByRole("button", { name: "Done" })).toBeEnabled();
    server.state.revoked = true;
    await new Promise((r) => setTimeout(r, 600));
    await tapSignKey(run.app);
    await expect(run.page.locator("[data-invitation='ask'][data-why='ended']")).toBeVisible({ timeout: 20_000 });
    await shoot(run.app, "invitation-ended");
  } finally {
    await run.close();
  }
  server.state.revoked = false;
  server.state.remaining = 0;
  const reads = () => server.seen.filter((s) => s.path === "/api/me").length;
  const before = reads();
  const spent = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  try {
    await openBackdrop(spent.app);
    await expect.poll(reads).toBeGreaterThan(before);
    await new Promise((r) => setTimeout(r, 400));
    await tapSignKey(spent.app);
    await expect(spent.page.locator("[data-invitation='ask'][data-why='spent']")).toBeVisible();
    await shoot(spent.app, "invitation-spent");
  } finally {
    await spent.close();
    await server.close();
  }
});

/** The settings window's page, as drawn (the system draws its title bar). */
async function shootSettings(app: ElectronApplication, name: string) {
  const page = await pageOf(app, "settings");
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: join(OUT, `${name}.png`) });
}

test("the settings window, each section", async () => {
  const server = await fakeServer({ practice: false, remaining: 102 });
  const run = await launch({
    hosted: server.url,
    secrets: { invitationToken: TOKEN, signSpeakKey: "s8k_sk_made_up_for_shots_000" },
    settings: { names: ["Jahn", "Mariel", "Okonkwo", "SyncSigns", "Ottawa"] },
  });
  try {
    const { app } = run;
    await hook(app, "openSettings", "general");
    const page = await pageOf(app, "settings");
    await page.waitForSelector("main[data-section='general']");
    await shootSettings(app, "settings-general");
    await page.getByRole("button", { name: strings.settings.general.changeLabel }).click();
    await shootSettings(app, "settings-general-waiting");
    await page.keyboard.press("Escape");
    for (const s of ["contexts", "names", "invitation", "ownKeys", "privacy"] as const) {
      await hook(app, "openSettings", s);
      await page.waitForSelector(`main[data-section='${s}']`);
      await shootSettings(app, `settings-${s}`);
    }
    await hook(app, "openSettings", "contexts");
    await page.getByRole("button", { name: strings.settings.contexts.edit(strings.contexts.email) }).click();
    await shootSettings(app, "settings-contexts-open");
  } finally {
    await run.close();
    await server.close();
  }
});

test("settings, Your own keys: none yet, a Sign-Speak key alone, and one with an invitation as well", async () => {
  for (const [name, secrets] of [
    ["30a-desktop-ownkeys-empty", {}],
    ["30a-desktop-ownkeys-signspeak-only", { signSpeakKey: "s8k_sk_made_up_for_shots_000" }],
    ["30a-desktop-ownkeys-with-invitation", { signSpeakKey: "s8k_sk_made_up_for_shots_000", invitationToken: TOKEN }],
  ] as const) {
    const run = await launch({ hosted: true, secrets, settings: { mode: "ownKeys" } });
    try {
      await hook(run.app, "openSettings", "ownKeys");
      const page = await pageOf(run.app, "settings");
      await page.waitForSelector("main[data-section='ownKeys']");
      await shootSettings(run.app, name);
    } finally {
      await run.close();
    }
  }
});

test("the panel's box for an invitation used up, with no key saved: a person's own Sign-Speak key works too", async () => {
  const server = await fakeServer({ practice: false, remaining: 0 });
  const reads = () => server.seen.filter((s) => s.path === "/api/me").length;
  const run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  try {
    await openBackdrop(run.app);
    await expect.poll(reads).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 400));
    await tapSignKey(run.app);
    await expect(run.page.locator("[data-own-key-instead]")).toBeVisible();
    await shoot(run.app, "30a-desktop-spent-own-key");
  } finally {
    await run.close();
    await server.close();
  }
});

test("the tray menu's contents, as text, with the camera off and on", async () => {
  const server = await fakeServer({ practice: false, remaining: 102 });
  const run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  try {
    const text = async () =>
      (await hook(run.app, "tray")).items.map((i) => (i.type === "separator" ? "-----" : `${i.label}${i.enabled === false ? "   (not a button, or not now)" : ""}`)).join("\n");
    await expect.poll(text).toContain("1:42");
    const off = await text();
    await tapSignKey(run.app);
    await expect(run.page.getByRole("button", { name: "Done" })).toBeEnabled();
    await expect.poll(async () => (await hook(run.app, "tray")).camera).toBe(true);
    const on = await text();
    writeFileSync(join(OUT, "menu.txt"), `The tray menu, camera off:\n\n${off}\n\nWith the camera on (the icon is the filled mark):\n\n${on}\n`);
  } finally {
    await run.close();
    await server.close();
  }
});

test("the check panel with Remember {word}?, then with Always use {style} in {app}?", async () => {
  const run = await launch({ settings: { fallback: { style: "message", after: "check", language: "en" } } });
  try {
    await openBackdrop(run.app);
    await tapSignKey(run.app);
    await expect(run.page.getByRole("button", { name: "Done" })).toBeEnabled();
    await run.page.waitForTimeout(600);
    await tapSignKey(run.app);
    await expect.poll(() => stageOf(run.page), { timeout: 15_000 }).toBe("check");
    await run.page.getByRole("button", { name: strings.check.edit }).click();
    await run.page.getByRole("textbox", { name: strings.check.editLabel }).fill("I can meet Jahn on Friday. Please send the forms before then.");
    await run.page.getByRole("button", { name: strings.check.editDone }).click();
    await expect(run.page.getByText(strings.check.remember("Jahn"))).toBeVisible();
    await shoot(run.app, "check-remember");
    await run.page.getByRole("button", { name: strings.check.rememberYes }).click();
    await run.page.getByRole("button", { name: strings.check.chip(strings.contexts.fallback) }).click();
    await run.page.getByRole("radio", { name: new RegExp(strings.contexts.ai) }).click();
    await expect(run.page.getByText(strings.check.always(strings.styles.prompt, "TextEdit"))).toBeVisible();
    await shoot(run.app, "check-always");
  } finally {
    await run.close();
  }
});

test("the panel checking an invitation known to have ended", async () => {
  const server = await fakeServer({ practice: false, remaining: 0 });
  const run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN } });
  try {
    await openBackdrop(run.app);
    await expect.poll(() => server.seen.filter((s) => s.path === "/api/me").length).toBeGreaterThan(0);
    await run.page.waitForTimeout(500);
    Object.assign(server.state, { meDelayMs: 20_000, remaining: 300 });
    await tapSignKey(run.app);
    await expect(run.page.getByText(strings.invitation.checkingLine)).toBeVisible();
    await shoot(run.app, "invitation-checking");
  } finally {
    await run.close();
    await server.close();
  }
});

test("Privacy with the history on and two entries, and its question before turning it off", async () => {
  const run = await launch({ settings: { history: true } });
  try {
    for (let i = 0; i < 2; i++) {
      await tapSignKey(run.app);
      await expect(run.page.getByRole("button", { name: "Done" })).toBeEnabled();
      await run.page.waitForTimeout(600);
      await tapSignKey(run.app);
      await expect.poll(async () => (await hook(run.app, "keystrokes")).length, { timeout: 15_000 }).toBe(i + 1);
      await expect.poll(() => stageOf(run.page)).toBe("idle");
    }
    await hook(run.app, "openSettings", "privacy");
    const page = await pageOf(run.app, "settings");
    await expect(page.getByRole("list", { name: strings.settings.privacy.historyLabel }).getByRole("listitem")).toHaveCount(2);
    await shootSettings(run.app, "settings-privacy-history");
    await page.getByRole("switch", { name: strings.settings.privacy.history }).click();
    await expect(page.getByText(strings.settings.privacy.turnOffQuestion)).toBeVisible();
    await shootSettings(run.app, "settings-privacy-turn-off");
  } finally {
    await run.close();
  }
});

for (const step of ["typed", "clipboard"] as const) {
  test(`a video message: ${step === "typed" ? "the check panel with Video message, and the note after its link is typed" : "the done panel with the link on the clipboard"}`, async () => {
    const server = await fakeServer({ practice: false, remaining: 102, videoMessages: true });
    const run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN }, settings: { contexts: [], fallback: { style: "message", after: "check", language: "en" } } });
    try {
      const { app, page } = run;
      await expect.poll(() => server.seen.some((s) => s.path === "/api/me")).toBe(true);
      await openBackdrop(app);
      await tapSignKey(app);
      await expect(page.getByRole("button", { name: "Done" })).toBeEnabled();
      await page.waitForTimeout(600);
      await tapSignKey(app);
      await expect.poll(() => stageOf(page), { timeout: 15_000 }).toBe("check");
      if (step === "typed") {
        await shoot(app, "video-check");
        // Message link opens the link's choices; the button under them makes it.
        await page.getByRole("button", { name: strings.destinations.video.full }).click();
        await expect(page.getByRole("button", { name: strings.mix.make })).toBeVisible();
        await shoot(app, "video-check-choices");
        await page.getByRole("button", { name: strings.mix.make }).click();
        await expect.poll(() => hook(app, "noteVisible"), { timeout: 15_000 }).toBe(true);
        await shoot(app, "video-note", "note");
      } else {
        await hook(app, "setFront", { name: "Notes", pid: 4242 });
        await page.getByRole("button", { name: strings.destinations.video.full }).click();
        await page.getByRole("button", { name: strings.mix.make }).click();
        await expect(page.getByRole("heading", { name: strings.done.linkClipboard })).toBeVisible({ timeout: 15_000 });
        await shoot(app, "video-done-clipboard");
      }
    } finally {
      await run.close();
      await server.close();
    }
  });
}

test("settings, Invitation: the video messages, one on its way, one sent, one that did not finish, and the delete question", async () => {
  const server = await fakeServer({ practice: false, remaining: 102, videoMessages: true });
  const run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN }, settings: { contexts: [], fallback: { style: "message", after: "check", language: "en" } } });
  try {
    const { app, page } = run;
    await expect.poll(() => server.seen.some((s) => s.path === "/api/me")).toBe(true);
    const oneMessage = async () => {
      await tapSignKey(app);
      await expect(page.getByRole("button", { name: "Done" })).toBeEnabled();
      await page.waitForTimeout(600);
      await tapSignKey(app);
      await expect.poll(() => stageOf(page), { timeout: 15_000 }).toBe("check");
      await page.getByRole("button", { name: strings.destinations.video.full }).click();
      await page.getByRole("button", { name: strings.mix.make }).click();
      await expect.poll(() => stageOf(page), { timeout: 15_000 }).toBe("idle");
    };
    await oneMessage();
    server.state.uploadRefused = true;
    await oneMessage();
    await expect.poll(async () => (await hook(app, "tray")).items.some((i) => i.label === strings.video.menuFailed), { timeout: 15_000 }).toBe(true);
    server.state.uploadRefused = false;
    server.state.uploadDelayMs = 60_000;
    await oneMessage();
    await hook(app, "openSettings", "invitation");
    const settings = await pageOf(app, "settings");
    await expect(settings.locator("[data-video-link]")).toHaveCount(3);
    await settings.waitForTimeout(800);
    await shootSettings(app, "video-settings-list");
    await settings.locator("[data-video-link]").nth(1).getByRole("button", { name: strings.video.delete }).click();
    await shootSettings(app, "video-settings-delete-question");
    await settings.getByRole("button", { name: strings.video.confirmYes }).click();
    await expect(settings.getByText(strings.video.deleted)).toBeVisible();
    await shootSettings(app, "video-settings-deleted");
    await hook(app, "openSettings", "ownKeys");
    await settings.waitForSelector("main[data-section='ownKeys']");
    await shootSettings(app, "video-settings-own-keys");
  } finally {
    await run.close();
    await server.close();
  }
});

// The sign key that cannot be seen (listenerKeeper.ts): settings and the tray menu while it cannot be had (the stand-in
// listener refuses its starts), settings on a Mac without the permission, and the note whose Undo it took away.
test("the notice while the sign key cannot be seen: settings, the tray menu, and the note with no Undo", async () => {
  test.setTimeout(90_000);
  const menuText = async (app: ElectronApplication) =>
    (await hook(app, "tray")).items.map((i) => (i.type === "separator" ? "-----" : `${i.label}${i.enabled === false ? "   (not a button)" : ""}`)).join("\n");
  const run = await launch({ settings: { contexts: [], fallback: { style: "message", after: "type", language: "en" } } });
  try {
    const { app } = run;
    // The note first: the listener stops giving keys during a take, and the paste's own keys show it.
    await openBackdrop(app);
    await tapSignKey(app);
    await expect(run.page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
    await run.page.waitForTimeout(600);
    await hook(app, "stopListener");
    await run.page.getByRole("button", { name: strings.camera.done }).click();
    await expect.poll(() => hook(app, "noteVisible"), { timeout: 15_000 }).toBe(true);
    const note = await pageOf(app, "note");
    await note.locator("section").first().hover();
    await expect(note.locator("[data-keys-unseen='why']")).toBeVisible({ timeout: 10_000 });
    await shoot(app, "heal-note-in-the-app", "note");
    // Then the notice. A Mac never stops a running listener, so the one silent since the paste is shown as it is (quit
    // and open again). Windows restarts it quietly; there, every start is then refused.
    if (process.platform !== "darwin") {
      await hook(app, "refuseListenerStarts", 1000);
      await hook(app, "stopListener");
      await hook(app, "windowInput", "key");
    }
    await expect.poll(async () => (await hook(app, "listener")).seeing?.kind, { timeout: 15_000 }).toBe("down");
    await hook(app, "openSettings", "general");
    const page = await pageOf(app, "settings");
    await page.waitForSelector("main[data-section='general'] [data-seeing]");
    await shootSettings(app, `heal-settings-${process.platform}`);
    // Privacy says what the app does with keys and clicks.
    await hook(app, "openSettings", "privacy");
    await page.waitForSelector("main[data-section='privacy'] [data-keys-line]");
    await shootSettings(app, "heal-settings-privacy");
    writeFileSync(join(OUT, `heal-menu-${process.platform}.txt`), `The tray menu while the sign key cannot be seen (${process.platform}):\n\n${await menuText(app)}\n`);
  } finally {
    await run.close();
  }
  if (process.platform !== "darwin") return;
  const mac = await launch({ canType: false });
  try {
    await hook(mac.app, "openSettings", "general");
    const page = await pageOf(mac.app, "settings");
    await page.waitForSelector("main[data-section='general'] [data-seeing='permission']");
    await shootSettings(mac.app, "heal-settings-darwin-no-permission");
    writeFileSync(join(OUT, "heal-menu-darwin-no-permission.txt"), `The tray menu on a Mac without the permission:\n\n${await menuText(mac.app)}\n`);
  } finally {
    await mac.close();
  }
  // The permission taken while the listener runs: the app leaves it running, so after turning it on comes quit and open.
  const taken = await launch();
  try {
    await hook(taken.app, "setCanType", false);
    await expect.poll(async () => (await hook(taken.app, "listener")).seeing).toEqual({ kind: "down", why: "permission", quit: true });
    await hook(taken.app, "openSettings", "general");
    const page = await pageOf(taken.app, "settings");
    await page.waitForSelector("main[data-section='general'] [data-seeing='permission']");
    await shootSettings(taken.app, "heal-settings-darwin-permission-taken");
    writeFileSync(join(OUT, "heal-menu-darwin-permission-taken.txt"), `The tray menu on a Mac whose permission was taken while it ran:\n\n${await menuText(taken.app)}\n`);
  } finally {
    await taken.close();
  }
});
