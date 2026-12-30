import { createRequire } from "node:module";
import type { MacConfiguration } from "electron-builder";
import { notarizationPlan } from "./notarize";
import type { NotarizationPlan } from "./notarize";

type Env = Readonly<Record<string, string | undefined>>;

export type SigningPlan = { kind: "identity" } | { kind: "adhoc"; reason: string };

const DEVELOPER_ID = "Developer ID Application:";
const set = (value: string | undefined) => Boolean(value?.trim());

/**
 * Whether electron-builder will sign the Mac apps with an identity, as its own lookup decides (app-builder-lib's
 * findIdentity): `CSC_NAME` is looked for even with discovery off; otherwise, unless `CSC_IDENTITY_AUTO_DISCOVERY` is
 * "false", a certificate in `CSC_LINK` or any identity in the keychain is used.
 *
 * With none, electron-builder would leave Electron's own ad hoc signature, which the build's changes (the name,
 * after-pack.ts, the fuses) no longer match, and Apple silicon runs only code whose signature checks out. Such a build is
 * signed ad hoc instead: a plain signature with no certificate.
 *
 * `identities` is null when the keychain lookup failed. That is not an empty keychain: signing is then left to
 * electron-builder, as it was before this module, so an owner's build never goes ad hoc unseen (the check after the
 * build fails if electron-builder found no identity either). Discovery off with no CSC_NAME needs no lookup.
 */
export function signingPlan(identities: readonly string[] | null, env: Env): SigningPlan {
  if (set(env.CSC_NAME)) return { kind: "identity" };
  if (env.CSC_IDENTITY_AUTO_DISCOVERY === "false") return { kind: "adhoc", reason: "CSC_IDENTITY_AUTO_DISCOVERY is false" };
  if (identities === null || set(env.CSC_LINK) || identities.length > 0) return { kind: "identity" };
  return { kind: "adhoc", reason: "no signing identity found" };
}

/** notarize.ts' plan, except that a failed keychain lookup (null) never notarizes, and says so. */
export function notarizationFor(identities: readonly string[] | null, env: Env): NotarizationPlan {
  return identities === null ? { notarize: false, reason: "the keychain lookup failed" } : notarizationPlan(identities, env);
}

/** Which certificate an identity build is signed with, in plain words. */
function certificateWords(identities: readonly string[] | null, env: Env): string {
  const wanted = env.CSC_NAME?.trim();
  if (identities === null) return "whatever identity electron-builder finds in the keychain (the lookup here failed)";
  if (!wanted && set(env.CSC_LINK)) return "the certificate in CSC_LINK";
  const candidates = wanted ? identities.filter((name) => name.includes(wanted)) : identities;
  if (candidates.length === 0) return "the identity CSC_NAME names, but CSC_NAME names no identity in this Mac's keychain, so the check after the build will fail";
  if (candidates.some((name) => name.startsWith(DEVELOPER_ID))) return "a Developer ID certificate from this Mac's keychain";
  return "a certificate from this Mac's keychain that is not Developer ID";
}

/** The one line the dist script prints before a Mac build: notarized or not, and which kind of signature the apps get. */
export function macBuildLine(signing: SigningPlan, notarization: NotarizationPlan, identities: readonly string[] | null, env: Env): string {
  if (signing.kind === "identity" && notarization.notarize) return "dist: this Mac build will be notarized.";
  const reason = signing.kind === "adhoc" ? signing.reason : notarization.notarize ? "" : notarization.reason;
  const signature =
    signing.kind === "adhoc"
      ? "The apps get a plain signature made on this Mac with no certificate (ad hoc)."
      : `The apps are signed with ${certificateWords(identities, env)}.`;
  return `dist: NOT NOTARIZED (${reason}). ${signature} The installers work for testing on this Mac, not for handing out.`;
}

type MacSign = Extract<NonNullable<MacConfiguration["sign"]>, (...args: never[]) => unknown>;
type SignOptions = Parameters<MacSign>[0];
type OsxSign = { signAsync(options: SignOptions): Promise<void> };

/**
 * The signer electron-builder itself uses (@electron/osx-sign), found through electron-builder so that it is the very
 * copy electron-builder depends on; this app does not depend on it.
 */
export function loadOsxSign(): OsxSign {
  const builder = createRequire(import.meta.url).resolve("electron-builder");
  const appBuilder = createRequire(builder).resolve("app-builder-lib");
  return createRequire(appBuilder)("@electron/osx-sign") as OsxSign;
}

/**
 * electron-builder's `mac.sign` for an ad hoc build. With `identity: "-"` electron-builder still looks in the keychain
 * for a name holding "-" and would use one it finds; this signs with "-" whatever it found, so no identity is ever used.
 */
export function adHocSigner(load: () => OsxSign = loadOsxSign): MacSign {
  return async (options) => {
    await load().signAsync({ ...options, identity: "-", identityValidation: false });
  };
}

type Codesign = (args: string[]) => Promise<{ stdout: string; stderr: string }>;

const detail = (error: unknown) => {
  const stderr = (error as { stderr?: unknown }).stderr;
  return (typeof stderr === "string" && stderr.trim()) || (error instanceof Error ? error.message : String(error));
};

/**
 * Checks a packed Mac app with `codesign --verify --deep --strict` and says how it is signed. Throws, naming the app,
 * when the check fails, or when the signature is not the kind the build was to give it.
 */
export async function checkMacApp(app: string, plan: SigningPlan, codesign: Codesign): Promise<string> {
  try {
    await codesign(["--verify", "--deep", "--strict", app]);
  } catch (error) {
    throw new Error(`dist: FAILED: the signature of ${app} does not check out (codesign --verify --deep --strict): ${detail(error)}. macOS on Apple silicon will not start this app.`, { cause: error });
  }
  // -dvv: codesign shows the Authority lines (who signed it) only from two v's on; at -dv an app signed with an
  // identity shows neither them nor Signature=adhoc.
  const { stderr } = await codesign(["-dvv", app]);
  const authority = /^Authority=(.+)$/m.exec(stderr)?.[1]?.trim();
  const adHoc = /^Signature=adhoc$/m.test(stderr);
  if (plan.kind === "adhoc" && (authority || !adHoc)) {
    throw new Error(`dist: FAILED: ${app} was to be signed ad hoc, with no certificate, but is signed by ${authority ?? "something else"}.`);
  }
  if (plan.kind === "identity" && !authority) {
    throw new Error(`dist: FAILED: ${app} was to be signed with a certificate, but is signed ad hoc. Check CSC_NAME and the keychain.`);
  }
  return authority ? `signed by ${authority}` : "signed ad hoc, with no certificate";
}

/** electron-builder's folder for each chip's app: x64 in `mac`, the others in `mac-<arch>`. */
const folderFor = (arch: string) => (arch === "x64" ? "mac" : `mac-${arch}`);

/** The packed app of each chip built, in `release`. Throws, naming the folder, when one is missing. */
export function packedMacApps(release: string, arches: readonly string[], list: (path: string) => string[]): string[] {
  return arches.map((arch) => {
    const folder = `${release}/${folderFor(arch)}`;
    const app = list(folder).find((name) => name.endsWith(".app"));
    if (!app) throw new Error(`dist: FAILED: no packed app for ${arch} in ${folder}.`);
    return `${folder}/${app}`;
  });
}
