import { describe, expect, test } from "vitest";
import { strings } from "@signtype/core";
import { signKeyLine } from "./signKeyLine";

const g = strings.settings.general;
const label = (s: string) => `[${s}]`;

describe("the line under the sign key", () => {
  test("what the change got, or why it was refused", () => {
    expect(signKeyLine({ told: { ok: true, key: "F13" }, held: true, fileKey: "F13", waiting: false, label })).toBe(g.got("[F13]"));
    expect(signKeyLine({ told: { ok: false, why: "taken" }, held: true, fileKey: "RightOption", waiting: false, label })).toBe(g.refused.taken);
    expect(signKeyLine({ told: { ok: false, why: "storage" }, held: true, fileKey: "RightOption", waiting: false, label })).toBe(g.refused.storage);
  });

  test("a key not saved whose old key could not be taken back says no key works, never that the key has not changed", () => {
    const line = signKeyLine({ told: { ok: false, why: "storage" }, held: false, fileKey: "RightOption", waiting: false, label });
    expect(line).toBe(g.storageLost("[RightOption]"));
    expect(line).not.toBe(g.refused.storage);
  });

  test("with nothing told: a key another app holds says so, and nothing while waiting", () => {
    expect(signKeyLine({ told: null, held: false, fileKey: "RightOption", waiting: false, label })).toBe(g.refused.taken);
    expect(signKeyLine({ told: null, held: false, fileKey: "RightOption", waiting: true, label })).toBeNull();
    expect(signKeyLine({ told: null, held: true, fileKey: "RightOption", waiting: false, label })).toBeNull();
  });
});
