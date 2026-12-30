// Typing at the cursor, the note after it, Undo and Check, and the first run, in the built app (src/main/typeAtCursor.ts,
// afterTyping.ts, noteController.ts, firstRunWindow.ts). The clipboard is one in memory, keystrokes go nowhere, and
// the app in front is made up (src/main/e2eHooks.ts): nothing here touches this computer's clipboard or keyboard.
import { expect, test } from "@playwright/test";
import type { ElectronApplication } from "@playwright/test";
import { strings } from "@signtype/core";
import { fakeServer, OFFER_ENGLISH, TOKEN } from "./fakeServer";
import { hook, launch, pageOf, panelMode, pressKey, stageOf, tapSignKey, windowOf } from "./launch";
import type { Launched } from "./launch";

const ENGLISH = "I can meet on Friday. Please send the forms before then.";
const EDITED_AGAIN = "I can meet on Saturday. Please send the forms before then.";
const BEFORE = [[{ type: "text/plain", data: "What was on the clipboard" }, { type: "image/png", data: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3] }]];
/** uiohook-napi's codes: V and Z, Command (Mac) and Control (Windows). */
const V = 0x2f;
const Z = 0x2c;
const MOD = process.platform === "darwin" ? 0x0e5b : 0x001d;

let run: Launched | undefined;
test.afterEach(async () => {
  await run?.close();
  run = undefined;
});

/** One take: tap, a moment of signing, tap. With "Type right away" (the default for an app no context lists) it is typed. */
async function signOnce(r: Launched) {
  await tapSignKey(r.app);
  await expect(r.page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  await r.page.waitForTimeout(600);
  await tapSignKey(r.app);
}

const keystrokes = (app: ElectronApplication) => hook(app, "keystrokes");

test("a take is typed into the app in front: the panel hides, one paste, the clipboard comes back, the note shows without focus", async () => {
  run = await launch();
  await signOnce(run);
  await expect.poll(() => keystrokes(run!.app), { timeout: 15_000 }).toHaveLength(1);
  const [paste] = await keystrokes(run.app);
  expect(paste).toEqual({ key: V, modifiers: [MOD], clipboard: ENGLISH });
  await expect.poll(() => hook(run!.app, "clipboard")).toEqual(BEFORE);
  // The panel never showed the done panel; it is hidden and idle again.
  await expect.poll(() => stageOf(run!.page)).toBe("idle");
  expect(await panelMode(run.app)).toBe("hidden");
  // The note: shown, never focusable, never focused, at the bottom right.
  await expect.poll(() => hook(run!.app, "noteVisible")).toBe(true);
  const note = await pageOf(run.app, "note");
  await expect(note.getByRole("heading", { name: strings.note.typedInto("TextEdit") })).toBeVisible();
  await expect(note.getByText(`${strings.styles.message}.`)).toBeVisible();
  await expect(note.getByRole("button", { name: strings.note.undo })).toBeVisible();
  const w = (await windowOf(run.app, "note"))!;
  expect(w).toMatchObject({ visible: true, focused: false, focusable: false });
  // The app's own paste was not counted as a key: Undo is still offered.
  expect(await keystrokes(run.app)).toHaveLength(1);
});

test("two takes in a row into the same app are joined by one space", async () => {
  run = await launch();
  await signOnce(run);
  await expect.poll(() => keystrokes(run!.app), { timeout: 15_000 }).toHaveLength(1);
  await expect.poll(() => stageOf(run!.page)).toBe("idle");
  await signOnce(run);
  await expect.poll(() => keystrokes(run!.app), { timeout: 15_000 }).toHaveLength(2);
  expect((await keystrokes(run.app))[1]!.clipboard).toBe(` ${ENGLISH}`);
});

test("Undo on the note sends the undo shortcut once and says so; a key pressed since takes Undo away", async () => {
  run = await launch();
  await signOnce(run);
  await expect.poll(() => hook(run!.app, "noteVisible"), { timeout: 15_000 }).toBe(true);
  const note = await pageOf(run.app, "note");
  await note.getByRole("button", { name: strings.note.undo }).click();
  await expect.poll(() => keystrokes(run!.app)).toHaveLength(2);
  expect((await keystrokes(run.app))[1]).toMatchObject({ key: Z, modifiers: [MOD] });
  await expect(note.getByRole("heading", { name: strings.note.undone })).toBeVisible();
  await expect(note.getByRole("button", { name: strings.note.undo })).toHaveCount(0);

  // A second take, then a key: no Undo, and a click on a stale Undo sends nothing.
  await expect.poll(() => stageOf(run!.page)).toBe("idle");
  await signOnce(run);
  await expect.poll(() => keystrokes(run!.app), { timeout: 15_000 }).toHaveLength(3);
  await expect(note.getByRole("button", { name: strings.note.undo })).toBeVisible();
  await pressKey(run.app, "Other", true);
  await pressKey(run.app, "Other", false);
  await expect(note.getByRole("button", { name: strings.note.undo })).toHaveCount(0);
  expect(await keystrokes(run.app)).toHaveLength(3);
});

test("Check on the note opens the check panel on that take; Type it there undoes and types it again", async () => {
  run = await launch();
  await signOnce(run);
  await expect.poll(() => hook(run!.app, "noteVisible"), { timeout: 15_000 }).toBe(true);
  const note = await pageOf(run.app, "note");
  await note.getByRole("button", { name: strings.note.check }).click();
  await expect.poll(() => stageOf(run!.page)).toBe("check");
  await expect.poll(() => panelMode(run!.app)).toBe("focused");
  await expect.poll(() => hook(run!.app, "noteVisible")).toBe(false);
  await expect(run.page.getByText(ENGLISH)).toBeVisible();
  // Every time the panel is shown from here on: once typed it must not come back, least of all with the keyboard.
  await run.app.evaluate(({ BrowserWindow }) => {
    const shown: string[] = [];
    (globalThis as { panelShown?: string[] }).panelShown = shown;
    const panel = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/panel/index.html"))!;
    for (const m of ["show", "showInactive", "focus"] as const) {
      const original = panel[m].bind(panel);
      panel[m] = () => void (shown.push(m), original());
    }
  });
  await run.page.getByRole("button", { name: new RegExp(strings.destinations.type.full) }).click();
  await expect.poll(() => keystrokes(run!.app), { timeout: 15_000 }).toHaveLength(3);
  const [, undo, paste] = await keystrokes(run.app);
  expect(undo).toMatchObject({ key: Z });
  expect(paste).toMatchObject({ key: V, clipboard: ENGLISH });
  await expect.poll(() => stageOf(run!.page)).toBe("idle");
  expect(await run.app.evaluate(() => (globalThis as { panelShown?: string[] }).panelShown)).toEqual([]);
});

// Run 50169958950: a Windows app held still through Type it took the Undo and never the paste. The app cannot see that;
// the edited English is not lost, since the note for it offers Check, which opens it again.
test("after Type it with the English edited, Check on the new note opens the edited English again", async () => {
  run = await launch();
  await signOnce(run);
  await expect.poll(() => hook(run!.app, "noteVisible"), { timeout: 15_000 }).toBe(true);
  await (await pageOf(run.app, "note")).getByRole("button", { name: strings.note.check }).click();
  await expect.poll(() => stageOf(run!.page)).toBe("check");
  await run.page.getByRole("button", { name: strings.check.edit }).click();
  await run.page.getByRole("textbox", { name: strings.check.editLabel }).fill(EDITED_AGAIN);
  await run.page.getByRole("button", { name: strings.check.editDone }).click();
  await run.page.getByRole("button", { name: new RegExp(strings.destinations.type.full) }).click();
  await expect.poll(() => keystrokes(run!.app), { timeout: 15_000 }).toHaveLength(3);
  await expect.poll(() => stageOf(run!.page)).toBe("idle");
  await expect.poll(() => hook(run!.app, "noteVisible"), { timeout: 15_000 }).toBe(true);
  await (await pageOf(run.app, "note")).getByRole("button", { name: strings.note.check }).click();
  await expect.poll(() => stageOf(run!.page)).toBe("check");
  await expect(run.page.getByText(EDITED_AGAIN)).toBeVisible();
});

// Run 50176176318: Type it into an app that never came to the front sent no key and left the first text, rightly; the
// record could not show that the panel said so. Its words are read from the moment Type it is chosen.
test("Type it when the app typed into never comes to the front: the panel says the first English is still there, for as long as the clipboard's done panel stays", async () => {
  run = await launch();
  await signOnce(run);
  await expect.poll(() => hook(run!.app, "noteVisible"), { timeout: 15_000 }).toBe(true);
  await (await pageOf(run.app, "note")).getByRole("button", { name: strings.note.check }).click();
  await expect.poll(() => stageOf(run!.page)).toBe("check");
  await hook(run.app, "setFront", { name: "Slack", pid: 4242 });
  const chosenAt = Date.now();
  await run.page.getByRole("button", { name: new RegExp(strings.destinations.type.full) }).click();
  const said = run.page.getByRole("heading", { name: strings.done.firstKept });
  await expect(said).toBeVisible({ timeout: 15_000 });
  const shownAt = Date.now();
  expect((await windowOf(run.app, "panel"))?.visible, "the panel window is shown, not only its page").toBe(true);
  await expect(said).toBeHidden({ timeout: 15_000 });
  const keptMs = Date.now() - shownAt;
  expect(keptMs, `the words stay long enough to read (shown ${shownAt - chosenAt} ms after Type it)`).toBeGreaterThan(5_000);
  expect((await keystrokes(run.app)).filter((k) => k.key === Z)).toHaveLength(0);
});

test("a double-click on Undo sends one undo", async () => {
  run = await launch();
  await signOnce(run);
  await expect.poll(() => hook(run!.app, "noteVisible"), { timeout: 15_000 }).toBe(true);
  const note = await pageOf(run.app, "note");
  await note.getByRole("button", { name: strings.note.undo }).dblclick();
  await expect(note.getByRole("heading", { name: strings.note.undone })).toBeVisible();
  await run.page.waitForTimeout(500);
  expect((await keystrokes(run.app)).filter((k) => k.key === Z)).toHaveLength(1);
});

test("Check after a key pressed since: Type it never pastes a second copy; the new English is on the clipboard, and the panel says so", async () => {
  run = await launch();
  await signOnce(run);
  await expect.poll(() => hook(run!.app, "noteVisible"), { timeout: 15_000 }).toBe(true);
  await pressKey(run.app, "Other", true);
  await pressKey(run.app, "Other", false);
  const note = await pageOf(run.app, "note");
  await note.getByRole("button", { name: strings.note.check }).click();
  await expect.poll(() => stageOf(run!.page)).toBe("check");
  await run.page.getByRole("button", { name: new RegExp(strings.destinations.type.full) }).click();
  await expect(run.page.getByRole("heading", { name: strings.done.firstKept })).toBeVisible({ timeout: 15_000 });
  expect(await keystrokes(run.app)).toHaveLength(1);
  expect(await hook(run.app, "clipboard")).toEqual([[{ type: "text/plain", data: ENGLISH }]]);
});

test("another app in front: nothing pasted, the English stays on the clipboard, and the done panel says so", async () => {
  run = await launch();
  await tapSignKey(run.app);
  await expect(run.page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  await run.page.waitForTimeout(600);
  await hook(run.app, "setFront", { name: "Slack", pid: 4242 });
  await tapSignKey(run.app);
  await expect(run.page.getByRole("heading", { name: strings.done.clipboard })).toBeVisible({ timeout: 15_000 });
  expect(await panelMode(run.app)).toBe("inactive");
  expect(await keystrokes(run.app)).toEqual([]);
  expect(await hook(run.app, "clipboard")).toEqual([[{ type: "text/plain", data: ENGLISH }]]);
  expect(await hook(run.app, "noteVisible")).toBe(false);
});

test("not allowed to type: the panel never hides, nothing is pasted, and it says the English is on the clipboard", async () => {
  test.skip(process.platform !== "darwin", "typing needs a permission only on a Mac: Windows has none to withhold (permissions.ts)");
  run = await launch({ canType: false });
  await signOnce(run);
  await expect(run.page.getByRole("heading", { name: strings.done.clipboard })).toBeVisible({ timeout: 15_000 });
  expect(await keystrokes(run.app)).toEqual([]);
  expect(await hook(run.app, "clipboard")).toEqual([[{ type: "text/plain", data: ENGLISH }]]);
});

test("a key still held when the English is ready: the paste waits for it", async () => {
  run = await launch();
  await tapSignKey(run.app);
  await expect(run.page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  await run.page.waitForTimeout(600);
  await tapSignKey(run.app);
  await pressKey(run.app, "Modifier", true);
  await run.page.waitForTimeout(1200);
  expect(await keystrokes(run.app)).toEqual([]);
  await pressKey(run.app, "Modifier", false);
  await expect.poll(() => keystrokes(run!.app), { timeout: 5_000 }).toHaveLength(1);
});

for (const classic of [false, true]) {
  const beside = classic ? ", with Windows' classic scrollbars" : "";
  // The first run is two steps; each fits its window without scrolling, in the screen's own room and in the room the
  // smallest screen it is held to gives: GitHub's Windows machine, a 720 px work area (the first run once needed 686 px
  // of words there, in 598), and a Mac's 961 px. The window is told its height once for each step it shows.
  for (const room of [null, process.platform === "win32" ? 720 : 961] as const) {
    const where = room ? ` in a ${room} px work area` : "";
    test(`at its normal size each step of the welcome window's words does not scroll, and it asks for its height once for each${where}${beside}`, async () => {
      run = await launch({ canType: false, settings: { firstRunDone: false }, classicScrollbars: classic, ...(room ? { workAreaHeight: room } : {}) });
      const first = await pageOf(run.app, "first-run");
      const fits = async (step: string) => {
        await first.waitForTimeout(1000);
        const room = await first.evaluate(() => {
          const body = document.querySelector<HTMLElement>("[data-fr-body]")!;
          return { scroll: body.scrollHeight, client: body.clientHeight };
        });
        expect(room.scroll, `${step}: words ${room.scroll} px in ${room.client} px`).toBeLessThanOrEqual(room.client);
      };
      await expect(first.getByRole("heading", { name: strings.firstRun.title })).toBeVisible();
      await fits("step 1");
      expect(await hook(run.app, "firstRunSizes"), "one height for step 1").toHaveLength(1);
      // Every frame from the press until the window has followed: no frame draws the words' scrollbar (words taller than
      // their room, with scrolling on), so a step never shows one for an instant on its way to fitting.
      const withoutFlash = async (what: string, press: () => Promise<void>) => {
        await first.evaluate(() => {
          const w = window as unknown as { __flash: number; __watch: boolean };
          w.__flash = 0;
          w.__watch = true;
          const body = document.querySelector<HTMLElement>("[data-fr-body]")!;
          const frame = () => {
            if (body.scrollHeight > body.clientHeight + 1 && getComputedStyle(body).overflowY !== "hidden") w.__flash += 1;
            if (w.__watch) requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        });
        await press();
        await first.waitForTimeout(800);
        const flash = await first.evaluate(() => ((window as unknown as { __watch: boolean }).__watch = false, (window as unknown as { __flash: number }).__flash));
        expect(flash, `frames with a scrollbar on the way to ${what}`).toBe(0);
      };
      await withoutFlash("step 2", () => first.getByRole("button", { name: strings.firstRun.next }).click());
      await expect(first.getByRole("radiogroup")).toBeVisible();
      // The keyboard goes to the new step's heading, which a screen reader says with "Step 2 of 2".
      await expect(first.getByRole("heading", { name: strings.firstRun.after.heading })).toBeFocused();
      await expect(first.getByRole("heading", { name: strings.firstRun.after.heading })).toHaveAccessibleDescription(strings.firstRun.stepOf(2, 2));
      await fits("step 2");
      expect(await hook(run.app, "firstRunSizes"), "one more height for step 2").toHaveLength(2);
      await withoutFlash("step 1 again", () => first.getByRole("button", { name: strings.firstRun.back }).click());
      await expect(first.getByRole("heading", { name: strings.firstRun.title })).toBeFocused();
      await fits("step 1 again");
      const sizes = await hook(run.app, "firstRunSizes");
      expect(sizes, "and once more going back").toHaveLength(3);
      // What the window asked for at each step, for the report: step 1, step 2, step 1 again.
      process.stderr.write(`first run window heights asked for${where}${beside}: ${sizes.join(", ")}\n`);
    });
  }

  test(`on a short screen the welcome window fits it: its words scroll, and its buttons stay in view and take a click${beside}`, async () => {
    run = await launch({ canType: false, settings: { firstRunDone: false }, classicScrollbars: classic });
    const first = await pageOf(run.app, "first-run");
    await expect(first.getByRole("heading", { name: strings.firstRun.title })).toBeVisible();
    // A short work area (a laptop with its text made larger), then the page's height told again.
    await run.app.evaluate(({ screen }) => {
      const real = screen.getDisplayMatching.bind(screen);
      screen.getDisplayMatching = (r) => {
        const d = real(r);
        return { ...d, workArea: { ...d.workArea, height: 360 } };
      };
    });
    await first.evaluate(() => window.stt.firstRun.size(900));
    const height = async () =>
      run!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/first-run/index.html"))!.getBounds().height);
    await expect.poll(height).toBe(360 - 32);
    const main = first.getByRole("button", { name: process.platform === "darwin" ? strings.firstRun.permission.open : strings.firstRun.next });
    await expect(main).toBeInViewport({ ratio: 1 });
    // Stable, and nothing over it: a click would reach it (the trial does not press it).
    await main.click({ trial: true, timeout: 5_000 });
    const scrolls = await first.evaluate(() => {
      const body = document.querySelector<HTMLElement>("[data-fr-body]")!;
      return body.scrollHeight > body.clientHeight;
    });
    expect(scrolls, "the words scroll").toBe(true);
    // The second step, in the same short window: its buttons are in view and take a click too.
    await first.getByRole("button", { name: strings.firstRun.next }).click();
    await expect(first.getByRole("radiogroup")).toBeVisible();
    for (const name of [strings.firstRun.done, strings.firstRun.back]) {
      const button = first.getByRole("button", { name });
      await expect(button).toBeInViewport({ ratio: 1 });
      await button.click({ trial: true, timeout: 5_000 });
    }
  });
}

test("the first run shows while typing is not allowed, sees the grant by itself, and the lone sign key then works", async () => {
  test.skip(process.platform !== "darwin", "the permission is a Mac's");
  run = await launch({ canType: false });
  const first = await pageOf(run.app, "first-run");
  await expect(first.getByRole("heading", { name: strings.firstRun.permission.heading })).toBeVisible();
  await expect(first.getByText(strings.firstRun.permission.waiting)).toBeVisible();
  await expect(first.getByText(strings.firstRun.how.step2("Option+Shift+S"))).toBeVisible();
  // Not yet allowed: Next still goes on to the question and Back returns to the permission, still waiting.
  await first.getByRole("button", { name: strings.firstRun.next }).click();
  await expect(first.getByRole("radiogroup")).toBeVisible();
  await first.getByRole("button", { name: strings.firstRun.back }).click();
  await expect(first.getByText(strings.firstRun.permission.waiting)).toBeVisible();
  await hook(run.app, "setCanType", true);
  await expect(first.getByText(strings.firstRun.permission.granted)).toBeVisible({ timeout: 5_000 });
  await expect(first.getByText(strings.firstRun.how.step2(strings.keys.RightOption))).toBeVisible();
  // The lone key, through the key listener, now opens the panel.
  await tapSignKey(run.app);
  await expect.poll(() => stageOf(run!.page)).toMatch(/^(camera|signing)$/);
  await first.getByRole("button", { name: strings.firstRun.next }).click();
  await first.getByRole("button", { name: strings.firstRun.done }).click();
  await expect.poll(() => hook(run!.app, "firstRunShown")).toBe(false);
});

// Exercise the My signs offer end to end in the built app. Translation and shaping come
// from the test's own fake server, the names and signs are made up, and the keys go to the made-up app in front.
test("the note's offer: a take typed right away, the offer pressed, one Undo and the new English pasted in its place, and no Enter", async () => {
  const server = await fakeServer({ practice: false, offer: true });
  try {
    const signs = [{ id: "sign-e2e-1", meaning: "Grandma Rose", readings: [{ text: "water", putBack: 0 }] }];
    run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN }, settings: { names: ["Grandma Rose"], signs } });
    await signOnce(run);
    await expect.poll(() => keystrokes(run!.app), { timeout: 20_000 }).toHaveLength(1);
    expect((await keystrokes(run.app))[0]).toEqual({ key: V, modifiers: [MOD], clipboard: OFFER_ENGLISH });
    // The person's signs went with the take to shaping.
    const shape = server.seen.find((s) => s.path === "/api/shape")!;
    expect(JSON.parse(shape.body).signs).toEqual([{ meaning: "Grandma Rose", readings: ["water"] }]);
    await expect.poll(() => hook(run!.app, "noteVisible"), { timeout: 15_000 }).toBe(true);
    const note = await pageOf(run.app, "note");
    await note.getByRole("button", { name: strings.note.offerLabel("Water", "Grandma Rose") }).click();
    await expect.poll(() => keystrokes(run!.app), { timeout: 15_000 }).toHaveLength(3);
    const [, undo, paste] = await keystrokes(run.app);
    expect(undo).toMatchObject({ key: Z, modifiers: [MOD] });
    expect(paste).toEqual({ key: V, modifiers: [MOD], clipboard: "Grandma Rose is here." });
    // Typed once, never followed by Enter: three keystrokes in all, and none of them a key of their own.
    await run.page.waitForTimeout(1500);
    expect((await keystrokes(run.app)).map((k) => k.key)).toEqual([V, Z, V]);
    // The note tells of the new English, with no offer left.
    await expect(note.getByRole("heading", { name: strings.note.typedInto("TextEdit") })).toBeVisible();
    await expect(note.getByRole("button", { name: strings.note.offerLabel("Water", "Grandma Rose") })).toHaveCount(0);
    // The person's clipboard is theirs again.
    await expect.poll(() => hook(run!.app, "clipboard")).toEqual(BEFORE);
  } finally {
    await run?.close();
    run = undefined;
    await server.close();
  }
});
