// The one question before an email, in the built app (core's machine and card, backendHost.ts, our server's /api/prepare,
// faked on this computer's loopback). The mail app is a list in memory (the draft is recorded, never opened), the
// clipboard is one in memory and keystrokes go nowhere: nothing here touches this computer's own.
import { expect, test } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import { strings } from "@signtype/core";
import { ENGLISH, fakeServer, TOKEN } from "./fakeServer";
import type { FakeState } from "./fakeServer";
import { hook, launch, recordedFor, stageOf, tapSignKey, watchRecorder } from "./launch";
import type { Launched } from "./launch";

const QUESTION = {
  text: strings.check.question.which,
  // "fake server" in "Hello from the fake server."
  span: { start: 15, end: 26 },
  choices: [
    { label: "test server", replacement: "test server" },
    { label: "other server", replacement: "other server" },
  ],
};

let run: Launched | undefined;
let server: Awaited<ReturnType<typeof fakeServer>> | undefined;
test.afterEach(async () => {
  await run?.close();
  await server?.close();
  run = undefined;
  server = undefined;
});

async function start(state: Partial<FakeState> = {}) {
  server = await fakeServer({ practice: false, question: QUESTION, ...state });
  run = await launch({ hosted: server.url, secrets: { invitationToken: TOKEN }, settings: { fallback: { style: "message", after: "check", language: "en" } } });
  await expect.poll(() => server!.seen.some((s) => s.path === "/api/me")).toBe(true);
  return { app: run.app, page: run.page };
}

async function toCheck(app: ElectronApplication, page: Page) {
  await watchRecorder(page);
  await tapSignKey(app);
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeEnabled();
  await recordedFor(page);
  await tapSignKey(app);
  await expect.poll(() => stageOf(page), { timeout: 20_000 }).toBe("check");
}

/** A picture for a person to judge, only when SIGNTYPE_SHOTS names a folder. */
const picture = async (p: Page, name: string) => {
  if (process.env.SIGNTYPE_SHOTS) await p.screenshot({ path: `${process.env.SIGNTYPE_SHOTS}/${name}.png` });
};

const prepares = () => server!.seen.filter((s) => s.path === "/api/prepare").map((s) => JSON.parse(s.body) as Record<string, unknown>);
const group = (page: Page) => page.getByRole("group", { name: QUESTION.text });

test("an email asks its question first; a choice goes in, the draft opens at once with the answered English and the subject made with the question", async () => {
  const { app, page } = await start();
  await toCheck(app, page);
  await page.getByRole("button", { name: strings.destinations.email.full }).click();
  await expect(group(page)).toBeVisible();
  await picture(page, "question-email");
  // Nothing opened, and the question came with the English and where it goes.
  expect(await hook(app, "opened")).toEqual([]);
  expect(prepares()).toEqual([{ english: ENGLISH, doubtful: [], drafts: [], destination: "email" }]);
  // A key picks a choice; the focus is in the card.
  await expect(group(page).getByRole("button", { name: /^test server/ })).toBeFocused();
  // A key is not an answer in the first moment after the card comes up (an Enter still down would be an echo).
  await page.waitForTimeout(450);
  await page.keyboard.press("1");
  await expect.poll(() => hook(app, "opened")).toHaveLength(1);
  const [draft] = await hook(app, "opened");
  const query = new URL(draft!.replace("mailto:?", "http://x/?")).searchParams;
  expect(query.get("subject")).toBe("A fake subject");
  expect(query.get("body")).toBe("Hello from the test server.");
  // The subject was made with the question and does not use the part's words, so it stays; no second call is made.
  expect(prepares()).toEqual([{ english: ENGLISH, doubtful: [], drafts: [], destination: "email" }]);
  await expect(page.getByRole("heading", { name: strings.done.email })).toBeVisible();
});

test("a question with one choice, as our server answers it, reaches the card: one button, the key 1 takes it, the draft opens with it", async () => {
  const { app, page } = await start({ question: { ...QUESTION, choices: [QUESTION.choices[0]!] } });
  await toCheck(app, page);
  await page.getByRole("button", { name: strings.destinations.email.full }).click();
  await expect(group(page)).toBeVisible();
  await picture(page, "question-one-choice");
  await expect(group(page).getByRole("button", { name: /^test server/ })).toBeFocused();
  await expect(group(page).getByRole("button", { name: /^other server/ })).toHaveCount(0);
  await page.waitForTimeout(450);
  // A second number is no choice here.
  await page.keyboard.press("2");
  expect(await hook(app, "opened")).toEqual([]);
  await page.keyboard.press("1");
  await expect.poll(() => hook(app, "opened")).toHaveLength(1);
  const [draft] = await hook(app, "opened");
  expect(new URL(draft!.replace("mailto:?", "http://x/?")).searchParams.get("body")).toBe("Hello from the test server.");
});

test("It is fine as it is opens the draft with the English as it was, from one prepare", async () => {
  const { app, page } = await start();
  await toCheck(app, page);
  await page.getByRole("button", { name: strings.destinations.email.full }).click();
  await group(page).getByRole("button", { name: strings.check.question.fine }).click();
  await expect.poll(() => hook(app, "opened")).toHaveLength(1);
  const [draft] = await hook(app, "opened");
  expect(new URL(draft!.replace("mailto:?", "http://x/?")).searchParams.get("body")).toBe(ENGLISH);
  expect(prepares()).toHaveLength(1);
});

test("Sign that part again: the new clip's English takes the place of the part, and the check panel shows it before the draft opens, with no second question", async () => {
  const { app, page } = await start();
  await toCheck(app, page);
  await page.getByRole("button", { name: strings.destinations.email.full }).click();
  await group(page).getByRole("button", { name: strings.check.question.signPart }).click();
  await expect(page.getByRole("button", { name: strings.camera.done })).toBeVisible();
  await page.waitForTimeout(600);
  await tapSignKey(app);
  await expect.poll(() => stageOf(page), { timeout: 20_000 }).toBe("check");
  // The fake server gives the same words for the part: they go where "fake server" was.
  await expect(page.getByText("Hello from the Hello from the fake server.")).toBeVisible();
  expect(await hook(app, "opened")).toEqual([]);
  await expect(group(page)).toHaveCount(0);
  await page.getByRole("button", { name: strings.destinations.email.full }).click();
  await expect.poll(() => hook(app, "opened")).toHaveLength(1);
  expect(prepares().at(-1)).toMatchObject({ english: "Hello from the Hello from the fake server.", asked: true });
  expect(prepares()).toHaveLength(2);
});

test("Escape puts the question away without losing the message: the destinations are back, the question comes again at the next send from the one answer, and nothing opened", async () => {
  const { app, page } = await start();
  await toCheck(app, page);
  await page.getByRole("button", { name: strings.destinations.email.full }).click();
  await expect(group(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(group(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: strings.destinations.email.full })).toBeFocused();
  expect(await hook(app, "opened")).toEqual([]);
  await page.getByRole("button", { name: strings.destinations.email.full }).click();
  await expect(group(page)).toBeVisible();
  expect(prepares()).toHaveLength(1);
});

test("Type it never asks, and nothing waits on the model", async () => {
  const { app, page } = await start();
  await toCheck(app, page);
  await page.getByRole("button", { name: new RegExp(`^${strings.destinations.type.full}`) }).click();
  await expect.poll(() => hook(app, "keystrokes"), { timeout: 15_000 }).toHaveLength(1);
  expect(prepares()).toEqual([]);
});
