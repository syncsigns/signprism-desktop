import { describe, expect, test } from "vitest";
import { notarizationPlan, parseIdentities } from "./notarize";

const DEV_ID = "Developer ID Application: Example Co (ABCDE12345)";
const APPLE_DEV = "Apple Development: Someone (ABCDE12345)";
const OTHER_DEV = "Apple Development: Other Person (ZZZZZ99999)";
const profile = { APPLE_KEYCHAIN_PROFILE: "signtype" };

describe("notarizationPlan", () => {
  test("is on only with a Developer ID identity and a keychain profile", () => {
    expect(notarizationPlan([DEV_ID], profile)).toEqual({ notarize: true });
    expect(notarizationPlan([APPLE_DEV, DEV_ID], profile)).toEqual({ notarize: true });
  });

  test("is off with a keychain profile but only an Apple Development identity", () => {
    const plan = notarizationPlan([APPLE_DEV], profile);
    expect(plan.notarize).toBe(false);
    expect(plan).toMatchObject({ reason: expect.stringMatching(/Developer ID/) });
  });

  test("is off with a Developer ID identity but no keychain profile", () => {
    for (const env of [{}, { APPLE_KEYCHAIN_PROFILE: "" }, { APPLE_KEYCHAIN_PROFILE: "  " }]) {
      const plan = notarizationPlan([DEV_ID], env);
      expect(plan.notarize).toBe(false);
      expect(plan).toMatchObject({ reason: expect.stringMatching(/APPLE_KEYCHAIN_PROFILE/) });
    }
  });

  test("is off with no identities at all, which is what a failing keychain lookup gives", () => {
    expect(notarizationPlan([], {}).notarize).toBe(false);
    expect(notarizationPlan([], profile).notarize).toBe(false);
  });

  test("CSC_NAME is authoritative: a Development name with a Developer ID in the keychain does not notarize", () => {
    const plan = notarizationPlan([OTHER_DEV, DEV_ID], { ...profile, CSC_NAME: "Other Person (ZZZZZ99999)" });
    expect(plan.notarize).toBe(false);
    expect(plan).toMatchObject({ reason: expect.stringMatching(/CSC_NAME/) });
  });

  test("CSC_NAME naming a Developer ID identity notarizes", () => {
    expect(notarizationPlan([APPLE_DEV, DEV_ID], { ...profile, CSC_NAME: "Example Co (ABCDE12345)" })).toEqual({
      notarize: true,
    });
  });

  test("CSC_NAME matching nothing in the keychain does not notarize", () => {
    expect(notarizationPlan([DEV_ID], { ...profile, CSC_NAME: "Nobody (00000)" }).notarize).toBe(false);
  });

  test("a blank CSC_NAME is not set", () => {
    expect(notarizationPlan([DEV_ID], { ...profile, CSC_NAME: "  " })).toEqual({ notarize: true });
  });
});

describe("parseIdentities", () => {
  test("reads the names from `security find-identity` output", () => {
    const output = [
      "  1) 31AB90D1CB6DBE1944572AA72F5DAFA88FE986FA \"Apple Development: A (1)\"",
      "  2) A7125542FA82594B8CD39A74780FCAE7B6E5D163 \"Developer ID Application: B (2)\"",
      "     2 valid identities found",
    ].join("\n");
    expect(parseIdentities(output)).toEqual(["Apple Development: A (1)", "Developer ID Application: B (2)"]);
    expect(parseIdentities("     0 valid identities found\n")).toEqual([]);
  });
});
