// Add a sign by signing it: the person types what their sign means, then signs it in three short
// sentences. After each video clip the panel shows the English that came back as words to tap, with the app's guess
// chosen; each run of words tapped is learned for the sign (learn in signs.ts), exactly as a correction is.
import { tokenize } from "../shape/words";
import type { MySign, Span } from "../types";
import { notAReading, readingWordKey as key, sameReading as same, SIGN_LIMITS } from "./signs";

/** How many video clips one sign is taught with. */
export const TEACH_CLIPS = 3;

/** One word of the English as the chooser shows it: its offsets into the English, the punctuation around it left out. */
export interface Word {
  text: string;
  start: number;
  end: number;
}

const EDGE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
// Words and readings are compared as learn() compares them (signs.ts): case, the punctuation around a word and a final
// 's do not count.

/** The words of `english`, in order, each without the punctuation at its ends; a run of punctuation alone is no word. */
export function wordsOf(english: string): Word[] {
  const out: Word[] = [];
  for (const m of english.matchAll(/\S+/g)) {
    const raw = m[0];
    const lead = raw.length - raw.replace(/^[^\p{L}\p{N}]+/u, "").length;
    const text = raw.replace(EDGE, "");
    if (!text) continue;
    const start = m.index + lead;
    out.push({ text, start, end: start + text.length });
  }
  return out;
}

/** A word with no content of its own (the, to, I, she...): a guess never starts or ends with one. */
const small = (word: string) => {
  const kind = tokenize(word)[0]?.kind;
  return kind === "function" || kind === "person";
};

/** Where the run of keys `run` stands in `keys`, as whole words; -1 when it is not there. */
function indexOfRun(keys: string[], run: string[]): number {
  outer: for (let i = 0; i + run.length <= keys.length; i++) {
    for (let k = 0; k < run.length; k++) if (keys[i + k] !== run[k]) continue outer;
    return i;
  }
  return -1;
}

/**
 * The app's guess at the words that stand for the sign in `english`: the longest run of words this sentence shares
 * with any one of the other sentences the sign was signed in (`others`), since the sign is in each of them. It starts
 * and ends with a word of content (the small words at its ends are left off), is at most SIGN_LIMITS.words words, and
 * is nothing notAReading refuses. Null when there is nothing to compare with, nothing shared, or two different runs
 * tie: the app cannot tell. Only a guess: nothing is learned until the person chooses.
 */
export function guessReading(english: string, others: string[]): Span | null {
  const words = wordsOf(english);
  const theirs = others.map((o) => wordsOf(o).map((w) => key(w.text))).filter((k) => k.length > 0);
  if (!words.length || !theirs.length) return null;
  const keys = words.map((w) => key(w.text));
  let best: { span: Span; length: number; text: string } | null = null;
  let tie = false;
  for (let from = 0; from < words.length; from++) {
    if (small(words[from]!.text)) continue;
    for (let to = from; to < Math.min(words.length, from + SIGN_LIMITS.words); to++) {
      if (small(words[to]!.text)) continue;
      const run = keys.slice(from, to + 1);
      if (!theirs.some((k) => indexOfRun(k, run) >= 0)) continue;
      const span = { start: words[from]!.start, end: words[to]!.end };
      const text = english.slice(span.start, span.end);
      if (notAReading(text, [])) continue;
      const length = to - from + 1;
      if (best && length < best.length) continue;
      if (best && length === best.length) {
        // The same words twice in this sentence are one guess: the first place.
        if (!same(text, best.text)) tie = true;
        continue;
      }
      best = { span, length, text };
      tie = false;
    }
  }
  return best && !tie ? best.span : null;
}

/** Where words already chosen for this sign (`reading`) stand in `english`, as whole words; null when they are not there. */
export function findReading(english: string, reading: string): Span | null {
  const words = wordsOf(english);
  const run = wordsOf(reading).map((w) => key(w.text));
  if (!run.length) return null;
  const at = indexOfRun(words.map((w) => key(w.text)), run);
  return at < 0 ? null : { start: words[at]!.start, end: words[at + run.length - 1]!.end };
}

/** The words of `words` inside `span`, by their place. */
export const wordsIn = (words: Word[], span: Span | null): number[] =>
  span ? words.flatMap((w, i) => (w.start >= span.start && w.end <= span.end ? [i] : [])) : [];

/** Each run of chosen words (by their place in `words`), as `english` has it from its first word to its last. */
export function readingsOf(english: string, words: Word[], chosen: Iterable<number>): string[] {
  const picked = [...new Set(chosen)].filter((i) => i >= 0 && i < words.length).sort((a, b) => a - b);
  const out: string[] = [];
  let first = -1;
  let last = -1;
  const close = () => {
    if (first >= 0) out.push(tidy(english.slice(words[first]!.start, words[last]!.end)));
  };
  for (const i of picked) {
    if (first >= 0 && i === last + 1) {
      last = i;
      continue;
    }
    close();
    first = last = i;
  }
  close();
  return out;
}

/**
 * Whether a reading chosen for `meaning` cannot be kept: what notAReading refuses (too many words or characters, a
 * number, a date, a negation, a hedge, an obligation, another name on the list). The meaning itself is not refused:
 * learn() leaves it out, as the sign came back right.
 */
export function refusedReading(reading: string, meaning: string, names: string[]): boolean {
  return notAReading(reading, names.filter((n) => !same(n, meaning)));
}

/** A new id. A browser with no crypto.randomUUID still gets one. */
function newId(): string {
  try {
    if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch { /* falls through */ }
  return `sign-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * The sign for `meaning`, for teaching: the one already there, or one made with no readings yet, put first (the newest
 * SIGN_LIMITS.signs are kept). Its id is what the video clips are kept under. A sign with no readings is a name only.
 */
export function signToTeach(signs: MySign[], meaning: string): { signs: MySign[]; id: string } {
  const had = signs.find((s) => same(s.meaning, meaning));
  if (had) return { signs, id: had.id };
  const made: MySign = { id: newId(), meaning: tidy(meaning), readings: [] };
  return { signs: [made, ...signs].slice(0, SIGN_LIMITS.signs), id: made.id };
}
