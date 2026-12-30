import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createQuitGate } from "./quitGate";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(waits: { wait: () => Promise<unknown>; limitMs: number; pending?: () => boolean }[]) {
  const quits: number[] = [];
  const gate = createQuitGate({ waits: waits.map((w) => ({ pending: () => true, ...w })), quit: () => quits.push(Date.now()) });
  const event = () => {
    const e = { prevented: false, preventDefault() { e.prevented = true; } };
    return e;
  };
  return { gate, quits, event };
}

test("quitting waits for the clipboard to be put back, then quits", async () => {
  let done = () => {};
  const settled = new Promise<void>((resolve) => (done = resolve));
  const t = setup([{ wait: () => settled, limitMs: 1000 }]);
  const first = t.event();
  t.gate.beforeQuit(first);
  expect(first.prevented).toBe(true);
  await vi.advanceTimersByTimeAsync(300);
  expect(t.quits).toHaveLength(0);
  done();
  await vi.advanceTimersByTimeAsync(0);
  expect(t.quits).toHaveLength(1);
  // The quit it asks for goes through.
  const second = t.event();
  t.gate.beforeQuit(second);
  expect(second.prevented).toBe(false);
});

test("a wait that never ends holds the quit for its limit only", async () => {
  const t = setup([{ wait: () => new Promise(() => {}), limitMs: 1000 }, { wait: () => new Promise(() => {}), limitMs: 2000 }]);
  t.gate.beforeQuit(t.event());
  await vi.advanceTimersByTimeAsync(1999);
  expect(t.quits).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(t.quits).toHaveLength(1);
});

test("a wait that fails does not stop the quit, and a second Quit meanwhile starts no second wait", async () => {
  const wait = vi.fn(() => Promise.reject(new Error("no")));
  const t = setup([{ wait, limitMs: 1000 }]);
  t.gate.beforeQuit(t.event());
  const again = t.event();
  t.gate.beforeQuit(again);
  expect(again.prevented).toBe(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(wait).toHaveBeenCalledTimes(1);
  expect(t.quits).toHaveLength(1);
});

test("with nothing under way the first Quit goes straight through: log out and shut down are never held", async () => {
  const wait = vi.fn(() => new Promise(() => {}));
  const t = setup([{ wait, limitMs: 1000, pending: () => false }, { wait, limitMs: 2000, pending: () => false }]);
  const first = t.event();
  t.gate.beforeQuit(first);
  expect(first.prevented).toBe(false);
  expect(wait).not.toHaveBeenCalled();
  expect(t.quits).toHaveLength(0);
});

test("only what is under way is waited for", async () => {
  const idle = vi.fn(() => new Promise(() => {}));
  let done = () => {};
  const busy = vi.fn(() => new Promise<void>((resolve) => (done = resolve)));
  const t = setup([{ wait: idle, limitMs: 2000, pending: () => false }, { wait: busy, limitMs: 1000 }]);
  t.gate.beforeQuit(t.event());
  await vi.advanceTimersByTimeAsync(0);
  expect(idle).not.toHaveBeenCalled();
  expect(busy).toHaveBeenCalledOnce();
  done();
  await vi.advanceTimersByTimeAsync(0);
  expect(t.quits).toHaveLength(1);
});

test("once a Quit is held, the app is quitting: nothing new is to start (the sign key opens no take)", async () => {
  const t = setup([{ wait: () => new Promise(() => {}), limitMs: 1000 }]);
  expect(t.gate.quitting()).toBe(false);
  t.gate.beforeQuit(t.event());
  expect(t.gate.quitting()).toBe(true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(t.gate.quitting()).toBe(true);
});

test("a Quit with nothing to wait for is quitting too", () => {
  const t = setup([{ wait: async () => {}, limitMs: 1000, pending: () => false }]);
  t.gate.beforeQuit(t.event());
  expect(t.gate.quitting()).toBe(true);
});
