import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { HANDS_FILES, HANDS_SOURCE, asarEntries, handsProblems } from "./hands";

/** A made-up asar: the header electron-builder writes, then the files' bytes. */
function asar(files: Record<string, string>): Buffer {
  const tree: Record<string, unknown> = { files: {} };
  let offset = 0;
  const bodies: Buffer[] = [];
  for (const [path, text] of Object.entries(files)) {
    const parts = path.split("/");
    let dir = tree.files as Record<string, { files?: Record<string, unknown> }>;
    for (const part of parts.slice(0, -1)) dir = ((dir[part] ??= { files: {} }).files as typeof dir);
    const body = Buffer.from(text);
    (dir as Record<string, unknown>)[parts.at(-1)!] = {
      size: body.length,
      offset: String(offset),
      integrity: { algorithm: "SHA256", hash: createHash("sha256").update(body).digest("hex"), blockSize: 4194304, blocks: [] },
    };
    offset += body.length;
    bodies.push(body);
  }
  const json = Buffer.from(JSON.stringify(tree));
  const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4);
  json.copy(padded);
  const header = Buffer.alloc(16);
  header.writeUInt32LE(4, 0);
  header.writeUInt32LE(padded.length + 8, 4);
  header.writeUInt32LE(padded.length + 4, 8);
  header.writeUInt32LE(json.length, 12);
  return Buffer.concat([header, padded, ...bodies]);
}

describe("the hand tracker's files in the packed app", () => {
  test("asarEntries lists each file of an asar with its size and SHA-256", () => {
    const entries = asarEntries(asar({ "out/renderer/hands/a.js": "abc", "package.json": "{}" }));
    expect(entries.get("out/renderer/hands/a.js")).toEqual({ size: 3, sha256: createHash("sha256").update("abc").digest("hex") });
    expect(entries.has("package.json")).toBe(true);
  });

  test("the four files are core's own, byte for byte: the pinned model and wasm, and their license", () => {
    expect(HANDS_FILES).toEqual(["vision_wasm_internal.js", "vision_wasm_internal.wasm", "hand_landmarker.task", "LICENSE"]);
    const digest = (name: string) => createHash("sha256").update(readFileSync(join(HANDS_SOURCE, name))).digest("hex");
    const whole = Object.fromEntries(HANDS_FILES.map((n) => [`out/renderer/hands/${n}`, { size: 0, sha256: digest(n) }]));
    expect(handsProblems(new Map(Object.entries(whole)))).toEqual([]);
  });

  test("a file missing or not the pinned one is a problem, named", () => {
    const problems = handsProblems(new Map([["out/renderer/hands/LICENSE", { size: 1, sha256: "0".repeat(64) }]]));
    expect(problems).toHaveLength(4);
    expect(problems.join("\n")).toMatch(/hand_landmarker\.task is missing/);
    expect(problems.join("\n")).toMatch(/LICENSE is not the pinned file/);
  });
});
