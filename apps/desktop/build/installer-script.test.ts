import { describe, expect, test } from "vitest";
import { brandFrom, strings } from "@signtype/core";
import type { ForgetPart } from "../src/main/forgetData";
import { installerScript, nsisText } from "./installer-script";

const brand = brandFrom({});
const words = strings.uninstall;
const script = installerScript({ scheme: brand.scheme, name: brand.name, words });
const COMMAND = `'"$INSTDIR\\\${APP_EXECUTABLE_FILENAME}" "%1"'`;

describe("the Windows installer's steps for the link scheme", () => {
  test("the installer registers the scheme, pointing at the installed app, for whoever it installs for", () => {
    const install = script.slice(script.indexOf("!macro customInstall"), script.indexOf("!macroend"));
    expect(install).toContain(`WriteRegStr SHELL_CONTEXT "Software\\Classes\\${brand.scheme}" "" "URL:${brand.name}"`);
    expect(install).toContain(`WriteRegStr SHELL_CONTEXT "Software\\Classes\\${brand.scheme}" "URL Protocol" ""`);
    expect(install).toContain(`WriteRegStr SHELL_CONTEXT "Software\\Classes\\${brand.scheme}\\shell\\open\\command" "" ${COMMAND}`);
  });

  test("the uninstaller removes it only when it points at this app, and never during an update", () => {
    const uninstall = script.slice(script.indexOf("!macro customUnInstall"));
    expect(uninstall).toMatch(/\$\{ifNot\} \$\{isUpdated\}[\s\S]*\$\{endIf\}/);
    // Both where the installer wrote it and where the app itself writes it at start (this person's own).
    expect(uninstall).toContain("signtypeForgetScheme SHELL_CONTEXT");
    expect(uninstall).toContain("signtypeForgetScheme HKCU");
    const forget = script.slice(script.indexOf("!macro signtypeForgetScheme"), script.indexOf("!macro customUnInstall"));
    expect(forget).toContain(`ReadRegStr $R9 \${ROOT} "Software\\Classes\\${brand.scheme}\\shell\\open\\command" ""`);
    expect(forget).toContain(`\${if} $R9 == ${COMMAND}`);
    expect(forget).toContain(`DeleteRegKey \${ROOT} "Software\\Classes\\${brand.scheme}"`);
    // The register it borrows is given back.
    expect(forget.indexOf("Push $R9")).toBeLessThan(forget.indexOf("ReadRegStr"));
    expect(forget).toContain("Pop $R9");
  });

  test("refuses a scheme or name that could break out of the script", () => {
    expect(() => installerScript({ scheme: 'x" "y', name: "SignPrism", words })).toThrow();
    expect(() => installerScript({ scheme: "SignPrism", name: "SignPrism", words })).toThrow();
    expect(() => installerScript({ scheme: "signprism", name: 'Sign"Prism', words })).toThrow();
    expect(() => installerScript({ scheme: "signprism", name: "Sign$Prism", words })).toThrow();
  });

  test("refuses an app name that would name a folder other than the app's own: dots alone, or a dot or space at an end", () => {
    for (const name of ["..", ".", " SignPrism", "SignPrism.", "SignPrism ", ".SignPrism"]) expect(() => installerScript({ scheme: "signprism", name, words })).toThrow();
  });
});

describe("the Windows uninstaller asks whether to delete the person's data too", () => {
  const uninstall = script.slice(script.indexOf("!macro customUnInstall"));
  const ask = script.slice(script.indexOf("!macro signtypeAskToForget"), script.indexOf("!macro customUnInstall"));

  test("its words are strings.ts's, with the brand's name, made safe for NSIS", () => {
    expect(ask).toContain(nsisText(words.question));
    expect(ask).toContain(nsisText(words.keep(brand.name)));
    // The folder's name goes in where the uninstaller knows it.
    const [before, after] = words.notDeleted("\u0000").split("\u0000");
    expect(ask).toContain(`${nsisText(before!)}$R8${nsisText(after!)}`);
  });

  test("its question and the settings' Delete my data question name everything it deletes, in the same words", () => {
    // Each part forgetData deletes (but the pages' storage, which holds none of the person's words), by its words here.
    const named: Record<Exclude<ForgetPart, "browser">, string[]> = {
      secrets: ["your invitation", "your own keys"],
      history: ["the history"],
      settings: ["your contexts and names", "your settings"],
      mySigns: ["the video clips of your signs"],
    };
    const inApp = strings.settings.privacy.forgetQuestion;
    for (const word of Object.values(named).flat()) {
      expect(words.question, word).toContain(word);
      expect(inApp, word).toContain(word);
    }
    // The same list, in the same order: only how each question ends differs.
    const list = (question: string) => question.replace(/^Delete /, "").replace(/ (from this computer|too)\?$/, "");
    expect(list(words.question)).toBe(list(inApp));
  });

  test("NSIS text: $ doubled, quotes and line breaks escaped, a backtick refused", () => {
    expect(nsisText('A "b" $c\nd')).toBe('A $\\"b$\\" $$c$\\r$\\nd');
    expect(() => nsisText("a`b")).toThrow();
  });

  test("asked with Yes and No, No the default and the answer when silent; never in an update or a silent uninstall", () => {
    expect(ask).toContain("MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2");
    expect(ask).toContain("/SD IDNO");
    expect(uninstall).toMatch(/\$\{ifNot\} \$\{isUpdated\}[\s\S]*\$\{IfNot\} \$\{Silent\}[\s\S]*!insertmacro signtypeAskToForget[\s\S]*\$\{EndIf\}[\s\S]*\$\{endIf\}/);
  });

  test("deletes only this person's folder named as the app, never through a link: the folder itself must not be a junction or link, and rd does not follow those inside", () => {
    expect(ask).toContain("SetShellVarContext current");
    expect(ask).toContain(`StrCpy $R8 "$APPDATA\\${brand.name}"`);
    expect(ask).toContain("kernel32::GetFileAttributesW");
    expect(ask).toMatch(/IntOp \$R6 \$R7 & 0x400/);
    expect(ask).toContain(`'"$SYSDIR\\cmd.exe" /c rd /s /q "$R8"'`);
    // Put back for an install for everyone, as electron-builder's own steps expect.
    expect(ask).toMatch(/\$\{if\} \$installMode == "all"\s+SetShellVarContext all/);
  });

  test("with no folder for app data known ($APPDATA empty), nothing is asked and nothing deleted", () => {
    const guard = ask.indexOf('${If} $APPDATA != ""');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(ask.indexOf("StrCpy $R8"));
    expect(guard).toBeLessThan(ask.indexOf("MessageBox"));
  });

  test("files still in use are tried again, and what is left is said", () => {
    expect(ask).toContain("Sleep 1000");
    expect(ask).toMatch(/MessageBox MB_OK\|MB_ICONEXCLAMATION "[^"]*\$R8[^"]*" \/SD IDOK/);
  });
});
