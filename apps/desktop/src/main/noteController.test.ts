import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CHANNELS } from "../shared/channels";
import { createNoteController, LEAVE_MS, NOTE_MS, NOTE_WIDTH, noteOptions, UNDONE_MS } from "./noteController";
import type { NoteInfo, NoteWindow } from "./noteController";

const INFO: NoteInfo = { appName: "TextEdit", style: "message", unsure: 0, mayBeWrong: false, canUndo: true, undone: false };
const WORK_AREA = { x: 0, y: 0, width: 1440, height: 900 };

function fakeWindow() {
  const calls: string[] = [];
  const told: unknown[][] = [];
  const w: NoteWindow & { calls: string[]; told: unknown[][]; visible: boolean; bounds: unknown } = {
    calls,
    told,
    visible: false,
    bounds: null,
    isDestroyed: () => false,
    isVisible: () => w.visible,
    showInactive: () => {
      calls.push("showInactive");
      w.visible = true;
    },
    hide: () => {
      calls.push("hide");
      w.visible = false;
    },
    setBounds: (b) => void (w.bounds = b),
    send: (channel, ...args) => void told.push([channel, ...args]),
  };
  return w;
}

describe("the note window", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const setup = () => {
    const win = fakeWindow();
    const note = createNoteController(win, { workArea: () => WORK_AREA });
    return { win, note };
  };

  test("a link's audio file asked for from the note holds it open until done; a spoken version made gives it its full time again (Message mix)", () => {
    const { win, note } = setup();
    note.show({ ...INFO, link: true, spoken: "making" });
    vi.advanceTimersByTime(NOTE_MS - 1_000);
    // Made: the note's time starts again, so its Save can be reached.
    note.update({ spoken: "added" }, { renew: true });
    vi.advanceTimersByTime(NOTE_MS - 1);
    expect(win.visible).toBe(true);
    // Held while a save dialog or the share menu is up, even with the pointer gone from it.
    note.hold(true);
    note.hover(true);
    note.hover(false);
    vi.advanceTimersByTime(NOTE_MS * 5);
    expect(win.visible).toBe(true);
    note.hold(false);
    vi.advanceTimersByTime(LEAVE_MS - 1);
    expect(win.visible).toBe(true);
    vi.advanceTimersByTime(1);
    expect(win.visible).toBe(false);
    expect(win.calls).not.toContain("show");
    // An undone note, or one whose Undo could not be done, keeps its own shorter time: a spoken version made does not
    // restart it.
    note.show({ ...INFO, link: true, spoken: "making" });
    note.undone();
    note.update({ spoken: "added" }, { renew: true });
    vi.advanceTimersByTime(UNDONE_MS);
    expect(win.visible).toBe(false);
    note.notUndone({ ...INFO, link: true, spoken: "making" });
    vi.advanceTimersByTime(NOTE_MS - 1_000);
    note.update({ spoken: "added" }, { renew: true });
    vi.advanceTimersByTime(1_000);
    expect(win.visible).toBe(false);
    // Neither does anything once the note is gone.
    note.update({ spoken: "added" }, { renew: true });
    note.hold(true);
    note.hold(false);
    expect(win.visible).toBe(false);
  });

  test("the note window is never focused, and closes itself after 6 seconds unless hovered", () => {
    const { win, note } = setup();
    note.show(INFO);
    expect(win.calls).toEqual(["showInactive"]);
    expect(win.told.at(-1)).toEqual([CHANNELS.note, INFO]);
    vi.advanceTimersByTime(NOTE_MS - 1);
    expect(win.visible).toBe(true);
    vi.advanceTimersByTime(1);
    expect(win.visible).toBe(false);

    note.show(INFO);
    note.hover(true);
    vi.advanceTimersByTime(NOTE_MS * 5);
    expect(win.visible).toBe(true);
    note.hover(false);
    vi.advanceTimersByTime(LEAVE_MS);
    expect(win.visible).toBe(false);
    expect(win.calls).not.toContain("show");
    expect(win.calls).not.toContain("focus");
  });

  test("its window options: never focusable, on top, no taskbar button, solid (no material)", () => {
    for (const platform of ["darwin", "win32"] as const) {
      const o = noteOptions("/preload.js", platform);
      expect(o).toMatchObject({ focusable: false, alwaysOnTop: true, skipTaskbar: true, show: false, frame: false, width: NOTE_WIDTH });
      expect(o.vibrancy).toBeUndefined();
      expect(o.backgroundMaterial).toBeUndefined();
    }
    expect(noteOptions("/preload.js", "darwin")).toMatchObject({ type: "panel", acceptFirstMouse: true });
  });

  test("it sits in the bottom right of the screen, at the height the page measures", () => {
    const { win, note } = setup();
    note.show(INFO);
    note.size(80);
    expect(win.bounds).toEqual({ x: 1440 - NOTE_WIDTH - 16, y: 900 - 80 - 16, width: NOTE_WIDTH, height: 80 });
  });

  test("once undone it says so, offers no Undo, and goes soon after", () => {
    const { win, note } = setup();
    note.show(INFO);
    note.undone();
    expect(win.told.at(-1)).toEqual([CHANNELS.note, { ...INFO, canUndo: false, undone: true }]);
    vi.advanceTimersByTime(UNDONE_MS);
    expect(win.visible).toBe(false);
  });

  test("not undone: shown again if it had gone, saying so, with no Undo, for the note's usual time", () => {
    const { win, note } = setup();
    note.show(INFO);
    vi.advanceTimersByTime(NOTE_MS);
    expect(win.visible).toBe(false);
    note.notUndone(INFO);
    expect(win.visible).toBe(true);
    expect(win.told.at(-1)).toEqual([CHANNELS.note, { ...INFO, canUndo: false, notUndone: true }]);
    vi.advanceTimersByTime(NOTE_MS);
    expect(win.visible).toBe(false);
  });

  test("Undo goes from it when it can no longer be done", () => {
    const { win, note } = setup();
    note.show(INFO);
    note.update({ canUndo: false });
    expect(win.told.at(-1)).toEqual([CHANNELS.note, { ...INFO, canUndo: false }]);
    note.hide();
    note.update({ canUndo: true });
    expect(win.told).toHaveLength(2);
  });
});
