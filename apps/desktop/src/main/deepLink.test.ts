import { expect, test } from "vitest";
import { claimCodeFrom, deepLinkFromArgv, parseDeepLink } from "./deepLink";

test("parseDeepLink accepts signprism://claim?code=ABCD-EFGH and rejects other hosts, schemes and malformed codes", () => {
  expect(parseDeepLink("signprism://claim?code=ABCD-EFGH")).toEqual({ kind: "claim", code: "ABCD-EFGH" });
  // Lower case and no dash are the same code, written as the server shows it.
  expect(parseDeepLink("signprism://claim?code=abcdefgh")).toEqual({ kind: "claim", code: "ABCD-EFGH" });
  expect(parseDeepLink("signprism://claim/?code=ABCD-EFGH")).toEqual({ kind: "claim", code: "ABCD-EFGH" });
  for (const bad of [
    "https://claim?code=ABCD-EFGH",
    "signprismx://claim?code=ABCD-EFGH",
    "signprism://evil?code=ABCD-EFGH",
    "signprism://claim.example.com?code=ABCD-EFGH",
    "signprism://user@claim?code=ABCD-EFGH",
    "signprism://claim:8080?code=ABCD-EFGH",
    "signprism://claim/other?code=ABCD-EFGH",
    "signprism://claim?code=ABCD-EFG",
    "signprism://claim?code=ABCD-EFGHJ",
    "signprism://claim?code=ABC0-EFGH", // 0 is not in the alphabet
    "signprism://claim?code=ABCI-EFGH", // nor I
    "signprism://claim?code=AB%20CD-EFGH",
    "signprism://claim?code=ABCD-EFGH&code=JKMN-PQRS",
    "signprism://claim",
    "signprism://claim?code=",
    "not a link",
    "",
    `signprism://claim?code=ABCD-EFGH${"x".repeat(600)}`,
  ]) {
    expect(parseDeepLink(bad), bad).toBeNull();
  }
});

test("a typed code is read with spaces, dashes and lower case, and refused when it is not a code", () => {
  expect(claimCodeFrom("abcd-efgh")).toBe("ABCD-EFGH");
  expect(claimCodeFrom(" ABCD EFGH ")).toBe("ABCD-EFGH");
  expect(claimCodeFrom("ABCDEFGH")).toBe("ABCD-EFGH");
  expect(claimCodeFrom("ABCD-EFG")).toBeNull();
  expect(claimCodeFrom("ABCD-EFG0")).toBeNull();
  expect(claimCodeFrom("ABCD/EFGH")).toBeNull();
  expect(claimCodeFrom("")).toBeNull();
});

test("on Windows the link comes as an argument of a second copy of the app: it is found among the others", () => {
  expect(deepLinkFromArgv(["C:\\SignPrism\\SignPrism.exe", "--allow-file-access", "signprism://claim?code=ABCD-EFGH"])).toEqual({ kind: "claim", code: "ABCD-EFGH" });
  expect(deepLinkFromArgv(["C:\\SignPrism\\SignPrism.exe"])).toBeNull();
  expect(deepLinkFromArgv(["C:\\SignPrism\\SignPrism.exe", "signprism://other?code=ABCD-EFGH"])).toBeNull();
});
