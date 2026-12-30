// My signs in shaping. The model writes each place it would put a person's own sign as ⟪meaning|was⟫, and
// code, not the model, decides what to do with it: several words are changed to the meaning, and marked so the person
// can see it and put it back; one word ("water", "HD", "the TV") may mean just what it says, so the change is only
// offered.
import { ARTICLE, notAReading, offeredOnly } from "../names/signs";
import type { Shaped, SignHint, Span, Swap } from "../types";

export const SWAP_OPEN = "⟪";
export const SWAP_CLOSE = "⟫";
export const SWAP_BAR = "|";

const tidy = (text: string) => text.replace(/[⟦⟧]/g, "").replace(/\s+/g, " ").trim();
const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A meaning as the model may write it back: our cleaning takes out ":" and ";", so only letters and digits count. */
const meaningKey = (text: string) => text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** A meaning as it is written into the English: as listed, without our own marks, which the names list allows (N6). */
const meaningText = (meaning: string) => tidy(meaning.replace(/[⟪⟫|]/g, " "));

/**
 * A capital for a sentence's start, only when the first word is all lower case: one with a capital inside it ("iPhone",
 * "eBay") is written as it is.
 */
const upperFirst = (text: string) => (/^\S*\p{Lu}/u.test(text) ? text : text.charAt(0).toLocaleUpperCase() + text.slice(1));
/** Whether a word at `at` in `text` begins a sentence: the text's start, or after ".", "!" or "?". */
const startsSentence = (text: string, at: number) => /(^\s*|[.!?]\s+)$/.test(text.slice(0, at));

/**
 * Whether `was` is more than a sign can have come back as (notAReading: too long, a number, a date, a negation, a
 * hedge, an obligation, or another name from the list). The guard never sees what a change takes out, so this is
 * where those are kept.
 */
function swallows(was: string, meaning: string, names: string[]): boolean {
  return notAReading(was, names.filter((n) => meaningKey(n) !== meaningKey(meaning)));
}

/** Where `was` stands in `raw` as whole words, in any case, clear of the places already taken; null when nowhere. */
function findIn(raw: string, was: string, taken: Span[]): Span | null {
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${was.split(" ").map(escape).join("\\s+")}(?![\\p{L}\\p{N}])`, "giu");
  for (const m of raw.matchAll(pattern)) {
    const span = { start: m.index, end: m.index + m[0].length };
    if (!taken.some((t) => span.start < t.end && t.start < span.end)) return span;
  }
  return null;
}

export interface ReadSwaps {
  /** The answer with each mark read: the meaning where a change was made, `was` where it is only offered. */
  english: string;
  /** The raw English with the changes made in it: what the content guard compares the answer with. */
  rawWithSwaps: string;
  swaps: Swap[];
  offers: Swap[];
}

/**
 * The model's answer with its ⟪meaning|was⟫ marks read. A `was` of more than one word is changed to the meaning (in
 * `swaps`); one word or abbreviation, with or without an article in front, stays, and the change goes in `offers`.
 * Spans are offsets into `english`, which
 * keeps any doubt marks (⟦ ⟧) the answer has. Null, so that the raw English is kept, when the marks do not pair,
 * when a meaning is not one of `signs`, when a `was` is not in `raw` (each mark takes its own place there), or when a
 * `was` takes more than a sign can have come back as (see `swallows`; `names` is the names list). A meaning is
 * written as `signs` lists it, whatever the model wrote, so that Put it back finds the sign.
 */
export function readSwaps(answer: string, raw: string, signs: SignHint[], names: string[] = []): ReadSwaps | null {
  let english = "";
  const swaps: Swap[] = [];
  const offers: Swap[] = [];
  const taken: Span[] = [];
  const changes: { at: Span; meaning: string }[] = [];
  let i = 0;
  for (;;) {
    const open = answer.indexOf(SWAP_OPEN, i);
    const close = answer.indexOf(SWAP_CLOSE, i);
    if (open < 0) {
      if (close >= 0) return null;
      english += answer.slice(i);
      break;
    }
    if (close < open) return null;
    english += answer.slice(i, open);
    const inner = answer.slice(open + 1, close);
    const bar = inner.indexOf(SWAP_BAR);
    if (inner.includes(SWAP_OPEN) || bar < 0) return null;
    const meaning = tidy(inner.slice(0, bar));
    const was = tidy(inner.slice(bar + 1));
    const sign = signs.find((s) => meaningKey(s.meaning) === meaningKey(meaning) && meaningKey(meaning) !== "");
    if (!sign || !was || swallows(was, sign.meaning, names)) return null;
    const at = findIn(raw, was, taken);
    if (!at) return null;
    taken.push(at);
    // "on the ⟪Acme Tools|the PC⟫": the article is in `was` already, so the one before the mark is not written twice.
    // "The ⟪Grandma Rose|the rose⟫ is coming": the article dropped began the sentence, so `was` keeps its capital (N8).
    const article = ARTICLE.exec(was)?.[1];
    let capital = false;
    if (article) {
      const before = new RegExp(`(?<![\\p{L}\\p{N}])(${article})\\s+$`, "iu").exec(english);
      if (before) {
        capital = /^\p{Lu}/u.test(before[1]!);
        english = english.slice(0, before.index);
      }
    }
    // At a sentence's start (doubt marks aside), `was` begins with a capital whatever the model wrote.
    const sofar = english.replace(/[⟦⟧]/g, "");
    const written = capital || startsSentence(sofar, sofar.length) ? upperFirst(was) : was;
    const start = english.length;
    const listed = tidy(sign.meaning);
    if (same(was, meaning)) {
      english += written;
    } else if (offeredOnly(was)) {
      english += written;
      offers.push({ span: { start, end: english.length }, was: written, meaning: listed });
    } else {
      english += meaningText(listed);
      swaps.push({ span: { start, end: english.length }, was: written, meaning: listed });
      changes.push({ at, meaning: meaningText(listed) });
    }
    i = close + 1;
  }
  let rawWithSwaps = raw;
  for (const { at, meaning } of [...changes].sort((a, b) => b.at.start - a.at.start)) {
    rawWithSwaps = rawWithSwaps.slice(0, at.start) + meaning + rawWithSwaps.slice(at.end);
  }
  return { english, rawWithSwaps, swaps, offers };
}

/** A span after `at` was rewritten to `length` characters: moved, stretched or clamped to fit. */
function moved(span: Span, at: Span, length: number): Span {
  const delta = length - (at.end - at.start);
  if (span.end <= at.start) return span;
  if (span.start >= at.end) return { start: span.start + delta, end: span.end + delta };
  return { start: Math.min(span.start, at.start), end: span.end >= at.end ? span.end + delta : at.start + length };
}

const isAt = (a: Span, b: Span) => a.start === b.start && a.end === b.end;
const byStart = (a: Swap, b: Swap) => a.span.start - b.span.start;

function rewrite(shaped: Shaped, at: Span, text: string) {
  const move = (s: Span) => moved(s, at, text.length);
  const moveSwap = (s: Swap): Swap => ({ ...s, span: move(s.span) });
  return { english: shaped.english.slice(0, at.start) + text + shaped.english.slice(at.end), move, moveSwap };
}

/** "Put it back": the swap at `index` undone, its words as they were, and its mark gone. Out of range: unchanged. */
export function undoSwap(shaped: Shaped, index: number): Shaped {
  const swap = shaped.swaps?.[index];
  if (!swap) return shaped;
  const { english, move, moveSwap } = rewrite(shaped, swap.span, swap.was);
  return {
    ...shaped,
    english,
    doubtful: shaped.doubtful.filter((d) => !isAt(d, swap.span)).map(move),
    swaps: shaped.swaps!.filter((_, i) => i !== index).map(moveSwap),
    offers: (shaped.offers ?? []).map(moveSwap),
  };
}

/**
 * The offer at `index` taken: its meaning written in (with a capital at the start of a sentence, N8), and kept as a
 * swap so it can be put back. The person chose it, so it is not marked as unsure. Out of range: unchanged.
 */
export function takeOffer(shaped: Shaped, index: number): Shaped {
  const offer = shaped.offers?.[index];
  if (!offer) return shaped;
  const text = startsSentence(shaped.english, offer.span.start) ? upperFirst(meaningText(offer.meaning)) : meaningText(offer.meaning);
  const { english, move, moveSwap } = rewrite(shaped, offer.span, text);
  const made: Swap = { span: { start: offer.span.start, end: offer.span.start + text.length }, was: offer.was, meaning: offer.meaning, chosen: true };
  return {
    ...shaped,
    english,
    doubtful: shaped.doubtful.map(move),
    swaps: [...(shaped.swaps ?? []).map(moveSwap), made].sort(byStart),
    offers: shaped.offers!.filter((_, i) => i !== index).map(moveSwap),
  };
}

const wordKey = (word: string) => word.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;

/** Every place `text` stands in `english` as whole words, in any case. */
function placesOf(english: string, text: string): Span[] {
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${tidy(text).split(" ").map(escape).join("\\s+")}(?![\\p{L}\\p{N}])`, "giu");
  return [...english.matchAll(pattern)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}

/**
 * The model wrote a meaning in with no marks where the raw English has one of its one-word readings ("Grandma Rose is
 * coming" for "water coming"), and the guard refused it. When what the guard found `added` is only words of listed
 * meanings, and what it found `lost` is only one-word readings of those same meanings, each reading is put back
 * where its meaning stands (capitalized at the start of a sentence), and the change is offered, never made: one offer
 * for each place, each taken on its own. Null when it is anything else, when a reading is one swallows refuses, when
 * one sign lost two different readings, or when the meaning stands in more places than its reading is missing from.
 * The caller runs the guard again on what this gives.
 */
export function offersForUnmarked(shaped: Shaped, added: string[], lost: string[], signs: SignHint[], raw: string, names: string[] = []): Shaped | null {
  if (!added.length || !lost.length) return null;
  const marked = [...(shaped.swaps ?? []), ...(shaped.offers ?? [])].map((s) => s.span);
  const standing = signs
    .map((sign) => ({ sign, places: placesOf(shaped.english, meaningText(sign.meaning)).filter((p) => !marked.some((m) => overlaps(m, p))) }))
    .filter((x) => x.places.length > 0);
  // A meaning the raw English already has would be counted twice: that is left to the raw English.
  if (!standing.length || standing.some((x) => placesOf(raw, meaningText(x.sign.meaning)).length > 0)) return null;
  const meaningWords = new Set(standing.flatMap((x) => meaningText(x.sign.meaning).split(" ").map(wordKey)));
  if (!added.every((a) => meaningWords.has(wordKey(a)))) return null;
  const oneWord = (r: string) => (offeredOnly(r) ? wordKey(tidy(r).replace(ARTICLE, "")) : null);
  const lostFor = new Map<SignHint, string[]>();
  for (const word of lost) {
    const owner = standing.find((x) => x.sign.readings.some((r) => oneWord(r) === wordKey(word)));
    // A reading the guard counts (a number, a negation...) is never put back as an offer: the same check as swallows.
    if (!owner || swallows(word, owner.sign.meaning, names)) return null;
    lostFor.set(owner.sign, [...(lostFor.get(owner.sign) ?? []), word]);
  }
  const changes: { at: Span; text: string; meaning: string }[] = [];
  for (const { sign, places } of standing) {
    const words = lostFor.get(sign) ?? [];
    if (!words.length) return null;
    // Two different readings of one sign: which went where cannot be known ("water called and rows texted"), so the
    // raw English is kept.
    if (new Set(words.map(wordKey)).size > 1) return null;
    // The guard names a lost word once however often it stood (a date, once for each time it is missing), so the
    // places are counted here: the reading's places in the raw English, less those the answer still has. The meaning
    // may stand in fewer places (the tidied text joined two, as the guard allows for any repeated word), never in more:
    // a place with no reading missing for it would be given one the person never signed there.
    const inRaw = placesOf(raw, words[0]!);
    if (places.length > inRaw.length - placesOf(shaped.english, words[0]!).length) return null;
    // Written as the raw English has it inside a sentence, when it stands there; capitalized at a sentence's start.
    const inside = inRaw.find((p) => !startsSentence(raw, p.start));
    const word = inside ? raw.slice(inside.start, inside.end) : words[0]!;
    for (const at of places) {
      changes.push({ at, text: startsSentence(shaped.english, at.start) ? upperFirst(word) : word, meaning: tidy(sign.meaning) });
    }
  }
  let out: Shaped = { ...shaped, offers: [...(shaped.offers ?? [])] };
  const made: Swap[] = [];
  for (const { at, text, meaning } of changes.sort((a, b) => b.at.start - a.at.start)) {
    const { english, move, moveSwap } = rewrite(out, at, text);
    made.forEach((m, i) => (made[i] = moveSwap(m)));
    out = { ...out, english, doubtful: out.doubtful.map(move), swaps: out.swaps?.map(moveSwap), offers: out.offers!.map(moveSwap) };
    made.push({ span: { start: at.start, end: at.start + text.length }, was: text, meaning });
  }
  const offers = [...out.offers!, ...made].sort(byStart);
  const { swaps, ...rest } = out;
  return { ...rest, ...(swaps ? { swaps } : {}), offers };
}
