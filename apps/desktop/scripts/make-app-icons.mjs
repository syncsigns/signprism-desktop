// Draws the app's icon from its mark (packages/core/assets/signprism-mark.svg, the same drawing as AppMark.tsx) into
// resources/: the mark as drawn, a navy hand and the prism's four colors, on a white rounded tile, as in the app icon.
// Run: node scripts/make-app-icons.mjs [folder for previews]
//   icon.ico   Windows: the app, its installer and uninstaller, 16 to 256 pixels.
//   icon.icns  Mac: the app, 16 to 1024 pixels, the tile inset on its canvas with a soft shadow, as Mac app icons are.
//   icon.png   256 pixels: the settings and first-run windows' icon on Windows, in the title bar and the taskbar.
// With a folder named, each size is also written there as a PNG to look at.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MARK, MARK_BOX, both, cover, paint, png } from "./mark-raster.mjs";

const WHITE = [255, 255, 255];
/** The mark's height, as a share of the tile's: larger on a small tile, so its fingers and prism still show. */
const markShare = (side) => (side <= 24 ? 0.84 : side <= 48 ? 0.74 : 0.66);
/** The tile's corner radius, as a share of its side. */
const CORNER = 0.225;

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Distance outside a rounded square centered on (c, c), `side` wide (negative inside), in pixels. */
function tileDistance(x, y, c, side) {
  const radius = side * CORNER;
  const half = side / 2 - radius;
  const qx = Math.abs(x - c) - half;
  const qy = Math.abs(y - c) - half;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

/** RGBA pixels of the icon at `size`. `inset`: the share of the canvas the tile spans; `shadow` beneath it. */
function draw(size, inset, shadow) {
  const canvas = new Float32Array(size * size * 4);
  const side = size * inset;
  const c = size / 2;
  if (shadow) {
    // A soft shadow a little below the tile, so a white tile still shows on a white window.
    const drop = size * 0.012;
    const blur = size * 0.022;
    const mask = new Float32Array(size * size);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) mask[y * size + x] = clamp01(0.5 - tileDistance(x + 0.5, y + 0.5 - drop, c, side) / (2 * blur));
    paint(canvas, mask, [0, 0, 0], 0.32);
  }
  const tile = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) tile[y * size + x] = clamp01(0.5 - tileDistance(x + 0.5, y + 0.5, c, side));
  paint(canvas, tile, WHITE);
  const scale = (side * markShare(side)) / MARK_BOX.height;
  const place = { scale, x: c - MARK_BOX.cx * scale, y: c - MARK_BOX.cy * scale };
  const rows = size <= 64 ? 32 : size <= 256 ? 8 : 4;
  paint(canvas, cover(MARK.hand, size, place, rows), MARK.navy);
  const prism = cover(MARK.prism, size, place, rows);
  for (const face of MARK.faces) paint(canvas, both(cover(face.shape, size, place, rows), prism), face.color);
  return canvas;
}

/** A Windows .ico of PNG images (Windows Vista and later read them), largest last. */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e);
    head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt8(0, e + 2);
    head.writeUInt8(0, e + 3);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.data)]);
}

/** A Mac .icns of PNG images, by their type codes. */
function icns(entries) {
  const parts = entries.map(({ type, data }) => {
    const h = Buffer.alloc(8);
    h.write(type, 0, "ascii");
    h.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([h, data]);
  });
  const total = parts.reduce((n, p) => n + p.length, 8);
  const h = Buffer.alloc(8);
  h.write("icns", 0, "ascii");
  h.writeUInt32BE(total, 4);
  return Buffer.concat([h, ...parts]);
}

const previews = process.argv[2];
if (previews) mkdirSync(previews, { recursive: true });
const pngAt = (size, inset, shadow, name) => {
  const data = png(size, draw(size, inset, shadow));
  if (previews) writeFileSync(join(previews, `${name}-${size}.png`), data);
  return data;
};

const out = new URL("../resources/", import.meta.url);
mkdirSync(out, { recursive: true });

const WINDOWS_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const windows = new Map(WINDOWS_SIZES.map((size) => [size, pngAt(size, 1, false, "windows")]));
writeFileSync(new URL("icon.ico", out), ico(WINDOWS_SIZES.map((size) => ({ size, data: windows.get(size) }))));
writeFileSync(new URL("icon.png", out), windows.get(256));

// Apple's grid: the rounded square spans 824 of 1024 pixels.
const MAC_INSET = 824 / 1024;
const mac = new Map([16, 32, 64, 128, 256, 512, 1024].map((size) => [size, pngAt(size, MAC_INSET, true, "mac")]));
writeFileSync(
  new URL("icon.icns", out),
  icns([
    { type: "icp4", data: mac.get(16) },
    { type: "icp5", data: mac.get(32) },
    { type: "icp6", data: mac.get(64) },
    { type: "ic07", data: mac.get(128) },
    { type: "ic08", data: mac.get(256) },
    { type: "ic09", data: mac.get(512) },
    { type: "ic10", data: mac.get(1024) },
    { type: "ic11", data: mac.get(32) },
    { type: "ic12", data: mac.get(64) },
    { type: "ic13", data: mac.get(256) },
    { type: "ic14", data: mac.get(512) },
  ]),
);
