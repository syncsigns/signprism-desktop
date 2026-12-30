<img src="apps/desktop/resources/icon.png" alt="" width="88">

# SignPrism

**ASL dictation for macOS and Windows.** Click in a text field, tap a key, sign in American Sign Language (ASL), and tap again. SignPrism translates your signing into English and types it at your cursor. No microphone required.

You decide when to review the translation. You can also edit a draft, open it in your email app, or prepare a post. SignPrism never presses Enter after typing, sends email, or publishes a post for you.

[Try the demo](#try-the-demo) · [Use your own keys](#your-own-keys) · [Build an installer](#building) · [Contribute](CONTRIBUTING.md)

## Writing for the app you're in

With text processing enabled, SignPrism uses the active app to choose a writing style. Here's how the same signed request might read in three different apps.

| Where you're typing | Style | Example |
| --- | --- | --- |
| Mail or Outlook | **Email** | Could you please summarize the notes from Friday’s meeting? |
| ChatGPT or Copilot | **Prompt** | Summarize the notes from Friday’s meeting. |
| Messages or Slack | **Message** | Can you sum up Friday’s meeting notes? |

In **Settings → Contexts**, group your apps and choose a style, language, and review preference for each group. Choose **Exact** to keep the original English wording.

## Teach SignPrism your own signs

Add a **name sign**, a sign you use at home, or a regional variation in **Settings → Names**. Enter its meaning and choose **Sign it**. Use the sign in three short sentences. After each one, select the words the app used for your sign.

SignPrism can also learn from corrections you make during review. If it misreads a friend's name sign, correct the text and choose **Remember** when prompted. With text processing enabled, SignPrism can suggest or apply that correction next time. You can undo a change or remove what it learned.

## Write in other languages

Keep signing in ASL and choose from [27 language options beyond English](packages/core/src/shape/language.ts), including Spanish, French, Arabic, and Japanese. For example, you can set chat to Spanish and keep email in English. With **Always check**, you can review the original English, the Spanish translation, and a translation back into English before SignPrism types it.

## Choose a voice for your message

If your invitation includes spoken messages, choose **Message link** and turn on **Spoken version**. Pick a voice by its description, such as “Calm and professional” or “Relaxed and friendly.” Available voices are grouped under **Woman**, **Man**, and **Either**. You can change your choice at any time.

An outside speech service reads your approved English aloud in the voice you chose. Share the audio on its own or alongside your signing and text. You can also send it as voicemail if your invitation includes delivery. Message links and spoken versions stay in English.

## What you can run

This repository contains the **desktop app and shared TypeScript library** under the [MIT license](LICENSE). You can build, modify, and use them without a SyncSigns account. Sign-Speak provides ASL translation over the network.

| Your goal | What you need |
| --- | --- |
| Build, run tests, or try a sample translation | Source code, Node.js, and pnpm. The demo also uses your camera. |
| Translate ASL, type at the cursor, and prepare drafts | Your own Sign-Speak secret key or an active invitation |
| Adapt the writing style, apply learned corrections, or translate the English into another language | A [model key](#your-own-keys) or an invitation that covers text processing |
| Share a hosted message page, add a spoken version, or request voicemail delivery | A SignPrism invitation with the relevant feature enabled |

SyncSigns operates the browser app, invitations, message hosting, and delivery services separately. The source includes the desktop client for those services. It includes no server deployment, provider credentials, service credits, or entitlement to hosted access.

## Try the demo

Use **Node.js 22.12 or later** and **pnpm 10** (the workspace pins 10.8.0). Start in the directory containing `apps/`, `packages/`, and `pnpm-lock.yaml`. The first launch may download Electron.

**macOS**

```sh
pnpm install --frozen-lockfile
SIGNTYPE_REPLAY=1 pnpm --filter @signtype/desktop dev
```

**Windows PowerShell**

```powershell
pnpm install --frozen-lockfile
$env:SIGNTYPE_REPLAY = "1"
pnpm --filter @signtype/desktop dev
```

1. Find SignPrism in the Mac menu bar or Windows system tray. Choose **Always check** during setup to review every result before typing.
2. Open a blank note and click where the text should go. Tap **Right Option** on a Mac or **Right Control** on Windows. You can also choose **Sign** from the menu.
3. Allow Camera access, sign a short message, then tap the same key again. Each video clip can be up to 30 seconds.
4. Look for the sample **“I can meet on Friday. Please send the forms before then.”** Edit it or approve it to try typing into your note.

Replay uses the camera and the real typing controls. It returns the [same example](apps/desktop/src/renderer/panel/replay.ts) for every clip and sends no signing to Sign-Speak. Only a source build can run in replay.

On a Mac, enable **Accessibility** for typing and single-key shortcuts. Until then, use **Option-Shift-S** and paste from the clipboard. See the [desktop guide](apps/desktop/README.md) for permissions and shortcuts.

## Your own keys

Quit the demo. Open a fresh terminal so the replay setting is clear, then run the app normally.

```sh
pnpm --filter @signtype/desktop dev
```

1. Choose **Add my own key** below the invitation box, or open **Settings → Your own keys** from the menu bar or tray.
2. Paste your **Sign-Speak secret key** (not a publishable key) and choose **Save**. You can now translate without an invitation. The app checks the key the next time you sign.
3. Optionally add an **Anthropic key** for writing styles, learned corrections, and other languages. Without a model key, an active invitation can cover text processing. With neither, you get the English as translated by Sign-Speak.
4. If you also have an invitation, choose **Use my own keys** to switch translation to your account.

Enter keys in Settings only. The desktop build requires no `.env` file. The [main process](apps/desktop/src/main/secrets.ts) encrypts saved credentials with Electron’s `safeStorage` and sends each key only to its provider. If encryption is unavailable, the app refuses to save the key.

**Usage costs.** Providers bill your own accounts for requests made with your keys. If a live translation fails after it starts, the app can send the recorded clip once as a fallback. Sign-Speak may bill for both requests.

## Review and privacy

- **Check important details.** Translation can miss words or change meaning. A yellow underline flags uncertain text. Replay the clip and edit names, numbers, and dates before sharing. SignPrism does not replace an interpreter.
- **Choose by app.** In Settings, choose **Type right away**, **Check when unsure**, or **Always check** for each group of apps. The panel identifies the group by name and color.
- **Camera and text.** The app requests video only, never microphone access. Hand tracking runs locally. Real translation sends video to Sign-Speak. Review the in-app video notice before signing, including how the provider may retain and use clips. Optional text processing sends the text and relevant context to the model service.
- **Local data.** Text history and correction sharing are off by default. If enabled, history stores up to 50 encrypted results. Adding a sign by signing it also saves up to three encrypted clips locally. See [what the app stores](apps/desktop/README.md#where-its-data-is-kept).
- **Shared links.** Anyone with a message link can open it. Review the selected video, text, and spoken version before creating a link. Voicemail delivery requires a separate confirmation and uses your message allowance.

## Building

Run these commands at the workspace root. The `@signtype/` package names and `SIGNTYPE_REPLAY` setting use the project’s original name.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm --filter @signtype/desktop build
```

The build writes files to `apps/desktop/out`. Use `dev` to run from source or build an installer to get a standalone app. Installers go in `apps/desktop/release`.

### macOS

To build locally without a signing certificate, run the following command on a Mac with no explicit signing identity set.

```sh
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm --filter @signtype/desktop dist:mac
```

The build makes and verifies an ad hoc signature for each app. Expect `NOT NOTARIZED` for this local build. Open the disk image for your Mac and drag SignPrism to Applications.

| About This Mac | Disk image |
| --- | --- |
| Apple silicon | `SignPrism-0.0.0-mac-arm64.dmg` |
| Intel processor | `SignPrism-0.0.0-mac-x64.dmg` |

### Windows

Run on Windows x64 so the native app detection helper is installed for the correct platform.

```sh
pnpm --filter @signtype/desktop dist:win
```

Open `SignPrism-0.0.0-win-x64.exe`. Windows on Arm and Linux desktop builds are outside the current test matrix.

### Signing installers

For distribution, use your own signing identity. On macOS, run `pnpm --filter @signtype/desktop dist:mac` with automatic discovery enabled. The build can select a certificate from the keychain. Set `CSC_NAME` to choose one. Notarization requires a Developer ID Application identity and an `APPLE_KEYCHAIN_PROFILE` for `notarytool`. On Windows, the installer is unsigned unless you configure `WIN_CSC_LINK`. Keep certificates and credentials outside the repository.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Every result starts with “I can meet on Friday” | Quit SignPrism and restart without `SIGNTYPE_REPLAY`. In PowerShell, run `Remove-Item Env:SIGNTYPE_REPLAY` or open a new terminal. |
| The panel asks for an invitation | Choose **Add my own key**, or start the source demo above. Packaged apps ignore the replay setting. |
| The shortcut does nothing | Try **Sign** from the menu. Check Accessibility on macOS or choose a different shortcut in Settings. |
| The text stays on the clipboard | Return to the destination field and paste. Check the [typing permissions](apps/desktop/README.md#permissions-on-a-mac). |
| The installer is missing | The `build` command only compiles the app. Run the matching `dist:mac` or `dist:win` command on the target system. |

## Removing SignPrism

In **Settings → Privacy**, choose **Delete my data from this computer** to clear local data. This does not revoke keys at the provider or remove copies you shared.

- **Mac** — Quit from the menu bar and move SignPrism from Applications to the Trash. You can remove its Camera and Accessibility permissions in System Settings.
- **Windows** — Uninstall SignPrism from **Settings → Apps**. The uninstaller also offers to delete local data.

## Working on the code

Start with the [contributor guide](CONTRIBUTING.md) or the [desktop architecture](apps/desktop/README.md). For private reports, see [Security](SECURITY.md).

| Path | Responsibility |
| --- | --- |
| [apps/desktop](apps/desktop) | Electron app, keyboard shortcuts, clipboard, permissions, settings, and installers |
| [packages/core/src](packages/core/src) | Video capture, live sessions, translation, text processing, and React panels |
| [Backend implementations](packages/core/src/backend) | Saved examples, direct provider access, and the invitation client |

SyncSigns built SignPrism for Sign-Speak’s IRIS 5 Hackathon in December 2026.

## License

SignPrism’s source code is [MIT licensed](LICENSE). Preserve the copyright and license notice when redistributing it. [MediaPipe](packages/core/assets/mediapipe/README.md) and [Inter](packages/core/assets/inter/README.md) retain their own licenses. The keyboard hook bundles libuiohook under LGPL v3. Its [notice and license files](apps/desktop/resources/licenses/libuiohook) ship with the desktop app.

## Name and logo

SyncSigns reserves the SignPrism name and logo separately from the MIT-licensed code. For your own distribution, use a distinct name and icon. Update [brand.ts](packages/core/src/brand.ts), the [mark](packages/core/assets/signprism-mark.svg), [AppMark.tsx](packages/core/src/ui/theme/AppMark.tsx), and the [desktop icons](apps/desktop/resources). See [the fork checklist](CONTRIBUTING.md#distributing-a-fork) for app identifiers and service settings.
