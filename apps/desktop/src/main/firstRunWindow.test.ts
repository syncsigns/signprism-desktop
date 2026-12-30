import { describe, expect, test } from "vitest";
import { clearOfPanel, firstRunBounds, firstRunOptions, wantsFirstRun } from "./firstRunWindow";

describe("the first run", () => {
  test("shows until it is done, and on a Mac at every launch while typing is not allowed", () => {
    expect(wantsFirstRun({ platform: "darwin", firstRunDone: false, canType: true })).toBe(true);
    expect(wantsFirstRun({ platform: "darwin", firstRunDone: true, canType: false })).toBe(true);
    expect(wantsFirstRun({ platform: "darwin", firstRunDone: true, canType: true })).toBe(false);
    expect(wantsFirstRun({ platform: "win32", firstRunDone: true, canType: true })).toBe(false);
    expect(wantsFirstRun({ platform: "win32", firstRunDone: false, canType: true })).toBe(true);
  });

  test("its window takes the keyboard, so its buttons work from it, and is solid", () => {
    const o = firstRunOptions("/preload.js", "darwin");
    expect(o.focusable).not.toBe(false);
    expect(o).toMatchObject({ show: false, frame: false, center: true });
    expect(o.vibrancy).toBeUndefined();
  });

  test("on Windows it has the app's icon in the taskbar; a Mac window shows none", () => {
    expect(firstRunOptions("/preload.js", "win32", "/app/icon.png").icon).toBe("/app/icon.png");
    expect(firstRunOptions("/preload.js", "darwin", "/app/icon.png").icon).toBeUndefined();
  });
});

describe("the first run's window beside the panel (a link, or the code box, while it is open)", () => {
  // Seen on GitHub's Windows machine, 1024 by 768: the link's panel, at the bottom right, covered its Done button.
  const workArea = { x: 0, y: 0, width: 1024, height: 720 };
  const firstRun = { x: 252, y: 44, width: 520, height: 640 };
  const panel = { x: 568, y: 484, width: 440, height: 220 };

  test("moves left of the panel when it fits there", () => {
    expect(clearOfPanel(firstRun, panel, workArea)).toEqual({ x: 32, y: 44, width: 520, height: 640 });
  });

  test("else above it", () => {
    const tall = { ...panel, x: 200, width: 808, y: 600, height: 104 };
    expect(clearOfPanel({ ...firstRun, y: 150, height: 500 }, tall, workArea)).toEqual({ x: 252, y: 84, width: 520, height: 500 });
  });

  test("stays where it is when they do not overlap, or when there is no room for both", () => {
    expect(clearOfPanel({ ...firstRun, x: 16 }, panel, workArea)).toBeNull();
    expect(clearOfPanel(firstRun, { x: 300, y: 300, width: 700, height: 400 }, workArea)).toBeNull();
  });

  // The panel is at the top of the screen, in the middle (2026-12-26), right over the first run's window.
  const top = { x: 292, y: 16, width: 440, height: 220 };

  test("moves below a panel at the top when it fits there", () => {
    expect(clearOfPanel({ ...firstRun, height: 400 }, top, workArea)).toEqual({ x: 252, y: 252, width: 520, height: 400 });
  });

  test("else below it and shorter, down to the margin: its page then scrolls, its buttons in view", () => {
    expect(clearOfPanel(firstRun, top, workArea)).toEqual({ x: 252, y: 252, width: 520, height: 452 });
  });

  test("never cut shorter than its buttons need: a panel that leaves less than that below it is left over the window", () => {
    expect(clearOfPanel(firstRun, { ...top, height: 500 }, workArea)).toBeNull();
  });

  test("on a second screen, the work area's own corner counts", () => {
    const right = { x: 1440, y: 0, width: 1024, height: 720 };
    const moved = clearOfPanel({ ...firstRun, x: 1440 + 252 }, { ...panel, x: 1440 + 568 }, right);
    expect(moved).toEqual({ x: 1440 + 32, y: 44, width: 520, height: 640 });
  });
});

describe("the first run's window when its page tells its height", () => {
  const workArea = { x: 0, y: 0, width: 1024, height: 720 };
  const panel = { x: 568, y: 485, width: 440, height: 219 };

  test("in the middle of the work area when no panel is up", () => {
    expect(firstRunBounds({ width: 520, height: 632 }, workArea, null)).toEqual({ x: 252, y: 44, width: 520, height: 632 });
  });

  // Seen on GitHub's Windows machine (run 50123148213): the link's panel showed first and the window stepped aside,
  // then the page told its height and the window was put back in the middle, under the panel.
  test("still clear of a panel that showed before the height came", () => {
    expect(firstRunBounds({ width: 520, height: 632 }, workArea, panel)).toEqual({ x: 32, y: 44, width: 520, height: 632 });
  });

  // A 1366 by 768 laptop at 125% gives about 1093 by 614; the welcome window is taller than that on Windows.
  test("never taller than the work area, less a margin at each end: its page then scrolls", () => {
    const laptop = { x: 0, y: 0, width: 1093, height: 614 };
    expect(firstRunBounds({ width: 520, height: 700 }, laptop, null)).toEqual({ x: 287, y: 16, width: 520, height: 582 });
  });

  test("on a second screen, in the middle of that screen", () => {
    const right = { x: 1440, y: 0, width: 1024, height: 720 };
    expect(firstRunBounds({ width: 520, height: 400 }, right, null)).toEqual({ x: 1440 + 252, y: 160, width: 520, height: 400 });
  });
});
