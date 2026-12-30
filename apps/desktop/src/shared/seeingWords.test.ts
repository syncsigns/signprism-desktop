import { describe, expect, test } from "vitest";
import { strings } from "@signtype/core";
import { seeingWords } from "./seeingWords";

const w = strings.seeing;

describe("what the notice says when the sign key cannot be seen", () => {
  test("nothing while all is well, or when the sign key does not need it", () => {
    expect(seeingWords({ kind: "ok" }, "win32", "menu", null)).toBeNull();
    expect(seeingWords({ kind: "off" }, "darwin", "settings", null)).toBeNull();
  });

  test("Windows: it keeps trying, and until then the fallback key or Sign in the menu", () => {
    expect(seeingWords({ kind: "down", why: "silent" }, "win32", "menu", "Alt+Shift+S")).toEqual({
      title: w.title,
      lines: [w.keepsTrying, w.menuUntil("Alt+Shift+S")],
      accessibility: false,
    });
    expect(seeingWords({ kind: "down", why: "start", code: "UIOHOOK_ERROR_SET_WINDOWS_HOOK_EX" }, "win32", "settings", null)).toEqual({
      title: w.title,
      lines: [w.keepsTrying, w.settingsUntil(null, "taskbar")],
      accessibility: false,
    });
  });

  test("a Mac: where the Accessibility switch is, with a way there; with the old tap still running, quit and open again after it", () => {
    expect(seeingWords({ kind: "down", why: "permission" }, "darwin", "menu", "Option+Shift+S")).toEqual({
      title: w.title,
      lines: [w.macPermission, w.menuUntil("Option+Shift+S")],
      accessibility: true,
    });
    expect(seeingWords({ kind: "down", why: "permission", quit: true }, "darwin", "settings", null)).toEqual({
      title: w.title,
      lines: [w.macPermission, w.macQuitAfter, w.settingsUntil(null, "menuBar")],
      accessibility: true,
    });
  });

  test("a Mac whose running tap gives nothing: only quitting and opening again helps (the app never stops a running tap), and no way to settings", () => {
    expect(seeingWords({ kind: "down", why: "silent", quit: true }, "darwin", "settings", "Option+Shift+S")).toEqual({
      title: w.title,
      lines: [w.stuck, w.settingsUntil("Option+Shift+S", "menuBar")],
      accessibility: false,
    });
  });

  test("a Mac whose start failed (not running): it keeps trying, as on Windows", () => {
    expect(seeingWords({ kind: "down", why: "start" }, "darwin", "menu", null)).toEqual({ title: w.title, lines: [w.keepsTrying, w.menuUntil(null)], accessibility: false });
  });

  test("a hook that would not stop: quit and open again, on either system, and no way to settings that would not help", () => {
    for (const platform of ["darwin", "win32"] as const) {
      expect(seeingWords({ kind: "down", why: "stuck" }, platform, "menu", null)).toEqual({ title: w.title, lines: [w.stuck, w.menuUntil(null)], accessibility: false });
    }
  });

  test("the words follow the copy rules: the listener is named nowhere", () => {
    const all = [w.title, w.macPermission, w.macQuitAfter, w.keepsTrying, w.stuck, w.menuUntil("X"), w.settingsUntil("X", "taskbar"), strings.note.keysUnseen.why, strings.note.keysUnseen.how("Control+Z"), strings.settings.privacy.keysLine].join(" ");
    expect(all).not.toMatch(/listen|hook|tap\b|monitor|say|speak|talk|dictat/i);
  });
});
