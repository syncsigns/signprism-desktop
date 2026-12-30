import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Plugin } from "vite";
import { NOTICES_BUILT, NOTICES_PACKED, packageDirOf, readNotice, renderNotices, shippedDependencies, thirdPartyNotices } from "./notices";
import type { Notice } from "./notices";

// Final desktop review I1: the installers shipped bundled MIT and Apache-2.0 code without its notices.

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "signtype-notices-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** A made-up package in a folder: its package.json, and the files given (CRLF where a test wants it). */
function pkg(dir: string, json: Record<string, unknown>, files: Record<string, string> = {}) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify(json));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

const MIT = (who: string) => `MIT License\n\nCopyright (c) 2020 ${who}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy.\n`;

describe("the package a bundled module came from", () => {
  test.each([
    ["/w/node_modules/.pnpm/made-up@1.0.0/node_modules/made-up/dist/index.js", "/w/node_modules/.pnpm/made-up@1.0.0/node_modules/made-up"],
    ["/w/node_modules/.pnpm/@made+up@2.0.0/node_modules/@made/up/lib/a.js", "/w/node_modules/.pnpm/@made+up@2.0.0/node_modules/@made/up"],
    ["C:\\w\\node_modules\\made-up\\index.js", "C:/w/node_modules/made-up"],
    ["\0/w/node_modules/made-up/index.js?commonjs-module", "/w/node_modules/made-up"],
    ["/w/node_modules/outer/node_modules/inner/index.js", "/w/node_modules/outer/node_modules/inner"],
  ])("%s", (id, dir) => {
    expect(packageDirOf(id)).toBe(dir);
  });

  test("the app's own code and the workspace's packages are none", () => {
    expect(packageDirOf("/w/open/apps/desktop/src/main/index.ts")).toBeNull();
    expect(packageDirOf("/w/open/packages/core/src/brand.ts")).toBeNull();
    expect(packageDirOf("\0commonjsHelpers.js")).toBeNull();
  });
});

describe("one package's notice", () => {
  test("its version, license, copyright lines and every license and NOTICE file, with LF line ends", () => {
    const dir = pkg(join(root, "made-up"), { name: "made-up", version: "1.2.3", license: "Apache-2.0" }, {
      "LICENSE.txt": "Apache License\r\nVersion 2.0\r\n\r\nCopyright 2019 Made Up Inc.\r\n",
      NOTICE: "Made Up\r\nCopyright 2019 Made Up Inc.\r\n(c) You must retain the copyright notice.\r\ncopyright license to reproduce\r\nCopyright [yyyy] [name of copyright owner]\r\n",
      "README.md": "not a license",
    });
    const n = readNotice(dir);
    expect(n).toMatchObject({ name: "made-up", version: "1.2.3", license: "Apache-2.0", copyright: ["Copyright 2019 Made Up Inc."] });
    expect(n.texts.map((t) => t.file)).toEqual(["LICENSE.txt", "NOTICE"]);
    for (const t of n.texts) expect(t.text).not.toContain("\r");
  });

  test("the license field in its older forms; none at all is said", () => {
    expect(readNotice(pkg(join(root, "a"), { name: "a", version: "1", license: { type: "MIT" } })).license).toBe("MIT");
    expect(readNotice(pkg(join(root, "b"), { name: "b", version: "1", licenses: [{ type: "MIT" }, { type: "Apache-2.0" }] })).license).toBe("MIT OR Apache-2.0");
    expect(readNotice(pkg(join(root, "c"), { name: "c", version: "1" })).license).toBe("not stated");
  });
});

describe("the file", () => {
  const a: Notice = { name: "alpha", version: "1.0.0", license: "MIT", copyright: ["Copyright (c) 2020 A"], texts: [{ file: "LICENSE", text: "MIT text" }] };
  const b: Notice = { name: "beta", version: "2.0.0", license: "ISC", copyright: [], texts: [] };

  test("the same packages give the same file, whatever order they were found in, each once", () => {
    const one = renderNotices([a, b]);
    expect(renderNotices([b, a, a])).toBe(one);
    expect(one.indexOf("alpha 1.0.0")).toBeLessThan(one.indexOf("beta 2.0.0"));
    expect(one.match(/alpha 1\.0\.0/g)).toHaveLength(1);
    expect(one).not.toContain("\r");
    expect(one.endsWith("\n")).toBe(true);
  });

  test("a package with no license file says so, and keeps its license and copyright", () => {
    const text = renderNotices([a, b]);
    expect(text).toContain("License: ISC\n\nThis package comes with no license file");
    expect(text).toContain("License: MIT\nCopyright (c) 2020 A\n\n--- LICENSE ---\n\nMIT text");
  });
});

describe("the packages packed as they are in node_modules", () => {
  test("the app's dependencies and theirs, found as Node finds them; one not installed is left out", () => {
    const app = pkg(join(root, "app"), { name: "app", dependencies: { listener: "1" } });
    pkg(join(app, "node_modules", "listener"), { name: "listener", version: "1.0.0", dependencies: { helper: "1", nested: "1" }, optionalDependencies: { absent: "1" } });
    pkg(join(app, "node_modules", "listener", "node_modules", "nested"), { name: "nested", version: "3.0.0" });
    // Hoisted, above the app.
    pkg(join(root, "node_modules", "helper"), { name: "helper", version: "2.0.0" });
    const names = shippedDependencies(app).map((d) => readNotice(d).name).sort();
    expect(names).toEqual(["helper", "listener", "nested"]);
  });
});

describe("the build's plugin", () => {
  test("the three builds add what their bundles hold to one file, with the packed packages and the extra files", () => {
    const app = pkg(join(root, "app"), { name: "app", dependencies: { listener: "1" } });
    pkg(join(app, "node_modules", "listener"), { name: "listener", version: "1.0.0" }, { LICENSE: MIT("Listener People") });
    const bundled = pkg(join(root, "node_modules", "bundled"), { name: "bundled", version: "4.0.0", license: "MIT" }, { LICENSE: MIT("Bundled People") });
    const written: Record<string, string> = {};
    const extra: Notice = { name: "Pinned files", version: "", license: "Apache-2.0", copyright: [], texts: [{ file: "LICENSE", text: "Apache text" }] };
    const plugin = thirdPartyNotices({ appDir: app, extra: [extra], write: (path, text) => void (written[path] = text) });
    const run = (p: Plugin, ids: string[]) => {
      const generate = p.generateBundle as (o: unknown, b: unknown) => void;
      generate.call({}, {}, { "index.js": { type: "chunk", modules: Object.fromEntries(ids.map((id) => [id, {}])) }, "a.css": { type: "asset" } });
      (p.closeBundle as () => void).call({});
    };
    run(plugin(), [join(app, "src", "main.ts"), join(bundled, "index.js")]);
    run(plugin(), [join(app, "src", "preload.ts")]);
    const text = written[join(app, NOTICES_BUILT)]!;
    for (const part of ["bundled 4.0.0", "Copyright (c) 2020 Bundled People", "listener 1.0.0", "Copyright (c) 2020 Listener People", "Pinned files", "Apache text"]) expect(text).toContain(part);
    expect(NOTICES_PACKED).toBe("licenses/THIRD-PARTY-NOTICES.txt");
  });

  test("the main, preload and renderer builds each run it, from one call", () => {
    const config = readFileSync(join(__dirname, "..", "electron.vite.config.ts"), "utf8");
    expect(config).toMatch(/const notices = thirdPartyNotices\(/);
    expect(config.match(/plugins: \[[^\]]*notices\(\)/g)).toHaveLength(3);
  });
});
