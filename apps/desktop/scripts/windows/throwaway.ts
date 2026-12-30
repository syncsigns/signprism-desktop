// The scripts and tests that use the real keyboard, clipboard, installer and registry run only on GitHub's Windows
// machine, which is thrown away after each run. Anywhere else (a person's own computer above all) they refuse before
// doing anything.

export function refuseUnlessThrowaway(platform: NodeJS.Platform, env: Readonly<Record<string, string | undefined>>): void {
  if (onThrowaway(platform, env)) return;
  throw new Error(
    "This uses the real keyboard, clipboard, installer and registry, so it runs only on GitHub's throwaway Windows machine " +
      "(Windows, with GITHUB_ACTIONS=true and RUNNER_ENVIRONMENT=github-hosted). Nothing was done.",
  );
}

/**
 * Whether this is GitHub's throwaway Windows machine: Windows, in a GitHub Actions run, on a runner GitHub hosts (a
 * runner of one's own, or GITHUB_ACTIONS set by hand on a person's PC, is not thrown away).
 */
export function onThrowaway(platform: NodeJS.Platform, env: Readonly<Record<string, string | undefined>>): boolean {
  return platform === "win32" && env.GITHUB_ACTIONS === "true" && env.RUNNER_ENVIRONMENT === "github-hosted";
}
