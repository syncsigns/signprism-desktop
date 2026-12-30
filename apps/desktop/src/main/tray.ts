// The tray menu (the menu bar on a Mac, the system tray on Windows), made again whenever what it shows changes. In
// order: the notice while the sign key cannot be seen (with what to do), Sign with its key, the note's two buttons (Undo, Check) for the keyboard and screen readers, a line for the
// camera, a line for the invitation, a line while a video message's video is on its way (or did not finish),
// Settings…, Quit. Hide unavailable actions. The camera's and
// the invitation's lines are information: the camera's follows the real camera, as the page reports it, and the
// invitation's says what our server last answered, so opening the menu never waits for it.
import { strings } from "@signtype/core";
import { invitationLine } from "../shared/invitationLine";
import type { SeeingWords } from "../shared/seeingWords";
import type { AccountStatus } from "./connection";
import type { VideoTrayLine } from "./videoLinks";

export interface TrayState {
  /** The sign key as shown ("Right Option"); empty when no key is held. */
  signKey: string;
  canUndo: boolean;
  canCheck: boolean;
  /** The camera is on: the page has a stream open. */
  camera: boolean;
  account: Pick<AccountStatus, "mode" | "invitation" | "ended" | "remainingSeconds">;
  /** A video message's clips on their way, or one that did not finish (videoLinks.ts); none when not given. */
  video?: VideoTrayLine;
  /** The sign key cannot be seen right now (seeingWords.ts): said first, with what to do. None when all is well. */
  notice?: SeeingWords | null;
}

export interface TrayActions {
  sign(): void;
  undo(): void;
  check(): void;
  settings(): void;
  /** Settings, at the list of video messages. */
  videos(): void;
  quit(): void;
  /** System Settings at Accessibility (a Mac, from the notice). */
  accessibility?(): void;
}

/** What Electron's Menu.buildFromTemplate takes, as far as the menu uses it. */
export interface TrayItem {
  type?: "separator";
  label?: string;
  enabled?: boolean;
  click?: () => void;
}

/** The invitation's line, from what is known now (the panel shows the same line before adding a sign). */
export { invitationLine } from "../shared/invitationLine";

/** The notice's items: its title and lines as information, and on a Mac the way to Accessibility; then a separator. */
function noticeItems(n: SeeingWords, act: TrayActions): TrayItem[] {
  return [
    { label: n.title, enabled: false },
    ...n.lines.map((label) => ({ label, enabled: false })),
    ...(n.accessibility ? [{ label: strings.seeing.openAccessibility, click: () => act.accessibility?.() }] : []),
    { type: "separator" as const },
  ];
}

export function trayMenu(s: TrayState, act: TrayActions): TrayItem[] {
  return [
    ...(s.notice ? noticeItems(s.notice, act) : []),
    { label: s.signKey ? strings.menu.signWith(s.signKey) : strings.menu.sign, click: act.sign },
    { label: strings.menu.undoLast, enabled: s.canUndo, click: act.undo },
    { label: strings.menu.checkLast, enabled: s.canCheck, click: act.check },
    { type: "separator" },
    { label: s.camera ? strings.panel.cameraOn : strings.panel.cameraOff, enabled: false },
    { label: invitationLine(s.account), enabled: false },
    // The one line that is a button too: it opens the list, where a video that did not finish can be sent again.
    ...(s.video ? [{ label: s.video.kind === "sending" ? strings.video.menuSending(s.video.percent) : strings.video.menuFailed, click: act.videos }] : []),
    { type: "separator" },
    { label: strings.menu.settings, click: act.settings },
    { label: strings.menu.quit, click: act.quit },
  ];
}

/**
 * Whether a left click on the icon must open the menu itself. Windows opens a tray icon's menu only on a right click,
 * and a left click would do nothing; a Mac opens it on any click.
 */
export function leftClickOpensMenu(platform: NodeJS.Platform): boolean {
  return platform === "win32";
}

/** Which of the icon's two drawings: the plain mark, or the mark with the camera on. */
export function trayIconName(camera: boolean): "tray" | "trayCamera" {
  return camera ? "trayCamera" : "tray";
}
