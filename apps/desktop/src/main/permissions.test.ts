import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ACCESSIBILITY_PANE, askToType, canType, keysAgainDue, PERMISSION_POLL_MS, watchTyping } from "./permissions";

describe("the permission to type", () => {
  test("on a Mac it is the Accessibility trust, asked for without a prompt; Windows needs none", () => {
    const asked: boolean[] = [];
    const isTrusted = (prompt: boolean) => (asked.push(prompt), false);
    expect(canType({ platform: "darwin", isTrusted })).toBe(false);
    expect(canType({ platform: "win32", isTrusted })).toBe(true);
    expect(asked).toEqual([false]);
  });

  test("asking, on a Mac: macOS lists the app (with its own prompt), and the Accessibility settings open", async () => {
    const calls: string[] = [];
    await askToType({ platform: "darwin", isTrusted: (p) => (calls.push(`trusted:${p}`), false), openExternal: async (u) => void calls.push(u) });
    expect(calls).toEqual(["trusted:true", ACCESSIBILITY_PANE]);
    expect(ACCESSIBILITY_PANE).toBe("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility");
  });

  test("asking on Windows does nothing", async () => {
    const calls: string[] = [];
    await askToType({ platform: "win32", isTrusted: () => (calls.push("t"), true), openExternal: async () => void calls.push("o") });
    expect(calls).toEqual([]);
  });
});

describe("watching for the grant", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("looks every second, tells each change once, and stops when asked", () => {
    let trusted = false;
    const seen: boolean[] = [];
    const stop = watchTyping({ platform: "darwin", isTrusted: () => trusted }, (ok) => seen.push(ok));
    vi.advanceTimersByTime(PERMISSION_POLL_MS * 3);
    expect(seen).toEqual([]);
    trusted = true;
    vi.advanceTimersByTime(PERMISSION_POLL_MS);
    vi.advanceTimersByTime(PERMISSION_POLL_MS * 3);
    expect(seen).toEqual([true]);
    stop();
    trusted = false;
    vi.advanceTimersByTime(PERMISSION_POLL_MS * 3);
    expect(seen).toEqual([true]);
  });
});

describe("the keys taken again when the permission comes", () => {
  const stuckOnFallback = { using: "fallback" as const, listening: false, canType: true };
  test("a Mac: on the fallback, with no listener, and typing now allowed: due", () => {
    expect(keysAgainDue({ platform: "darwin", ...stuckOnFallback })).toBe(true);
    expect(keysAgainDue({ platform: "darwin", ...stuckOnFallback, canType: false })).toBe(false);
    expect(keysAgainDue({ platform: "darwin", ...stuckOnFallback, listening: true })).toBe(false);
    expect(keysAgainDue({ platform: "darwin", ...stuckOnFallback, using: "single" })).toBe(false);
  });

  test("Windows has no permission to wait for: never (its key listener is tried again by the keeper alone, in the record)", () => {
    expect(keysAgainDue({ platform: "win32", ...stuckOnFallback })).toBe(false);
  });
});
