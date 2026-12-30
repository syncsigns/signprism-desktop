import { describe, expect, test } from "vitest";
import { brand } from "@signtype/core";
import { cornerPlacement, hasMaterial, holdsEscape, modeFor, panelOptions, placement, wantsMaterial, windowCornersEverywhere, windowRadius } from "./panelWindow";

describe("hasMaterial", () => {
  test("a Mac has its blur material, unless the person asked for less transparency", () => {
    expect(hasMaterial({ platform: "darwin", release: "25.0.0", reducedTransparency: false })).toBe(true);
    expect(hasMaterial({ platform: "darwin", release: "25.0.0", reducedTransparency: true })).toBe(false);
  });

  test("Windows 11 22H2 and later has acrylic; Windows 10 and the first Windows 11 do not", () => {
    expect(hasMaterial({ platform: "win32", release: "10.0.22621", reducedTransparency: false })).toBe(true);
    expect(hasMaterial({ platform: "win32", release: "10.0.26100", reducedTransparency: false })).toBe(true);
    expect(hasMaterial({ platform: "win32", release: "10.0.22000", reducedTransparency: false })).toBe(false);
    expect(hasMaterial({ platform: "win32", release: "10.0.19045", reducedTransparency: false })).toBe(false);
    expect(hasMaterial({ platform: "win32", release: "10.0.26100", reducedTransparency: true })).toBe(false);
    expect(hasMaterial({ platform: "win32", release: "garbage", reducedTransparency: false })).toBe(false);
  });

  test("any other system has none", () => {
    expect(hasMaterial({ platform: "linux", release: "6.8.0", reducedTransparency: false })).toBe(false);
  });
});

describe("panelOptions", () => {
  const preload = "/app/out/preload/index.js";

  test("a frameless, transparent panel that floats on top, out of the taskbar and the Dock", () => {
    const o = panelOptions(preload, { platform: "darwin", material: true });
    expect(o).toMatchObject({
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      show: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      roundedCorners: true,
      title: brand.name,
    });
  });

  test("on a Mac it is a panel that never activates the app, takes the first click, and has the blur material", () => {
    const o = panelOptions(preload, { platform: "darwin", material: true });
    expect(o).toMatchObject({ type: "panel", acceptFirstMouse: true, hiddenInMissionControl: true, vibrancy: "under-window", visualEffectState: "active" });
    expect(o.backgroundMaterial).toBeUndefined();
  });

  test("on Windows it is a tool window with acrylic", () => {
    const o = panelOptions(preload, { platform: "win32", material: true });
    expect(o).toMatchObject({ type: "toolbar", backgroundMaterial: "acrylic" });
    expect(o.vibrancy).toBeUndefined();
  });

  test("with no material, none is asked for", () => {
    for (const platform of ["darwin", "win32"] as const) {
      const o = panelOptions(preload, { platform, material: false });
      expect(o.vibrancy).toBeUndefined();
      expect(o.backgroundMaterial).toBeUndefined();
    }
  });

  test("starts unable to take focus, and the page stays isolated and sandboxed", () => {
    const o = panelOptions(preload, { platform: "darwin", material: true });
    expect(o.focusable).toBe(false);
    expect(o.webPreferences).toMatchObject({ preload, contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, backgroundThrottling: false });
  });
});

describe("modeFor", () => {
  test("hidden when idle; up without focus while the camera is on and while the English comes", () => {
    expect(modeFor("idle", false)).toBe("hidden");
    for (const stage of ["camera", "signing", "translating", "shaping", "preparing", "sending", "done"] as const) {
      expect(modeFor(stage, false), stage).toBe("inactive");
    }
  });

  test("the check panel, the notice and the panels that ask something take focus", () => {
    for (const stage of ["check", "notice", "error", "noHands"] as const) expect(modeFor(stage, false), stage).toBe("focused");
  });

  test("while a live take's English is finished the camera panel stays, without focus", () => {
    expect(modeFor("check", true)).toBe("inactive");
    expect(modeFor("shaping", true)).toBe("inactive");
  });
});

describe("holdsEscape", () => {
  test("Escape is held for the whole system only while the camera is on, and while a live take is finished after Done", () => {
    expect(holdsEscape("camera", false)).toBe(true);
    expect(holdsEscape("signing", false)).toBe(true);
    expect(holdsEscape("translating", true)).toBe(true);
    expect(holdsEscape("check", true)).toBe(true);
  });

  test("at every other stage Escape belongs to the app in front; Cancel is a button on the panel", () => {
    for (const stage of ["idle", "translating", "shaping", "preparing", "sending", "done", "check", "notice", "error", "noHands"] as const) {
      expect(holdsEscape(stage, false), stage).toBe(false);
    }
  });
});

describe("wantsMaterial", () => {
  test("only the camera panel is glass; the check panel and every other panel are solid", () => {
    expect(wantsMaterial("camera", false)).toBe(true);
    expect(wantsMaterial("signing", false)).toBe(true);
    expect(wantsMaterial("translating", true)).toBe(true);
    for (const stage of ["check", "shaping", "notice", "error", "translating", "done"] as const) expect(wantsMaterial(stage, false), stage).toBe(false);
  });
});

describe("placement", () => {
  const workArea = { x: 0, y: 25, width: 1440, height: 875 };

  // Keep the panel close to the camera at the top of the screen.
  test("the panel sits at the top of the screen, in the middle, inside a margin", () => {
    expect(placement(workArea, { width: 380, height: 540 })).toEqual({ x: 530, y: 25 + 16, width: 380, height: 540 });
  });

  test("it stays in the middle as its width changes: the check panel is wider than the camera panel", () => {
    expect(placement(workArea, { width: 700, height: 300 })).toEqual({ x: 370, y: 41, width: 700, height: 300 });
  });

  test("on a second screen, at the top of that screen, in its middle", () => {
    expect(placement({ x: 1440, y: 0, width: 1024, height: 720 }, { width: 440, height: 220 })).toEqual({ x: 1440 + 292, y: 16, width: 440, height: 220 });
  });

  test("a panel taller or wider than the screen is cut to fit", () => {
    expect(placement({ x: 1440, y: 0, width: 600, height: 500 }, { width: 700, height: 900 })).toEqual({ x: 1456, y: 16, width: 568, height: 468 });
  });

  test("sizes and places are whole pixels", () => {
    expect(placement(workArea, { width: 380.4, height: 540.6 })).toEqual({ x: 529, y: 41, width: 381, height: 541 });
  });
});

describe("cornerPlacement (the note after typing)", () => {
  const workArea = { x: 0, y: 25, width: 1440, height: 875 };

  test("the bottom right corner of the screen, inside a margin", () => {
    expect(cornerPlacement(workArea, { width: 440, height: 80 })).toEqual({ x: 1440 - 440 - 16, y: 25 + 875 - 80 - 16, width: 440, height: 80 });
  });

  test("cut to fit a screen smaller than it, in whole pixels", () => {
    expect(cornerPlacement({ x: 1440, y: 0, width: 400, height: 500 }, { width: 440.5, height: 80.2 })).toEqual({ x: 1456, y: 500 - 81 - 16, width: 368, height: 81 });
  });
});

describe("windowRadius", () => {
  test("follows the corners the system draws on the material: 9 pt on a Mac, 8 px on Windows 11", () => {
    expect(windowRadius("darwin")).toBe(9);
    expect(windowRadius("win32")).toBe(8);
  });
});

describe("windowCornersEverywhere", () => {
  test("on Windows with the material, every panel takes the window's corners (the material stays behind each stage)", () => {
    expect(windowCornersEverywhere("win32", true)).toBe(true);
    expect(windowCornersEverywhere("win32", false)).toBe(false);
    expect(windowCornersEverywhere("darwin", true)).toBe(false);
  });
});
