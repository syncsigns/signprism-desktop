import { readFileSync } from "node:fs";
import { join } from "node:path";
import { brandFrom } from "@signtype/core";
import { describe, expect, test } from "vitest";
import { BRAND_KEYS, brandAtBuild, useBuiltBrand } from "./builtBrand";

// Final desktop review M5: a packaged app took its name, address and server from the environment it was started in,
// while its installer's name and the uninstaller's folder came from the build's.
describe("the brand a packaged app runs with is the one it was built with", () => {
  test("the build keeps only the brand's own settings that are set", () => {
    expect(brandAtBuild({ STT_NAME: "Handsy", STT_ADDRESS: " ", PATH: "/bin", SIGNSPEAK_PRIVATE_KEY: "made-up" })).toEqual({ STT_NAME: "Handsy" });
    expect(Object.keys(brandAtBuild(Object.fromEntries(BRAND_KEYS.map((k) => [k, "x"]))))).toEqual([...BRAND_KEYS]);
  });

  test("packaged: the run's own brand settings give way to the build's, and the rest of the environment is left alone", () => {
    const env: Record<string, string | undefined> = { STT_ADDRESS: "elsewhere.example", STT_NAME: "Other", PATH: "/bin" };
    useBuiltBrand(env, { STT_NAME: "Handsy" }, true);
    expect(env).toEqual({ STT_NAME: "Handsy", PATH: "/bin" });
    expect(brandFrom(env).address).toBe(brandFrom({}).address);
    expect(brandFrom(env).name).toBe("Handsy");
  });

  test("in development and the e2e run (not packaged) the environment still works", () => {
    const env: Record<string, string | undefined> = { STT_ADDRESS: "elsewhere.example" };
    useBuiltBrand(env, { STT_NAME: "Handsy" }, false);
    expect(env).toEqual({ STT_ADDRESS: "elsewhere.example" });
  });

  test("every setting the brand reads is one the build keeps", () => {
    const source = readFileSync(join(__dirname, "../../../../packages/core/src/brand.ts"), "utf8");
    const read = [...source.matchAll(/"(STT_[A-Z_]+)"/g)].map((m) => m[1]);
    expect(new Set(read)).toEqual(new Set(BRAND_KEYS));
  });

  test("it runs before anything reads the brand: the first import of the main process", () => {
    const index = readFileSync(join(__dirname, "index.ts"), "utf8");
    expect(index.match(/^import .*$/m)?.[0]).toBe('import "./builtBrand.run";');
    const config = readFileSync(join(__dirname, "../../electron.vite.config.ts"), "utf8");
    expect(config).toMatch(/__STT_BUILT_BRAND__: JSON\.stringify\(brandAtBuild\(process\.env\)\)/);
  });
});
