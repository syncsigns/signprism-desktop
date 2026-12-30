// The brand a packaged app runs with: the name, attribution, address (and so the server it uses at first) and the
// download addresses the build was made with, as its installer's name and its uninstaller's folder are (final desktop
// review M5). Not packaged (development, the e2e run), the environment it runs in still works.

/** The settings brand.ts reads (core's brand.ts; a test holds the two lists together). */
export const BRAND_KEYS = ["STT_NAME", "STT_ATTRIBUTION", "STT_ADDRESS", "STT_DEMO_VIDEO", "STT_MAC_DOWNLOAD", "STT_WINDOWS_DOWNLOAD"] as const;

type Env = Record<string, string | undefined>;

/** At build time: the brand's own settings that are set, and nothing else of the build's environment. */
export function brandAtBuild(env: Readonly<Env>): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const key of BRAND_KEYS) {
    const value = env[key];
    if (value?.trim()) kept[key] = value;
  }
  return kept;
}

/** At run time, before anything reads the brand: packaged, the build's settings take the place of the run's own. */
export function useBuiltBrand(env: Env, built: Readonly<Record<string, string>>, packaged: boolean): void {
  if (!packaged) return;
  for (const key of BRAND_KEYS) delete env[key];
  for (const key of BRAND_KEYS) if (built[key] !== undefined) env[key] = built[key];
}
