// The content guard: whether shaped English says only what the raw English said. Shaping is a light tidy, so the
// guard is strict both ways: a false alarm only means the raw English is typed, while a changed meaning goes out
// under the signer's name.
//
// It fails when, reading words as words.ts does (endings off, irregular verbs to their base, a final "e" kept):
// - a content word of the raw is missing from the shaped text, or the shaped text has one the raw lacks;
// - a number, a date, a negation, a hedge (maybe, a couple, a few...) or an obligation (should, must, have to,
//   ought, got to) is added, lost or changed, counting repeats;
// - a negation now comes before a different word;
// - another person (he, she, we, they...) is put in;
// - "please" or "let's" is put in where the raw has neither (a raw "us" or "let" may become "let's"), or "please"
//   is lost;
// - a question mark is lost, or added to a sentence that does not read as a question. In text that starts with a
//   capital, as the recognition's does, a "?" before a word in lower case is a stray mark and may go;
// - two names change order.
// Function words (articles, be/do/have, modals, prepositions, conjunctions, I and you) are free.
//
// What no rule here can see, so a pass is not proof:
// - who did what to whom when the words stay the same ("dog bit John" to "John bit the dog", "I love you" to "You
//   love me");
// - tense ("finished" to "will finish"), including through an irregular verb from its base ("i see" to "I saw");
// - will and would ("he will come" to "He'd come");
// - a clause dropped when its words are repeated elsewhere ("dog bit cat, cat bit dog" to "The dog bit the cat");
// - a word from the raw re-cased into a name from the list ("mark" to "Mark");
// - a modal at the start of a sentence read as a name, in most shapes but "Will is";
// - a word and a shorter word it may be a form of: tired/tire, bored/bore, glasses/glass, news/new.
// The model's instructions forbid those changes, and the raw English is always an acceptable answer.

import { alike, sameWord, timeDetails, tokenize, type Token, wordForms } from "./words";

export interface GuardResult {
  ok: boolean;
  /** Words, numbers, dates, names, people, negations, hedges and "?" in the shaped English that the raw lacks. */
  added: string[];
  /** The same kinds of thing in the raw English that the shaped one lacks, as written in the raw. */
  lost: string[];
  /** A negation that now comes before another word, or names out of their order, as written in the shaped text. */
  moved: string[];
}

/** Words a name in the list may never be matched to, however close: a name never replaces one of these. */
const NEVER_A_NAME = new Set([
  "a", "an", "the", "and", "or", "but", "nor", "so", "yet", "if", "as", "at", "by", "for", "from", "in", "into",
  "of", "off", "on", "onto", "out", "over", "to", "up", "with", "about", "after", "before", "under",
  "i", "me", "my", "you", "your", "he", "him", "his", "she", "her", "it", "its", "we", "us", "our", "they", "them",
  "their", "this", "that", "these", "those", "who", "what", "which", "when", "where", "why", "how",
  "be", "am", "is", "are", "was", "were", "been", "do", "does", "did", "done", "have", "has", "had",
  "can", "could", "will", "would", "shall", "should", "may", "might", "must", "not", "no", "yes",
  "all", "any", "some", "more", "most", "much", "many", "very", "too", "also", "just", "here", "there", "then",
  "than", "now", "well",
]);

const QUESTION_WORDS = new Set(["what", "when", "where", "why", "how", "who", "whom", "whose", "which"]);
const AUXILIARIES = new Set([
  "do", "does", "did", "can", "could", "will", "would", "should", "shall", "may", "might", "must",
  "is", "are", "was", "were", "am", "have", "has", "had",
]);
const MONTHS_IN_LOWER_CASE = new Set(["may", "march"]);
const MODALS = new Set(["will", "can", "may", "might", "must", "shall", "would", "could", "should"]);
/** A modal directly before one of these is not a modal but a name: "Will is coming." */
const AFTER_A_NAME = new Set(["is", "was", "has", "had", "does", "did", "said", "says", "will", "can", "and"]);

const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}]/gu, "");
/** The first letter, with letters that sound alike at the start of a name taken as one. */
const firstSound = (s: string) => ({ c: "k", q: "k", z: "s" } as Record<string, string>)[s[0] ?? ""] ?? s[0];

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length]!;
}

/**
 * Whether a word in the raw English is close enough to a name in the list that the name may be its spelling: the
 * same first sound, and at most one letter different for a name of four letters or fewer, two for a longer one.
 * A function word never is.
 */
export function resembles(name: string, word: string): boolean {
  const n = letters(name);
  const w = letters(word);
  if (!n || !w || NEVER_A_NAME.has(w)) return false;
  if (n === w) return true;
  return firstSound(n) === firstSound(w) && distance(n, w) <= (n.length <= 4 ? 1 : 2);
}

/** Each item of `from` not matched by one in `against`, by key, counting repeats. */
function unmatched(from: Token[], against: Token[]): Token[] {
  const left = new Map<string, number>();
  for (const t of against) left.set(t.key, (left.get(t.key) ?? 0) + 1);
  return from.filter((t) => {
    const n = left.get(t.key) ?? 0;
    if (n > 0) left.set(t.key, n - 1);
    return n === 0;
  });
}

const counted = (kind: Token["kind"]) => (t: Token) => t.kind === kind;
/** What a negation is about: the next word that is not a function word. */
const meaningful = (t: Token) => !["function", "person", "request", "obligation"].includes(t.kind);

/**
 * A content word that stands for a word of another class, in three cases only: "let" and "Let's", "march" and the
 * month, and the plural of a function word ("sign-ups", "sign up"). Never a person, and no other function word.
 */
function acrossClasses(word: Token, other: Token): boolean {
  if (word.kind !== "content") return false;
  const w = word.text.toLowerCase();
  if (other.kind === "request") return other.key === "let" && w === "let";
  if (other.kind === "date") return MONTHS_IN_LOWER_CASE.has(w) && other.key === w;
  if (other.kind === "function") return w === `${other.key}s`;
  return false;
}

/** Sentences as runs of tokens with the mark that ends them. */
function sentences(text: string): { words: string[]; question: boolean }[] {
  return text
    .split(/(?<=[.!?\n])/)
    .map((part) => ({
      words: (part.toLowerCase().replace(/[’‘]/g, "'").match(/\p{L}+(?:'\p{L}+)*/gu) ?? []).map((w) => w.replace(/'.*$/, "")),
      question: part.includes("?"),
    }))
    .filter((s) => s.words.length > 0);
}

/** How many "?" the shaped text may add: one for each raw sentence that reads as a question but has none. */
function questionsAllowed(raw: string): number {
  return sentences(raw).filter((s) => {
    if (s.question) return false;
    const first = s.words[0]!;
    const last = s.words[s.words.length - 1]!;
    // Signed English often puts the question word last: "you want eat what".
    return QUESTION_WORDS.has(first) || AUXILIARIES.has(first) || QUESTION_WORDS.has(last);
  }).length;
}

/**
 * Whether `shaped` keeps to what `raw` said. `names` are the signer's names list: a name from it may stand where the
 * raw has a word that resembles it, and nowhere else.
 */
export function contentGuard(raw: string, shaped: string, names: string[]): GuardResult {
  const rawTokens = tokenize(raw);
  const shapedTokens = tokenize(shaped);
  const nameWords = new Set(names.flatMap((name) => name.split(/\s+/).map(letters)).filter(Boolean));
  const added: string[] = [];
  const lost: string[] = [];
  const moved: string[] = [];

  // A modal that cannot be one is a name: "Will is coming tonight."
  shapedTokens.forEach((t, i) => {
    if (t.capitalized && MODALS.has(t.key) && AFTER_A_NAME.has(shapedTokens[i + 1]?.key ?? "")) {
      shapedTokens[i] = { ...t, kind: "content", key: t.key, ...wordForms(t.key) };
    }
  });

  // A name from the list stands for the raw word it resembles: that word is not lost, and the name is not new. A raw
  // word that is already a listed name stands only for itself: "john" is never the listed "Joan".
  const isListName = (t: Token) => nameWords.has(letters(t.text));
  const resembled = (name: Token) =>
    rawTokens.findIndex((r) => r.kind === "content" && resembles(name.text, r.text) && (!isListName(r) || letters(r.text) === letters(name.text)));
  const inRaw = (t: Token) => rawTokens.some((r) => (r.kind === "content" && sameWord(r, t)) || acrossClasses(t, r));
  const covered = new Set<number>();
  for (const t of shapedTokens.filter(isListName)) {
    if (inRaw(t)) continue;
    const i = resembled(t);
    if (i < 0) added.push(t.text);
    else covered.add(i);
  }

  // Content words: none lost, none new.
  const content = (t: Token) => t.kind === "content";
  const seenLost = new Set<string>();
  rawTokens.forEach((t, i) => {
    if (!content(t) || covered.has(i) || seenLost.has(t.key) || shapedTokens.some((s) => (content(s) && sameWord(t, s)) || acrossClasses(t, s))) return;
    seenLost.add(t.key);
    lost.push(t.text);
  });
  const seenAdded = new Set<string>();
  for (const t of shapedTokens) {
    if (!content(t) || isListName(t) || seenAdded.has(t.key) || inRaw(t)) continue;
    seenAdded.add(t.key);
    added.push(t.text);
  }

  // Numbers, dates, negations, hedges and obligations, counting repeats both ways. People may go ("my mother she
  // works"), but none may come in that the raw lacks.
  for (const kind of ["number", "date", "negation", "hedge", "obligation"] as const) {
    // "may" and "march" are dates only when capitalized; a raw one in lower case may be the shaped "May"...
    const r = rawTokens.filter((t) => counted(kind)(t) || (kind === "date" && MONTHS_IN_LOWER_CASE.has(t.text.toLowerCase())));
    // ...and a lower-case raw "may", a hedge, may be the shaped month.
    const s = shapedTokens.filter((t) => counted(kind)(t) || (kind === "hedge" && t.kind === "date" && t.key === "may"));
    added.push(...unmatched(s, r).map((t) => t.text));
    lost.push(...unmatched(r, s).map((t) => t.text));
  }
  // Matching counts alone accepts swapped amounts. With multiple values, preserve their
  // order relative to the surrounding content as well as to one another.
  const sameSequence = (a: string[], b: string[]) => a.length === b.length && a.every((word, i) => word === b[i]);
  const times = timeDetails(rawTokens);
  const rewrittenTimes = timeDetails(shapedTokens);
  if (!sameSequence(times, rewrittenTimes)) moved.push(...(times.length ? times : rewrittenTimes));
  const values = rawTokens.filter((t) => t.kind === "number" || t.kind === "date");
  if (values.length > 1) {
    const ordered = (tokens: Token[]) => tokens.filter((t) => t.kind === "number" || t.kind === "date" || content(t));
    const before = ordered(rawTokens);
    const after = ordered(shapedTokens);
    if (before.length !== after.length || before.some((t, i) => !alike(t, after[i]!))) moved.push(...values.map((t) => t.text));
  }
  const rawPeople = new Set(rawTokens.filter(counted("person")).map((t) => t.key));
  added.push(...shapedTokens.filter((t) => t.kind === "person" && !rawPeople.has(t.key)).map((t) => t.text));

  // Each negation must still come before the same word: "not want coffee" is not "want coffee, not tea".
  const after = (tokens: Token[]) =>
    tokens.flatMap((t, i) => (t.kind === "negation" ? [tokens.slice(i + 1).find(meaningful) ?? null] : []));
  const rawAfter = after(rawTokens);
  const shapedAfter = after(shapedTokens);
  if (rawAfter.length === shapedAfter.length) {
    const negations = shapedTokens.filter(counted("negation"));
    rawAfter.forEach((r, i) => {
      const s = shapedAfter[i];
      const same = r && s ? r.key === s.key || alike(r, s) : r === s;
      if (!same) moved.push(negations[i]!.text);
    });
  }

  // A statement stays a statement: "please" or "let's" may come in only where the raw has one of them, and a
  // "please" may not go. "let's" may stand for a raw "us" or "let" ("us go movie" is "Let's go to a movie"), but not
  // for "we": "we move meeting friday" is news, not a suggestion.
  const rawRequests = rawTokens.filter(counted("request"));
  const shapedRequests = shapedTokens.filter(counted("request"));
  const rawHasUs = rawTokens.some((t) => (t.kind === "person" && t.key === "us") || (t.kind === "content" && t.key === "let"));
  if (rawRequests.length === 0) {
    added.push(...shapedRequests.filter((t) => t.key !== "let" || !rawHasUs).map((t) => t.text));
  }
  if (rawRequests.some((t) => t.key === "please") && !shapedRequests.some((t) => t.key === "please")) lost.push("please");

  // Questions: none lost, and one added only where the raw reads as a question. In text that starts with a capital, as
  // the recognition's does, a "?" before a word in lower case is a stray mark and may go. In text all in lower case,
  // every "?" counts.
  const rawQuestions = (raw.match(/\?/g) ?? []).length;
  const strayQuestions = /^\P{L}*\p{Lu}/u.test(raw) ? (raw.match(/\?(?=\s*\p{Ll})/gu) ?? []).length : 0;
  const shapedQuestions = (shaped.match(/\?/g) ?? []).length;
  if (shapedQuestions < rawQuestions - strayQuestions) lost.push("?");
  if (shapedQuestions > rawQuestions + questionsAllowed(raw)) added.push("?");

  // Names keep their order. A name is a word capitalized inside a sentence in either text, a name from the list, or a
  // capitalized word that starts a shaped sentence but did not start one in the raw.
  const nameKeys = new Set<string>();
  for (const t of [...rawTokens, ...shapedTokens]) {
    if (t.kind === "content" && t.capitalized && !t.sentenceStart) nameKeys.add(t.key);
  }
  const rawIndex = (t: Token) => {
    const i = rawTokens.findIndex((r) => r.kind === "content" && sameWord(r, t));
    return i >= 0 ? i : isListName(t) ? resembled(t) : -1;
  };
  const inOrder = shapedTokens
    .filter((t) => t.kind === "content" && t.capitalized)
    .map((t) => ({ t, i: rawIndex(t) }))
    .filter(({ t, i }) => i >= 0 && (nameKeys.has(t.key) || isListName(t) || (t.sentenceStart && !rawTokens[i]!.sentenceStart)));
  const distinct = new Set(inOrder.map(({ i }) => i));
  if (distinct.size >= 2) {
    let last = -1;
    const used = new Set<number>();
    for (const { t, i } of inOrder) {
      if (used.has(i)) continue;
      used.add(i);
      if (i < last) moved.push(t.text);
      last = Math.max(last, i);
    }
  }

  return { ok: added.length === 0 && lost.length === 0 && moved.length === 0, added, lost, moved };
}
