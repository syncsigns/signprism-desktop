// A new sign key, from the settings window. It is taken at once: the keys are let go and taken again with it, the key
// listener kept running across (no stop: on a Mac a stop can hang the app, listenerKeeper.ts). A key another app holds
// says so, and the old one is taken back and kept in the file. The two keys can never be the same:
// the key kept for Sign this to me stays in the file and is refused for Sign.
import type { DesktopSettings } from "./settingsStore";
import { LIMITS } from "./settingsStore";
import type { KeysInUse } from "./shortcuts";
import { parseTap } from "./taps";

const MODIFIER = /^(?:Control|Alt|Shift|Command|Super)$/;
const KEY = /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Enter|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right|[-=[\]\\;',./`])$/;

/** A tap key or two (taps.ts), or a shortcut of modifiers and one key, with Control, Alt or Command among them. */
export function isKeySetting(setting: string): boolean {
  if (!setting || setting.length > LIMITS.key) return false;
  if (parseTap(setting)) return true;
  const parts = setting.split("+");
  const key = parts.pop() ?? "";
  if (!KEY.test(key) || parts.length === 0 || !parts.every((p) => MODIFIER.test(p)) || new Set(parts).size !== parts.length) return false;
  return parts.some((p) => p !== "Shift");
}

/** Whether two settings name the same keys, in any order. */
const sameKeys = (a: string, b: string) => {
  const x = a.split("+").sort();
  const y = b.split("+").sort();
  return x.length === y.length && x.every((k, i) => k === y[i]);
};

export type KeyChangeResult = { ok: true } | { ok: false; why: "taken" | "same" | "invalid" | "storage" };

export function changeSignKey(o: {
  setting: string;
  settings: DesktopSettings;
  current: KeysInUse;
  register(s: DesktopSettings): KeysInUse;
  save(change: Partial<DesktopSettings>): void;
}): { result: KeyChangeResult; keys: KeysInUse; kept: boolean } {
  const { setting, settings, current } = o;
  // Whether the listener that ran under the old keys runs on under the keys returned, the same one (never stopped here):
  // what is known of it then still holds (listenerKeeper.ts keysChanged).
  const ran = current.listening();
  const out = (result: KeyChangeResult, keys: KeysInUse) => ({ result, keys, kept: ran && keys.listening() });
  if (!isKeySetting(setting)) return out({ ok: false, why: "invalid" }, current);
  if (sameKeys(setting, settings.signToMeKey)) return out({ ok: false, why: "same" }, current);
  current.release({ keepListening: true });
  const next = o.register({ ...settings, signKey: setting });
  if (!next.sign) {
    next.release({ keepListening: true });
    return out({ ok: false, why: "taken" }, o.register(settings));
  }
  try {
    o.save({ signKey: setting });
  } catch {
    // Not kept, so not used: the new key is let go and the old one taken again. If even that fails, the keys are what
    // registering gives, and settings shows what is really held.
    next.release({ keepListening: true });
    return out({ ok: false, why: "storage" }, o.register(settings));
  }
  return out({ ok: true }, next);
}
