# Reporting a security or privacy issue

Please keep the details private. If the repository offers **Security → Report a vulnerability**, use that form. Otherwise, ask a maintainer for a private contact channel before sharing any details. A public request for contact should contain only that request.

Include the affected version or commit, operating system, the mode you used (replay, your own keys, or invitation), the impact, and the smallest steps that reproduce the problem with synthetic data. Describe any unexpected network request by destination and data type. Omit the request body and authorization headers.

**Never attach** credentials, invitation codes, private links, real signing footage, transcripts, phone numbers, or your app data folder. Review screenshots, logs, and test artifacts before sharing.

## If a credential was exposed

Revoke or rotate the key with its provider. Remove the old key in **Settings → Your own keys**. For an exposed invitation or message link, contact the operator privately and remove any affected shared message you control. Deleting local files alone cannot invalidate a shared link or a provider key.

## Working safely

- Use the [replay demo](README.md#try-the-demo) and local fakes for development. Keep secrets out of source, build settings, and tests.
- Source builds can access the same data directory as the installed app. Review code before granting Camera or Accessibility access. Use a separate OS account to isolate unfamiliar changes.
- Inspect a change to [credential storage](apps/desktop/src/main/secrets.ts), the [window API](apps/desktop/src/preload/api.ts), or [service connections](apps/desktop/src/main/connection.ts) for effects on both local data and network requests.
