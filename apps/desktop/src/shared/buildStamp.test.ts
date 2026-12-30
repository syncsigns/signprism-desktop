import { describe, expect, test } from "vitest";
import { strings } from "@signtype/core";
import { buildLines } from "./buildStamp";

const when = (iso: string) => `on ${iso.slice(0, 10)}`;

describe("the lines in settings that say which build this is", () => {
  test("the version, then the commit and when it was built", () => {
    expect(buildLines({ version: "0.0.0", commit: "d3783df", at: "2026-12-28T20:05:00.000Z" }, when)).toEqual([
      strings.settings.build.version("0.0.0"),
      strings.settings.build.made("d3783df", "on 2026-12-28"),
    ]);
    expect(strings.settings.build.version("0.0.0")).toContain("0.0.0");
    expect(strings.settings.build.made("d3783df", "on 2026-12-28")).toContain("d3783df");
    expect(strings.settings.build.made("d3783df", "on 2026-12-28")).toContain("on 2026-12-28");
  });

  test("with no commit, the second line still says when", () => {
    const [, made] = buildLines({ version: "0.0.0", at: "2026-12-28T20:05:00.000Z" }, when);
    expect(made).toBe(strings.settings.build.made(undefined, "on 2026-12-28"));
    expect(made).toContain("on 2026-12-28");
    expect(made).not.toContain("undefined");
  });

  test("an app run without a build (development) has no lines", () => {
    expect(buildLines(undefined, when)).toEqual([]);
  });
});
