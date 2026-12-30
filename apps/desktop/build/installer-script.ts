// The Windows installer's own steps for the link scheme (signprism://), included in electron-builder's NSIS script
// (`nsis.include`, written by scripts/dist.mts). electron-builder registers no scheme on Windows itself; the app did,
// only at its first start, so a link from the invitation page right after installing did nothing. Now:
// - the installer registers it, pointing at the installed app, for this person (or for everyone, as installed);
// - the uninstaller removes it, but only where it still points at this app (another app may have taken the scheme
//   since), both where the installer wrote it and in this person's own settings, where the app writes it at start;
// - an update (the old version's uninstaller, run by the new installer) leaves it alone, and the new installer writes
//   it again anyway.

//
// And the uninstaller asks (Yes or No, No the default) whether to delete the person's data too: this app's own data
// folder, named as the app (dataFolder.ts), with the invitation, own keys, history, settings and Chromium's files.
// Never in an update or a silent uninstall. Its words come from strings.ts (`uninstall`), given by scripts/dist.mts.

/** NSIS text for the scheme and the app's name: plain, so neither can end a string or name a variable. */
const SCHEME = /^[a-z][a-z0-9+.-]{0,31}$/;
/** Plain, and naming one folder: no dots alone, nothing Windows would trim at either end. */
const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9 ._-]{0,62}[A-Za-z0-9])?$/;

/** Text in an NSIS string: $ doubled, quotes and line breaks escaped. A backtick (NSIS's other quote) is refused. */
export function nsisText(text: string): string {
  if (text.includes("`")) throw new Error("a backtick in installer text");
  return text.replace(/\$/g, "$$$$").replace(/"/g, '$\\"').replace(/\r?\n/g, "$\\r$\\n");
}

/** The uninstaller's words (strings.ts `uninstall`). */
export interface UninstallWords {
  question: string;
  keep(name: string): string;
  notDeleted(folder: string): string;
}

export function installerScript(o: { scheme: string; name: string; words: UninstallWords }): string {
  if (!SCHEME.test(o.scheme)) throw new Error(`not a plain link scheme: ${o.scheme}`);
  if (!NAME.test(o.name)) throw new Error(`not a plain app name: ${o.name}`);
  const ask = `${nsisText(o.words.question)}$\\r$\\n$\\r$\\n${nsisText(o.words.keep(o.name))}`;
  // The folder's name goes in at the uninstaller's run, from $R8.
  const MARK = "\u0000";
  const [before = "", after = ""] = o.words.notDeleted(MARK).split(MARK);
  const notDeleted = `${nsisText(before)}$R8${nsisText(after)}`;
  const key = `Software\\Classes\\${o.scheme}`;
  // Exactly what Electron's app.setAsDefaultProtocolClient writes on Windows, so either can be recognized as this app's.
  const command = `'"$INSTDIR\\\${APP_EXECUTABLE_FILENAME}" "%1"'`;
  return `; Written by scripts/dist.mts from build/installer-script.ts: the link scheme ${o.scheme}://.

!macro customInstall
  WriteRegStr SHELL_CONTEXT "${key}" "" "URL:${o.name}"
  WriteRegStr SHELL_CONTEXT "${key}" "URL Protocol" ""
  WriteRegStr SHELL_CONTEXT "${key}\\shell\\open\\command" "" ${command}
!macroend

!macro signtypeForgetScheme ROOT
  Push $R9
  ReadRegStr $R9 \${ROOT} "${key}\\shell\\open\\command" ""
  \${if} $R9 == ${command}
    DeleteRegKey \${ROOT} "${key}"
  \${endIf}
  Pop $R9
!macroend

; Asks whether to delete this person's data folder too, and deletes it on Yes. Only the folder named as the app in this
; person's own app data, and only when it is a folder, not a junction or link to somewhere else (0x400: a reparse
; point). rd does not follow junctions or links inside it. The app was closed before this (electron-builder's own
; check); files still in use are tried again for a few seconds, and what is left is said.
!macro signtypeAskToForget
  Push $R6
  Push $R7
  Push $R8
  Push $R9
  SetShellVarContext current
  ; With no folder for app data known, "$APPDATA\\<name>" would be a folder at the drive's root: nothing is asked.
  StrCpy $R7 -1
  \${If} $APPDATA != ""
    StrCpy $R8 "$APPDATA\\${o.name}"
    System::Call 'kernel32::GetFileAttributesW(w R8) i .R7'
  \${EndIf}
  \${If} $R7 <> -1
    IntOp $R6 $R7 & 0x400
    \${If} $R6 = 0
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "${ask}" /SD IDNO IDNO signtype_keep
      StrCpy $R9 0
      \${Do}
        nsExec::Exec '"$SYSDIR\\cmd.exe" /c rd /s /q "$R8"'
        Pop $R6
        \${IfNot} \${FileExists} "$R8\\*.*"
          \${Break}
        \${EndIf}
        IntOp $R9 $R9 + 1
        \${If} $R9 >= 5
          MessageBox MB_OK|MB_ICONEXCLAMATION "${notDeleted}" /SD IDOK
          \${Break}
        \${EndIf}
        Sleep 1000
      \${Loop}
      signtype_keep:
    \${EndIf}
  \${EndIf}
  \${if} $installMode == "all"
    SetShellVarContext all
  \${endif}
  Pop $R9
  Pop $R8
  Pop $R7
  Pop $R6
!macroend

!macro customUnInstall
  \${ifNot} \${isUpdated}
    !insertmacro signtypeForgetScheme SHELL_CONTEXT
    !insertmacro signtypeForgetScheme HKCU
    \${IfNot} \${Silent}
      !insertmacro signtypeAskToForget
    \${EndIf}
  \${endIf}
!macroend
`;
}
