import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Stage } from "@signtype/core";
import { CHANNELS } from "../shared/channels";
import { CLIPBOARD_DONE_MS, createPanelController, DONE_MS, OPENING_MS, RELOAD_GUARD_MS } from "./panelController";
import type { PanelWindow } from "./panelController";
import type { Shortcuts } from "./shortcuts";
import { createAfterTyping, createOurKeyboard } from "./afterTyping";

interface FakeWindow extends PanelWindow {
  told: [string, unknown[]][];
  visible: boolean;
  focusable: boolean;
  focused: boolean;
  loads: number;
  destroyed: boolean;
  /** Showing, hiding and the material, in order. */
  events: string[];
  /** Each focus asked for: true when the panel was coming to the keyboard then, false for a resize after. */
  focusAsks: boolean[];
}

/** A window that records what was done to it. */
function fakeWindow(): FakeWindow {
  const told: [string, unknown[]][] = [];
  const events: string[] = [];
  const w: FakeWindow = {
    told,
    events,
    visible: false,
    focusable: false,
    focused: false,
    focusAsks: [],
    loads: 0,
    destroyed: false,
    isDestroyed: () => w.destroyed,
    isVisible: () => w.visible,
    isFocused: () => w.focused,
    hide: () => {
      events.push("hide");
      w.visible = false;
      w.focused = false;
    },
    showInactive: () => {
      events.push("showInactive");
      w.visible = true;
    },
    show: () => {
      events.push("show");
      w.visible = true;
    },
    focus: (entering: boolean) => {
      w.focused = w.focusable;
      w.focusAsks.push(entering);
    },
    setFocusable: (b: boolean) => {
      w.focusable = b;
      // As on Windows: a window made unfocusable gives up the keyboard at once.
      if (!b) w.focused = false;
    },
    setBounds: () => {},
    setMaterial: (on: boolean) => void events.push(on ? "material on" : "material off"),
    load: () => {
      w.loads++;
    },
    send: (channel: string, ...args: unknown[]) => void told.push([channel, args]),
  };
  return w;
}

function fakeShortcuts() {
  const held = new Map<string, () => void>();
  const shortcuts: Shortcuts = {
    register: (key, fn) => (held.has(key) ? false : (held.set(key, fn), true)),
    unregister: (key) => void held.delete(key),
  };
  return { held, shortcuts };
}

const WORK_AREA = { x: 0, y: 0, width: 1440, height: 900 };

function setup(platform: NodeJS.Platform = "darwin") {
  let now = 1_000_000;
  const win = fakeWindow();
  const { held, shortcuts } = fakeShortcuts();
  const panel = createPanelController(win, { platform, material: true, shortcuts, workArea: () => WORK_AREA, now: () => now });
  const report = (stage: Stage, finishing = false) => panel.apply({ stage, finishing, width: 380, height: 540 });
  const signs = () => win.told.filter(([c]) => c === CHANNELS.sign).length;
  const cancels = () => win.told.filter(([c]) => c === CHANNELS.cancel).length;
  return { win, held, panel, report, signs, cancels, advance: (ms: number) => (now += ms) };
}

describe("the panel window", () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
    t.report("idle"); // The page has loaded.
  });

  test("the sign key opens it without focus, Escape held while the camera is on", () => {
    t.panel.sign({ appName: "TextEdit" });
    t.report("camera");
    expect(t.win.visible).toBe(true);
    expect(t.win.focused).toBe(false);
    expect(t.held.has("Escape")).toBe(true);
    expect(t.panel.up).toBe(true);
  });

  test("Escape is let go once the camera is off: translating, shaping, done", () => {
    t.panel.sign({ appName: "TextEdit" });
    t.report("signing");
    expect(t.held.has("Escape")).toBe(true);
    t.report("translating");
    expect(t.held.has("Escape")).toBe(false);
    expect(t.win.visible).toBe(true);
    t.report("shaping");
    t.report("done");
    expect(t.held.has("Escape")).toBe(false);
  });

  test("Escape stays held while a live take is finished after Done", () => {
    t.panel.sign({ appName: "TextEdit" });
    t.report("signing");
    t.report("translating", true);
    expect(t.held.has("Escape")).toBe(true);
  });

  test("a second tap before the page has left idle is dropped: a bounce never opens the panel and ends the take at once", () => {
    t.panel.sign({ appName: "TextEdit" });
    t.panel.sign(null);
    expect(t.signs()).toBe(1);
    t.report("camera");
    t.panel.sign(null);
    expect(t.signs()).toBe(2);
  });

  test("a sign the page never answered does not leave the key dead", () => {
    t.panel.sign({ appName: "TextEdit" });
    t.advance(OPENING_MS + 1);
    expect(t.panel.up).toBe(false);
  });

  test("a page that turns the camera on after its sign lapsed is shown: the camera is never on behind a hidden window", () => {
    t.panel.sign({ appName: "TextEdit" });
    t.advance(OPENING_MS + 1);
    t.report("idle"); // Late, from before the sign.
    t.report("camera");
    expect(t.win.visible).toBe(true);
    expect(t.panel.mode).toBe("inactive");
    expect(t.held.has("Escape")).toBe(true);
    expect(t.panel.up).toBe(true);
  });
});

describe("the material: glass for the camera, none for the solid panels", () => {
  // Seen on GitHub's Windows machine (runs 2 and 3): taking Windows' acrylic off did not always take, and the solid
  // panels' rounder corners showed it, light, around them. On Windows the material stays behind every stage, and every
  // panel takes the window's own corners (panelInfo's windowCorners, panel.css).
  test("on Windows it is never changed: the window keeps it behind every stage", () => {
    const t = setup("win32");
    t.report("idle");
    expect(t.panel.claimLink({ code: "ABCD-EFGH", replacing: null })).toBe(true);
    t.report("notice");
    t.report("idle");
    t.panel.sign({ appName: "Notepad" });
    t.report("camera");
    t.report("translating");
    t.report("done");
    expect(t.win.events.filter((e) => e.startsWith("material"))).toEqual([]);
  });

  test("on a Mac it comes off for the solid panels and back for the camera, before the window shows", () => {
    const t = setup("darwin");
    t.report("idle");
    t.panel.claimLink({ code: "ABCD-EFGH", replacing: null });
    t.report("notice");
    expect(t.win.events).toEqual(["material off", "show"]);
    t.report("idle");
    t.win.events.length = 0;
    t.panel.sign({ appName: "TextEdit" });
    t.report("camera");
    expect(t.win.events).toEqual(["material on", "showInactive"]);
  });
});

describe("when the page fails to load", () => {
  test("the next tap loads it again, and is given to it once it is there", () => {
    const t = setup();
    t.report("idle");
    t.advance(RELOAD_GUARD_MS + 1);
    t.panel.sign({ appName: "TextEdit" });
    t.report("camera");
    t.panel.gone();
    expect(t.win.loads).toBe(1);
    t.panel.loadFailed();
    t.panel.sign({ appName: "Notes" });
    expect(t.win.loads).toBe(2);
    t.panel.loadFailed();
    t.panel.sign({ appName: "Notes" });
    expect(t.win.loads).toBe(3);
    t.report("idle");
    expect(t.win.told.at(-1)).toEqual([CHANNELS.sign, [{ appName: "Notes" }]]);
  });
});

describe("when the page crashes", () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
    t.report("idle");
    t.advance(RELOAD_GUARD_MS + 1); // The page has been up a while.
    t.panel.sign({ appName: "TextEdit" });
    t.report("camera");
  });

  test("Escape is let go, the window hides, the panel is down and the page is loaded again", () => {
    t.panel.gone();
    expect(t.held.has("Escape")).toBe(false);
    expect(t.win.visible).toBe(false);
    expect(t.panel.up).toBe(false);
    expect(t.panel.mode).toBe("hidden");
    expect(t.win.loads).toBe(1);
  });

  test("a tap while the page loads again opens the panel once the page is there", () => {
    t.panel.gone();
    t.panel.sign({ appName: "Notes" });
    expect(t.signs()).toBe(1); // Only the first, before the crash.
    t.report("idle");
    expect(t.signs()).toBe(2);
    expect(t.win.told.at(-1)).toEqual([CHANNELS.sign, [{ appName: "Notes" }]]);
  });

  test("a page that crashes again soon after loading is not loaded again by itself; the next tap loads it", () => {
    t.panel.gone();
    t.advance(1_000);
    t.report("idle");
    t.panel.sign({ appName: "Notes" });
    t.report("camera");
    t.panel.gone();
    expect(t.win.loads).toBe(1);
    t.advance(RELOAD_GUARD_MS * 5);
    expect(t.win.loads).toBe(1);
    t.panel.sign({ appName: "Notes" });
    expect(t.win.loads).toBe(2);
    t.report("idle");
    expect(t.win.told.at(-1)).toEqual([CHANNELS.sign, [{ appName: "Notes" }]]);
  });

  test("a crash long after the last load loads it again at once", () => {
    t.panel.gone();
    t.advance(RELOAD_GUARD_MS + 1);
    t.report("idle");
    t.panel.sign({ appName: "Notes" });
    t.report("camera");
    t.panel.gone();
    expect(t.win.loads).toBe(2);
  });
});

describe("a request to close the window (Cmd+W, Alt+F4)", () => {
  test("is Cancel: the take is cancelled, and the window stays for the next tap", () => {
    const t = setup();
    t.report("idle");
    t.panel.sign({ appName: "TextEdit" });
    t.report("check");
    expect(t.panel.closeRequested()).toBe(true); // Prevented.
    expect(t.cancels()).toBe(1);
    t.report("idle");
    expect(t.win.visible).toBe(false);
    t.panel.sign({ appName: "TextEdit" });
    expect(t.signs()).toBe(2);
  });

  test("while the camera is on, it cancels the take, so the camera goes off; the window is never just hidden", () => {
    const t = setup();
    t.report("idle");
    t.panel.sign({ appName: "TextEdit" });
    t.report("camera");
    expect(t.panel.closeRequested()).toBe(true);
    expect(t.cancels()).toBe(1);
    expect(t.win.visible).toBe(true); // Until the page says it is idle, with the camera off.
  });

  test("a page that is not there (crashed) is hidden at once", () => {
    const t = setup();
    t.report("idle");
    t.advance(RELOAD_GUARD_MS + 1);
    t.panel.sign({ appName: "TextEdit" });
    t.report("camera");
    t.panel.gone();
    expect(t.panel.closeRequested()).toBe(true);
    expect(t.win.visible).toBe(false);
  });

  test("is let through when the app quits", () => {
    const t = setup();
    t.report("idle");
    t.panel.quitting();
    expect(t.panel.closeRequested()).toBe(false);
  });
});

describe("the done panel", () => {
  test("closes itself", () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      t.report("idle");
      t.panel.sign({ appName: "TextEdit" });
      t.report("done");
      vi.runAllTimers();
      expect(t.cancels()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("typing at the cursor", () => {
  const typing = () => {
    const t = setup();
    t.report("idle");
    t.panel.sign({ appName: "TextEdit" });
    t.report("signing");
    t.report("sending");
    return t;
  };

  test("the panel hides for the paste and stays hidden; once typed, the done panel never shows (the note does)", () => {
    vi.useFakeTimers();
    try {
      const t = typing();
      expect(t.win.visible).toBe(true);
      t.panel.hideForTyping();
      expect(t.win.visible).toBe(false);
      expect(t.held.has("Escape")).toBe(false);
      t.report("sending");
      expect(t.win.visible).toBe(false);
      t.panel.typingDone("typed");
      t.report("done");
      expect(t.win.visible).toBe(false);
      expect(t.cancels()).toBe(1);
      t.report("idle");
      expect(t.panel.up).toBe(false);
      expect(t.panel.mode).toBe("hidden");
    } finally {
      vi.useRealTimers();
    }
  });

  test("once typed, a late report of the stage before done never shows the panel or takes the keyboard back", () => {
    // Seen in the built app (Check, then Type it): the check panel's last resize came after the paste, and showed it
    // with focus, so the app typed into lost the keyboard.
    const t = setup();
    t.report("idle");
    t.panel.review({ appName: "Notepad" }, 3);
    t.report("check");
    expect(t.win.focused).toBe(true);
    t.panel.hideForTyping();
    t.panel.typingDone("typed");
    t.report("check");
    t.report("sending");
    expect(t.win.visible).toBe(false);
    expect(t.win.focused).toBe(false);
    t.report("done");
    // The done panel resized as it went: still unseen, and closed once.
    t.report("done");
    expect(t.win.visible).toBe(false);
    expect(t.cancels()).toBe(1);
    t.report("idle");
    expect(t.panel.mode).toBe("hidden");
  });

  test("English left on the clipboard: the done panel shows, without focus, long enough to read", () => {
    vi.useFakeTimers();
    try {
      const t = typing();
      t.panel.hideForTyping();
      t.panel.typingDone("clipboard");
      t.report("done");
      expect(t.win.visible).toBe(true);
      expect(t.win.focused).toBe(false);
      vi.advanceTimersByTime(DONE_MS);
      expect(t.cancels()).toBe(0);
      vi.advanceTimersByTime(CLIPBOARD_DONE_MS - DONE_MS);
      expect(t.cancels()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  // Run 127de01 (windows-real.spec.ts:363, the first of three repeats; 32a3450 the same): Type it chosen on the check
  // panel, the app asked Windows for nothing and found Windows Explorer in front, not Notepad, and left the edited
  // English on the clipboard. Electron's setFocusable(false) on Windows deactivates the window, and Chromium then hands
  // the front to the next visible window under the panel (HWNDMessageHandler::Deactivate), whichever that is. The check
  // panel keeps the keyboard as the page turns to sending, so the typing asks for the target while the app still has
  // the front (platform.ts), then hides the panel.
  test("on Windows the check panel keeps the keyboard as the page turns to sending, until the typing hides it", () => {
    const t = setup("win32");
    t.report("idle");
    t.panel.review({ appName: "Notepad" }, 3);
    t.report("check");
    expect(t.win.focused).toBe(true);
    t.report("sending");
    // A resize while sending keeps it too.
    t.report("sending");
    expect(t.win.visible).toBe(true);
    expect(t.win.focusable).toBe(true);
    expect(t.win.focused).toBe(true);
    expect(t.held.has("Escape")).toBe(false);
    t.panel.hideForTyping();
    expect(t.win.visible).toBe(false);
    expect(t.win.focused).toBe(false);
    // The English left on the clipboard: the done panel shows without the keyboard.
    t.panel.typingDone("clipboard");
    t.report("done");
    expect(t.win.visible).toBe(true);
    expect(t.win.focusable).toBe(false);
    expect(t.win.focused).toBe(false);
  });

  // Review of win-flake, Minor 1: a resize at sending that comes after the ask has brought the target forward, before
  // the hide, finds the panel no longer focused. Made unfocusable then, on Windows it would hand the front on again.
  test("on Windows, once the check panel has kept the keyboard at sending, a later sending report keeps it focusable though the ask took the front", () => {
    const t = setup("win32");
    t.report("idle");
    t.panel.review({ appName: "Notepad" }, 3);
    t.report("check");
    t.report("sending");
    // The ask brought Notepad forward: the panel has lost the keyboard, and the page resizes once more.
    t.win.focused = false;
    t.report("sending");
    expect(t.win.focusable).toBe(true);
    expect(t.win.visible).toBe(true);
  });

  test("on Windows the kept keyboard ends with the hide, with a stage after sending, and never reaches the next take", () => {
    // Hidden for typing, the English left on the clipboard: the done panel is unfocusable.
    const hidden = setup("win32");
    hidden.report("idle");
    hidden.panel.review({ appName: "Notepad" }, 3);
    hidden.report("check");
    hidden.report("sending");
    hidden.panel.hideForTyping();
    hidden.panel.typingDone("clipboard");
    hidden.report("done");
    expect(hidden.win.focusable).toBe(false);
    // The next take's camera panel never takes the keyboard.
    hidden.report("idle");
    hidden.panel.sign({ appName: "Notepad" });
    hidden.report("camera");
    hidden.report("sending");
    expect(hidden.win.focusable).toBe(false);
    expect(hidden.win.focused).toBe(false);
  });

  test("on a Mac, and on Windows for a panel without the keyboard, sending is shown without it, as before", () => {
    const mac = setup("darwin");
    mac.report("idle");
    mac.panel.review({ appName: "TextEdit" }, 3);
    mac.report("check");
    mac.report("sending");
    expect(mac.win.focusable).toBe(false);
    expect(mac.win.focused).toBe(false);
    // Windows, the camera's take typed with no check: the panel never had the keyboard, and never takes it.
    const win = setup("win32");
    win.report("idle");
    win.panel.sign({ appName: "Notepad" });
    win.report("signing");
    win.report("sending");
    expect(win.win.focusable).toBe(false);
    expect(win.win.focused).toBe(false);
  });

  test("without permission the panel was never hidden: it says so where it is", () => {
    const t = typing();
    t.panel.typingDone("clipboard");
    t.report("done");
    expect(t.win.visible).toBe(true);
  });
});

describe("Check on the note", () => {
  test("opens the panel on the check, with the keyboard; not while a take is up", () => {
    const t = setup();
    t.report("idle");
    expect(t.panel.review({ appName: "TextEdit" }, 3)).toBe(true);
    // The take's number goes with it: the page opens that take, whatever it sent since.
    expect(t.win.told.at(-1)).toEqual([CHANNELS.review, [{ appName: "TextEdit", id: 3 }]]);
    t.report("check");
    expect(t.win.visible).toBe(true);
    expect(t.win.focused).toBe(true);
    expect(t.panel.review({ appName: "TextEdit" }, 3)).toBe(false);
  });

  test("the keyboard is asked for as the check comes, not again at each resize after (on Windows that ask may press Alt)", () => {
    const t = setup("win32");
    t.report("idle");
    t.panel.review({ appName: "Notepad" }, 3);
    t.report("check");
    t.report("check");
    t.report("check");
    expect(t.win.focusAsks).toEqual([true, false, false]);
  });
});

describe("A link to an invitation", () => {
  test("opens the panel on its question, with the keyboard; not while a take is up, and not before the page is ready", () => {
    const t = setup();
    expect(t.panel.claimLink({ code: "ABCD-EFGH", replacing: null })).toBe(false);
    t.report("idle");
    expect(t.panel.claimLink({ code: "ABCD-EFGH", replacing: "invitation" })).toBe(true);
    expect(t.win.told.at(-1)).toEqual([CHANNELS.claimLink, [{ code: "ABCD-EFGH", replacing: "invitation" }]]);
    // The page shows the question as the notice shows: solid, focused.
    t.report("notice");
    expect(t.win.visible).toBe(true);
    expect(t.win.focused).toBe(true);
    expect(t.panel.claimLink({ code: "ABCD-EFGH", replacing: null })).toBe(false);
  });
});

describe("the note's offer (My signs)", () => {
  test("asks the page for the take only while the panel is down, and its typing leaves the next panel to show", () => {
    const t = setup();
    t.report("idle");
    expect(t.panel.takeOffer(3)).toBe(true);
    expect(t.win.told.at(-1)).toEqual([CHANNELS.takeOffer, [3]]);
    // The replacement is typed with the panel down: the next take's panel still shows.
    t.panel.hideForTyping();
    t.panel.typingDone("typed");
    t.panel.sign({ appName: "TextEdit" });
    t.report("camera");
    expect(t.win.visible).toBe(true);
    expect(t.panel.takeOffer(4)).toBe(false);
  });
});

describe("adding a sign by signing it (My signs)", () => {
  test("opens the panel to teach the sign, with the keyboard; not while a take is up, and not before the page is ready", () => {
    const t = setup();
    expect(t.panel.teach({ signId: "sign-one", meaning: "Grandma Rose" })).toBe(false);
    t.report("idle");
    expect(t.panel.teach({ signId: "sign-one", meaning: "Grandma Rose" })).toBe(true);
    expect(t.win.told.at(-1)).toEqual([CHANNELS.mySignOpen, [{ signId: "sign-one", meaning: "Grandma Rose" }]]);
    // The panel before the first video clip is solid and focused, as the notice is; the clips' camera panel never
    // takes the keyboard; the words are chosen on the check's stage, which does.
    t.report("notice");
    expect(t.win.focused).toBe(true);
    expect(t.panel.teach({ signId: "sign-two", meaning: "Acme Tools" })).toBe(false);
    t.report("camera");
    expect(t.win.focusable).toBe(false);
    expect(t.held.size).toBe(1);
    t.report("check");
    expect(t.win.focused).toBe(true);
    // The sign key, with the panel up, goes to the page as a tap (Done, or Start).
    const before = t.signs();
    t.panel.sign(null);
    expect(t.signs()).toBe(before + 1);
  });
});

// Run 50229058121: Type it's Enter, reported by the key listener 71 ms after the panel was hidden, was the panel's own;
// the panel had given up the keyboard earlier, when the page turned to sending, and a report in between found no window
// of ours with the keyboard and the grace not yet begun (run 50225071355: that Enter counted, and no Undo was sent).
describe("the panel giving up the keyboard by the app's own doing starts the grace for late keys", () => {
  const wired = (platform: NodeJS.Platform = "darwin") => {
    let now = 1_000_000;
    const win = fakeWindow();
    const { shortcuts } = fakeShortcuts();
    const ours = createOurKeyboard({ now: () => now, focusedNow: () => win.focused });
    const after = createAfterTyping({ now: () => now, oursHasKeyboard: ours.had });
    const lettingGo = vi.fn(() => ours.left());
    const panel = createPanelController(win, { platform, material: true, shortcuts, workArea: () => WORK_AREA, now: () => now, lettingGo });
    const report = (stage: Stage) => panel.apply({ stage, finishing: false, width: 700, height: 470 });
    report("idle");
    return { win, panel, report, after, lettingGo, advance: (ms: number) => (now += ms) };
  };

  test("a key reported after the check panel is made unfocusable for sending (a Mac), and before it hides, is the panel's own", () => {
    const t = wired();
    t.after.typed({ name: "Notepad", pid: 4 }, "Hi.", { style: "message", unsure: 0, mayBeWrong: false }, 1);
    t.advance(4000);
    t.panel.review({ appName: "Notepad" }, 1);
    t.report("check");
    expect(t.win.focused).toBe(true);
    t.report("sending");
    expect(t.win.focused).toBe(false);
    t.advance(60);
    t.after.key({ tMs: 0, key: "Other", down: true });
    expect(t.after.last()?.keysSince).toBe(0);
    expect(t.lettingGo).toHaveBeenCalledOnce();
  });

  test("on Windows the check panel keeps the keyboard at sending: a key reported then is the panel's own, and the grace starts at the hide", () => {
    const t = wired("win32");
    t.after.typed({ name: "Notepad", pid: 4 }, "Hi.", { style: "message", unsure: 0, mayBeWrong: false }, 1);
    t.advance(4000);
    t.panel.review({ appName: "Notepad" }, 1);
    t.report("check");
    t.report("sending");
    expect(t.win.focused).toBe(true);
    t.advance(60);
    t.after.key({ tMs: 0, key: "Other", down: true });
    expect(t.after.last()?.keysSince).toBe(0);
    expect(t.lettingGo).not.toHaveBeenCalled();
    t.panel.hideForTyping();
    expect(t.lettingGo).toHaveBeenCalledOnce();
  });

  // Review of win-flake, Minor 3: Type it ends with no hide (the target not answering, no permission, the target gone):
  // the done panel must give up the keyboard the panel kept, and start the grace.
  test("on Windows, check then sending with the keyboard kept, then done with no hide: the done panel is unfocusable, and the grace starts once", () => {
    const t = wired("win32");
    t.panel.review({ appName: "Notepad" }, 1);
    t.report("check");
    t.report("sending");
    expect(t.win.focused).toBe(true);
    t.panel.typingDone("clipboard");
    t.report("done");
    expect(t.win.visible).toBe(true);
    expect(t.win.focusable).toBe(false);
    expect(t.win.focused).toBe(false);
    expect(t.lettingGo).toHaveBeenCalledOnce();
    // A resize of the done panel changes nothing more.
    t.report("done");
    expect(t.win.focusable).toBe(false);
  });

  test("hidden with the keyboard (typing, a cancel at the check), the grace starts too; a panel without it starts none", () => {
    const t = wired("win32");
    t.panel.review({ appName: "Notepad" }, 1);
    t.report("check");
    t.panel.hideForTyping();
    expect(t.lettingGo).toHaveBeenCalledOnce();
    const u = wired("win32");
    u.panel.sign({ appName: "Notepad" });
    u.report("camera");
    u.report("idle");
    expect(u.win.visible).toBe(false);
    expect(u.lettingGo).not.toHaveBeenCalled();
  });
});
