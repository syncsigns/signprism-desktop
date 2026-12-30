import { describe, expect, test, vi } from "vitest";
import { learn, SIGN_LIMITS } from "@signtype/core";
import type { MySign } from "@signtype/core";
import { LIMITS } from "../../shared/limits";
import { createMySigns } from "./mySigns";

const texts = (signs: MySign[], meaning: string) => signs.find((s) => s.meaning === meaning)?.readings.map((r) => r.text);

function setup(names: string[], signs: MySign[] = []) {
  const update = vi.fn();
  const keep = vi.fn<(change: { names?: string[]; signs?: MySign[] }) => Promise<boolean>>(async () => true);
  const my = createMySigns({ update, keep });
  my.seen(names, signs);
  return { my, update, keep };
}

describe("the panel page's my signs", () => {
  test("two names learned in one edit, before the page draws again: both readings are kept", () => {
    const t = setup(["Acme Tools", "Grandma Rose"]);
    t.my.onLearn("Acme Tools", "the act me tools");
    t.my.onLearn("Grandma Rose", "water");
    const last = t.update.mock.calls.at(-1)![0].signs as MySign[];
    expect(texts(last, "Acme Tools")).toEqual(["the act me tools"]);
    expect(texts(last, "Grandma Rose")).toEqual(["water"]);
  });

  test("a put-back and a forget build on the reading learned just before them", () => {
    const t = setup(["Grandma Rose"]);
    t.my.onLearn("Grandma Rose", "water");
    t.my.onLearn("Grandma Rose", "the rose bush");
    t.my.onForget("Grandma Rose", "water");
    expect(texts(t.update.mock.calls.at(-1)![0].signs, "Grandma Rose")).toEqual(["the rose bush"]);
    t.my.onPutBack("Grandma Rose", "the rose bush");
    expect(t.update.mock.calls.at(-1)![0].signs[0].readings).toEqual([{ text: "the rose bush", putBack: 1 }]);
  });

  test("N3: onLearn says whether the reading is new; Forget takes back only what that learn added", () => {
    const had = learn([], "Grandma Rose", "water");
    const t = setup(["Grandma Rose"], had);
    // Kept before (by Remember, say): learned again, not new, and Forget leaves it.
    expect(t.my.onLearn("Grandma Rose", "Water")).toBe(false);
    t.my.onForget("Grandma Rose", "Water");
    expect(texts(t.update.mock.calls.at(-1)![0].signs, "Grandma Rose")).toEqual(["Water"]);
    // New: Forget takes it off, and the sign is as it was.
    expect(t.my.onLearn("Grandma Rose", "the rose bush")).toBe(true);
    t.my.onForget("Grandma Rose", "the rose bush");
    expect(texts(t.update.mock.calls.at(-1)![0].signs, "Grandma Rose")).toEqual(["Water"]);
  });

  test("N3: a reading pushed off a full sign by the learn comes back when it is forgotten", () => {
    let full: MySign[] = [];
    for (let i = 0; i < SIGN_LIMITS.readings; i++) full = learn(full, "Grandma Rose", `reading ${"x".repeat(i + 1)}`);
    const t = setup(["Grandma Rose"], full);
    expect(t.my.onLearn("Grandma Rose", "water")).toBe(true);
    expect(texts(t.update.mock.calls.at(-1)![0].signs, "Grandma Rose")).toHaveLength(SIGN_LIMITS.readings);
    t.my.onForget("Grandma Rose", "water");
    expect(t.update.mock.calls.at(-1)![0].signs[0].readings).toEqual(full[0]!.readings);
  });

  test("Remember adds the name and its reading together", async () => {
    const t = setup(["Acme Tools"]);
    expect(await t.my.onRemember("Grandma Rose", "water")).toBe(true);
    const saved = t.keep.mock.calls[0]![0];
    expect(saved.names).toEqual(["Acme Tools", "Grandma Rose"]);
    expect(texts(saved.signs!, "Grandma Rose")).toEqual(["water"]);
  });

  test("M8: with the names list full, nothing is learned, not even in memory", async () => {
    const full = Array.from({ length: LIMITS.names }, (_, i) => `Name ${i}`);
    const t = setup(full);
    expect(await t.my.onRemember("Grandma Rose", "water")).toBe(false);
    expect(t.keep).not.toHaveBeenCalled();
    t.my.onLearn("Name 1", "the act me tools");
    expect(t.update.mock.calls.at(-1)![0].signs.map((s: MySign) => s.meaning)).toEqual(["Name 1"]);
  });

  test("a name already on the list, remembered again with words, learns them; with none, nothing is saved", async () => {
    const t = setup(["Grandma Rose"]);
    expect(await t.my.onRemember("grandma rose")).toBe(true);
    expect(t.keep).not.toHaveBeenCalled();
    expect(await t.my.onRemember("Grandma Rose", "water")).toBe(true);
    expect(texts(t.keep.mock.calls[0]![0].signs!, "Grandma Rose")).toEqual(["water"]);
  });

  test("what the page draws next is what later changes build on", () => {
    const t = setup(["Grandma Rose"]);
    t.my.onLearn("Grandma Rose", "water");
    // The save was refused and the page went back to what is kept.
    t.my.seen(["Grandma Rose"], []);
    t.my.onLearn("Grandma Rose", "the rose bush");
    expect(texts(t.update.mock.calls.at(-1)![0].signs, "Grandma Rose")).toEqual(["the rose bush"]);
  });
});
