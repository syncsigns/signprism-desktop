// The app's settings, in one JSON file in the app's own data folder. Whatever is on disk is read through
// parseSettings, so a file from an older or newer build, or one edited by hand, loads with every gap filled by the
// default. Credentials are stored separately in secrets.json using system encryption.
import { renameSync, readFileSync, writeFileSync } from "node:fs";
import { brand, isVoiceId, keptRecent, keptSigns, languageOf, paletteColorOf, SHIPPED_CONTEXTS } from "@signtype/core";
import type { AfterSigning, Context, ContextIcon, ContextSettings, Language, MySign, Preset, Videophone, VoiceId } from "@signtype/core";

export { keepAppIn } from "../shared/keepAppIn";

export interface DesktopSettings {
  /** A tap key or two ("RightOption", "RightOption+RightShift"), or a shortcut Electron registers ("Alt+Shift+S"). */
  signKey: string;
  signToMeKey: string;
  history: boolean;
  feedbackOptIn: boolean;
  names: string[];
  /** My signs: what the person's own signs came back as, each for a name on `names`. A file without it has none. */
  signs: MySign[];
  contexts: Context[];
  /** The settings for an app that no context lists ("General"). */
  fallback: ContextSettings;
  /** The languages chosen lately, newest first: the pickers list them first. */
  recentLanguages: Language[];
  /** The voice last chosen for a video message's spoken version, or null for none yet. A file without it has none. */
  voiceId: VoiceId | null;
  /**
   * The person's videophone number for a voicemail, as typed, and whether it is added: kept on this computer
   * only, from the review panel or settings window. A file without it has it off and empty.
   */
  videophone: Videophone;
  firstRunDone: boolean;
  mode: "invitation" | "ownKeys";
  hostedUrl: string;
  noticeSeen: boolean;
}

/** Explicit choices at setup cover all app groups. Later edits in Settings stay per group. */
export function firstRunChoice(current: DesktopSettings, after: AfterSigning) {
  const choose = (s: ContextSettings): ContextSettings => ({ ...s, after: s.language === "en" ? after : "check" });
  return { fallback: choose(current.fallback), contexts: current.contexts.map((c) => ({ ...c, settings: choose(c.settings) })) };
}

export { FALLBACK_KEYS } from "../shared/limits";

/** The defaults for a system. Right Option on Mac and Right Control on Windows, as Splashdown uses. */
export function defaultSettings(platform: NodeJS.Platform): DesktopSettings {
  const sign = platform === "darwin" ? "RightOption" : "RightControl";
  return {
    signKey: sign,
    signToMeKey: `${sign}+RightShift`,
    history: false,
    feedbackOptIn: false,
    names: [],
    signs: [],
    contexts: structuredClone(SHIPPED_CONTEXTS),
    fallback: { style: "message", after: "type", language: "en" },
    recentLanguages: [],
    voiceId: null,
    videophone: { on: false, number: "" },
    firstRunDone: false,
    mode: "invitation",
    hostedUrl: `https://${brand.address}`,
    noticeSeen: false,
  };
}

export const DEFAULT_SETTINGS: DesktopSettings = defaultSettings(process.platform);

const PRESETS: readonly Preset[] = ["message", "email", "prompt", "exact"];
const AFTER: readonly AfterSigning[] = ["type", "checkWhenUnsure", "check"];
const ICONS: readonly ContextIcon[] = ["sparkle", "chat", "mail", "cursor", "star", "code", "doc", "globe"];

export { LIMITS } from "../shared/limits";
import { LIMITS } from "../shared/limits";

type Check<T> = (value: unknown) => value is T;
const isBool: Check<boolean> = (v): v is boolean => typeof v === "boolean";
const isText: Check<string> = (v): v is string => typeof v === "string" && v.trim() !== "";
const isTextUpTo = (max: number) => (v: unknown): v is string => isText(v) && v.length <= max;
const isTexts: Check<string[]> = (v): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** A style and After signing are needed; a language missing or not in the list never is: it reads as English. */
const isContextSettings: Check<ContextSettings> = (v): v is ContextSettings =>
  isRecord(v) && PRESETS.includes(v.style as Preset) && AFTER.includes(v.after as AfterSigning);
/** The settings as kept: these three and nothing else, the language read as English when it is not in the list. */
const keptSettings = (v: ContextSettings): ContextSettings => ({ style: v.style, after: v.after, language: languageOf(v.language) });
const isContext: Check<Context> = (v): v is Context =>
  isRecord(v) &&
  isTextUpTo(LIMITS.id)(v.id) &&
  isTextUpTo(LIMITS.label)(v.label) &&
  isTexts(v.apps) &&
  isContextSettings(v.settings) &&
  typeof v.color === "string" &&
  /^#[0-9A-Fa-f]{6}$/.test(v.color) &&
  ICONS.includes(v.icon as ContextIcon);
const isHttps: Check<string> = (v): v is string => {
  if (typeof v !== "string") return false;
  try {
    return new URL(v).protocol === "https:";
  } catch {
    return false;
  }
};

const CHECKS: { [K in keyof DesktopSettings]: Check<DesktopSettings[K]> } = {
  signKey: isTextUpTo(LIMITS.key),
  signToMeKey: isTextUpTo(LIMITS.key),
  history: isBool,
  feedbackOptIn: isBool,
  names: isTexts,
  signs: (v): v is MySign[] => Array.isArray(v),
  contexts: (v): v is Context[] => Array.isArray(v),
  fallback: isContextSettings,
  recentLanguages: (v): v is Language[] => Array.isArray(v),
  voiceId: (v): v is VoiceId | null => v === null || isVoiceId(v),
  videophone: (v): v is Videophone => isRecord(v) && isBool(v.on) && typeof v.number === "string" && v.number.length <= LIMITS.videophone,
  firstRunDone: isBool,
  mode: (v): v is DesktopSettings["mode"] => v === "invitation" || v === "ownKeys",
  hostedUrl: isHttps,
  noticeSeen: isBool,
};

const keptNames = (names: string[]) => names.filter((n) => n.length <= LIMITS.name).slice(0, LIMITS.names);

/**
 * The color of a context the app comes with, as the app gives it now: nothing in settings changes a color, so the one
 * in a file is only what the app gave it when the file was written (AI tools was pink until 2026-12-26, and with
 * everything else now pink the two would look the same).
 */
const shippedColorOf = (id: string) => SHIPPED_CONTEXTS.find((c) => c.id === id)?.color;

/**
 * The whole contexts, the first of each id, each app name within its limit, the list cut at its limit. Each color is
 * a palette color: one of the seven from before the prism (2026-12-18) becomes the prism color that took its place,
 * and a context the app comes with has the color the app gives it now.
 */
function keptContexts(values: unknown[]): Context[] {
  const ids = new Set<string>();
  const out: Context[] = [];
  for (const v of values) {
    if (!isContext(v) || ids.has(v.id)) continue;
    ids.add(v.id);
    out.push({ ...v, settings: keptSettings(v.settings), apps: v.apps.filter((a) => a.length <= LIMITS.app).slice(0, LIMITS.apps), color: shippedColorOf(v.id) ?? paletteColorOf(v.color) });
    if (out.length === LIMITS.contexts) break;
  }
  return out;
}

/**
 * The app's address until 2026-12-18. A file written before then still holds it, and nothing in the app changes it;
 * our server gives each message link at the address of now, and the app takes a link from any other address than its
 * own for a stranger's (videoLinks.ts). So the old address in a file is read as the address of now.
 */
const ADDRESS_BEFORE = "https://signtype.app";
const hostedUrlOf = (kept: string, now: string) => (kept.replace(/\/$/, "") === ADDRESS_BEFORE ? now : kept);

/** Each known setting that is valid in `raw`, over `base`; unknown keys are dropped, and a context not whole is left out. */
function merge(base: DesktopSettings, raw: unknown): DesktopSettings {
  const out = structuredClone(base);
  if (!isRecord(raw)) return out;
  for (const key of Object.keys(CHECKS) as (keyof DesktopSettings)[]) {
    const value = raw[key];
    if (value === undefined || !CHECKS[key](value)) continue;
    const kept =
      key === "contexts" ? keptContexts(value as unknown[])
      : key === "names" ? keptNames(value as string[])
      : key === "fallback" ? keptSettings(value as ContextSettings)
      : key === "recentLanguages" ? keptRecent(value)
      : key === "videophone" ? { on: (value as Videophone).on, number: (value as Videophone).number }
      : key === "hostedUrl" ? hostedUrlOf(value as string, base.hostedUrl)
      : value;
    (out as unknown as Record<string, unknown>)[key] = structuredClone(kept);
  }
  // Each sign whole and for a name on the list: a name removed takes what its sign was learned as with it.
  out.signs = keptSigns(out.signs, out.names);
  return out;
}

/** The settings in a file's text, defaults filled in for anything missing or not valid. */
export function parseSettings(text: string | null, platform: NodeJS.Platform): DesktopSettings {
  let raw: unknown;
  try {
    raw = text ? JSON.parse(text) : null;
  } catch {
    raw = null;
  }
  return merge(defaultSettings(platform), raw);
}

export interface SettingsStore {
  load(): DesktopSettings;
  /** Applies the valid parts of `change` and writes the whole, then gives it. */
  save(change: Partial<DesktopSettings>): DesktopSettings;
}

/**
 * `canWrite`: false once the person deleted their data and something was left (forgetData.ts): a save then throws,
 * so the old settings the page still holds are never written back, and the page says the change was not kept.
 */
export function createSettingsStore(file: string, platform: NodeJS.Platform, o: { canWrite?: () => boolean } = {}): SettingsStore {
  const read = () => {
    try {
      return readFileSync(file, "utf8");
    } catch {
      return null;
    }
  };
  const store: SettingsStore = {
    load: () => parseSettings(read(), platform),
    save(change) {
      if (o.canWrite && !o.canWrite()) throw new Error("saving is stopped until the app starts again");
      const next = merge(store.load(), change);
      // Written beside it and moved into place, so a crash mid-write never leaves half a file.
      const temp = `${file}.${process.pid}.tmp`;
      writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
      renameSync(temp, file);
      return next;
    },
  };
  return store;
}
