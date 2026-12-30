// The hand tracker's files: core's pinned copies (packages/core/assets/mediapipe, see its README), served by the dev
// server and written into the build at hands/ (electron.vite.config.ts), so the page loads them from app://panel/hands/.
// They are read from the asar like the rest of the page, so none needs unpacking. After packing, each is checked to be
// in the asar and to be core's file byte for byte (after-pack.ts).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

/** The loader, the WebAssembly, the model, and the license that goes with them. */
export const HANDS_FILES = ["vision_wasm_internal.js", "vision_wasm_internal.wasm", "hand_landmarker.task", "LICENSE"] as const;

// Found through the package, not this file's folder: electron-vite bundles its config, with this file in it, elsewhere.
export const HANDS_SOURCE = resolve(dirname(createRequire(import.meta.url).resolve("@signtype/core/hands")), "../../assets/mediapipe");

/** Where the build puts them, inside the app. */
export const HANDS_PACKED = "out/renderer/hands";

export type AsarEntry = { size: number; sha256: string | null };

/** Every file in an asar, by path: its size, and the SHA-256 of its bytes there (null for a file left unpacked). */
export function asarEntries(archive: Buffer): Map<string, AsarEntry> {
  const jsonLength = archive.readUInt32LE(12);
  const base = 8 + archive.readUInt32LE(4);
  const header = JSON.parse(archive.subarray(16, 16 + jsonLength).toString("utf8")) as Node;
  const out = new Map<string, AsarEntry>();
  const walk = (node: Node, path: string) => {
    if (node.files) {
      for (const [name, child] of Object.entries(node.files)) walk(child, path ? `${path}/${name}` : name);
      return;
    }
    const size = Number(node.size ?? 0);
    const start = base + Number(node.offset ?? 0);
    const sha256 = node.unpacked || node.offset === undefined ? null : createHash("sha256").update(archive.subarray(start, start + size)).digest("hex");
    out.set(path, { size, sha256 });
  };
  walk(header, "");
  return out;
}
type Node = { files?: Record<string, Node>; size?: number; offset?: string; unpacked?: boolean };

/** What is wrong with the tracker's files in the packed app, in words for whoever builds it. */
export function handsProblems(entries: Map<string, AsarEntry>, source = HANDS_SOURCE): string[] {
  return HANDS_FILES.flatMap((name) => {
    const entry = entries.get(`${HANDS_PACKED}/${name}`);
    if (!entry) return [`The hand tracker's ${name} is missing from the app (${HANDS_PACKED}). Run the build again.`];
    const pinned = createHash("sha256").update(readFileSync(join(source, name))).digest("hex");
    return entry.sha256 === pinned ? [] : [`The hand tracker's ${name} is not the pinned file in packages/core/assets/mediapipe.`];
  });
}
