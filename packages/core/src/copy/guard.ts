/**
 * The copy guard. `scan` walks a tree of UI text and reports every word the copy rules forbid.
 * It has no test code in it, so any package may import it.
 */

export type Rule = "banned" | "vendor" | "company-name" | "sign-speak" | "model-provider" | "voice" | "take" | "unscannable";

export interface Finding {
  /** Dotted path to the string, for example `notice.body` or `list.2.label`; in a readme, `line 12`. */
  path: string;
  rule: Rule;
  /** The offending words, lower-cased (as written, for `company-name`). Empty for `unscannable`. */
  match: string;
  /** The whole string that was scanned. */
  text: string;
}

/**
 * Hearing-centric idiom, and the verbs the UI never uses about a signer, in every form.
 * "spoken" is not here: the feature is "a spoken version". The noun "dictation" is allowed in one place, DICTATION_ZONES.
 */
export const BANNED = [
  "hear how you", "i never heard back", "sounds good", "talk soon", "let's chat",
  "give me a call", "listen", "speak to", "say", "speak", "talk", "dictate", "a voice to",
  "says", "saying", "said",
  "speaks", "speaking", "spoke", "speaker", "speakers",
  "talks", "talking", "talked", "talker", "talkers",
  "listens", "listening", "listened", "listener", "listeners",
  "dictates", "dictating", "dictated", "dictation",
];

/** Vendor names that appear nowhere in the UI. */
export const VENDORS = ["mux", "vercel", "elevenlabs", "neon", "supabase", "slybroadcast"];

/** The model provider: named only in the own-keys settings. */
export const MODEL_PROVIDER = ["anthropic", "claude"];

/**
 * Top-level keys where a name is allowed. `credit` holds a credit line: a page's word on whose service it uses.
 */
export const SIGN_SPEAK_ZONES = ["notice", "ownKeys", "credit"];
export const MODEL_PROVIDER_ZONES = ["ownKeys"];
/**
 * The home page's lines that connect the app to dictation: the gap the app fills. Under this key the
 * noun "dictation" names the kind of app, and "voice" names what dictation has needed. The verb stays refused there
 * too, in every form: people sign, and the app types.
 */
export const DICTATION_ZONES = ["dictation"];
export const VOICE_ZONES = ["spoken", ...DICTATION_ZONES];

const SIGN_SPEAK = /\bsign[- ]?speak\b/gi;
const VOICE = /\bvoices?\b/gi;
// "SyncSigns" with any other casing or a space. Not when it is part of an address (syncsigns.com).
const COMPANY = /\bsync ?signs\b(?!\.[a-z])/gi;

const escapeRe = (term: string) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const word = (term: string) => new RegExp(`\\b${escapeRe(term)}\\b`, "gi");
const anyWord = (terms: string[]) => new RegExp(`\\b(?:${terms.map(escapeRe).join("|")})\\b`, "gi");

interface Hit {
  start: number;
  end: number;
  match: string;
}

function hits(text: string, re: RegExp, lower = true): Hit[] {
  return [...text.matchAll(re)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
    match: lower ? m[0].toLowerCase() : m[0],
  }));
}

/** Drops a hit that sits inside a longer one, so "speak to" is not also reported as "speak". */
function outermost(all: Hit[]): Hit[] {
  return all.filter(
    (a) => !all.some((b) => b !== a && b.start <= a.start && a.end <= b.end && b.end - b.start > a.end - a.start),
  );
}

/** Where a name, the word "voice" or the noun "dictation" may be used. */
interface Allowed {
  signSpeak: boolean;
  modelProvider: boolean;
  voice: boolean;
  dictation: boolean;
  /**
   * The signer's recording is a "video clip", never a "take". The UI's strings refuse "take" as a
   * noun ("noun"); a readme refuses it in any form (false).
   */
  take: false | "noun";
}

/** For the UI's strings: by the top-level key of the string's path. */
function allowedAt(path: string): Allowed {
  const zone = path.split(".")[0] ?? "";
  return {
    signSpeak: SIGN_SPEAK_ZONES.includes(zone),
    modelProvider: MODEL_PROVIDER_ZONES.includes(zone),
    voice: VOICE_ZONES.includes(zone),
    dictation: DICTATION_ZONES.includes(zone),
    take: "noun",
  };
}

const TAKE = /\btakes?\b/gi;

/** Words before "take" that make it a noun: "your take", "each take", "a short take". */
const BEFORE_NOUN = new Set([
  "a", "an", "the", "this", "that", "these", "those", "each", "every", "any", "your", "my", "our", "their", "his", "her",
  "its", "one", "no", "per", "another", "first", "last", "next", "same", "short", "long", "new", "live", "whole",
]);
/** Before "takes", only the words that go with a plural make it a noun: "your takes", but "this takes a minute". */
const BEFORE_PLURAL_NOUN = new Set([
  "the", "these", "those", "your", "my", "our", "their", "his", "her", "its", "no", "any", "some", "all", "many", "few",
  "first", "last", "next", "same", "short", "long", "new", "live", "whole",
]);
/** Words after a "Take" that starts a sentence that make it the verb: "Take it back", "Take the camera". */
const AFTER_VERB = new Set([
  "it", "them", "the", "a", "an", "your", "this", "that", "these", "those", "my", "our", "his", "her", "their", "some",
  "any", "one", "care", "time", "turns", "place", "part", "over", "off", "out", "up", "down", "back", "away",
]);

/**
 * "take" or "takes" as a noun: after a word that makes it one (BEFORE_NOUN, BEFORE_PLURAL_NOUN for "takes", or a
 * number), or starting a sentence when
 * the next word does not make it the verb ("Take too large", but not "Take it back"). Anything else is the verb
 * ("This takes about half a minute", "you cannot take it back"). "took", "taken" and "taking" are always the verb.
 */
function takeNouns(text: string): Hit[] {
  return hits(text, TAKE).filter((h) => {
    const before = /([A-Za-z0-9']+)?([^A-Za-z0-9']*)$/.exec(text.slice(0, h.start))!;
    const previous = before[1]?.toLowerCase();
    const plural = h.match === "takes";
    const makesNoun = (w: string) => (plural ? BEFORE_PLURAL_NOUN.has(w) || (/^\d+$/.test(w) && w !== "1") : BEFORE_NOUN.has(w) || /^\d+$/.test(w));
    if (previous !== undefined && /^\s+$/.test(before[2]!) && makesNoun(previous)) return true;
    const startsSentence = previous === undefined || /[.!?:]/.test(before[2]!);
    if (!startsSentence) return false;
    const next = /^\s+([A-Za-z']+)/.exec(text.slice(h.end))?.[1]?.toLowerCase();
    return next === undefined || !AFTER_VERB.has(next);
  });
}

function scanText(path: string, original: string, allowed: Allowed = allowedAt(path)): Finding[] {
  const found: Finding[] = [];
  const add = (rule: Rule, hs: Hit[]) => {
    for (const h of hs) found.push({ path, rule, match: h.match, text: original });
  };

  // Curly apostrophes must not hide an idiom.
  const text = original.replace(/[‘’]/g, "'");

  const signSpeak = hits(text, SIGN_SPEAK);
  if (!allowed.signSpeak) add("sign-speak", signSpeak);

  // "Sign-Speak" contains "speak". The name has its own rule, so blank it out before the word rules.
  let rest = text;
  for (const h of signSpeak) rest = rest.slice(0, h.start) + " ".repeat(h.end - h.start) + rest.slice(h.end);

  add(
    "banned",
    outermost(BANNED.flatMap((term) => hits(rest, word(term)))).filter((h) => !(allowed.dictation && h.match === "dictation")),
  );
  add("vendor", hits(rest, anyWord(VENDORS)));
  if (!allowed.modelProvider) add("model-provider", hits(rest, anyWord(MODEL_PROVIDER)));
  if (!allowed.voice) add("voice", hits(rest, VOICE));
  if (allowed.take === false) add("take", hits(rest, TAKE));
  else add("take", takeNouns(rest));
  add("company-name", hits(text, COMPANY, false).filter((h) => h.match !== "SyncSigns"));
  return found;
}

/**
 * Walks `tree` (nested objects and arrays) and checks every string.
 * A function value is called three times, with "x", then 1, then 2, for every declared parameter,
 * and each result is checked, so plural branches are covered. A function that branches on anything
 * else is only checked down the paths it takes, so keep text functions to plain template strings
 * and avoid default parameters (they lower the declared count). A finding that repeats across the
 * calls is reported once. A function is `unscannable` only when every call throws or returns a
 * non-string.
 */
export function scan(tree: unknown): Finding[] {
  const out: Finding[] = [];
  const add = (found: Finding[]) => {
    for (const f of found) {
      if (!out.some((o) => o.path === f.path && o.rule === f.rule && o.match === f.match)) out.push(f);
    }
  };
  const visit = (value: unknown, path: string) => {
    if (typeof value === "string") {
      add(scanText(path, value));
    } else if (typeof value === "function") {
      let scanned = false;
      for (const sample of ["x", 1, 2]) {
        try {
          const result: unknown = value(...Array.from({ length: value.length }, () => sample));
          if (typeof result === "string") {
            scanned = true;
            add(scanText(path, result));
          }
        } catch {
          // This sample does not suit the function; the others may.
        }
      }
      if (!scanned) add([{ path, rule: "unscannable", match: "", text: "" }]);
    } else if (Array.isArray(value)) {
      value.forEach((item, i) => visit(item, path ? `${path}.${i}` : String(i)));
    } else if (value !== null && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) visit(item, path ? `${path}.${key}` : key);
    }
  };
  visit(tree, "");
  return out;
}

/**
 * A readme heading (level 1 or 2) whose section, with its subsections, is about a person's own keys: the one part of a
 * readme where the model provider may be named. A heading that only mentions a key ("The sign key") is not it.
 */
const OWN_KEYS_HEADING = /^#{1,2} .*\bown keys\b/i;
const VOICE_HEADING = /^#{1,2} Choose a voice\b/i;
const SECTION_HEADING = /^#{1,2} /;

/**
 * Check every line, including code blocks. The introduction names ASL dictation, the voice picker describes
 * voices, and only the own-keys section names the model provider. Each section includes its subheadings.
 * Sign-Speak can appear anywhere. A recording is always a video clip. Report line numbers starting at 1.
 */
export function scanReadme(markdown: string): Finding[] {
  const out: Finding[] = [];
  let section = "";
  markdown.split(/\r?\n/).forEach((line, i) => {
    if (SECTION_HEADING.test(line)) section = line.trim();
    if (line.trim() === "") return;
    out.push(...scanText(`line ${i + 1}`, line, {
      signSpeak: true,
      modelProvider: OWN_KEYS_HEADING.test(section),
      voice: VOICE_HEADING.test(section),
      dictation: section === "# SignPrism" && /\bASL dictation\b/i.test(line),
      take: false,
    }));
  });
  return out;
}
