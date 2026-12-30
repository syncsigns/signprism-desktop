// When a take is unsure. Measured on 2026-12-16, Sign-Speak's confidence does not find the errors: a wrong
// company name came back at 0.97, and a live final that dropped half the message at 0.83.
// So a take is also unsure when its final disagrees with the live drafts before it.

import { alike, timeDetails, tokenize, type Token } from "./words";

/** Confidence alone misses most errors: see "When a take is unsure" in the plan. */
export const DOUBT_CONFIDENCE = 0.6;

/** At least this many content words, in both of the last two drafts and missing from the final, make it unsure. */
const MISSING_WORDS = 2;

/**
 * Content words by the guard's reading (words.ts): with numbers, dates, negations, hedges and obligations, and without
 * articles, pronouns, be/do/have, prepositions or conjunctions. One token for each word, as written first.
 */
function contentWords(text: string): Token[] {
  const words: Token[] = [];
  for (const t of tokenize(text)) {
    if (["function", "person", "request"].includes(t.kind) || words.some((w) => w.key === t.key)) continue;
    words.push(t);
  }
  return words;
}

/** Content words both of the last two drafts had that the final lacks. None when there are fewer than two drafts. */
export function missingFromFinal(final: string, drafts: string[]): string[] {
  if (drafts.length < 2) return [];
  const [older, newer] = drafts.slice(-2).map(contentWords) as [Token[], Token[]];
  const kept = contentWords(final);
  const has = (words: Token[], t: Token) => words.some((w) => alike(w, t));
  return newer.filter((t) => has(older, t) && !has(kept, t)).map((t) => t.text);
}

/** A single stable negation, date, number or time qualifier can change the whole message. */
function criticalDetails(text: string): string[] {
  const words = tokenize(text);
  const details = words.filter((t) => ["negation", "date", "number"].includes(t.kind)).map((t) => t.kind + ":" + t.key);
  return [...details, ...timeDetails(words)];
}

function criticalChange(final: string, drafts: string[]): boolean {
  if (drafts.length < 2) return false;
  const older = criticalDetails(drafts.at(-2)!);
  const newer = criticalDetails(drafts.at(-1)!);
  const kept = criticalDetails(final);
  // Keep repeats, including the second of two negations. Unstable details alone do not count.
  for (const value of newer) {
    const prior = older.indexOf(value);
    if (prior < 0) continue;
    older.splice(prior, 1);
    const current = kept.indexOf(value);
    if (current < 0) return true;
    kept.splice(current, 1);
  }
  return false;
}

/**
 * Whether the app should say it is unsure of a take: confidence under DOUBT_CONFIDENCE, a changed critical detail, or a final that dropped at
 * least two content words both of the last two drafts had. `drafts` are the last live texts, oldest first; [] for a
 * recording. A null confidence alone is not unsure.
 */
export function isUnsure(t: { confidence: number | null; final: string; drafts: string[] }): boolean {
  if (t.confidence !== null && t.confidence < DOUBT_CONFIDENCE) return true;
  return criticalChange(t.final, t.drafts) || missingFromFinal(t.final, t.drafts).length >= MISSING_WORDS;
}
