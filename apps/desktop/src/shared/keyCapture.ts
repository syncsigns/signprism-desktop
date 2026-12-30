// A new sign key, pressed in the settings window: the page's own key events, read once every key is up. The keys
// offered are those the key listener can tell as a tap (taps.ts: the right-hand modifiers and F13 to F19, alone or
// two together), or a combination with Control, Option (Alt) or Command, which Electron registers as a shortcut. A key
// that types, alone or with Shift only, is never offered: it would be taken from every app.
import { TAP_KEYS } from "../main/taps";
import type { TapKey } from "../main/taps";

/** What the page's KeyboardEvent gives. */
export interface PressedKey { code: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }

export type CaptureResult = { ok: true; setting: string } | { ok: false; why: "notOffered" | "cancel" };

/** Each tap key, as the page's event names it. */
const TAP_CODES: Record<string, TapKey> = {
  AltRight: "RightOption",
  ControlRight: "RightControl",
  MetaRight: "RightCommand",
  ShiftRight: "RightShift",
  ...Object.fromEntries(TAP_KEYS.filter((k) => k.startsWith("F")).map((k) => [k, k])),
};

const MODIFIERS: Record<string, "ctrl" | "alt" | "shift" | "meta"> = {
  ControlLeft: "ctrl", ControlRight: "ctrl", AltLeft: "alt", AltRight: "alt", ShiftLeft: "shift", ShiftRight: "shift", MetaLeft: "meta", MetaRight: "meta",
};

const NAMED: Record<string, string> = {
  Space: "Space", Enter: "Enter", Tab: "Tab", Backspace: "Backspace", Delete: "Delete", Insert: "Insert", Home: "Home", End: "End",
  PageUp: "PageUp", PageDown: "PageDown", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right",
  Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", Backquote: "`",
};

/** The key's name in an Electron accelerator; null for a key no shortcut is made with. */
function acceleratorKey(code: string): string | null {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1]!;
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return digit[1]!;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  return NAMED[code] ?? null;
}

export function createKeyCapture(platform: NodeJS.Platform) {
  /** The keys down now. */
  const down = new Set<string>();
  /** Every key pressed since the first of them went down, in order. */
  let pressed: string[] = [];

  const decide = (): CaptureResult => {
    const keys = pressed;
    pressed = [];
    if (keys.length === 1 && keys[0] === "Escape") return { ok: false, why: "cancel" };
    if (keys.length <= 2 && keys.every((k) => k in TAP_CODES)) return { ok: true, setting: keys.map((k) => TAP_CODES[k]!).join("+") };
    const others = keys.filter((k) => !(k in MODIFIERS));
    const mods = new Set(keys.filter((k) => k in MODIFIERS).map((k) => MODIFIERS[k]!));
    const name = others.length === 1 ? acceleratorKey(others[0]!) : null;
    if (!name || !(mods.has("ctrl") || mods.has("alt") || mods.has("meta"))) return { ok: false, why: "notOffered" };
    const parts = [
      ...(mods.has("ctrl") ? ["Control"] : []),
      ...(mods.has("alt") ? ["Alt"] : []),
      ...(mods.has("shift") ? ["Shift"] : []),
      ...(mods.has("meta") ? [platform === "darwin" ? "Command" : "Super"] : []),
      name,
    ];
    return { ok: true, setting: parts.join("+") };
  };

  return {
    /** A key went down; a held key's repeats count once. Never decides. */
    down(e: PressedKey): CaptureResult | null {
      if (down.has(e.code)) return null;
      down.add(e.code);
      if (!pressed.includes(e.code)) pressed.push(e.code);
      return null;
    },
    /** A key went up: once every key is up, what was pressed. */
    up(e: PressedKey): CaptureResult | null {
      if (!down.delete(e.code)) return null;
      return down.size === 0 ? decide() : null;
    },
  };
}
