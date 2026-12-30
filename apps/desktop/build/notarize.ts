type Env = Readonly<Record<string, string | undefined>>;

export type NotarizationPlan = { notarize: true } | { notarize: false; reason: string };

const DEVELOPER_ID = "Developer ID Application:";

/** The names from `security find-identity -v -p codesigning` output. Names only: no certificate or key is read. */
export function parseIdentities(output: string): string[] {
  return [...output.matchAll(/^\s*\d+\) [0-9A-F]+ "(.+)"$/gm)].map((match) => match[1] ?? "");
}

/**
 * Notarization needs a Developer ID Application identity (Apple refuses anything else) and the name of
 * a notarytool keychain profile in `APPLE_KEYCHAIN_PROFILE`.
 *
 * Which identity signs follows electron-builder: `CSC_NAME`, when set, is a name to look for in the
 * keychain and decides, and a Developer ID identity among its matches wins. With it unset, any Developer
 * ID identity in the keychain is used. A failed keychain lookup goes through mac-signing.ts' notarizationFor.
 */
export function notarizationPlan(identities: readonly string[], env: Env): NotarizationPlan {
  const wanted = env.CSC_NAME?.trim();
  const candidates = wanted ? identities.filter((name) => name.includes(wanted)) : identities;
  if (!candidates.some((name) => name.startsWith(DEVELOPER_ID))) {
    return {
      notarize: false,
      reason: wanted
        ? "CSC_NAME does not name a Developer ID Application identity"
        : "no Developer ID Application identity found",
    };
  }
  if (!env.APPLE_KEYCHAIN_PROFILE?.trim()) {
    return { notarize: false, reason: "APPLE_KEYCHAIN_PROFILE is not set" };
  }
  return { notarize: true };
}
