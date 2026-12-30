// The Windows desktop, for the e2e run and the installed app's check on GitHub's throwaway Windows machine: each call
// runs one step of desktop.ps1 (real keys through the system, the window in front, a window's text, the clipboard,
// pictures of the screen). Every call refuses first unless this is that machine (scripts/windows/throwaway.ts), and
// desktop.ps1 refuses again by itself.
import { execFile } from "node:child_process";
import { join } from "node:path";
import { refuseUnlessThrowaway } from "../../scripts/windows/throwaway";

const SCRIPT = join(__dirname, "desktop.ps1");

/** A top-level window, as desktop.ps1 describes it. */
export interface Win {
  hwnd: number;
  pid: number;
  /** The process's name, without .exe. */
  name: string;
  title: string;
  class: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Keys desktop.ps1 can press (Desk.cs). */
export type DeskKey = "RControl" | "LControl" | "RShift" | "Escape" | "Tab" | "Enter" | "Delete" | "A" | "C" | "V" | "Z";

/** One step of desktop.ps1; its one line of JSON. */
export function desk<T>(step: string, ...args: string[]): Promise<T> {
  refuseUnlessThrowaway(process.platform, process.env);
  return new Promise((done, fail) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT, step, ...args],
      { timeout: 90_000, windowsHide: true, encoding: "utf8" },
      (error, stdout, stderr) => {
        if (error) return fail(new Error(`desktop.ps1 ${step}: ${stderr.trim() || error.message}`));
        const line = stdout.trim().split(/\r?\n/).pop() ?? "";
        try {
          done(JSON.parse(line) as T);
        } catch {
          fail(new Error(`desktop.ps1 ${step} gave no JSON: ${stdout.trim().slice(0, 300)}`));
        }
      },
    );
  });
}

export const front = () => desk<Win>("front");
/** Where the system sends keys now: the window in front, the window with the keyboard in its thread, and that thread's active window. */
export interface KeyboardAt {
  front: Win;
  /** 0 when it cannot be read. */
  focus: number;
  focusClass: string;
  focusPid: number;
  active: number;
}
export const keyboard = () => desk<KeyboardAt>("keyboard");
export const focus = (w: Win) => desk<{ how: "already" | "asked" | "clicked" | "refused"; front: Win }>("focus", String(w.hwnd));
export const tap = (key: DeskKey) => desk("tap", key);
export const keyDown = (key: DeskKey) => desk("key", key, "down");
export const keyUp = (key: DeskKey) => desk("key", key, "up");
export const chord = (modifier: DeskKey, key: DeskKey) => desk("chord", modifier, key);
export const hold = (key: DeskKey, ms: number) => desk("hold", key, String(ms));
/** Text typed as characters, not keys (the probe's). */
export const typeText = (text: string) => desk("type", text);
export const textOf = async (w: Win) => (await desk<{ text: string; class: string }>("text", String(w.hwnd))).text;
export const windowsOf = (pid: number) => desk<Win[]>("windows", String(pid));
/** The visible windows under this one in the z-order, nearest first, as Chromium walks them when the window deactivates. */
export const below = (w: { hwnd: number }) => desk<(Win & { topmost: boolean; tool: boolean; noActivate: boolean; cloaked: boolean })[]>("below", String(w.hwnd));
export const shot = (file: string) => desk<{ size: string }>("shot", file);
export const setClipboard = (text: string) => desk("clip-set", text);
export const clipboardText = async () => (await desk<{ text: string }>("clip-get")).text;
/** Every format on the clipboard, as Windows lists it ("number name"), with the size and first bytes of the app's marks. */
export const clipboardFormats = async () => {
  const found = await desk<string[] | string | null>("clip-formats");
  return found === null ? [] : Array.isArray(found) ? found : [found];
};
export const openNotepad = () => desk<Win>("notepad");
/** A small window with a text box, in a process of its own, titled "Another app". */
export const openOther = () => desk<Win>("other");
export const close = (pid: number) => desk("close", String(pid));
/** What holdAtPaste saw, with times (ms from when it started watching). */
export interface Held {
  ended: string;
  englishWrittenMs: number;
  heldMs: number;
  pasteKeysMs: number;
  /** The paste's keys went out before Notepad was held: this try was not slow. */
  pasteBeforeHold: boolean;
  letGoMs: number;
  letGo: boolean;
  /** After it was let go, for 1.5 s: who had the clipboard open, and Notepad's text, at each change. */
  after: string[];
  /** The keys as the system gave them out to every app. */
  keys: string[];
}
/**
 * Holds a Notepad this run opened (openNotepad) still, as a slow app is, from the next change of the clipboard until
 * 1.5 s after the paste's keys (4.5 s at most, under the 5 s after which Windows calls a window not answering). The
 * file `armed` is created once it is watching. Any other process is refused.
 */
export const holdAtPaste = (notepad: Win, armed: string) => desk<Held>("hold-at-paste", String(notepad.hwnd), armed);
/**
 * The test's own app, slow to take the paste: once the file `${log}.arm` is created (and `${log}.armed` says it took
 * that in), it is busy in one of its messages from the next change of the clipboard until 1.5 s after the paste's
 * keys. Writes every key, paste and undo its text box gets, and its text after each, to `log`.
 */
export const openBusy = (log: string) => desk<Win>("busy", log);

/** A top-level window with its text and buttons, as UI Automation reads them (an installer's page or message box). */
export interface Dialog {
  hwnd: number;
  pid: number;
  title: string;
  class: string;
  texts: string[];
  name: string;
  /** Each button by its own window handle, its label without the & of its access key. */
  buttons: { hwnd: number; name: string; enabled: boolean }[];
}
/** The top-level windows whose title holds this text. */
export const dialogs = async (titlePart: string) => {
  const found = await desk<Dialog[] | Dialog | null>("dialogs", titlePart);
  return found === null ? [] : Array.isArray(found) ? found : [found];
};
/** Presses a button by its own window handle: UI Automation's Invoke, as a click would, or else its click message. */
export const press = (buttonHwnd: number) => desk<{ ok: boolean; how: string }>("press", String(buttonHwnd));
/** Processes whose name or file holds this text, with their parents. */
export const processes = async (part: string) => {
  const found = await desk<{ pid: number; parent: number; name: string; path: string; line: string }[] | { pid: number; parent: number; name: string; path: string; line: string } | null>("processes", part);
  return found === null ? [] : Array.isArray(found) ? found : [found];
};
