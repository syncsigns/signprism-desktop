import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { onThrowaway, refuseUnlessThrowaway } from "./throwaway";

/** What GitHub's own Windows runner sets. */
const GITHUB = { GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "github-hosted" };

describe("the scripts that use the real keyboard, clipboard, installer and registry", () => {
  test("refuse on a Mac, even on GitHub", () => {
    expect(() => refuseUnlessThrowaway("darwin", GITHUB)).toThrow(/only on GitHub's throwaway Windows machine/);
  });

  test("refuse on Windows outside GitHub's runner", () => {
    expect(() => refuseUnlessThrowaway("win32", {})).toThrow(/only on GitHub's throwaway Windows machine/);
    expect(() => refuseUnlessThrowaway("win32", { GITHUB_ACTIONS: "1" })).toThrow();
    expect(() => refuseUnlessThrowaway("win32", { GITHUB_ACTIONS: "TRUE" })).toThrow();
  });

  test("refuse on a person's own Windows PC with GITHUB_ACTIONS set by hand, or on a runner of their own", () => {
    expect(() => refuseUnlessThrowaway("win32", { GITHUB_ACTIONS: "true" })).toThrow(/only on GitHub's throwaway Windows machine/);
    expect(() => refuseUnlessThrowaway("win32", { GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "self-hosted" })).toThrow();
  });

  test("refuse on Linux", () => {
    expect(() => refuseUnlessThrowaway("linux", GITHUB)).toThrow();
  });

  test("run on Windows on GitHub's runner", () => {
    expect(() => refuseUnlessThrowaway("win32", GITHUB)).not.toThrow();
  });
});

describe("the desktop driver for the Windows run (e2e/windows/desktop.ts and desktop.ps1)", () => {
  test("refuses on this machine before running anything", async () => {
    const { desk, tap, setClipboard } = await import("../../e2e/windows/desktop");
    if (onThrowaway(process.platform, process.env)) return;
    expect(() => desk("front")).toThrow(/only on GitHub's throwaway Windows machine/);
    expect(() => tap("RControl")).toThrow(/only on GitHub's throwaway Windows machine/);
    expect(() => setClipboard("x")).toThrow(/only on GitHub's throwaway Windows machine/);
  });

  test("desktop.ps1 refuses by itself, before it compiles or touches anything", () => {
    const script = readFileSync(join(__dirname, "../../e2e/windows/desktop.ps1"), "utf8");
    const refusal = script.indexOf('if ($env:GITHUB_ACTIONS -ne "true" -or $env:RUNNER_ENVIRONMENT -ne "github-hosted" -or [Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT)');
    expect(refusal).toBeGreaterThan(0);
    expect(script.indexOf("exit 2", refusal)).toBeGreaterThan(refusal);
    for (const later of ["Add-Type", "Set-Clipboard", "Get-Clipboard", "Start-Process", "SigntypeDesk"]) {
      expect(script.indexOf(later)).toBeGreaterThan(refusal);
    }
  });
});

describe("the installed app's check (scripts/windows/installed.mts)", () => {
  test("refuses on this machine before it installs, starts or changes anything", () => {
    if (onThrowaway(process.platform, process.env)) return;
    const out = spawnSync(process.execPath, ["--import", "tsx", join(__dirname, "installed.mts"), "nowhere", "nowhere"], {
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", ...GITHUB },
      timeout: 30_000,
    });
    expect(out.status).not.toBe(0);
    expect(out.stderr).toContain("only on GitHub's throwaway Windows machine");
    expect(out.stdout).not.toContain("installs silently");
  });
});
