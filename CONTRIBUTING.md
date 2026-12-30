# Contributing to SignPrism

You can work on the desktop app and shared library with no invitation, provider account, or signing certificate. Start with the [replay demo](README.md#try-the-demo). For work on a fork you haven't reviewed, use a separate OS account without saved keys. Source builds can use the same app data as an installed copy.

## Find the right module

| Change | Start here |
| --- | --- |
| Keyboard, focus, or pasting | [Desktop main process](apps/desktop/src/main) and [desktop guide](apps/desktop/README.md) |
| What a window can request | [Preload API](apps/desktop/src/preload/api.ts) and [IPC handlers](apps/desktop/src/main/ipc.ts) |
| Camera and live translation | [Recorder](packages/core/src/recorder), [live sessions](packages/core/src/live), and [session state](packages/core/src/session) |
| Translation provider or test double | [Backend interface](packages/core/src/types.ts) and [implementations](packages/core/src/backend) |
| Style, review, and destinations | [Text processing](packages/core/src/shape), [panels](packages/core/src/ui), and [destinations](packages/core/src/destinations) |
| Labels and accessibility | [UI strings](packages/core/src/copy/strings.ts) and [copy checks](packages/core/src/copy/guard.ts) |

Keep the core independent of Electron. Use [replay](packages/core/src/backend/replay.ts) or a local fake for provider behavior. Add a focused test beside the code you change. For a bug, reproduce it in the test before changing the implementation.

## Run the checks

Use the workspace root, Node.js 22.12 or newer, and pnpm 10.8.0. The tests use synthetic input and local servers. Allow loopback connections to `127.0.0.1`.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm --filter @signtype/desktop build
```

For a faster pass, run `pnpm --filter @signtype/core test` or `pnpm --filter @signtype/desktop test`. If you change window behavior, see the [desktop commands](apps/desktop/README.md#commands) for the smoke and end-to-end tests. They open windows and need a display.

## Review the change

- Keep feedback visual and give controls accessible names. Check keyboard navigation, focus after actions, high contrast, and reduced motion. Pair color with text or another visible cue.
- Keep user-facing text in the shared strings file. Use direct language about signing and translation. Keep the signer in control of reviews and sharing.
- Request video only. Use made-up examples in tests and issue reports. Exclude real signing footage, transcripts, phone numbers, links, keys, and local app data.
- Keep saved credentials in the main process. Document any new data sent over the network or saved locally.
- For a pull request, describe the user-visible change, how to reproduce it, and which commands and operating systems you checked. Use the [security reporting instructions](SECURITY.md) for sensitive findings.

## Distributing a fork

1. Choose a new product name and replace the [mark and icons](README.md#name-and-logo). The desktop build reads `STT_NAME`, `STT_ATTRIBUTION`, and `STT_ADDRESS` from the build environment. These settings are public. See [brand settings](packages/core/src/brand.ts) and [build settings](apps/desktop/src/main/builtBrand.ts).
2. Set your own URL scheme in the brand defaults and app ID in [builder-config.ts](apps/desktop/build/builder-config.ts). Verify deep links, the data directory, installation, and uninstall behavior alongside any existing SignPrism install.
3. Review the [connection choices](apps/desktop/src/main/connection.ts). Keep the direct key path available. Remove integrations you don't operate or configure a compatible service you control. Changing the address alone does not deploy a server or grant access to SyncSigns services.
4. Keep the [MIT notice](LICENSE) and the bundled third-party notices. Use your own signing credentials when distributing installers.
