import { describe, expect, test, vi } from "vitest";
import { adHocSigner, checkMacApp, loadOsxSign, macBuildLine, notarizationFor, packedMacApps, signingPlan } from "./mac-signing";

const DEV_ID = "Developer ID Application: Example Co (ABCDE12345)";
const APPLE_DEV = "Apple Development: Someone (ABCDE12345)";

describe("signingPlan", () => {
  test("signs ad hoc when the keychain has no signing identity", () => {
    expect(signingPlan([], {})).toEqual({ kind: "adhoc", reason: "no signing identity found" });
  });

  test("signs ad hoc when CSC_IDENTITY_AUTO_DISCOVERY is false, whatever the keychain holds", () => {
    for (const identities of [[], [APPLE_DEV], [DEV_ID]]) {
      expect(signingPlan(identities, { CSC_IDENTITY_AUTO_DISCOVERY: "false" })).toEqual({
        kind: "adhoc",
        reason: "CSC_IDENTITY_AUTO_DISCOVERY is false",
      });
    }
    // electron-builder reads a certificate from CSC_LINK, but finds no identity in it without discovery or CSC_NAME.
    expect(signingPlan([], { CSC_IDENTITY_AUTO_DISCOVERY: "false", CSC_LINK: "/made/up.p12" }).kind).toBe("adhoc");
  });

  test("leaves signing to electron-builder when it has an identity to use, as before", () => {
    expect(signingPlan([APPLE_DEV], {})).toEqual({ kind: "identity" });
    expect(signingPlan([DEV_ID], {})).toEqual({ kind: "identity" });
    expect(signingPlan([], { CSC_LINK: "/made/up.p12" })).toEqual({ kind: "identity" });
    // CSC_NAME is looked for even with discovery off (electron-builder's findIdentity).
    expect(signingPlan([], { CSC_NAME: "Example Co" })).toEqual({ kind: "identity" });
    expect(signingPlan([DEV_ID], { CSC_NAME: "Example Co", CSC_IDENTITY_AUTO_DISCOVERY: "false" })).toEqual({ kind: "identity" });
  });

  test("a keychain lookup that failed is not taken for an empty keychain: signing is left to electron-builder", () => {
    expect(signingPlan(null, {})).toEqual({ kind: "identity" });
    expect(signingPlan(null, { CSC_LINK: "/made/up.p12" })).toEqual({ kind: "identity" });
    // Discovery off and no CSC_NAME needs no lookup: electron-builder then finds no identity whatever the keychain holds.
    expect(signingPlan(null, { CSC_IDENTITY_AUTO_DISCOVERY: "false" }).kind).toBe("adhoc");
  });

  test("a blank CSC_NAME or CSC_LINK is not set", () => {
    expect(signingPlan([], { CSC_NAME: "  ", CSC_LINK: "" }).kind).toBe("adhoc");
  });
});

describe("macBuildLine", () => {
  test("says the build is notarized when it is", () => {
    expect(macBuildLine({ kind: "identity" }, { notarize: true }, [DEV_ID], {})).toBe("dist: this Mac build will be notarized.");
  });

  test("says in plain words that an ad hoc build gets a plain signature with no certificate", () => {
    const line = macBuildLine({ kind: "adhoc", reason: "no signing identity found" }, { notarize: false, reason: "ignored" }, [], {});
    expect(line).toMatch(/^dist: NOT NOTARIZED \(no signing identity found\)\. /);
    expect(line).toMatch(/plain signature made on this Mac with no certificate \(ad hoc\)/);
    expect(line).toMatch(/not for handing out/);
  });

  test("says which kind of certificate an identity build is signed with", () => {
    const reason = { notarize: false, reason: "APPLE_KEYCHAIN_PROFILE is not set" } as const;
    expect(macBuildLine({ kind: "identity" }, reason, [DEV_ID], {})).toMatch(/^dist: NOT NOTARIZED \(APPLE_KEYCHAIN_PROFILE is not set\)\. .*a Developer ID certificate/);
    expect(macBuildLine({ kind: "identity" }, reason, [APPLE_DEV], {})).toMatch(/a certificate from this Mac's keychain that is not Developer ID/);
    expect(macBuildLine({ kind: "identity" }, reason, [APPLE_DEV, DEV_ID], { CSC_NAME: "Someone" })).toMatch(/not Developer ID/);
    expect(macBuildLine({ kind: "identity" }, reason, [], { CSC_LINK: "/made/up.p12" })).toMatch(/the certificate in CSC_LINK/);
    expect(macBuildLine({ kind: "identity" }, reason, [DEV_ID], { CSC_NAME: "Nobody" })).toMatch(/CSC_NAME names no identity/);
  });
});

describe("notarizationFor", () => {
  test("a failed keychain lookup does not notarize, and says so", () => {
    expect(notarizationFor(null, { APPLE_KEYCHAIN_PROFILE: "signtype" })).toEqual({ notarize: false, reason: "the keychain lookup failed" });
  });

  test("otherwise it is notarize.ts' plan", () => {
    expect(notarizationFor([DEV_ID], { APPLE_KEYCHAIN_PROFILE: "signtype" })).toEqual({ notarize: true });
    expect(notarizationFor([APPLE_DEV], {}).notarize).toBe(false);
  });
});

describe("macBuildLine after a failed keychain lookup", () => {
  test("says the signature is electron-builder's pick, since the keychain could not be read here", () => {
    const line = macBuildLine({ kind: "identity" }, notarizationFor(null, {}), null, {});
    expect(line).toMatch(/^dist: NOT NOTARIZED \(the keychain lookup failed\)\. /);
    expect(line).toMatch(/whatever identity electron-builder finds in the keychain/);
  });
});

describe("adHocSigner", () => {
  test("signs with no identity even when electron-builder matched one in the keychain", async () => {
    const signAsync = vi.fn(async () => {});
    const sign = adHocSigner(() => ({ signAsync }));
    await sign({ app: "/made/up/SignPrism.app", identity: "31AB90D1CB6DBE1944572AA72F5DAFA88FE986FA", platform: "darwin" } as never, undefined as never);
    expect(signAsync).toHaveBeenCalledWith(expect.objectContaining({ app: "/made/up/SignPrism.app", identity: "-", identityValidation: false }));
  });

  test("the signer electron-builder itself uses is found through electron-builder", () => {
    expect(typeof loadOsxSign().signAsync).toBe("function");
  });
});

/**
 * A stand-in for codesign: `--verify` fails with `verifyError`, and a display call (`-dv`, `-dvv`, …) prints `details`
 * on stderr as the real one does at that level: `Authority=` lines only from `-dvv` on (at `-dv` an app signed with an
 * identity shows neither them nor `Signature=adhoc`), `Signature=adhoc` at any level.
 */
function fakeCodesign(details: string, verifyError?: string) {
  const calls: string[][] = [];
  const run = async (args: string[]) => {
    calls.push(args);
    if (args[0] === "--verify" && verifyError) throw Object.assign(new Error("Command failed"), { stderr: verifyError });
    const display = /^-d(v*)$/.exec(args[0] ?? "");
    if (!display) return { stdout: "", stderr: "" };
    const level = display[1]!.length;
    const shown = details.split("\n").filter((line) => !line.startsWith("Authority=") || level >= 2);
    return { stdout: "", stderr: shown.join("\n") };
  };
  return { run, calls };
}

const APP = "release/mac-arm64/SignPrism.app";
const ADHOC_DETAILS = "Executable=/x\nIdentifier=com.syncsigns.signprism\nCodeDirectory v=20400 size=1 flags=0x2(adhoc)\nSignature=adhoc\nTeamIdentifier=not set\n";
const ID_DETAILS = `Executable=/x\nCodeDirectory v=20500 size=1 flags=0x10000(runtime)\nSignature size=9000\nAuthority=${DEV_ID}\nAuthority=Developer ID Certification Authority\nAuthority=Apple Root CA\nTeamIdentifier=ABCDE12345\n`;

describe("checkMacApp", () => {
  test("runs codesign's deep, strict check on the app, and says how it is signed", async () => {
    const codesign = fakeCodesign(ADHOC_DETAILS);
    expect(await checkMacApp(APP, { kind: "adhoc", reason: "x" }, codesign.run)).toBe("signed ad hoc, with no certificate");
    expect(codesign.calls[0]).toEqual(["--verify", "--deep", "--strict", APP]);
    // Asked at -dvv: Authority lines are shown from that level on.
    expect(codesign.calls[1]).toEqual(["-dvv", APP]);
    expect(await checkMacApp(APP, { kind: "identity" }, fakeCodesign(ID_DETAILS).run)).toBe(`signed by ${DEV_ID}`);
  });

  test("fails loudly, naming the app and what codesign said, when the check fails", async () => {
    const codesign = fakeCodesign(ADHOC_DETAILS, "code has no resources but signature indicates they must be present");
    await expect(checkMacApp(APP, { kind: "adhoc", reason: "x" }, codesign.run)).rejects.toThrow(
      /FAILED.*release\/mac-arm64\/SignPrism\.app.*codesign --verify --deep --strict.*code has no resources but signature indicates they must be present/s,
    );
  });

  test("fails when an ad hoc build came out signed by an identity, or an identity build ad hoc", async () => {
    await expect(checkMacApp(APP, { kind: "adhoc", reason: "x" }, fakeCodesign(ID_DETAILS).run)).rejects.toThrow(/FAILED.*SignPrism\.app.*Developer ID Application: Example Co/s);
    await expect(checkMacApp(APP, { kind: "identity" }, fakeCodesign(ADHOC_DETAILS).run)).rejects.toThrow(/FAILED.*SignPrism\.app.*ad hoc/s);
  });
});

describe("packedMacApps", () => {
  const listing = (tree: Record<string, string[]>) => (path: string) => tree[path] ?? [];

  test("finds the app of each chip built: x64 in mac, arm64 in mac-arm64", () => {
    const list = listing({ "release/mac": ["SignPrism.app"], "release/mac-arm64": ["SignPrism.app", "other.txt"] });
    expect(packedMacApps("release", ["arm64", "x64"], list)).toEqual(["release/mac-arm64/SignPrism.app", "release/mac/SignPrism.app"]);
  });

  test("fails naming the folder when a chip's app is missing", () => {
    expect(() => packedMacApps("release", ["arm64", "x64"], listing({ "release/mac-arm64": ["SignPrism.app"] }))).toThrow(/FAILED.*release\/mac\b/);
  });
});
