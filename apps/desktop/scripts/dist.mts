// Builds the installers: `tsx scripts/dist.mts mac` or `tsx scripts/dist.mts win`. Run `pnpm build` first.
// Mac: signed with the hardened runtime, and notarized only when a Developer ID Application identity and
// APPLE_KEYCHAIN_PROFILE are both there. Otherwise it still builds, and says so in one line. With no identity to sign
// with, the apps are signed ad hoc (build/mac-signing.ts). Either way each packed app's signature is checked after.
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { brandFrom, strings } from "@signtype/core";
import { Platform, build } from "electron-builder";
import { createBuilderConfig } from "../build/builder-config";
import { installerScript } from "../build/installer-script";
import { checkMacApp, macBuildLine, notarizationFor, packedMacApps, signingPlan } from "../build/mac-signing";
import type { SigningPlan } from "../build/mac-signing";
import { parseIdentities } from "../build/notarize";

const run = promisify(execFile);

/** The signing identities in the keychain, or null when the lookup failed (a non-zero exit, or security did not run). */
async function keychainIdentities(): Promise<string[] | null> {
  try {
    const { stdout } = await run("/usr/bin/security", ["find-identity", "-v", "-p", "codesigning"]);
    return parseIdentities(stdout);
  } catch {
    return null;
  }
}

const target = process.argv[2];
if (target !== "mac" && target !== "win") {
  console.error("usage: tsx scripts/dist.mts mac|win");
  process.exit(1);
}

let notarize = false;
let signing: SigningPlan | undefined;
if (target === "mac") {
  const identities = await keychainIdentities();
  signing = signingPlan(identities, process.env);
  const plan = notarizationFor(identities, process.env);
  notarize = signing.kind === "identity" && plan.notarize;
  console.log(macBuildLine(signing, plan, identities, process.env));
  if (signing.kind === "identity" && !plan.notarize && identities && identities.length > 1 && !process.env.CSC_NAME) {
    console.log("dist: several signing identities found and the pick can vary between runs; set CSC_NAME to the one to use.");
  }
} else {
  console.log("dist: the Windows installer is not code signed unless WIN_CSC_LINK is set.");
}

// The Windows installer's steps for the link scheme, as a file for electron-builder's NSIS script.
let nsisInclude: string | undefined;
if (target === "win") {
  const brand = brandFrom(process.env);
  nsisInclude = join(mkdtempSync(join(tmpdir(), "signtype-nsis-")), "installer.nsh");
  // The uninstaller's question in strings.ts's words (the guard test covers them), with the brand's name.
  writeFileSync(nsisInclude, installerScript({ scheme: brand.scheme, name: brand.name, words: strings.uninstall }));
}

const config = createBuilderConfig(process.env, { notarize, nsisInclude, adHoc: signing?.kind === "adhoc" });
await build({
  targets: (target === "mac" ? Platform.MAC : Platform.WINDOWS).createTarget(),
  config,
  publish: "never",
});

// Each packed Mac app's signature, checked as macOS checks it. A failure stops here, naming the app.
if (signing) {
  const arches = [...new Set((config.mac?.target as { arch: string[] }[]).flatMap((t) => t.arch))];
  const list = (path: string) => (existsSync(path) ? readdirSync(path) : []);
  const codesign = (args: string[]) => run("/usr/bin/codesign", args);
  try {
    for (const app of packedMacApps("release", arches, list)) {
      console.log(`dist: ${app} checks out (codesign --verify --deep --strict), ${await checkMacApp(app, signing, codesign)}.`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
