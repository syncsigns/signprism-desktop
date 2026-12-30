import { describe, expect, it, vi } from "vitest";
import { strings } from "@signtype/core";
import { invitationLine, leftClickOpensMenu, trayIconName, trayMenu } from "./tray";
import type { TrayState } from "./tray";

const state = (change: Partial<TrayState> = {}): TrayState => ({
  signKey: "Right Option",
  canUndo: false,
  canCheck: false,
  camera: false,
  account: { mode: "invitation", ended: null, remainingSeconds: 102, invitation: true },
  ...change,
});
const actions = () => ({ sign: vi.fn(), undo: vi.fn(), check: vi.fn(), settings: vi.fn(), videos: vi.fn(), quit: vi.fn() });

describe("the tray menu", () => {
  it("the menu lists Sign, Undo, Check, camera, invitation, Settings, Quit, in that order, with the current key", () => {
    const items = trayMenu(state(), actions());
    const labels = items.filter((i) => i.type !== "separator").map((i) => i.label);
    expect(labels).toEqual([
      strings.menu.signWith("Right Option"),
      strings.menu.undoLast,
      strings.menu.checkLast,
      strings.panel.cameraOff,
      strings.menu.left("1:42"),
      strings.menu.settings,
      strings.menu.quit,
    ]);
    // Hide the unavailable Sign this to me action.
    expect(JSON.stringify(items)).not.toContain("to me");
  });

  it("each item does what it says; the camera and invitation lines are information, not buttons", () => {
    const a = actions();
    const items = trayMenu(state({ canUndo: true, canCheck: true }), a);
    const byLabel = (l: string) => items.find((i) => i.label === l)!;
    byLabel(strings.menu.signWith("Right Option")).click!();
    byLabel(strings.menu.undoLast).click!();
    byLabel(strings.menu.checkLast).click!();
    byLabel(strings.menu.settings).click!();
    byLabel(strings.menu.quit).click!();
    expect([a.sign, a.undo, a.check, a.settings, a.quit].map((f) => f.mock.calls.length)).toEqual([1, 1, 1, 1, 1]);
    expect(byLabel(strings.panel.cameraOff).enabled).toBe(false);
    expect(byLabel(strings.menu.left("1:42")).enabled).toBe(false);
    expect(byLabel(strings.menu.undoLast).enabled).toBe(true);
    expect(trayMenu(state(), a).find((i) => i.label === strings.menu.undoLast)!.enabled).toBe(false);
  });

  it("the menu's camera line and the icon change when the camera turns on and off", () => {
    expect(trayMenu(state({ camera: true }), actions()).some((i) => i.label === strings.panel.cameraOn)).toBe(true);
    expect(trayMenu(state({ camera: false }), actions()).some((i) => i.label === strings.panel.cameraOff)).toBe(true);
    expect(trayIconName(true)).not.toBe(trayIconName(false));
  });

  it("while a video is on its way the menu says how far, and when one did not finish, says so; either opens the list of video messages", () => {
    expect(trayMenu(state(), actions()).some((i) => i.label?.includes("video"))).toBe(false);
    const a = actions();
    const sending = trayMenu(state({ video: { kind: "sending", percent: 40 } }), a);
    const labels = sending.filter((i) => i.type !== "separator").map((i) => i.label);
    // Under the invitation's line.
    expect(labels.indexOf(strings.video.menuSending(40))).toBe(labels.indexOf(strings.menu.left("1:42")) + 1);
    sending.find((i) => i.label === strings.video.menuSending(40))!.click!();
    const failed = trayMenu(state({ video: { kind: "failed" } }), a);
    failed.find((i) => i.label === strings.video.menuFailed)!.click!();
    expect(a.videos).toHaveBeenCalledTimes(2);
  });

  it("with no key held, Sign is offered without one", () => {
    expect(trayMenu(state({ signKey: "" }), actions())[0]!.label).toBe(strings.menu.sign);
  });
});

describe("the invitation line", () => {
  it("says what the last answer said, and never waits for a new one", () => {
    expect(invitationLine({ mode: "invitation", invitation: true, ended: null, remainingSeconds: 102 })).toBe(strings.menu.left("1:42"));
    expect(invitationLine({ mode: "invitation", invitation: true, ended: null, remainingSeconds: null })).toBe(strings.menu.invitationInUse);
    expect(invitationLine({ mode: "invitation", invitation: true, ended: "ended", remainingSeconds: null })).toBe(strings.menu.ended);
    expect(invitationLine({ mode: "invitation", invitation: true, ended: "spent", remainingSeconds: 0 })).toBe(strings.menu.spent);
    expect(invitationLine({ mode: "ownKeys", invitation: true, ended: null, remainingSeconds: 50 })).toBe(strings.menu.ownKeys);
    expect(invitationLine({ mode: "none", invitation: false, ended: null, remainingSeconds: null })).toBe(strings.menu.noInvitation);
  });
});

// The sign key cannot be seen (listenerKeeper.ts): the menu says so first, in plain words, with what to do; on a Mac
// with a way to the Accessibility switch. Sign below it still works. Gone again by itself once the key can be seen.
describe("the menu while the sign key cannot be seen", () => {
  const windows = { title: strings.seeing.title, lines: [strings.seeing.keepsTrying, strings.seeing.menuUntil("Alt+Shift+S")], accessibility: false };
  const mac = { title: strings.seeing.title, lines: [strings.seeing.macPermission, strings.seeing.menuUntil(null)], accessibility: true };

  it("Windows: the title and its lines come first, as information, then Sign and the rest as before", () => {
    const items = trayMenu(state({ signKey: "Alt+Shift+S", notice: windows }), actions());
    expect(items.slice(0, 4).map(({ type, label, enabled }) => ({ type, label, enabled }))).toEqual([
      { type: undefined, label: strings.seeing.title, enabled: false },
      { type: undefined, label: strings.seeing.keepsTrying, enabled: false },
      { type: undefined, label: strings.seeing.menuUntil("Alt+Shift+S"), enabled: false },
      { type: "separator", label: undefined, enabled: undefined },
    ]);
    expect(items[4]!.label).toBe(strings.menu.signWith("Alt+Shift+S"));
    expect(items.some((i) => i.label === strings.seeing.openAccessibility)).toBe(false);
  });

  it("a Mac: an item opens the Accessibility settings", () => {
    const a = { ...actions(), accessibility: vi.fn() };
    const items = trayMenu(state({ notice: mac }), a);
    const open = items.find((i) => i.label === strings.seeing.openAccessibility)!;
    expect(open.enabled).not.toBe(false);
    open.click!();
    expect(a.accessibility).toHaveBeenCalledOnce();
    expect(items.indexOf(open)).toBeLessThan(items.findIndex((i) => i.label === strings.menu.signWith("Right Option")));
  });

  it("no notice: the menu is as it always was", () => {
    const labels = (items: ReturnType<typeof trayMenu>) => items.map((i) => i.type ?? i.label);
    expect(labels(trayMenu(state({ notice: null }), actions()))).toEqual(labels(trayMenu(state(), actions())));
    expect(labels(trayMenu(state(), actions()))[0]).toBe(strings.menu.signWith("Right Option"));
  });
});

describe("a left click on the icon", () => {
  it("opens the menu on Windows, which opens it only on a right click by itself; a Mac opens it on any click", () => {
    expect(leftClickOpensMenu("win32")).toBe(true);
    expect(leftClickOpensMenu("darwin")).toBe(false);
    expect(leftClickOpensMenu("linux")).toBe(false);
  });
});
