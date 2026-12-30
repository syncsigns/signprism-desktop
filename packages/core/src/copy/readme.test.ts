// Public guides use the same copy guard as the UI. Provider names are scoped to the relevant sections.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { scanReadme } from "./guard";
import { strings } from "./strings";

const OPEN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const README = path.join(OPEN, "README.md");
const DESKTOP_README = path.join(OPEN, "apps", "desktop", "README.md");
const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
const rules = (markdown: string) => scanReadme(markdown).map((f) => f.rule);
const headings = (markdown: string) => [...markdown.matchAll(/^#{1,6} (.+)$/gm)].map((m) => m[1]!.trim());

const guides = ["README.md", "apps/desktop/README.md", "CONTRIBUTING.md", "SECURITY.md"];

describe("public guides", () => {
  for (const name of guides) {
    const file = path.join(OPEN, name);
    test(`${name} is present and passes the copy guard`, () => {
      const text = read(file);
      expect(text.length, `${name} is missing or empty`).toBeGreaterThan(200);
      expect(scanReadme(text)).toEqual([]);
    });

    test(`${name} works in a standalone checkout`, () => {
      const text = read(file);
      expect(text).not.toMatch(/git clone|github\.com|gitlab\.com|bitbucket\.org/i);
      const links = [...text.matchAll(/\]\(([^)]+)\)|<img [^>]*src="([^"]+)"/g)];
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) {
        const href = link[1] ?? link[2]!;
        if (/^https?:/.test(href)) continue;
        const [relative, fragment] = href.split("#");
        const target = relative ? path.resolve(path.dirname(file), relative) : file;
        expect(target.startsWith(OPEN + path.sep), href).toBe(true);
        expect(fs.existsSync(target), href).toBe(true);
        if (fragment) {
          const anchors = headings(read(target)).map((h) => h.toLowerCase().replace(/[^a-z0-9 -]/g, "").replaceAll(" ", "-"));
          expect(anchors, href).toContain(fragment);
        }
      }
    });
  }

  test("open/README.md covers what it is, own keys, building, the license, Sign-Speak, and keeps Name and logo", () => {
    const text = read(README);
    const h = headings(text);
    expect(h).toEqual(expect.arrayContaining(["Your own keys", "Building", "License", "Name and logo"]));
    expect(text).toMatch(/Sign-Speak/);
    expect(text).toMatch(/\bMIT\b/);
    const brand = text.split("## Name and logo")[1]!;
    for (const required of ["SyncSigns", "SignPrism name and logo", "MIT", "brand.ts", "signprism-mark.svg", "AppMark.tsx", "apps/desktop/resources"]) {
      expect(brand).toContain(required);
    }
  });

  test("distinguishes using the code from access to paid or invitation-only services", () => {
    const text = read(README);
    expect(text).toContain("Sign-Speak secret key");
    expect(text).toContain("Anthropic key");
    expect(text).toContain("invitation with the relevant feature enabled");
    expect(text).toContain("Sign-Speak may bill for both");
    expect(text).toContain("Anyone with a message link can open it");
    expect(text).toContain(strings.settings.contexts.afterChoices.check);
  });

  test("open/apps/desktop/README.md covers the folder, the commands, permissions, the sign key and the data folder", () => {
    const h = headings(read(DESKTOP_README));
    expect(h).toEqual(expect.arrayContaining(["The folder", "Commands", "Permissions on a Mac", "The sign key", "Where its data is kept"]));
  });
});

/** Each workspace package's scripts, by package name; the root's under "". */
function scriptsByPackage(): Map<string, Set<string>> {
  const scripts = new Map<string, Set<string>>();
  for (const file of ["package.json", "apps/desktop/package.json", "packages/core/package.json"]) {
    const pkg = JSON.parse(fs.readFileSync(path.join(OPEN, file), "utf8")) as { name: string; scripts?: Record<string, string> };
    scripts.set(file === "package.json" ? "" : pkg.name, new Set(Object.keys(pkg.scripts ?? {})));
  }
  return scripts;
}

describe("building, opening the app and adding a key", () => {
  const top = read(README);
  const desktop = read(DESKTOP_README);
  const UNSIGNED = "CSC_IDENTITY_AUTO_DISCOVERY=false pnpm --filter @signtype/desktop dist:mac";

  test("every pnpm command names a package and a script that exist", () => {
    const scripts = scriptsByPackage();
    for (const text of guides.map((name) => read(path.join(OPEN, name)))) {
      for (const [, pkg, script] of text.matchAll(/pnpm --filter (\S+) ([\w:]+)/g)) {
        expect(scripts.get(pkg!), `no package ${pkg}`).toBeDefined();
        expect([...scripts.get(pkg!)!], `${pkg} has no script ${script}`).toContain(script);
      }
      // A command starts a line in a code block, or a span in backticks; "pnpm 10" in a sentence is not one.
      for (const [, script] of text.matchAll(/(?:^|`)pnpm (?!--filter|install\b)([\w:]+)/gm)) {
        expect([...scripts.get("")!], `the root has no script ${script}`).toContain(script);
      }
    }
  });

  test("the top readme says how to build without a signing certificate, before signing with your own and notarizing", () => {
    expect(top).toContain(UNSIGNED);
    // The build still gives the apps a plain signature: it goes without a certificate, not without signing.
    expect(top).toContain("without a signing certificate");
    expect(top).toContain("an ad hoc signature");
    expect(top).toContain("NOT NOTARIZED");
    expect(top).toContain("Developer ID Application");
    expect(top).toContain("APPLE_KEYCHAIN_PROFILE");
    expect(desktop).toContain("`CSC_IDENTITY_AUTO_DISCOVERY=false` and `CSC_NAME` unset");
    expect(top.indexOf(UNSIGNED)).toBeLessThan(top.indexOf("APPLE_KEYCHAIN_PROFILE"));
    expect(top.indexOf(UNSIGNED)).toBeLessThan(top.indexOf("CSC_NAME"));
    // The build signs such an app itself: nobody is told to run codesign by hand.
    expect(top + desktop).not.toMatch(/codesign --|--sign -/);
  });

  test("the top readme says which file to open, for which chip", () => {
    expect(top).toMatch(/SignPrism-0\.0\.0-mac-arm64\.dmg/);
    expect(top).toMatch(/SignPrism-0\.0\.0-mac-x64\.dmg/);
    expect(top).toMatch(/SignPrism-0\.0\.0-win-x64\.exe/);
    expect(top).toContain("`apps/desktop/out`");
    expect(top).toContain("`apps/desktop/release`");
  });

  test("the top readme gives the app's own words for the way to a key from the first panel and in Settings", () => {
    expect(top).toContain(strings.ownKeys.instead.open);
    expect(top).toContain(strings.settings.sections.ownKeys);
    expect(top).toContain(strings.ownKeys.use);
    expect(top).toMatch(/not a publishable key/);
  });

  test("the top readme names the Mac permissions, a way to look with no key, and how to remove the app", () => {
    expect(top).toMatch(/Accessibility/);
    expect(top).toMatch(/Camera/);
    expect(top).toContain("SIGNTYPE_REPLAY=1 pnpm --filter @signtype/desktop dev");
    expect(headings(top)).toEqual(expect.arrayContaining([expect.stringMatching(/^Removing/)]));
  });

  test("the readmes say how to set the replay switch in Windows' own shells", () => {
    expect(desktop).toContain('$env:SIGNTYPE_REPLAY = "1"');
    expect(desktop).toContain("set SIGNTYPE_REPLAY=1");
  });

  test("the readmes state nothing that was not checked: no corepack, no Keychain item's name", () => {
    expect(top + desktop).not.toMatch(/corepack/i);
    expect(top + desktop).not.toMatch(/Safe Storage/);
  });
});

describe("scanReadme: planted lines are caught", () => {
  test("a banned word, anywhere, code included", () => {
    expect(rules("# A\n\nTap the key and say it.\n")).toEqual(["banned"]);
    expect(rules("# A\n\n```sh\necho listen\n```\n")).toEqual(["banned"]);
  });

  test("the recording is a video clip, never a take", () => {
    expect(rules("# A\n\nEach take goes once.\n")).toEqual(["take"]);
    expect(rules("# A\n\nTwo takes.\n")).toEqual(["take"]);
    expect(rules("# A\n\nEach video clip goes once.\n")).toEqual([]);
  });

  test("Sign-Speak is allowed in any section, and does not trip the word 'speak'", () => {
    expect(scanReadme("# A\n\nTranslation is by Sign-Speak.\n\n## Building\n\nSign-Speak's API.\n")).toEqual([]);
  });

  test("the model provider is allowed only in the section about own keys, and its subsections", () => {
    const ownKeys = "# A\n\n## Your own keys\n\nAn Anthropic key.\n\n### Where\n\nClaude tidies it.\n";
    expect(scanReadme(ownKeys)).toEqual([]);
    expect(rules("# A\n\nAn Anthropic key.\n")).toEqual(["model-provider"]);
    expect(rules(`${ownKeys}\n## Building\n\nAsk Claude.\n`)).toEqual(["model-provider"]);
  });

  test("a heading that only mentions keys is not the own-keys section", () => {
    expect(rules("## The sign key\n\nAnthropic\n")).toEqual(["model-provider"]);
  });

  test("the introduction can describe ASL dictation while the signer still signs", () => {
    const intro = "# SignPrism\n\n**ASL dictation for macOS and Windows.**";
    expect(rules(intro)).toEqual([]);
    expect(rules(`${intro} Dictate a message.`)).toEqual(["banned"]);
    expect(rules(`${intro}\n\n## Building\nASL dictation`)).toEqual(["banned"]);
    expect(rules("# SignPrism\nVoice dictation")).toEqual(["banned", "voice"]);
  });

  test("the voice picker section can describe voices until the next main section", () => {
    const picker = "## Choose a voice for your message\n\nAvailable voices\n### Options\nChange voice";
    expect(rules(picker)).toEqual([]);
    expect(rules(`${picker}\nListen to the sample.`)).toEqual(["banned"]);
    expect(rules(`${picker}\n## Building\nA voice.`)).toEqual(["voice"]);
    expect(rules(`${picker}\n# Another guide\nA voice.`)).toEqual(["voice"]);
  });

  test("'voice', vendor names and a wrongly written company name are caught", () => {
    expect(rules("Give a voice.\n")).toEqual(["voice"]);
    expect(rules("## Your own keys\n\nA voice.\n")).toEqual(["voice"]);
    expect(rules("Hosted on Vercel.\n")).toEqual(["vendor"]);
    expect(rules("By Syncsigns.\n")).toEqual(["company-name"]);
  });

  test("a finding names the line it is on", () => {
    expect(scanReadme("# A\n\nLine three, talk soon.\n")).toEqual([
      { path: "line 3", rule: "banned", match: "talk soon", text: "Line three, talk soon." },
    ]);
  });
});
