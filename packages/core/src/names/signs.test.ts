import { describe, expect, test } from "vitest";
import type { MySign } from "../types";
import { forget, keptSigns, learn, learnNew, nameRuns, notAReading, offeredOnly, putBack, readingFromEdit, removeReading, SIGN_LIMITS, signsForShaping, withoutMeaning } from "./signs";

const texts = (signs: MySign[], meaning: string) => signs.find((s) => s.meaning === meaning)?.readings.map((r) => r.text);

describe("readingFromEdit", () => {
  test("readingFromEdit: 'welcome to the act me tools' to 'welcome to Acme Tools' gives the words replaced", () => {
    expect(readingFromEdit("welcome to the act me tools", "welcome to Acme Tools", "Acme Tools")).toBe("the act me tools");
    expect(readingFromEdit("water is coming to dinner on sunday.", "Grandma Rose is coming to dinner on Sunday.", "Grandma Rose")).toBe("water");
    // Punctuation at either end of the words replaced is not part of them.
    expect(readingFromEdit("I start at the XT, on monday", "I start at Acme Tools, on Monday", "Acme Tools")).toBe("the XT");
  });

  test("readingFromEdit is null for a respelling, for 7 replaced words, and when the name was only added", () => {
    expect(readingFromEdit("my friend katherine lopes is here", "my friend Catherine Lopez is here", "Catherine Lopez")).toBeNull();
    expect(readingFromEdit("i met one two three four five six seven today", "I met Acme Tools today", "Acme Tools")).toBeNull();
    // Six words are not too many, but these are numbers (round 2, N2); six of no such kind: "round 2" below.
    expect(readingFromEdit("i met one two three four five six today", "I met Acme Tools today", "Acme Tools")).toBeNull();
    expect(readingFromEdit("thank you for the help", "thank you Grandma Rose for the help", "Grandma Rose")).toBeNull();
  });

  test("readingFromEdit is null when nothing was replaced by the name, or only small words were", () => {
    expect(readingFromEdit("see you at the store", "see you at the store", "Acme Tools")).toBeNull();
    // The name is only part of what was written there: the words replaced may stand for more than the name.
    expect(readingFromEdit("i saw water", "I saw my Grandma Rose", "Grandma Rose")).toBeNull();
    expect(readingFromEdit("i went with her", "I went with Grandma Rose", "Grandma Rose")).toBeNull();
  });
});

describe("nameRuns", () => {
  test("a name of several capitalized words typed in place of other words is one name", () => {
    expect(nameRuns("water is coming to dinner", "Grandma Rose is coming to dinner")).toEqual(["Grandma Rose"]);
    expect(nameRuns("welcome to the axe me hall.", "Welcome to Acme Tools.")).toEqual(["Acme Tools"]);
    // One word, words only added, or words not all capitalized: not here (namesFromEdit has single names).
    expect(nameRuns("i met jon", "I met Jahn")).toEqual([]);
    expect(nameRuns("thank you", "thank you Grandma Rose")).toEqual([]);
    expect(nameRuns("i saw water", "I saw my Grandma Rose")).toEqual([]);
  });
});

describe("learn", () => {
  test("learn adds a reading once, in any case, and keeps the newest 8", () => {
    let signs = learn([], "Acme Tools", "the XT");
    signs = learn(signs, "acme tools", "The xt");
    expect(signs).toHaveLength(1);
    expect(texts(signs, "Acme Tools")).toEqual(["The xt"]);
    for (let i = 1; i <= 9; i++) signs = learn(signs, "Acme Tools", `reading ${i}`);
    expect(texts(signs, "Acme Tools")).toEqual(["reading 9", "reading 8", "reading 7", "reading 6", "reading 5", "reading 4", "reading 3", "reading 2"]);
  });

  test("learn puts the newest sign first, keeps at most 100, and never learns a blank, a long reading or the name itself", () => {
    let signs: MySign[] = [];
    for (let i = 0; i < 101; i++) signs = learn(signs, `Name ${i}`, `word ${i}`);
    expect(signs).toHaveLength(SIGN_LIMITS.signs);
    expect(signs[0]!.meaning).toBe("Name 100");
    expect(signs.at(-1)!.meaning).toBe("Name 1");
    const before = learn([], "Grandma Rose", "water");
    expect(learn(before, "Grandma Rose", "  ")).toBe(before);
    expect(learn(before, "Grandma Rose", "x".repeat(81))).toBe(before);
    expect(learn(before, "Grandma Rose", "grandma rose")).toBe(before);
    expect(new Set(signs.map((s) => s.id)).size).toBe(signs.length);
  });
});

describe("putBack and shaping", () => {
  test("a reading put back twice is no longer sent", () => {
    let signs = learn(learn([], "Grandma Rose", "water"), "Grandma Rose", "rose bush");
    signs = putBack(signs, "Grandma Rose", "Water");
    expect(signsForShaping(signs)).toEqual([{ meaning: "Grandma Rose", readings: ["rose bush", "water"] }]);
    signs = putBack(signs, "Grandma Rose", "water");
    expect(signsForShaping(signs)).toEqual([{ meaning: "Grandma Rose", readings: ["rose bush"] }]);
    expect(texts(signs, "Grandma Rose")).toEqual(["rose bush"]);
    // A sign with nothing left to send is not sent at all, and stays as a name.
    signs = putBack(putBack(signs, "Grandma Rose", "rose bush"), "Grandma Rose", "rose bush");
    expect(signsForShaping(signs)).toEqual([]);
    expect(signs).toHaveLength(1);
  });

  test("putting back counts against that sign only", () => {
    let signs = learn(learn([], "Grandma Rose", "water"), "Acme Tools", "water");
    signs = putBack(putBack(signs, "Acme Tools", "water"), "Acme Tools", "water");
    expect(signsForShaping(signs)).toEqual([{ meaning: "Grandma Rose", readings: ["water"] }]);
  });

  test("signsForShaping gives the newest first, and stops before 4,000 characters", () => {
    let signs: MySign[] = [];
    for (let i = 0; i < 100; i++) for (let j = 0; j < 8; j++) signs = learn(signs, `Name ${String(i).padStart(3, "0")}`, `${"r".repeat(60)} ${j}`);
    const hints = signsForShaping(signs);
    const size = hints.reduce((n, h) => n + h.meaning.length + h.readings.reduce((m, r) => m + r.length, 0), 0);
    expect(size).toBeLessThanOrEqual(SIGN_LIMITS.shaping);
    expect(hints.length).toBeGreaterThan(5);
    expect(hints[0]!.meaning).toBe("Name 099");
  });
});

describe("keeping and removing", () => {
  test("keptSigns keeps only whole signs whose meaning is a name, within the limits", () => {
    const stored = [
      { id: "a", meaning: "Grandma Rose", readings: [{ text: "water", putBack: 1 }, { text: "x".repeat(81), putBack: 0 }, { text: 3 }] },
      { id: "b", meaning: "Not a name", readings: [{ text: "word", putBack: 0 }] },
      { id: "c", meaning: "Acme Tools", readings: "the XT" },
      "nonsense",
    ];
    expect(keptSigns(stored, ["Grandma Rose", "Acme Tools"])).toEqual([{ id: "a", meaning: "Grandma Rose", readings: [{ text: "water", putBack: 1 }] }]);
    expect(keptSigns(undefined, ["Grandma Rose"])).toEqual([]);
  });

  test("withoutMeaning and removeReading", () => {
    const signs = learn(learn(learn([], "Grandma Rose", "water"), "Grandma Rose", "rose bush"), "Acme Tools", "the XT");
    expect(withoutMeaning(signs, "Grandma Rose").map((s) => s.meaning)).toEqual(["Acme Tools"]);
    const rose = signs.find((s) => s.meaning === "Grandma Rose")!;
    expect(texts(removeReading(signs, rose.id, "water"), "Grandma Rose")).toEqual(["rose bush"]);
  });
});

describe("fix round 1", () => {
  test("M2: lengths are UTF-16 code units, as spans and the server count them", () => {
    const fits = "😀".repeat(40);
    const over = "😀".repeat(41);
    expect(texts(learn([], "Grandma Rose", fits), "Grandma Rose")).toEqual([fits]);
    expect(learn([], "Grandma Rose", over)).toEqual([]);
    expect(learn([], "😀".repeat(51), "water")).toEqual([]);
    expect(keptSigns([{ id: "a", meaning: "Grandma Rose", readings: [{ text: over, putBack: 0 }] }], ["Grandma Rose"])[0]!.readings).toEqual([]);
    // 60 signs of 82 or 83 code units each (42 or 43 code points): all 60 would fit 4,000 by code points; 48 do in
    // code units (10 x 82 + 38 x 83 = 3,974).
    const signs: MySign[] = Array.from({ length: 60 }, (_, i) => ({ id: `s${i}`, meaning: `N${i}`, readings: [{ text: "😀".repeat(40), putBack: 0 }] }));
    const sent = signsForShaping(signs);
    expect(sent).toHaveLength(48);
    expect(sent.reduce((n, s) => n + s.meaning.length + s.readings.join("").length, 0)).toBeLessThanOrEqual(SIGN_LIMITS.shaping);
  });

  test("M5: a reading that is, or holds, a listed name is never learned", () => {
    const names = ["Acme Tools", "Dana Smith"];
    expect(readingFromEdit("I met Acme Tools today", "I met Dana Smith today", "Dana Smith", names)).toBeNull();
    expect(readingFromEdit("I met the acme tools crew today", "I met Dana Smith today", "Dana Smith", names)).toBeNull();
    expect(readingFromEdit("I met the act me crew today", "I met Dana Smith today", "Dana Smith", names)).toBe("the act me crew");
  });

  test("a reading that shares a word with its name is learned even when another name changed in the same edit", () => {
    const before = "I start my new job at the act me tools on Monday. Water is coming to dinner on Sunday.";
    const after = "I start my new job at Acme Tools on Monday. Grandma Rose is coming to dinner on Sunday.";
    expect(readingFromEdit(before, after, "Acme Tools")).toBe("the act me tools");
    expect(readingFromEdit(before, after, "Grandma Rose")).toBe("Water");
    // Words added beside the name are not taken as what it replaced.
    expect(readingFromEdit("call the act me tools today", "call Acme Tools and friends today", "Acme Tools")).toBeNull();
  });
});

describe("round 2", () => {
  test("N2: words that are or hold a number, a date, a negation, a hedge or an obligation are not learned", () => {
    const cases: [string, string][] = [
      ["never is coming", "Grandma Rose is coming"],
      ["five is coming", "Grandma Rose is coming"],
      ["so yesterday the act me tools called", "Acme Tools called"],
      ["the shop maybe called", "Acme Tools called"],
      ["you must shop called", "Acme Tools called"],
    ];
    for (const [before, after] of cases) {
      const name = after.startsWith("Acme") ? "Acme Tools" : "Grandma Rose";
      expect(readingFromEdit(before, after, name), before).toBeNull();
    }
    // Seven words of no such kind: too many; six: learned.
    expect(readingFromEdit("i met red blue green gold pink gray tan today", "I met Acme Tools today", "Acme Tools")).toBeNull();
    expect(readingFromEdit("i met red blue green gold pink gray today", "I met Acme Tools today", "Acme Tools")).toBe("red blue green gold pink gray");
  });

  test("N5: a name typed twice: the second place is read when the first gives nothing", () => {
    expect(readingFromEdit("Acme Tools and the act me tools", "Acme Tools and Acme Tools", "Acme Tools")).toBe("the act me tools");
  });

  test("N3: learnNew says what one learn added, and forget takes back exactly that", () => {
    const base = learn([], "Grandma Rose", "water");
    // A reading the sign has already: nothing new, nothing to forget.
    expect(learnNew(base, "Grandma Rose", "Water").learned).toBeNull();
    // A new reading on a sign the person had: forgetting it leaves the sign as it was.
    const added = learnNew(base, "Grandma Rose", "rows");
    expect(added.learned).not.toBeNull();
    expect(forget(added.signs, added.learned!)).toEqual(base);
    // A sign made by the learn: forgetting it takes the sign away.
    const made = learnNew(base, "Acme Tools", "the act me tools");
    expect(forget(made.signs, made.learned!)).toEqual(base);
    // A reading pushed off a full sign comes back.
    let full: MySign[] = [];
    for (let i = 0; i < SIGN_LIMITS.readings; i++) full = learn(full, "Grandma Rose", `water ${"x".repeat(i + 1)}`);
    const pushed = learnNew(full, "Grandma Rose", "rows");
    expect(pushed.signs[0]!.readings).toHaveLength(SIGN_LIMITS.readings);
    expect(forget(pushed.signs, pushed.learned!)[0]!.readings).toEqual(full[0]!.readings);
    // A sign pushed off a full list comes back.
    let many: MySign[] = [];
    for (let i = 0; i < SIGN_LIMITS.signs; i++) many = learn(many, `Name ${i}`, `reading ${i}`);
    const crowded = learnNew(many, "Acme Tools", "the act me tools");
    expect(crowded.signs).toHaveLength(SIGN_LIMITS.signs);
    expect(forget(crowded.signs, crowded.learned!).map((s) => s.meaning).sort()).toEqual(many.map((s) => s.meaning).sort());
    // A change made since (another reading learned for the same sign) is kept.
    const later = learn(added.signs, "Grandma Rose", "wander");
    expect(forget(later, added.learned!)[0]!.readings.map((r) => r.text)).toEqual(["wander", "water"]);
  });
});

describe("left-overs of part 1 (2026-12-19)", () => {
  test("R3: a month or a weekday alone, an article in front or not, is learned; it is a reading only ever offered", () => {
    for (const [before, after] of [
      ["April is coming to dinner", "Grandma Rose is coming to dinner"],
      ["i saw May today", "i saw Grandma Rose today"],
      ["the Sunday called", "Grandma Rose called"],
      ["tell friday hi", "tell Grandma Rose hi"],
    ] as const) {
      const reading = readingFromEdit(before, after, "Grandma Rose");
      expect(reading, before).not.toBeNull();
      expect(offeredOnly(reading!), before).toBe(true);
    }
    expect(notAReading("April", [])).toBe(false);
    expect(notAReading("the Sunday", [])).toBe(false);
  });

  test("R3: numbers, ordinals, negations and obligations stay refused in any reading, and a date word among several words too", () => {
    for (const reading of ["the first church", "never", "7", "next Sunday", "seventh", "must", "April and Sunday", "may", "today"]) {
      expect(notAReading(reading, []), reading).toBe(true);
    }
    expect(readingFromEdit("the first church called", "Acme Tools called", "Acme Tools")).toBeNull();
    expect(readingFromEdit("never is coming", "Grandma Rose is coming", "Grandma Rose")).toBeNull();
    expect(readingFromEdit("i met 7 today", "i met Grandma Rose today", "Grandma Rose")).toBeNull();
    expect(readingFromEdit("i met next Sunday today", "i met Acme Tools today", "Acme Tools")).toBeNull();
  });

  test("offeredOnly: one word or abbreviation, an article in front or not", () => {
    expect(["water", "Water", "the TV", "a CD", "HD"].every(offeredOnly)).toBe(true);
    expect(["the act me tools", "act me", "the XT shop"].some(offeredOnly)).toBe(false);
  });
});
