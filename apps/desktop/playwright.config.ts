// The desktop app's own tests, through Playwright's Electron launcher: `pnpm --filter @signtype/desktop e2e` builds
// the app and runs it from source. The run watches no real key, registers no global key with the system, and the
// camera is Chromium's fake one (e2e/launch.ts), so it asks this computer for no permission. A window appears briefly
// for each test. Not part of `pnpm check`: it needs a display.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  outputDir: "test-results",
});
