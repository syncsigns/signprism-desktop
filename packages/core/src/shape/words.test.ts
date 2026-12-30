import { expect, test } from "vitest";
import { sameWord, tokenize, wordForms } from "./words";

const same = (raw: string, shaped: string) => sameWord(wordForms(raw), wordForms(shaped));

test("wordForms: inflections and irregular forms meet; a final e, a doubled consonant and a word of its own do not blur", () => {
  for (const [raw, shaped] of [["arrive", "arrived"], ["box", "boxes"], ["go", "went"], ["go", "going"], ["stop", "stopped"], ["try", "tried"], ["tries", "tried"], ["string", "strings"], ["use", "used"], ["child", "children"], ["simple", "simply"], ["quick", "quickly"], ["reply", "replied"], ["up", "ups"], ["hope", "hoping"], ["hate", "hated"], ["call", "called"], ["add", "added"], ["visit", "visiting"], ["leave", "left"], ["die", "died"], ["lie", "lied"], ["tie", "tying"], ["bus", "buses"], ["case", "cases"], ["use", "using"], ["see", "seeing"]]) {
    expect(same(raw!, shaped!), `${raw} ${shaped}`).toBe(true);
  }
  for (const [raw, shaped] of [["car", "care"], ["hate", "hat"], ["won", "wine"], ["tap", "tape"], ["cut", "cute"], ["hoping", "hopping"], ["left", "leave"], ["bring", "bought"], ["thing", "the"], ["willing", "will"], ["used", "use"], ["drunk", "drink"], ["worn", "wear"], ["broke", "break"], ["bring", "breed"]]) {
    expect(same(raw!, shaped!), `${raw} ${shaped}`).toBe(false);
  }
});

test("tokenize: number words in a row are one number; 3:00 is 3; twice is 2 and a time", () => {
  const keys = (text: string) => tokenize(text).filter((t) => t.kind === "number").map((t) => t.key);
  expect(keys("twenty five dollars and one hundred two")).toEqual(["25", "102"]);
  expect(keys("at 3:00, 2:30 and 20,000")).toEqual(["3", "2:30", "20000"]);
  expect(keys("twice")).toEqual(["2"]);
  expect(tokenize("no one came")[0]).toMatchObject({ kind: "negation", text: "no one" });
});

test("may is a hedge unless it is a capitalized month inside a sentence", () => {
  expect(tokenize("it may rain")[1]).toMatchObject({ kind: "hedge" });
  expect(tokenize("May I come")[0]).toMatchObject({ kind: "hedge" });
  expect(tokenize("see you in May")[3]).toMatchObject({ kind: "date" });
});
