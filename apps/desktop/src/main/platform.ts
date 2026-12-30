// What typing at the cursor needs from each system, behind the TypeDeps of typeAtCursor.ts: the clipboard, the paste
// and undo shortcuts, and giving the keyboard back to the app the English goes to. Electron itself is passed in, so
// everything here can be tried with fakes.
//
// Keystrokes go through uiohook-napi's keyTap, the key listener's own package, so the app ships one native module for
// both. On a Mac it posts key codes, which are places on the keyboard, not letters: Command with the key where V is on
// QWERTY is Command+K on Dvorak, and Command with QWERTY's Z is Command+W (close the window) on AZERTY. So on a Mac the
// key is the one that types the letter in the current layout, as the page's keyboard map gives it. Windows reads a
// shortcut by its virtual key, which follows the layout already, so there V and Z are sent as they are.
import type { Frontmost } from "./frontmost";
import type { OwnKeys } from "./ownKeys";
import { PASTE_EVENTS } from "./ownKeys";
import { ClipboardBusy } from "./typeAtCursor";
import type { ClipboardEntry, ClipboardSnapshot, TypeClipboard, TypeDeps, TypeTrace } from "./typeAtCursor";

/** uiohook-napi's codes (its UiohookKey table) for the keys a letter can be on, by KeyboardEvent.code. */
export const KEY_CODES: Record<string, number> = {
  KeyA: 0x1e, KeyB: 0x30, KeyC: 0x2e, KeyD: 0x20, KeyE: 0x12, KeyF: 0x21, KeyG: 0x22, KeyH: 0x23, KeyI: 0x17,
  KeyJ: 0x24, KeyK: 0x25, KeyL: 0x26, KeyM: 0x32, KeyN: 0x31, KeyO: 0x18, KeyP: 0x19, KeyQ: 0x10, KeyR: 0x13,
  KeyS: 0x1f, KeyT: 0x14, KeyU: 0x16, KeyV: 0x2f, KeyW: 0x11, KeyX: 0x2d, KeyY: 0x15, KeyZ: 0x2c,
  Digit0: 0x0b, Digit1: 0x02, Digit2: 0x03, Digit3: 0x04, Digit4: 0x05, Digit5: 0x06, Digit6: 0x07, Digit7: 0x08,
  Digit8: 0x09, Digit9: 0x0a,
  Semicolon: 0x27, Equal: 0x0d, Comma: 0x33, Minus: 0x0c, Period: 0x34, Slash: 0x35, Backquote: 0x29,
  BracketLeft: 0x1a, Backslash: 0x2b, BracketRight: 0x1b, Quote: 0x28,
};

/** The shortcut's modifier: Command (left) on a Mac, Control (left) on Windows. */
export const MODIFIER = { darwin: 0x0e5b, win32: 0x001d } as const;

/** The letters on the keys, by KeyboardEvent.code (navigator.keyboard.getLayoutMap()), as far as they are known. */
export type KeyLayout = Record<string, string>;

/** A layout sent by a page, kept only as known key codes and single characters. */
export function parseLayout(raw: unknown): KeyLayout | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const out: KeyLayout = {};
  for (const [code, value] of Object.entries(raw)) {
    if (code in KEY_CODES && typeof value === "string" && [...value].length === 1) out[code] = value;
  }
  return out;
}

/**
 * The key for the shortcut's letter. On a Mac: the key that types it in the layout, unless the layout turns to QWERTY
 * while Command is held (the "QWERTY ⌘" layouts), or no key types it (a layout with no Latin letters, where macOS
 * reads Command shortcuts as on QWERTY); then where it is on QWERTY. On Windows: the letter's own key.
 */
export function shortcutKey(o: { platform: NodeJS.Platform; letter: "v" | "z"; layout: KeyLayout | null; macLayoutId: string | null }): number {
  const qwerty = o.letter === "v" ? KEY_CODES.KeyV! : KEY_CODES.KeyZ!;
  if (o.platform !== "darwin" || !o.layout || /QWERTYCMD/i.test(o.macLayoutId ?? "")) return qwerty;
  const code = Object.keys(o.layout).find((c) => o.layout![c]!.toLowerCase() === o.letter);
  return code ? KEY_CODES[code]! : qwerty;
}

export interface KeySenderDeps {
  platform: NodeJS.Platform;
  /** uiohook-napi's keyTap: the key, with the modifiers held around it. */
  keyTap(key: number, modifiers: number[]): void;
  own: OwnKeys;
  /** The layout as last known, and on a Mac its input source's id. */
  layout(): { layout: KeyLayout | null; macLayoutId: string | null };
}

export function createKeySender(d: KeySenderDeps) {
  const modifier = d.platform === "darwin" ? MODIFIER.darwin : MODIFIER.win32;
  const send = (letter: "v" | "z") => {
    const key = shortcutKey({ platform: d.platform, letter, ...d.layout() });
    // Said first, so the key listener lets them pass: they are neither a tap nor a key the person pressed.
    d.own.expect(PASTE_EVENTS);
    d.keyTap(key, [modifier]);
  };
  return { paste: () => send("v"), undo: () => send("z") };
}

/** The part of Electron's clipboard used here (Electron 44 and later: asynchronous, with ClipboardItem). */
export interface ClipboardItemLike {
  readonly types: string[];
  getType(type: string): Promise<unknown>;
}
export interface ClipboardLike {
  read(): Promise<ClipboardItemLike[]>;
  /** Whether the clipboard holds this type: on Windows asked without opening it, so true while another program has it. */
  has(mimetype: string): Promise<boolean>;
  write(items: ClipboardItemLike[]): Promise<void>;
  writeText(text: string): Promise<void>;
  readText(): Promise<string>;
  clear(): void;
}
type ItemMaker = new (entries: Record<string, never>) => ClipboardItemLike;

const os = (format: string) => `electron application/osclipboard;format="${format}"`;
const DWORD_ZERO = new Uint8Array(4);
/**
 * Where only the mark's presence counts, one byte: a format written with no data is dropped (run 50176176318, Windows:
 * ExcludeClipboardContentFromMonitorProcessing, written empty, was not on the clipboard; the two DWORDs were).
 * Microsoft: "Place any data on the clipboard in this format"; nspasteboard.org: "a payload of your choice".
 */
const PRESENT = new Uint8Array(1);

/**
 * Marks that tell clipboard histories to skip the English, which is only passing through. Mac: the nspasteboard.org
 * convention (transient, made by an app), which clipboard managers honor. Windows: the formats Microsoft documents
 * for clipboard monitors, the clipboard history and the cloud clipboard.
 */
export const TRANSIENT: Record<"darwin" | "win32", Record<string, Uint8Array>> = {
  darwin: { [os("org.nspasteboard.TransientType")]: PRESENT, [os("org.nspasteboard.AutoGeneratedType")]: PRESENT },
  win32: {
    [os("ExcludeClipboardContentFromMonitorProcessing")]: PRESENT,
    [os("CanIncludeInClipboardHistory")]: DWORD_ZERO,
    [os("CanUploadToCloudClipboard")]: DWORD_ZERO,
  },
};

/**
 * The mark looked for to tell the app's own English from a copy of the same words. Windows: one it was seen to keep
 * (run 50176176318). Mac: not yet seen on a real Mac.
 */
export const MARK_LOOKED_FOR: Record<"darwin" | "win32", string> = {
  darwin: os("org.nspasteboard.TransientType"),
  win32: os("CanIncludeInClipboardHistory"),
};

/** After the English is written, how long before its mark is looked for a second time. */
export const MARK_LOOK_AGAIN_MS = 50;

/** The formats every app reads, kept when the full restore is refused. */
const STANDARD_TYPES = ["text/plain", "text/html", "text/rtf", "image/png", "text/uri-list", "electron application/bookmark"];

const isBookmark = (v: unknown): v is { title: string; url: string } =>
  typeof v === "object" && v !== null && typeof (v as { url?: unknown }).url === "string" && typeof (v as { title?: unknown }).title === "string";

/** The same text, whichever line ends each uses (LF, CRLF, CR). */
export const sameLines = (a: string, b: string): boolean => a.replace(/\r\n?/g, "\n") === b.replace(/\r\n?/g, "\n");

export function createClipboard(o: { clipboard: ClipboardLike; Item: ItemMaker; platform: NodeJS.Platform }): TypeClipboard {
  const { clipboard: cb } = o;
  const make = (entries: Record<string, unknown>) => new o.Item(entries as Record<string, never>);
  const marks = o.platform === "darwin" || o.platform === "win32" ? TRANSIENT[o.platform] : {};
  const restore = async (s: ClipboardSnapshot) => {
    if (s.items.length === 0) return cb.clear();
    await cb.write(
      s.items.map((entries) => make(Object.fromEntries(entries.map((e) => [e.type, e.data instanceof Uint8Array ? new Blob([new Uint8Array(e.data)]) : e.data])))),
    );
  };
  /**
   * On Windows one program at a time may hold the clipboard open; Electron's reads then find nothing and its writes do
   * nothing, with no error. Finding nothing while the system lists formats is that: an error, for the caller to try
   * again (typeAtCursor.ts), never taken for an empty clipboard.
   */
  const busy = () => new ClipboardBusy();
  const listsSomething = async (types: string[]) => {
    for (const type of types) if (await cb.has(type).catch(() => false)) return true;
    return false;
  };
  // Line ends made equal first: Windows can give LF back as CRLF, and multi-line English would never match.
  const holds = async (text: string) => {
    const now = await cb.readText();
    if (now === "" && text !== "" && (await listsSomething(["text/plain"]))) throw busy();
    return sameLines(now, text);
  };
  /**
   * The mark looked for to tell the app's own English from a copy of the same words: with has(), as Electron asks a
   * raw format of the system to be looked for (read() lists only the types it knows). Asked without opening the
   * clipboard on Windows, so another program holding it open does not hide it.
   */
  const mark = o.platform === "darwin" || o.platform === "win32" ? MARK_LOOKED_FOR[o.platform] : null;
  const showsMark = async () => (mark ? cb.has(mark) : false);
  /**
   * The English the app wrote last, and whether its mark was seen: looked for right after the write, and when not
   * seen then, once more after the paste (pasted(), so no take waits for it) or, if something asks before that, then.
   * Where it was seen, the English is the app's only while the mark is there: a copy of the same words by the person,
   * or a clipboard manager that writes the text back without the marks, is left alone (at worst the English stays on
   * the clipboard, and the person's older copy is not put back). Where it was not (the system does not keep the mark,
   * or refused the marks), the text alone tells, as before.
   */
  interface Own {
    text: string;
    first: boolean;
    marked: Promise<boolean> | null;
  }
  let own: Own | null = null;
  const lookAgain = (w: Own) =>
    (w.marked ??= new Promise((resolve) => setTimeout(resolve, MARK_LOOK_AGAIN_MS)).then(showsMark).catch(() => false));
  return {
    async snapshot() {
      const items: ClipboardEntry[][] = [];
      let offered = 0;
      for (const item of await cb.read()) {
        const entries: ClipboardEntry[] = [];
        for (const type of item.types) {
          offered++;
          // One format the system will not give is left out; the others are kept.
          try {
            const value = await item.getType(type);
            if (value instanceof Blob) entries.push({ type, data: new Uint8Array(await value.arrayBuffer()) });
            else if (isBookmark(value)) entries.push({ type, data: { title: value.title, url: value.url } });
            else if (typeof value === "string") entries.push({ type, data: value });
          } catch {
            // left out
          }
        }
        if (entries.length) items.push(entries);
      }
      // Something was there but none of it could be read: nothing is put back (the English then stays).
      if (offered > 0 && items.length === 0) throw new Error("the clipboard could not be read");
      if (offered === 0 && (await listsSomething(STANDARD_TYPES))) throw busy();
      return { items } satisfies ClipboardSnapshot;
    },
    restore,
    async restorePlain(s) {
      const plain = s.items.map((entries) => entries.filter((e) => STANDARD_TYPES.includes(e.type))).filter((entries) => entries.length);
      await restore({ items: plain });
    },
    async writeText(text, w) {
      // For the person to keep (Copy, a paste not done): no marks, so clipboard histories keep it like any copy.
      if (w?.plain) {
        own = { text, first: false, marked: Promise.resolve(false) };
        return cb.writeText(text);
      }
      try {
        await cb.write([make({ "text/plain": text, ...Object.fromEntries(Object.entries(marks).map(([k, v]) => [k, new Blob([new Uint8Array(v)])])) })]);
      } catch {
        own = { text, first: false, marked: Promise.resolve(false) };
        await cb.writeText(text);
        return;
      }
      const first = await showsMark().catch(() => false);
      own = { text, first, marked: first ? Promise.resolve(true) : null };
    },
    pasted() {
      if (own) void lookAgain(own);
    },
    holds,
    async ours(text) {
      const w = own;
      if (!w || !sameLines(w.text, text) || !(await holds(text))) return false;
      return (await lookAgain(w)) ? showsMark() : true;
    },
    ownMarked: () => own?.first ?? false,
  };
}

/** Whether a process is running. Signal 0 tests it without touching it, on both systems. */
export function processExists(pid: number, kill: (pid: number, signal: 0) => void = process.kill): boolean {
  try {
    kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export interface PlatformDeps {
  platform: NodeJS.Platform;
  clipboard: TypeClipboard;
  keys: ReturnType<typeof createKeySender>;
  hidePanel(): Promise<void>;
  getFrontmost(): Promise<Frontmost | null>;
  canSendKeys(): boolean;
  keysHeld(): boolean;
  heldKeys?(): string[];
  /** When the one key down, an ordinary key with no repeat yet, went down; null otherwise (typeAtCursor.ts). */
  quietKey?(): number | null;
  /** Windows only: a window of this app's own is in front (frontmost.ts). */
  oursInFront(): Promise<boolean>;
  /**
   * A shown window of this app's own has the keyboard: one the person chose (settings, first run, the quit question).
   * The panel, hidden for typing, is never one.
   */
  ourWindowChosen?(): boolean;
  /** Where each step of typing is recorded, in the e2e run only (never the text). */
  trace?: TypeTrace;
  /** Windows only: asks the system to bring the process's window to the front (askForWindow). */
  activateByPid(pid: number): Promise<AskResult>;
  exists?(pid: number): boolean;
}

/**
 * TypeDeps for a system. A Mac gives the keyboard back to the last app when this app hides (hidePanel). Windows keeps
 * it with the app in front while the panel has no focus; when a window of this app's own has it (the check panel),
 * the target is asked for by its process id, before the panel hides: Windows lets only the app in front, or a
 * program it starts, hand the front on. Another app in front is the person's choice: nothing pulls the front from it,
 * and the English is left on the clipboard.
 */
export function typingDeps(p: PlatformDeps): TypeDeps & { sendUndo(): Promise<void> } {
  /** Asks for the target by its process id, and records the ask. */
  const ask = async (step: string, target: Frontmost, extra: Record<string, boolean> = {}) => {
    const asked = await p.activateByPid(target.pid);
    p.trace?.(step, { ok: asked.outcome !== "not answering", outcome: asked.outcome, ...extra, startMs: asked.startMs, ...(asked.askMs === null ? {} : { askMs: asked.askMs }) });
    return asked.outcome;
  };
  return {
    clipboard: p.clipboard,
    hidePanel: p.hidePanel,
    activate: async (target) => {
      if (p.platform !== "win32") return true;
      if (!(await p.oursInFront())) return true;
      const outcome = await ask("asked for the target", target);
      // Could not ask: nothing is known of the app, and the front is looked at next, as before; no second ask then.
      return outcome === "could not ask" ? "could not ask" : outcome === "answered";
    },
    // Asked only when no other app is in front (typeAtCursor.ts): Windows lets a program set the front when nobody has
    // it, or when the app in front started that program (this app, the asking PowerShell). A window of this app's own
    // that the person chose is not asked over. The record says whether a window of this app's own still had the front.
    askAgain:
      p.platform === "win32"
        ? async (target) => {
            if (p.ourWindowChosen?.()) return "our window";
            const ours = await p.oursInFront();
            return (await ask("asked again for the target", target, { ours })) === "not answering" ? "not answering" : "asked";
          }
        : undefined,
    getFrontmost: p.getFrontmost,
    // Windows' id is the foreground window's own handle; a Mac's may be a dropdown or a popover (typeAtCursor.ts).
    byWindow: p.platform === "win32",
    exists: p.exists ?? ((pid) => processExists(pid)),
    canSendKeys: p.canSendKeys,
    keysHeld: p.keysHeld,
    heldKeys: p.heldKeys,
    quietKey: p.quietKey,
    sendPaste: async () => p.keys.paste(),
    sendUndo: async () => {
      p.keys.undo();
      p.trace?.("undo", { ok: true });
    },
    trace: p.trace,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => performance.now(),
  };
}

/** How long the system is given to hand the front to the check panel before it is looked at. */
export const FRONT_SETTLE_MS = 120;

export interface KeyboardTakerDeps {
  platform: NodeJS.Platform;
  /** Asks for the keyboard for the window (Electron's focus). */
  focus(): void;
  /** A window of this app's own is the one in front. */
  ours(): Promise<boolean>;
  sleep(ms: number): Promise<void>;
}

/**
 * The check panel takes the keyboard, so Enter, Tab and Edit work there: Electron's focus. On Windows the system is
 * then asked whether it took, for the trace only. Run 50145161348 showed it taking at the first ask, three times of
 * three, after Check on the note; no key is pressed to help it (a press of Alt could open a menu in the person's app).
 */
export async function takeKeyboard(d: KeyboardTakerDeps): Promise<"focused" | "refused"> {
  d.focus();
  if (d.platform !== "win32") return "focused";
  await d.sleep(FRONT_SETTLE_MS);
  return (await d.ours()) ? "focused" : "refused";
}

/**
 * Asking Windows to bring the target's window to the front: PowerShell's WScript.Shell AppActivate. On GitHub's Windows
 * machine a healthy app took 0.35 to 0.83 s in all, most of it PowerShell starting (runs 50123148213, 50128441287,
 * 50169958950); an app not answering (busy in a message, or held still) never let the ask finish, in all six tries
 * (runs 50165231241, 50169958950, 50181654553), and keys sent to it then were not handled as typed. PowerShell's start
 * alone can take longer than that on a cold or virtual machine, so it never counts: the script says ASK_READY_LINE as
 * its first act, and only the ask after it is held to ASK_LIMIT_MS. The whole call, start included, is capped at
 * WHOLE_ASK_CAP_MS; a call that ends there, or fails, could not ask, which says nothing about the app.
 *
 * Asking Windows itself whether the window is hung (IsHungAppWindow, or Process.Responding, a SendMessageTimeout with
 * SMTO_ABORTIFHUNG) would need Add-Type's compiling, about a second, or calls Windows' own 5 s definition of hung: the
 * busy app and the held Notepad were slow for less than that, and the keys were still lost.
 */
export const ASK_LIMIT_MS = 2000;
export const WHOLE_ASK_CAP_MS = 8000;
/** The script's first line, said before it makes anything. */
export const ASK_READY_LINE = "asking";

export interface AskResult {
  outcome: "answered" | "not answering" | "could not ask";
  /** From the call to the script's first line (to the cap, when it never came). */
  startMs: number;
  /** From the first line to the end of the ask; null when it never began. */
  askMs: number | null;
}

/** The parts of a child process the asking uses (Node's spawn gives them). */
export interface AskChild {
  stdout: { on(event: "data", fn: (chunk: Buffer | string) => void): unknown } | null;
  /** After the process ended and its output was read to the end. */
  on(event: "close", fn: (code: number | null) => void): unknown;
  on(event: "error", fn: (error: Error) => void): unknown;
  kill(): boolean;
}

export interface AskDeps {
  spawn(file: string, args: string[]): AskChild;
  now(): number;
}

/**
 * Asks Windows to bring the process's window to the front. "not answering" only when the ask itself, after
 * PowerShell had started, ran to ASK_LIMIT_MS: keys sent to that app now would not be handled as typed. The process is
 * ended whenever a limit ends the asking, and no timer is left behind; WScript.Shell runs inside PowerShell's own
 * process, so ending it leaves nothing running.
 */
export function askForWindow(pid: number, d: AskDeps): Promise<AskResult> {
  return new Promise((resolve) => {
    const began = d.now();
    let readyAt: number | null = null;
    let done = false;
    let askTimer: ReturnType<typeof setTimeout> | undefined;
    let child: AskChild;
    const finish = (outcome: AskResult["outcome"]) => {
      if (done) return;
      done = true;
      clearTimeout(whole);
      clearTimeout(askTimer);
      const end = d.now();
      resolve({ outcome, startMs: (readyAt ?? end) - began, askMs: readyAt === null ? null : end - readyAt });
    };
    const end = (outcome: AskResult["outcome"]) => {
      finish(outcome);
      try {
        child?.kill();
      } catch {
        // already gone
      }
    };
    const whole = setTimeout(() => end("could not ask"), WHOLE_ASK_CAP_MS);
    try {
      child = d.spawn("powershell.exe", appActivateCommand(pid));
    } catch {
      finish("could not ask");
      return;
    }
    let heard = "";
    child.stdout?.on("data", (chunk) => {
      if (readyAt !== null || done) return;
      heard += String(chunk);
      if (!heard.includes(ASK_READY_LINE)) return;
      readyAt = d.now();
      askTimer = setTimeout(() => end("not answering"), ASK_LIMIT_MS);
    });
    child.on("error", () => finish("could not ask"));
    child.on("close", (code) => finish(readyAt !== null && code === 0 ? "answered" : "could not ask"));
  });
}

/**
 * The PowerShell line that brings a process's main window to the front on Windows (WScript.Shell's AppActivate). It
 * says ASK_READY_LINE first, before it makes anything, so the time PowerShell took to start is told apart from the ask.
 */
export function appActivateCommand(pid: number): string[] {
  if (!Number.isInteger(pid) || pid <= 0) throw new Error("not a process id");
  return [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `[Console]::Out.WriteLine('${ASK_READY_LINE}'); [Console]::Out.Flush(); (New-Object -ComObject WScript.Shell).AppActivate(${pid}) | Out-Null`,
  ];
}

/** The Mac's keyboard layout id, for shortcutKey: `defaults` gives it, with nothing asked of the person. */
export const MAC_LAYOUT_ID_ARGS = ["read", "com.apple.HIToolbox", "AppleCurrentKeyboardLayoutInputSourceID"] as const;
