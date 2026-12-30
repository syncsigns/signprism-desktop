import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createSecrets } from "./secrets";
import type { SafeStorageLike } from "./secrets";

// Made-up values only, and a made-up safeStorage: the real system keychain is never touched by a test.
const TOKEN = "made-up-invitation-token-0123456789abcdefgh";
const KEY = "s8k_sk_made_up_for_tests_000";

/** Encrypts by turning each byte and adding a mark: enough to tell plain text from not. */
function fakeSafeStorage(available = true): SafeStorageLike & { uses: number } {
  const store = {
    uses: 0,
    isEncryptionAvailable: () => available,
    encryptString(text: string) {
      store.uses++;
      return Buffer.concat([Buffer.from("ENC1"), Buffer.from(text, "utf8").map((b) => b ^ 0x5a)]);
    },
    decryptString(data: Buffer) {
      store.uses++;
      if (data.subarray(0, 4).toString() !== "ENC1") throw new Error("cannot decrypt");
      return Buffer.from(data.subarray(4).map((b) => b ^ 0x5a)).toString("utf8");
    },
  };
  return store;
}

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "signtype-secrets-"));
  file = join(dir, "secrets.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("a stored secret is not readable as plain text in the file", () => {
  const secrets = createSecrets({ file, safeStorage: fakeSafeStorage() });
  secrets.set("invitationToken", TOKEN);
  secrets.set("signSpeakKey", KEY);
  const text = readFileSync(file, "utf8");
  expect(text).not.toContain(TOKEN);
  expect(text).not.toContain(KEY);
  expect(text).not.toContain(Buffer.from(TOKEN).toString("base64"));
  expect(secrets.get("invitationToken")).toBe(TOKEN);
  expect(secrets.get("signSpeakKey")).toBe(KEY);
  expect(secrets.get("modelKey")).toBeNull();
  // Read again by a new store, as at the next launch.
  expect(createSecrets({ file, safeStorage: fakeSafeStorage() }).get("invitationToken")).toBe(TOKEN);
});

test("when the system cannot encrypt, set() refuses and nothing is written", () => {
  const secrets = createSecrets({ file, safeStorage: fakeSafeStorage(false) });
  expect(() => secrets.set("invitationToken", TOKEN)).toThrow();
  expect(existsSync(file)).toBe(false);
  try {
    secrets.set("signSpeakKey", KEY);
  } catch (e) {
    // The refusal never carries the secret.
    expect(String((e as Error).message)).not.toContain(KEY);
  }
});

test("set(null) removes a secret, and leaves the others", () => {
  const secrets = createSecrets({ file, safeStorage: fakeSafeStorage() });
  secrets.set("invitationToken", TOKEN);
  secrets.set("signSpeakKey", KEY);
  secrets.set("invitationToken", null);
  expect(secrets.get("invitationToken")).toBeNull();
  expect(secrets.get("signSpeakKey")).toBe(KEY);
});

test("a file that cannot be read or decrypted gives no secret, and never throws", () => {
  writeFileSync(file, "{ not json");
  expect(createSecrets({ file, safeStorage: fakeSafeStorage() }).get("invitationToken")).toBeNull();
  writeFileSync(file, JSON.stringify({ invitationToken: Buffer.from("plain").toString("base64") }));
  expect(createSecrets({ file, safeStorage: fakeSafeStorage() }).get("invitationToken")).toBeNull();
});

test("with nothing stored, the system's storage is not touched at all (no keychain prompt at launch)", () => {
  const storage = fakeSafeStorage();
  const secrets = createSecrets({ file, safeStorage: storage });
  expect(secrets.get("invitationToken")).toBeNull();
  expect(secrets.has("signSpeakKey")).toBe(false);
  expect(storage.uses).toBe(0);
});

test("the file is the person's alone", () => {
  if (process.platform === "win32") return;
  createSecrets({ file, safeStorage: fakeSafeStorage() }).set("invitationToken", TOKEN);
  expect(statSync(file).mode & 0o777).toBe(0o600);
});

test("after the data was deleted and something was left, no secret is written back", () => {
  let open = true;
  const secrets = createSecrets({ file, safeStorage: fakeSafeStorage(), canWrite: () => open });
  secrets.set("invitationToken", TOKEN);
  rmSync(file);
  open = false;
  secrets.set("invitationToken", TOKEN);
  secrets.set("signSpeakKey", KEY);
  expect(existsSync(file)).toBe(false);
});
