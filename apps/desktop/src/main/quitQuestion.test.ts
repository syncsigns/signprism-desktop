import { expect, test, vi } from "vitest";
import { createQuitQuestion } from "./quitQuestion";

/** Electron's before-quit event, as far as it is used. */
const quitEvent = () => ({ preventDefault: vi.fn() });
const later = () => new Promise((r) => setTimeout(r, 0));

/** A question whose answer the test gives when it likes. */
function question() {
  let answer: (yes: boolean) => void = () => {};
  const ask = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)));
  return { ask, answer: (yes: boolean) => answer(yes) };
}

test("with nothing on its way, any quit goes through at once and asks nothing", () => {
  const q = question();
  const quit = vi.fn();
  const gate = createQuitQuestion({ sending: () => false, ask: q.ask, quit });
  const e = quitEvent();
  expect(gate.beforeQuit(e)).toBe(false);
  expect(e.preventDefault).not.toHaveBeenCalled();
  expect(q.ask).not.toHaveBeenCalled();
  expect(quit).not.toHaveBeenCalled();
});

test("every quit by the person's hand comes here (tray, app menu, Cmd+Q, the Dock): while a video is on its way it is held and asked once", async () => {
  const q = question();
  const quit = vi.fn();
  const gate = createQuitQuestion({ sending: () => true, ask: q.ask, quit });
  const e = quitEvent();
  expect(gate.beforeQuit(e)).toBe(true);
  expect(e.preventDefault).toHaveBeenCalledTimes(1);
  expect(q.ask).toHaveBeenCalledTimes(1);
  // A second quit while the question is open is held too, and asks no second question.
  const again = quitEvent();
  expect(gate.beforeQuit(again)).toBe(true);
  expect(again.preventDefault).toHaveBeenCalledTimes(1);
  expect(q.ask).toHaveBeenCalledTimes(1);

  // Keep sending: the app keeps running, and the next quit asks again.
  q.answer(false);
  await later();
  expect(quit).not.toHaveBeenCalled();
  expect(gate.beforeQuit(quitEvent())).toBe(true);
  expect(q.ask).toHaveBeenCalledTimes(2);

  // Quit anyway: the app quits, and that quit (and any after it) goes through unasked.
  q.answer(true);
  await later();
  expect(quit).toHaveBeenCalledTimes(1);
  const through = quitEvent();
  expect(gate.beforeQuit(through)).toBe(false);
  expect(through.preventDefault).not.toHaveBeenCalled();
  expect(q.ask).toHaveBeenCalledTimes(2);
});

test("a quit by the system (shut down, restart, log out) never waits on a question nobody may see", () => {
  const q = question();
  const quit = vi.fn();
  const gate = createQuitQuestion({ sending: () => true, ask: q.ask, quit });
  gate.systemEnding();
  const e = quitEvent();
  expect(gate.beforeQuit(e)).toBe(false);
  expect(e.preventDefault).not.toHaveBeenCalled();
  expect(q.ask).not.toHaveBeenCalled();
});

test("the system ending while the question is open lets the quit through", async () => {
  const q = question();
  const quit = vi.fn();
  const gate = createQuitQuestion({ sending: () => true, ask: q.ask, quit });
  gate.beforeQuit(quitEvent());
  gate.systemEnding();
  expect(quit).toHaveBeenCalledTimes(1);
  expect(gate.beforeQuit(quitEvent())).toBe(false);
  // The answer that comes after changes nothing.
  q.answer(false);
  await later();
  expect(quit).toHaveBeenCalledTimes(1);
});

test("a question that cannot be shown does not trap the person: the app quits", async () => {
  const quit = vi.fn();
  const gate = createQuitQuestion({ sending: () => true, ask: () => Promise.reject(new Error("no dialog")), quit });
  expect(gate.beforeQuit(quitEvent())).toBe(true);
  await later();
  expect(quit).toHaveBeenCalledTimes(1);
});
