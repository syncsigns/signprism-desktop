// My signs: what a person's own signs (name signs, home signs, a company's sign) come back as from the
// recognition, learned from their corrections, and given to shaping so it can write the meaning in. A reading the
// person puts back twice is no longer used. These are the person's private words: kept on their computer (or in their
// browser), sent only to shaping, and never logged.
import { diffWords } from "../shape/diff";
import { resembles } from "../shape/guard";
import { tokenize, type Token } from "../shape/words";
import type { MySign, SignHint, SignReading } from "../types";

export const SIGN_LIMITS = {
  /** The most signs kept; the newest stay. */
  signs: 100,
  /** The most readings for one sign; the newest stay. */
  readings: 8,
  /** The longest reading. Every length here is in UTF-16 code units, as spans and the server count them. */
  reading: 80,
  /** The longest meaning: a name as shaping takes it (SHAPE_NAMES.length). */
  meaning: 100,
  /** The most words a correction may replace for them to be learned as a reading. */
  words: 6,
  /** The most characters of meanings and readings sent with one take. */
  shaping: 4000,
  /** A reading put back this many times is dropped. */
  putBack: 2,
} as const;

/** In UTF-16 code units, as `Span`, the settings checks and the server's route count. */
const length = (text: string) => text.length;
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
/** Two readings (or meanings) as they are compared: case and the spaces between words do not count. */
export const sameReading = (a: string, b: string) => tidy(a).toLocaleLowerCase() === tidy(b).toLocaleLowerCase();
const same = sameReading;
/** A word as it is compared: case, the punctuation around it, and a final 's do not count. */
export const readingWordKey = (word: string) => word.toLocaleLowerCase().replace(/[’‘]/g, "'").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").replace(/'s$/u, "");
const key = readingWordKey;
const words = (text: string) => text.split(/\s+/).filter(Boolean);
/** The words without the punctuation at either end of the run. */
const trimmed = (text: string) => text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/** Whether `text` holds one of `names` as whole words, in any case. */
export function holdsName(text: string, names: string[]): boolean {
  const have = ` ${words(text).map(key).join(" ")} `;
  return names.some((n) => {
    const k = words(n).map(key).filter(Boolean).join(" ");
    return k !== "" && have.includes(` ${k} `);
  });
}

/** What the content guard counts, and so what a reading may never hold: a change would carry it off unseen. */
const GUARDED = new Set<Token["kind"]>(["number", "date", "negation", "hedge", "obligation"]);

/** An article in front does not count: "the TV" is one word, as "TV" is. */
export const ARTICLE = /^(the|a|an)\s+/i;

/**
 * One word or abbreviation, with or without an article in front ("water", "HD", "the TV"): it may mean just what it
 * says, so a change from it is only ever offered, never made.
 */
export function offeredOnly(reading: string): boolean {
  const bare = tidy(reading).replace(ARTICLE, "");
  return bare !== "" && !/\s/.test(bare);
}

const MONTHS_AND_DAYS = new Set([
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
]);

/**
 * A month or a weekday alone ("April", "the Sunday"): a name sign may come back as one. "May" and "March" count only
 * capitalized, as the guard reads them; in lower case they are a hedge and a verb.
 */
function monthOrDayAlone(text: string): boolean {
  if (!offeredOnly(text)) return false;
  const bare = tidy(text).replace(ARTICLE, "");
  const word = key(bare);
  if (!MONTHS_AND_DAYS.has(word)) return false;
  return word !== "may" && word !== "march" ? true : /^\p{Lu}/u.test(trimmed(bare));
}

/**
 * Whether `text` is more than a sign can have come back as: more words or characters than a reading may have, a token
 * the content guard counts (a number, a date, a negation, a hedge, an obligation), or one of `names`. The one check
 * for words learned from an edit, for a change the model marked, and for one put back by the recovery. A month or a
 * weekday alone may be a reading: being one word, it is only ever offered (offeredOnly), so nothing is carried off.
 */
export function notAReading(text: string, names: string[]): boolean {
  const t = tidy(text);
  if (length(t) > SIGN_LIMITS.reading || words(t).length > SIGN_LIMITS.words) return true;
  if (!monthOrDayAlone(t) && tokenize(t).some((x) => GUARDED.has(x.kind))) return true;
  return holdsName(t, names);
}

/** A new id. A browser with no crypto.randomUUID still gets one. */
function newId(): string {
  try {
    if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch { /* falls through */ }
  return `sign-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * The words `name` replaced when the person changed `before` into `after`: the run of words taken out right where the
 * name went in, as `before` has them. Null when the name was only added, when what went in there is more than the
 * name, when they only misspell the name (the names list already deals with that), when they are only small words
 * (a, the, she...), or when notAReading refuses them: more than SIGN_LIMITS.words words, a number, date, negation,
 * hedge or obligation, or a name from `names` (one name typed over another is not a misreading). A name typed in more
 * than once: the first place that gives a reading.
 */
export function readingFromEdit(before: string, after: string, name: string, names: string[] = []): string | null {
  const nameKeys = words(name).map(key).filter(Boolean);
  if (!nameKeys.length) return null;
  const checked = (removed: string): string | null => {
    const reading = trimmed(removed);
    if (!reading || notAReading(reading, names)) return null;
    if (resembles(name, reading)) return null;
    if (!tokenize(reading).some((t) => t.kind !== "function" && t.kind !== "person")) return null;
    return reading;
  };
  // Each word of `after` that is in `before` unchanged, by where it stands there.
  const b = words(before);
  const a = words(after);
  const ak = a.map(key);
  const at = new Map<number, number>();
  let ia = 0;
  let ib = 0;
  for (const part of diffWords(before, after)) {
    const n = words(part.text).length;
    if (part.kind === "same") for (let k = 0; k < n; k++) at.set(ia + k, ib + k);
    if (part.kind !== "removed") ia += n;
    if (part.kind !== "added") ib += n;
  }
  // What the name replaced: the words of `before` between the unchanged words on either side of it, so that a word
  // it shares with the name ("the act me tools" to "Acme Tools") is part of it. Words added beside the name, or none
  // replaced: not a reading.
  for (let s = 0; s + nameKeys.length <= a.length; s++) {
    if (!nameKeys.every((k, i) => ak[s + i] === k)) continue;
    const e = s + nameKeys.length;
    const left = s - 1;
    const right = e;
    if ((left >= 0 && !at.has(left)) || (right < a.length && !at.has(right))) continue;
    const from = left >= 0 ? at.get(left)! + 1 : 0;
    const to = right < a.length ? at.get(right)! : b.length;
    // A name typed twice: the next place is read when this one gives nothing.
    const reading = checked(b.slice(from, to).join(" "));
    if (reading) return reading;
  }
  return null;
}

/**
 * Names of two or more capitalized words that the person typed in place of other words ("water" to "Grandma Rose"):
 * each such run, as typed, in order. A single name is namesFromEdit's.
 */
export function nameRuns(before: string, after: string): string[] {
  const parts = diffWords(before, after);
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) {
    const added = parts[i]!;
    if (added.kind !== "added" || parts[i - 1]!.kind !== "removed") continue;
    const name = trimmed(added.text);
    const all = words(name);
    if (all.length >= 2 && all.every((w) => /^\p{Lu}/u.test(trimmed(w))) && readingFromEdit(before, after, name) !== null) out.push(name);
  }
  return out;
}

/**
 * The signs with `reading` learned for `meaning`: the sign made if it is new, put first, the reading first in it.
 * A reading already there (in any case) is kept once, as written now, with its count of times put back. Blank, too
 * long, or the meaning itself: nothing changes.
 */
export function learn(signs: MySign[], meaning: string, reading: string): MySign[] {
  const m = tidy(meaning);
  const r = tidy(reading);
  if (!m || !r || length(m) > SIGN_LIMITS.meaning || length(r) > SIGN_LIMITS.reading || same(m, r)) return signs;
  const sign = signs.find((s) => same(s.meaning, m));
  const had = sign?.readings.find((x) => same(x.text, r));
  const readings: SignReading[] = [{ text: r, putBack: had?.putBack ?? 0 }, ...(sign?.readings ?? []).filter((x) => x !== had)];
  const updated: MySign = { id: sign?.id ?? newId(), meaning: sign?.meaning ?? m, readings: readings.slice(0, SIGN_LIMITS.readings) };
  return [updated, ...signs.filter((s) => s !== sign)].slice(0, SIGN_LIMITS.signs);
}

/** What one learn added, for forget() to take back: no more, and nothing the person had before. */
export interface Learned {
  meaning: string;
  reading: string;
  /** The sign was made by this learn. */
  madeSign: boolean;
  /** Readings of the sign pushed off by this one (SIGN_LIMITS.readings). */
  pushedReadings: SignReading[];
  /** A sign pushed off the list by this one (SIGN_LIMITS.signs). */
  pushedSign: MySign | null;
}

/** learn(), and what it added: null when nothing is new (the sign had that reading, or nothing was learned). */
export function learnNew(signs: MySign[], meaning: string, reading: string): { signs: MySign[]; learned: Learned | null } {
  const next = learn(signs, meaning, reading);
  if (next === signs) return { signs, learned: null };
  const sign = signs.find((s) => same(s.meaning, meaning));
  if (sign?.readings.some((x) => same(x.text, reading))) return { signs: next, learned: null };
  const now = next.find((s) => same(s.meaning, meaning))!;
  return {
    signs: next,
    learned: {
      meaning: now.meaning,
      reading: now.readings[0]!.text,
      madeSign: !sign,
      pushedReadings: (sign?.readings ?? []).filter((r) => !now.readings.includes(r)),
      pushedSign: signs.find((s) => !next.some((n) => n.id === s.id)) ?? null,
    },
  };
}

/**
 * Takes back what one learn added (`l`, from learnNew): its reading off the sign, the sign itself if that learn made it
 * and it has no reading since, and what it pushed off put back where there is room. Changes made since are kept.
 */
export function forget(signs: MySign[], l: Learned): MySign[] {
  const sign = signs.find((s) => same(s.meaning, l.meaning));
  if (!sign) return signs;
  const left = sign.readings.filter((r) => !same(r.text, l.reading));
  const back = l.pushedReadings.filter((r) => !left.some((x) => same(x.text, r.text)));
  const readings = [...left, ...back].slice(0, SIGN_LIMITS.readings);
  let out = l.madeSign && !readings.length ? signs.filter((s) => s !== sign) : signs.map((s) => (s === sign ? { ...s, readings } : s));
  const p = l.pushedSign;
  if (p && out.length < SIGN_LIMITS.signs && !out.some((s) => s.id === p.id || same(s.meaning, p.meaning))) out = [...out, p];
  return out;
}

/**
 * The person put back a change from `reading` to `meaning`: counted against that sign's reading only, and dropped at
 * SIGN_LIMITS.putBack. A reading the sign does not have (the change was the model's own guess) changes nothing.
 */
export function putBack(signs: MySign[], meaning: string, reading: string): MySign[] {
  const sign = signs.find((s) => same(s.meaning, meaning));
  if (!sign || !sign.readings.some((x) => same(x.text, reading))) return signs;
  const readings = sign.readings
    .map((x) => (same(x.text, reading) ? { ...x, putBack: x.putBack + 1 } : x))
    .filter((x) => x.putBack < SIGN_LIMITS.putBack);
  return signs.map((s) => (s === sign ? { ...s, readings } : s));
}

/** The signs for shaping: in order (newest first), each with the readings still in use, until SIGN_LIMITS.shaping. */
export function signsForShaping(signs: MySign[]): SignHint[] {
  const out: SignHint[] = [];
  let size = 0;
  for (const sign of signs) {
    const readings = sign.readings.filter((r) => r.putBack < SIGN_LIMITS.putBack).map((r) => r.text);
    if (!readings.length) continue;
    const added = length(sign.meaning) + readings.reduce((n, r) => n + length(r), 0);
    if (size + added > SIGN_LIMITS.shaping) break;
    size += added;
    out.push({ meaning: sign.meaning, readings });
  }
  return out;
}

/** Without the sign for that name: removing a name removes what it was learned as. */
export const withoutMeaning = (signs: MySign[], meaning: string): MySign[] => signs.filter((s) => !same(s.meaning, meaning));

/** Without one reading of one sign; the sign stays, as a name. */
export const removeReading = (signs: MySign[], id: string, reading: string): MySign[] =>
  signs.map((s) => (s.id === id ? { ...s, readings: s.readings.filter((r) => r.text !== reading) } : s));

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Signs as kept (a settings file, a browser's storage): each whole and within the limits, its meaning on `names`, the
 * first of each id and meaning; anything else is left out. A file with none, or from before My signs, gives [].
 */
export function keptSigns(value: unknown, names: string[]): MySign[] {
  if (!Array.isArray(value)) return [];
  const out: MySign[] = [];
  for (const v of value) {
    if (!isRecord(v) || typeof v.id !== "string" || !v.id || v.id.length > 64 || typeof v.meaning !== "string" || !Array.isArray(v.readings)) continue;
    const meaning = v.meaning;
    if (!names.some((n) => same(n, meaning)) || out.some((s) => s.id === v.id || same(s.meaning, meaning))) continue;
    const readings: SignReading[] = [];
    for (const r of v.readings) {
      if (!isRecord(r) || typeof r.text !== "string" || !tidy(r.text) || length(r.text) > SIGN_LIMITS.reading) continue;
      const count = typeof r.putBack === "number" && Number.isInteger(r.putBack) && r.putBack >= 0 ? r.putBack : 0;
      if (count >= SIGN_LIMITS.putBack || readings.some((x) => same(x.text, r.text as string))) continue;
      readings.push({ text: r.text, putBack: count });
    }
    out.push({ id: v.id, meaning, readings: readings.slice(0, SIGN_LIMITS.readings) });
    if (out.length === SIGN_LIMITS.signs) break;
  }
  return out;
}
