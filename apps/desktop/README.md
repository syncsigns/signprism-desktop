# SignPrism desktop

SignPrism runs in the macOS menu bar or the Windows system tray. Electron handles system integration. React and the shared core library provide the recording and review panels.

For the demo, provider keys, installers, and license, start with the [project README](../../README.md).

## The folder

| Path | What it does |
| --- | --- |
| [src/main](src/main) | Owns the windows, global shortcuts, active app, clipboard, credentials, and network connections |
| [src/preload](src/preload) | Exposes a limited API as `window.stt` to each window |
| [src/renderer](src/renderer) | Renders the sign and check panels, setup, settings, and the note after typing |
| [src/shared](src/shared) | Defines channels, limits, and other values shared across processes |
| [build](build) | Configures installers, macOS entitlements, signatures, notarization, and package checks |
| [scripts](scripts) | Builds installers, generates icons, and checks packaged apps |
| [resources](resources) | Contains icons and third-party license notices |
| [e2e](e2e) | Exercises the built app with Playwright |

## From shortcut to text

1. [Shortcuts](src/main/shortcuts.ts) open the panel. The [active app](src/main/frontmost.ts) determines which writing style and review settings apply.
2. The [panel](src/renderer/panel/App.tsx) captures video and starts a session. The [connection manager](src/main/connection.ts) selects replay, a direct provider connection, an invitation, or a prompt to set up access.
3. The [shared session](../../packages/core/src/session) coordinates translation and review. [IPC handlers](src/main/ipc.ts) check the requesting window and its arguments before the main process acts.
4. [Typing](src/main/typeAtCursor.ts) uses the clipboard and the system paste shortcut. When the original destination cannot be used safely, the app can leave the text on the clipboard for you to paste.

## Commands

Run these from the root containing `apps/` and `packages/` after `pnpm install --frozen-lockfile`.

| Command | Result |
| --- | --- |
| `pnpm --filter @signtype/desktop dev` | Run from source with live renderer updates |
| `pnpm --filter @signtype/desktop build` | Compile into `apps/desktop/out/` |
| `pnpm --filter @signtype/desktop test` | Run the desktop unit tests |
| `pnpm --filter @signtype/desktop typecheck` | Check TypeScript |
| `pnpm --filter @signtype/desktop smoke` | Start the built app, check it, then quit. Run `build` first. |
| `pnpm --filter @signtype/desktop e2e` | Build the app and run the Playwright tests |
| `pnpm --filter @signtype/desktop dist:mac` | Build installers for Apple silicon and Intel |
| `pnpm --filter @signtype/desktop dist:win` | Build the x64 installer on Windows |

The smoke and end-to-end checks need a display. Leave the keyboard and clipboard idle while they run. End-to-end tests use separate data folders, a simulated camera, and a stand-in for encrypted storage. The [real keyboard suite](e2e/windows-real.spec.ts) is restricted to disposable Windows runners.

To run the demo with a sample answer, use one of these commands. Quit the app and restart from a fresh shell to leave replay. Packaged apps ignore the replay flag.

**macOS**

```sh
SIGNTYPE_REPLAY=1 pnpm --filter @signtype/desktop dev
```

**PowerShell**

```powershell
$env:SIGNTYPE_REPLAY = "1"
pnpm --filter @signtype/desktop dev
```

**Command Prompt**

```bat
set SIGNTYPE_REPLAY=1
pnpm --filter @signtype/desktop dev
```

## Permissions on a Mac

- **Accessibility** allows SignPrism to detect a single key and paste the result into the app in front. During setup, select **Open Accessibility settings** and enable the app.
- **Camera** allows the panel to capture signing. The [media permission handler](src/main/mediaPermissions.ts) allows video only.
- **From source** macOS may list Electron or the terminal app that launched it. Check the name shown in System Settings. If a fresh ad hoc build loses access, check the permission for that build again.
- **Local installers** use an ad hoc signature with `CSC_IDENTITY_AUTO_DISCOVERY=false` and `CSC_NAME` unset. See the [signing instructions](../../README.md#signing-installers) before distributing a build.

## The sign key

Tap **Right Option** on macOS or **Right Control** on Windows to begin. Tap again to finish. A [tap](src/main/taps.ts) lasts up to 400 ms. Change the shortcut in **Settings → General**.

The [global keyboard hook](src/main/keyListener.ts) receives system-wide key events. It classifies them as shortcut keys, other keys, modifiers, or mouse events without saving what you type. If the hook is unavailable, try **Option-Shift-S** on macOS, **Alt+Shift+S** on Windows, or **Sign** from the app menu.

## Where its data is kept

The default [data folder](src/main/dataFolder.ts) is `~/Library/Application Support/SignPrism` on macOS or `%APPDATA%\SignPrism` on Windows. Source and installed builds with the same product name can share it. Use a separate OS account when testing changes to storage or deletion.

| File or folder | Contents |
| --- | --- |
| [settings.json](src/main/settingsStore.ts) | Preferences, app groups, names, sign mappings, and optional videophone settings. Treat this plain JSON as private. |
| [secrets.json](src/main/secrets.ts) | Encrypted invitation token and provider keys |
| [history.bin](src/main/history.ts) | Up to 50 encrypted text results and related metadata if history is enabled |
| [my-signs/](src/main/mySignClips.ts) | Up to three encrypted clips per sign added by signing it |

The app uses Electron’s `safeStorage` with Keychain on macOS or DPAPI on Windows. When encryption is unavailable, the encrypted stores skip the write. Windows also have local browser storage.

**Settings → Privacy → Delete my data from this computer** [clears local app data](src/main/forgetData.ts) and restarts setup. The action also affects an installed copy that shares the same data folder. It leaves remote service records and downloaded files in place.
