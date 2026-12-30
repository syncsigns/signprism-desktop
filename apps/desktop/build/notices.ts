// The third-party notices that ship with the app (final desktop review I1): every package whose code is bundled into
// the main, preload or renderer build, and every package packed as it is in node_modules (the key listener and what it
// needs), each with its version, its license, the copyright lines of its license file, the license text, and its
// NOTICE file where it has one. Made at build time from the packages on this computer: no network, and the same
// packages give the same file, byte for byte. electron.vite.config.ts writes it; builder-config.ts packs it beside
// libuiohook's licenses; after-pack.ts refuses an app without it.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Plugin } from "vite";

export const NOTICES_FILE = "THIRD-PARTY-NOTICES.txt";
/** Where the build writes it (left out of the asar), and where the packed app has it, beside licenses/libuiohook. */
export const NOTICES_BUILT = `out/licenses/${NOTICES_FILE}`;
export const NOTICES_PACKED = `licenses/${NOTICES_FILE}`;

/** One package's part of the file. */
export interface Notice {
  name: string;
  version: string;
  license: string;
  copyright: string[];
  /** The license files, and NOTICE files, by file name, with LF line ends. */
  texts: { file: string; text: string }[];
}

/** Files read in the package folder for its license, and for its NOTICE. */
const LICENSE_FILE = /^(licen[cs]e|copying|unlicense)([-._].*)?$/i;
const NOTICE_FILE = /^notice([-._].*)?$/i;
/** "Copyright 2020 …", "Copyright (c) …", "© 2020 …", "(c) 2020 …": not the license's own words about copyright. */
const COPYRIGHT_LINE = /^\s*(Copyright\s+(\([cC]\)|©|\d{4}|[A-Z])|COPYRIGHT\s|©\s*\d{4}|\([cC]\)\s*\d{4})/;

/**
 * The folder of the package a bundled module came from: the path up to and with the package after its last
 * node_modules (a scoped one has two parts). Null for the app's own code and the workspace's packages.
 */
export function packageDirOf(moduleId: string): string | null {
  const path = moduleId.replace(/^\0/, "").replace(/[?#].*$/, "").replace(/\\/g, "/");
  const at = path.lastIndexOf("/node_modules/");
  if (at < 0) return null;
  const rest = path.slice(at + "/node_modules/".length).split("/");
  const parts = rest[0]?.startsWith("@") ? 2 : 1;
  if (rest.length < parts || !rest[parts - 1]) return null;
  return `${path.slice(0, at)}/node_modules/${rest.slice(0, parts).join("/")}`;
}

const lf = (text: string) => text.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trim();

function licenseOf(pkg: Record<string, unknown>): string {
  const field = pkg.license ?? pkg.licenses;
  if (typeof field === "string") return field;
  if (Array.isArray(field)) return field.map((l) => (typeof l === "string" ? l : String((l as { type?: unknown }).type ?? ""))).filter(Boolean).join(" OR ");
  if (field && typeof field === "object" && typeof (field as { type?: unknown }).type === "string") return (field as { type: string }).type;
  return "not stated";
}

/** A package's notice, read from its folder. */
export function readNotice(dir: string): Notice {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>;
  const files = readdirSync(dir)
    .filter((f) => (LICENSE_FILE.test(f) || NOTICE_FILE.test(f)) && statSync(join(dir, f)).isFile())
    .sort((a, b) => (LICENSE_FILE.test(a) === LICENSE_FILE.test(b) ? (a < b ? -1 : a > b ? 1 : 0) : LICENSE_FILE.test(a) ? -1 : 1));
  const texts = files.map((file) => ({ file, text: lf(readFileSync(join(dir, file), "utf8")) }));
  return { name: String(pkg.name ?? dir), version: String(pkg.version ?? ""), license: licenseOf(pkg), copyright: copyrightIn(texts), texts };
}

/** The copyright lines of the texts, each once; the Apache license's own blank form ("Copyright [yyyy] ...") is not one. */
const copyrightIn = (texts: { text: string }[]) => [
  ...new Set(texts.flatMap((t) => t.text.split("\n").filter((l) => COPYRIGHT_LINE.test(l) && !l.includes("[yyyy]")).map((l) => l.trim()))),
];

/** The notice of files copied into the build that come from no package's code: named, with their license files. */
export function filesNotice(name: string, version: string, license: string, files: string[]): Notice {
  const texts = files.map((path) => ({ file: path.split(/[\\/]/).pop()!, text: lf(readFileSync(path, "utf8")) }));
  return { name, version, license, copyright: copyrightIn(texts), texts };
}

/**
 * The packages packed as they are in node_modules: the app's dependencies, and theirs, found the way Node finds them
 * (each folder's node_modules, then its parents'). A dependency that is not installed (an optional one) is left out.
 */
export function shippedDependencies(appDir: string): string[] {
  const found = new Set<string>();
  const visit = (from: string, deps: Record<string, unknown>) => {
    for (const name of Object.keys(deps)) {
      let dir: string | null = null;
      for (let d = from; ; d = dirname(d)) {
        const candidate = join(d, "node_modules", name);
        if (existsSync(join(candidate, "package.json"))) {
          dir = realpathSync(candidate);
          break;
        }
        if (dirname(d) === d) break;
      }
      if (!dir || found.has(dir)) continue;
      found.add(dir);
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { dependencies?: Record<string, unknown>; optionalDependencies?: Record<string, unknown> };
      visit(dir, { ...pkg.dependencies, ...pkg.optionalDependencies });
    }
  };
  const app = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")) as { dependencies?: Record<string, unknown> };
  visit(appDir, app.dependencies ?? {});
  return [...found];
}

const RULE = "=".repeat(78);

/** The file: every notice once (by name and version), in order of name then version, with LF line ends. */
export function renderNotices(notices: Notice[]): string {
  const seen = new Map<string, Notice>();
  for (const n of notices) seen.set(`${n.name}@${n.version}`, n);
  const sorted = [...seen.values()].sort((a, b) => (a.name === b.name ? (a.version < b.version ? -1 : 1) : a.name < b.name ? -1 : 1));
  const parts = [
    "Third-party notices",
    "",
    "This app includes the software below. Each part gives its version, its license, the copyright lines of its",
    "license file, and the full text of its license and of its NOTICE file where it has one.",
  ];
  for (const n of sorted) {
    parts.push("", RULE, `${n.name}${n.version ? ` ${n.version}` : ""}`, `License: ${n.license}`);
    for (const line of n.copyright) parts.push(line);
    if (n.texts.length === 0) parts.push("", "This package comes with no license file; its package.json names the license above.");
    for (const t of n.texts) parts.push("", `--- ${t.file} ---`, "", t.text);
  }
  return `${parts.join("\n")}\n`;
}

/**
 * The build's plugin, one per build (main, preload, renderer) from one call, so the three share what they found: each
 * build adds the packages its bundle holds, and writes the whole file again when it is done. `extra` is for files the
 * build copies in that come from no package's code (the hand tracker's files). The last build leaves the file whole.
 */
export function thirdPartyNotices(o: { appDir: string; extra: Notice[]; write(path: string, text: string): void }): () => Plugin {
  const dirs = new Set<string>();
  const writeAll = () => {
    const notices = [...dirs, ...shippedDependencies(o.appDir)].map(readNotice);
    o.write(join(o.appDir, NOTICES_BUILT), renderNotices([...notices, ...o.extra]));
  };
  return () => ({
    name: "signtype-third-party-notices",
    apply: "build",
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        for (const id of Object.keys(chunk.modules)) {
          const dir = packageDirOf(id);
          if (dir && existsSync(join(dir, "package.json"))) dirs.add(realpathSync(dir));
        }
      }
    },
    closeBundle: writeAll,
  });
}
