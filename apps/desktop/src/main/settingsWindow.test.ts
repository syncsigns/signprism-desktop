import { describe, expect, test, vi } from "vitest";
import { createSettingsWindow, isSection, settingsOptions } from "./settingsWindow";
import type { SettingsWindowLike } from "./settingsWindow";

function fakeWindow() {
  const handlers = new Map<string, () => void>();
  const pageHandlers = new Map<string, () => void>();
  const sent: unknown[][] = [];
  const win: SettingsWindowLike & { fire(e: string): void; sent: unknown[][]; url: string | null; shown: number; focused: number; destroyed: boolean } = {
    url: null,
    shown: 0,
    focused: 0,
    destroyed: false,
    sent,
    isDestroyed: () => win.destroyed,
    show: () => void win.shown++,
    focus: () => void win.focused++,
    loadURL: async (url: string) => void (win.url = url),
    on: (e: string, fn: () => void) => void handlers.set(e, fn),
    once: (e: string, fn: () => void) => void handlers.set(e, fn),
    webContents: { send: (...args: unknown[]) => void sent.push(args), on: (e: string, fn: () => void) => void pageHandlers.set(e, fn) },
    fire: (e: string) => (handlers.get(e) ?? pageHandlers.get(e))?.(),
  };
  return win;
}

describe("the settings window", () => {
  test("an ordinary window: a title bar, focus, resizable, solid navy, in the taskbar", () => {
    const o = settingsOptions("/preload.js", "darwin");
    expect(o).toMatchObject({ frame: true, focusable: true, resizable: true, show: false, skipTaskbar: false, backgroundColor: "#0C1126" });
    expect(o.transparent).toBeFalsy();
    expect(o.webPreferences).toMatchObject({ contextIsolation: true, sandbox: true, nodeIntegration: false });
    expect(o.title).toBe("SignPrism settings");
  });

  test("on Windows it has the app's icon, in its title bar and the taskbar; a Mac window shows none", () => {
    expect(settingsOptions("/preload.js", "win32", "/app/icon.png").icon).toBe("/app/icon.png");
    expect(settingsOptions("/preload.js", "darwin", "/app/icon.png").icon).toBeUndefined();
  });

  test("opening makes one window, shows it once ready and gives it the switcher on a Mac; opening again brings the same one forward", () => {
    const wins: ReturnType<typeof fakeWindow>[] = [];
    const switcher = vi.fn();
    const settings = createSettingsWindow({ make: () => (wins.push(fakeWindow()), wins.at(-1)!), url: "app://panel/settings/index.html", inSwitcher: switcher });
    settings.open("names");
    expect(wins).toHaveLength(1);
    expect(wins[0]!.url).toBe("app://panel/settings/index.html#names");
    expect(switcher).toHaveBeenLastCalledWith(true);
    wins[0]!.fire("ready-to-show");
    expect(wins[0]!.shown).toBe(1);
    // It takes the keyboard: a menu bar app's window is not brought forward by itself.
    expect(wins[0]!.focused).toBe(1);
    settings.open("privacy");
    expect(wins).toHaveLength(1);
    expect(wins[0]!.shown).toBe(2);
    expect(wins[0]!.focused).toBe(2);
    expect(wins[0]!.sent).toEqual([["stt:settings-section", "privacy"]]);
    expect(settings.isOpen()).toBe(true);
  });

  test("closing it leaves the app running, takes it out of the switcher, and the next open makes a new one", () => {
    const wins: ReturnType<typeof fakeWindow>[] = [];
    const switcher = vi.fn();
    const settings = createSettingsWindow({ make: () => (wins.push(fakeWindow()), wins.at(-1)!), url: "app://panel/settings/index.html", inSwitcher: switcher });
    settings.open();
    wins[0]!.destroyed = true;
    wins[0]!.fire("closed");
    expect(switcher).toHaveBeenLastCalledWith(false);
    expect(settings.isOpen()).toBe(false);
    settings.open();
    expect(wins).toHaveLength(2);
    expect(wins[1]!.url).toBe("app://panel/settings/index.html#general");
  });

  test("the wait for a new key ends in main when the window loses the keyboard, closes, or its page goes", () => {
    const wins: ReturnType<typeof fakeWindow>[] = [];
    const away = vi.fn();
    const settings = createSettingsWindow({ make: () => (wins.push(fakeWindow()), wins.at(-1)!), url: "app://panel/settings/index.html", inSwitcher: () => {}, away });
    settings.open();
    for (const e of ["blur", "render-process-gone", "closed"]) {
      away.mockClear();
      wins[0]!.fire(e);
      expect(away, e).toHaveBeenCalledOnce();
    }
  });

  test("only the six sections are opened by name", () => {
    for (const s of ["general", "contexts", "names", "invitation", "ownKeys", "privacy"]) expect(isSection(s)).toBe(true);
    for (const s of ["", "keys", "General", "../x"]) expect(isSection(s)).toBe(false);
  });
});
