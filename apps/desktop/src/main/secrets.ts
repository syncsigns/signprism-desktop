// The invitation token and the person's own keys, kept in a file of the app's data folder, each value encrypted by the
// system (Electron's safeStorage: the Keychain on a Mac, DPAPI on Windows). Main process only: the page never gets a
// value, and no value is ever logged or put in an error. When the system cannot encrypt, nothing is stored: a secret is
// never written as plain text.
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

export type SecretName = "invitationToken" | "signSpeakKey" | "modelKey";
const NAMES: readonly SecretName[] = ["invitationToken", "signSpeakKey", "modelKey"];

/** The parts of Electron's safeStorage used here; tests give a fake, so the real keychain is never touched. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(text: string): Buffer;
  decryptString(data: Buffer): string;
}

export interface Secrets {
  get(name: SecretName): string | null;
  /** Stores a value, or removes it with null. Throws, with no value in the message, when the system cannot encrypt. */
  set(name: SecretName, value: string | null): void;
  /** Whether a value is stored, without decrypting it. */
  has(name: SecretName): boolean;
}

export class SecretsUnavailable extends Error {
  constructor() {
    super("This system cannot encrypt stored keys, so none is kept.");
    this.name = "SecretsUnavailable";
  }
}

type Stored = Partial<Record<SecretName, string>>;

/** `canWrite`: false once the person deleted their data and something was left (forgetData.ts): nothing is written. */
export function createSecrets(o: { file: string; safeStorage: SafeStorageLike; canWrite?: () => boolean }): Secrets {
  const read = (): Stored => {
    try {
      if (!existsSync(o.file)) return {};
      const parsed: unknown = JSON.parse(readFileSync(o.file, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const out: Stored = {};
      for (const name of NAMES) {
        const v = (parsed as Record<string, unknown>)[name];
        if (typeof v === "string" && v.length > 0) out[name] = v;
      }
      return out;
    } catch {
      return {};
    }
  };
  const write = (stored: Stored) => {
    if (o.canWrite && !o.canWrite()) return;
    const tmp = `${o.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(stored), { mode: 0o600 });
    // writeFileSync's mode applies only to a new file.
    if (process.platform !== "win32") chmodSync(tmp, 0o600);
    renameSync(tmp, o.file);
  };

  return {
    has: (name) => read()[name] !== undefined,
    get(name) {
      const sealed = read()[name];
      if (sealed === undefined) return null;
      try {
        if (!o.safeStorage.isEncryptionAvailable()) return null;
        const value = o.safeStorage.decryptString(Buffer.from(sealed, "base64"));
        return value.length > 0 ? value : null;
      } catch {
        return null;
      }
    },
    set(name, value) {
      const stored = read();
      if (value === null || value === "") {
        if (stored[name] === undefined) return;
        delete stored[name];
        if (Object.keys(stored).length === 0) rmSync(o.file, { force: true });
        else write(stored);
        return;
      }
      if (!o.safeStorage.isEncryptionAvailable()) throw new SecretsUnavailable();
      let sealed: Buffer;
      try {
        sealed = o.safeStorage.encryptString(value);
      } catch {
        throw new SecretsUnavailable();
      }
      stored[name] = sealed.toString("base64");
      write(stored);
    },
  };
}
