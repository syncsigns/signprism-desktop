// Names and unusual words: the list the person keeps, sent with each take as recognition's hint, and the names they
// type in when they correct the English, which the check panel offers to remember.

/** The most characters a hint may have: the server refuses more, and Sign-Speak's hint is short by design. */
export const HINT_MAX = 500;

const SEPARATOR = ", ";
const length = (text: string) => [...text].length;

/**
 * The names as one hint: each trimmed, blanks and repeats (in any case) left out, joined by commas, in order, and
 * stopped before the hint would pass HINT_MAX characters. A name is never cut short.
 */
export function buildHint(names: string[]): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  let size = 0;
  for (const raw of names) {
    const name = raw.trim();
    const key = name.toLocaleLowerCase();
    if (!name || seen.has(key)) continue;
    const added = length(name) + (kept.length ? SEPARATOR.length : 0);
    if (size + added > HINT_MAX) continue;
    seen.add(key);
    kept.push(name);
    size += added;
  }
  return kept.join(SEPARATOR);
}

/** What our server's shaping takes: at most 100 names, each at most 100 characters (hosted /api/shape). */
export const SHAPE_NAMES = { count: 100, length: 100 } as const;

/**
 * The names for shaping: each trimmed, blanks, repeats (in any case) and names too long for the server left out, the
 * first SHAPE_NAMES.count kept. More would have the whole request refused, and the English left as translated.
 */
export function namesForShaping(names: string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    const key = name.toLocaleLowerCase();
    if (!name || length(name) > SHAPE_NAMES.length || seen.has(key)) continue;
    seen.add(key);
    kept.push(name);
    if (kept.length === SHAPE_NAMES.count) break;
  }
  return kept;
}

/** A word as letters, with an inner hyphen or apostrophe; "Jahn's" is "Jahn". */
const WORD = /\p{L}+(?:[-'’]\p{L}+)*/gu;
const words = (text: string) => (text.match(WORD) ?? []).map((w) => w.replace(/['’]s$/u, ""));

/**
 * The capitalized words in `after` that `before` did not have, in any case: names the signer typed in while
 * correcting the English. Each once, in the order typed; single letters are not names.
 */
export function namesFromEdit(before: string, after: string): string[] {
  const had = new Set(words(before).map((w) => w.toLocaleLowerCase()));
  const found: string[] = [];
  for (const word of words(after)) {
    if (length(word) < 2 || !/^\p{Lu}/u.test(word)) continue;
    const key = word.toLocaleLowerCase();
    if (had.has(key)) continue;
    had.add(key);
    found.push(word);
  }
  return found;
}
