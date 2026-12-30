// Words as the guard and the doubt rule compare them: tokens, crude stems, and the classes that matter for meaning.

/**
 * "request" is please, let's and let us: the words that make a statement a request. "obligation" is should, must,
 * ought, have to (has to, had to) and got to.
 */
export type Kind = "content" | "function" | "number" | "date" | "negation" | "hedge" | "obligation" | "person" | "request";

export interface Token {
  /** As written. */
  text: string;
  /** What two tokens are compared by: a number's value, a date's name, a word's first form. */
  key: string;
  /** A content word's forms as the raw text's word: what it may have been before an ending came off. */
  forms: string[];
  /** The same as the shaped text's word: its forms, and the base of an irregular form ("left" is also "leave"). */
  bases: string[];
  kind: Kind;
  capitalized: boolean;
  sentenceStart: boolean;
}

/** Words that carry no content of their own: articles, be/do/have, modals, prepositions, conjunctions, pronouns. */
const FUNCTION_WORDS = new Set(
  (
    "a an the " +
    "be am is are was were been being do does did done doing have has had having " +
    "will would can could shall may " +
    "to of in on at for with from by about into onto up down out off over under through around near after before " +
    "until till between against during per via " +
    "and or but so if as than then that because since while though although whether nor " +
    "i me my mine myself you your yours yourself yourselves it its itself " +
    "this these those who whom whose which what when where why how " +
    "there here just also very really too even still yet again " +
    "hi hello hey oh ok okay well um uh pm am " +
    "some any all each every both other another such own same"
  ).split(" "),
);

/** Who does something, other than the signer and the one signed to. */
const PERSONS = new Set(["we", "us", "our", "ours", "ourselves", "they", "them", "their", "theirs", "themselves", "he", "him", "his", "himself", "she", "her", "hers", "herself"]);

const NEGATIONS = new Set([
  "not", "no", "never", "nothing", "nobody", "none", "nowhere", "neither", "nor", "cannot",
  "without", "unless", "hardly", "barely", "seldom", "no one",
  // Contractions as recognition sometimes writes them, with no apostrophe.
  "dont", "doesnt", "didnt", "cant", "couldnt", "wont", "wouldnt", "shouldnt", "isnt", "arent", "wasnt", "werent",
  "havent", "hasnt", "hadnt", "mustnt", "neednt", "aint",
]);

/** Words that say what must be done: each must be kept, and none put in. "have to" and "got to" are read as pairs. */
const OBLIGATIONS = new Set(["should", "must", "ought"]);

/** Words that say how many or how sure: each must be kept, and none put in. */
const HEDGES = new Set(["couple", "few", "several", "maybe", "probably", "might", "perhaps", "may"]);

/** Words that name a day or a time. "march" counts only when capitalized, and "may" only inside a sentence. */
const DATE_WORDS = new Set([
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "january", "february", "april", "june", "july", "august", "september", "october", "november", "december",
  "today", "tonight", "tomorrow", "yesterday", "noon", "midnight", "weekend", "morning", "afternoon", "evening",
]);
const CAPITALIZED_DATE_WORDS = new Set(["march"]);

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11,
  twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  };
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SCALES: Record<string, number> = { dozen: 12, hundred: 100, thousand: 1000, million: 1_000_000, billion: 1_000_000_000 };
const ORDINALS: Record<string, string> = {
  first: "1st", second: "2nd", third: "3rd", fourth: "4th", fifth: "5th", sixth: "6th", seventh: "7th",
  eighth: "8th", ninth: "9th", tenth: "10th",
};
/** Words that stand for a number and a word: "twice" is "2 times". */
const TIMES: Record<string, string> = { once: "1", twice: "2" };
/** Units written as a word or a sign. */
const SIGNS: Record<string, string> = { dollar: "$", dollars: "$", buck: "$", bucks: "$", percent: "%" };

/** Irregular forms, to their base. */
const IRREGULAR: Record<string, string> = Object.fromEntries(
  (
    "went:go gone:go goes:go bought:buy saw:see seen:see said:say says:say told:tell ate:eat eaten:eat came:come " +
    "broke:break broken:break took:take taken:take gave:give given:give got:get gotten:get made:make knew:know " +
    "known:know thought:think felt:feel left:leave met:meet paid:pay sent:send spent:spend found:find brought:bring " +
    "ran:run wrote:write written:write stole:steal stolen:steal sold:sell held:hold kept:keep slept:sleep " +
    "stood:stand understood:understand taught:teach caught:catch fought:fight built:build lost:lose won:win sat:sit " +
    "became:become began:begin begun:begin drank:drink drunk:drink drove:drive driven:drive flew:fly flown:fly " +
    "forgot:forget forgotten:forget heard:hear hid:hide hidden:hide rode:ride ridden:ride rang:ring rung:ring " +
    "rose:rise risen:rise sang:sing sung:sing spoke:speak spoken:speak swam:swim threw:throw thrown:throw " +
    "woke:wake woken:wake wore:wear worn:wear chose:choose chosen:choose fell:fall fallen:fall fed:feed grew:grow " +
    "grown:grow hung:hang led:lead lent:lend meant:mean shook:shake shot:shoot shown:show tore:tear torn:tear " +
    "used:use using:use going:go tying:tie dying:die lying:lie children:child men:man women:woman feet:foot teeth:tooth mice:mouse people:person"
  )
    .split(" ")
    .map((pair) => pair.split(":") as [string, string]),
);

/**
 * Irregular forms that are also words of their own ("turn left", "a saw", "a rose"). As a raw word, one of these
 * matches only itself; as a shaped word it may stand for its base too, since signed English often gives the base.
 */
const OWN_WORDS = new Set([
  "left", "saw", "felt", "found", "rose", "lost", "fell", "led", "won", "ground", "wound", "bore", "lay", "spoke",
  "fed", "lit", "shot", "tore", "meant", "kept", "sat", "rung", "sung", "ran", "hung", "shook",
  "drunk", "used", "worn", "broke",
]);

/** Words that end like -ing or -ed but are words of their own, never a verb's form: "willing" is not "will". */
const NOT_INFLECTED = new Set(["willing", "thing", "nothing", "something", "anything", "everything", "ceiling", "darling", "sibling", "pudding", "wedding", "hundred", "sacred", "naked", "wicked"]);

const VOWELS = /[aeiou]+/g;

/**
 * What a word may have been before an ending came off, the word itself first. A final "e" is kept, so "care" is
 * not "car". When -ed or -ing comes off, the stem may be bare or take an "e" ("hoped", "hope"); a short stem of one
 * vowel and one consonant can only take the "e", since its bare form would have doubled ("hoping" is "hope", never
 * "hop"); a doubled consonant is undone only there ("hopping", "hop").
 */
export function wordForms(word: string): { forms: string[]; bases: string[] } {
  const w = word.toLowerCase().replace(/'/g, "");
  const base = IRREGULAR[w];
  if (base) return { forms: OWN_WORDS.has(w) ? [w] : [w, base], bases: [w, base] };
  if (NOT_INFLECTED.has(w)) return { forms: [w], bases: [w] };
  const out = new Set([w]);
  let s1 = w;
  if (w.length > 4 && w.endsWith("ies")) s1 = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && /(?:ss|x|ch|sh|z)es$/.test(w)) s1 = w.slice(0, -2);
  else if (w.length > 2 && w.endsWith("s") && !/(?:ss|us|is)$/.test(w)) s1 = w.slice(0, -1);
  out.add(s1);
  // "-es" after a single s comes off too: "buses", "bus" (and "cases" keeps "case").
  if (w.length > 4 && /[^s]ses$/.test(w)) out.add(w.slice(0, -2));
  if (IRREGULAR[s1]) out.add(IRREGULAR[s1]!);
  let stem: string | null = null;
  // "-ied" is "-y" ("tried", "try"), or in a four-letter word "-ie" ("died", "die").
  if (s1.length === 4 && s1.endsWith("ied")) out.add(s1.slice(0, -1));
  else if (s1.length > 4 && s1.endsWith("ied")) out.add(`${s1.slice(0, -3)}y`);
  else if (s1.length > 4 && s1.endsWith("ing")) stem = s1.slice(0, -3);
  else if (s1.length > 4 && s1.endsWith("ed")) stem = s1.slice(0, -2);
  // A stem of fewer than 3 letters, or with no vowel, is no stem: "thing" is not "th", "bring" not "br". Short verbs
  // that are real (using, going, tying, dying) are in the irregular table.
  if (stem && stem.length >= 3 && /[aeiouy]/.test(stem)) {
    if (/([^aeiou])\1$/.test(stem)) {
      out.add(stem);
      out.add(stem.slice(0, -1));
    } else if ((stem.match(VOWELS) ?? []).length === 1 && /[^aeiou][aeiou][^aeiouwxy]$/.test(stem)) {
      out.add(`${stem}e`);
    } else {
      out.add(stem);
      out.add(`${stem}e`);
    }
  }
  // An adverb to its adjective: "quickly", "quick"; "simply", "simple".
  if (s1.length > 4 && s1.endsWith("ly")) out.add(/[bp]ly$/.test(s1) ? `${s1.slice(0, -1)}e` : s1.slice(0, -2));
  const forms = [...out];
  return { forms, bases: forms };
}

/** Whether a raw word and a shaped word are the same word: a form of the raw one is a base of the shaped one. */
export const sameWord = (raw: Pick<Token, "forms">, shaped: Pick<Token, "bases">): boolean =>
  raw.forms.some((f) => shaped.bases.includes(f));

/** Whether two words of the same text, or of two drafts, may be the same word, either way round. */
export const alike = (a: Pick<Token, "bases">, b: Pick<Token, "bases">): boolean => a.bases.some((f) => b.bases.includes(f));

/** A word without a contraction's ending: "it's" is "it", "dog's" is "dog", "we'll" is "we". */
function bare(word: string): string {
  return word.replace(/'(?:s|ll|re|ve|d|m)$/, "");
}

const TOKEN = /\d+(?:[.,:/]\d+)*(?:st|nd|rd|th)?|[$%€£]|\p{L}+(?:'\p{L}+)*/gu;

function numberValue(word: string): string {
  const n = word.replace(/,/g, "").replace(/:00$/, "");
  return /^\d+$/.test(n) ? String(Number(n)) : n;
}

/** The tokens of a text, classified. Number words in a row make one number: "twenty five" is 25. */
export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let last = 0;
  let pendingStart = true;
  const push = (t: Omit<Token, "sentenceStart" | "forms" | "bases"> & Partial<Pick<Token, "forms" | "bases">>, start: boolean) =>
    out.push({ forms: [t.key], bases: [t.key], ...t, sentenceStart: start });
  const nextIs = (i: number, word: string) =>
    matches[i + 1]?.[0].toLowerCase() === word && /^\s+$/.test(text.slice(matches[i]!.index + matches[i]![0].length, matches[i + 1]!.index));
  // Keep "9 a.m." and "9 am" equivalent. Normalize before taking offsets into the text.
  text = text.replace(/\b([ap])\.m\.?(?![a-z])/gi, "$1m");
  const matches = [...text.replace(/[’‘]/g, "'").matchAll(TOKEN)];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i]!;
    const between = text.slice(last, m.index);
    const start = pendingStart || /[.!?:;\n]/.test(between);
    pendingStart = false;
    last = m.index + m[0].length;
    const raw = m[0];
    const lower = raw.toLowerCase();
    const capitalized = /^\p{Lu}/u.test(raw);
    const word = bare(lower);

    // "no one" is one negation.
    if (lower === "no" && matches[i + 1]?.[0].toLowerCase() === "one" && /^\s+$/.test(text.slice(last, matches[i + 1]!.index))) {
      last = matches[i + 1]!.index + 3;
      i++;
      push({ text: `${raw} one`, key: "not", kind: "negation", capitalized }, start);
      continue;
    }
    // "let's" and "let us" are one request; "please" is one too.
    if (lower === "let's" || lower === "please") {
      push({ text: raw, key: lower === "please" ? "please" : "let", kind: "request", capitalized }, start);
      continue;
    }
    if (lower === "let" && nextIs(i, "us")) {
      last = matches[i + 1]!.index + 2;
      i++;
      push({ text: `${raw} us`, key: "let", kind: "request", capitalized }, start);
      continue;
    }
    if (/^\d/.test(raw)) {
      push({ text: raw, key: numberValue(lower), kind: "number", capitalized: false }, start);
      continue;
    }
    if (UNITS[word] !== undefined || TENS[word] !== undefined || SCALES[word] !== undefined) {
      // A run of number words, read as one value.
      let total = 0;
      let current = 0;
      let text_ = raw;
      let j = i;
      for (;;) {
        const w = matches[j]![0].toLowerCase();
        if (UNITS[w] !== undefined) current += UNITS[w]!;
        else if (TENS[w] !== undefined) current += TENS[w]!;
        else if (SCALES[w] !== undefined) {
          current = (current || 1) * SCALES[w]!;
          if (SCALES[w]! >= 1000) {
            total += current;
            current = 0;
          }
        }
        const next = matches[j + 1];
        const nw = next?.[0].toLowerCase();
        const joinable = next && /^[\s-]+$/.test(text.slice(matches[j]!.index + matches[j]![0].length, next.index));
        if (!joinable || !nw || (UNITS[nw] === undefined && TENS[nw] === undefined && SCALES[nw] === undefined)) break;
        j++;
        text_ += ` ${next[0]}`;
      }
      i = j;
      last = matches[j]!.index + matches[j]![0].length;
      push({ text: text_, key: String(total + current), kind: "number", capitalized }, start);
      continue;
    }
    if (ORDINALS[word]) {
      push({ text: raw, key: ORDINALS[word]!, kind: "number", capitalized }, start);
      continue;
    }
    if (TIMES[word]) {
      push({ text: raw, key: TIMES[word]!, kind: "number", capitalized }, start);
      push({ text: raw, key: "time", kind: "content", capitalized: false, ...wordForms("times") }, false);
      continue;
    }
    if (SIGNS[word] || /^[$%€£]$/.test(raw)) {
      push({ text: raw, key: SIGNS[word] ?? raw, kind: "content", capitalized: false }, start);
      continue;
    }
    // "have to", "has to" and "had to" are one obligation. "got to" is read as a pair with its own key, since it may
    // mean must, managed to or arrived at: it may be neither added, lost nor turned into "have to".
    if (["have", "has", "had", "got"].includes(word) && nextIs(i, "to")) {
      last = matches[i + 1]!.index + 2;
      i++;
      push({ text: `${raw} to`, key: word === "got" ? "got to" : "have to", kind: "obligation", capitalized }, start);
      continue;
    }
    // "gotta" is only ever must.
    if (word === "gotta") {
      push({ text: raw, key: "have to", kind: "obligation", capitalized }, start);
      continue;
    }
    if (NEGATIONS.has(word) || word.endsWith("n't")) {
      // "no no no" is one "no", said firmly.
      const previous = out.at(-1);
      if (previous?.kind === "negation" && previous.text.toLowerCase() === lower && /^[\s,!.]*$/.test(between)) continue;
      push({ text: raw, key: "not", kind: "negation", capitalized }, start);
      // "shouldn't" is a negation and an obligation.
      const modal = word.replace(/n'?t$/, "");
      if (OBLIGATIONS.has(modal)) push({ text: raw, key: modal, kind: "obligation", capitalized }, false);
      continue;
    }
    if (OBLIGATIONS.has(word)) {
      push({ text: raw, key: word, kind: "obligation", capitalized }, start);
      continue;
    }
    if (word === "may" && capitalized && !start) {
      push({ text: raw, key: "may", kind: "date", capitalized }, start);
      continue;
    }
    if (HEDGES.has(word)) {
      push({ text: raw, key: word, kind: "hedge", capitalized }, start);
      continue;
    }
    if (DATE_WORDS.has(word.replace(/s$/, "")) || (capitalized && CAPITALIZED_DATE_WORDS.has(word))) {
      push({ text: raw, key: word.replace(/s$/, ""), kind: "date", capitalized }, start);
      continue;
    }
    if (PERSONS.has(word)) {
      push({ text: raw, key: word, kind: "person", capitalized }, start);
      continue;
    }
    if (FUNCTION_WORDS.has(word) || /^i'/.test(lower)) {
      push({ text: raw, key: word, kind: "function", capitalized }, start);
      continue;
    }
    const { forms, bases } = wordForms(word);
    push({ text: raw, key: forms[0]!, kind: "content", capitalized, forms, bases }, start);
  }
  return out;
}

/** Tokens that carry meaning: everything but function words. */
export const significant = (t: Token) => t.kind !== "function";

/** Preserve ordering of values, and distinguish the time in "9 am" from the verb in "I am". */
export function timeDetails(tokens: Token[]): string[] {
  const details: string[] = [];
  tokens.forEach((t, i) => {
    const prior = tokens[i - 1];
    const word = t.text.toLowerCase();
    if (word === "before" || word === "after") details.push(word);
    if (prior?.kind === "number" && (word === "am" || word === "pm")) details.push(prior.key + word);
  });
  return details;
}
