import { describe, expect, test } from "vitest";
import { buildStamp } from "./build-stamp";

const NOW = new Date("2026-12-28T20:05:00.000Z");

describe("the build's stamp, for the line in settings that says which build this is", () => {
  test("the version, the commit it was built from and when", () => {
    const git = (args: string) => (args.startsWith("rev-parse") ? "d3783df\n" : "");
    expect(buildStamp({ version: "0.0.0", git, now: NOW })).toEqual({ version: "0.0.0", commit: "d3783df", at: "2026-12-28T20:05:00.000Z" });
  });

  test("built with changes that are in no commit: the commit carries a plus", () => {
    const git = (args: string) => (args.startsWith("rev-parse") ? "d3783df\n" : " M src/main/index.ts\n");
    expect(buildStamp({ version: "0.0.0", git, now: NOW }).commit).toBe("d3783df+");
  });

  test("built from files with no git beside them (a downloaded copy of the source): no commit, and the build still works", () => {
    const git = () => {
      throw new Error("not a git repository");
    };
    expect(buildStamp({ version: "0.0.0", git, now: NOW })).toEqual({ version: "0.0.0", at: "2026-12-28T20:05:00.000Z" });
  });

  test("an answer from git that is no commit is not shown as one", () => {
    const git = (args: string) => (args.startsWith("rev-parse") ? "fatal: needed a single revision\n" : "");
    expect(buildStamp({ version: "0.0.0", git, now: NOW }).commit).toBeUndefined();
  });
});
