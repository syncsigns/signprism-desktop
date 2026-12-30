// Draws the menu bar and tray mark from the app's mark (packages/core/assets/signprism-mark.svg) into resources/.
// Run: node scripts/make-tray-icons.mjs [folder for previews]
//   trayTemplate.png  the hand and the prism as solid shapes, black on transparent: macOS tints a template image to
//                     suit a light or a dark menu bar, so it has one color and the prism's faces do not show.
//   tray.png          Windows: the hand in a mid blue that reads on a light or a dark taskbar, the prism in its colors.
//   trayCameraTemplate.png, trayCamera.png   the same while the camera is on, with a dot at the top right, so the
//                     change shows in one color (a template image has no other).
// All are 32x32 pixels, drawn as 16x16 points at 2x.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MARK, MARK_BOX, both, cover, paint, png } from "./mark-raster.mjs";

const SIZE = 32;
const BLACK = [0, 0, 0];
const BLUE = [0x4c, 0xab, 0xe2];
/** The mark's height in pixels, and where its box's center sits: a little left, to leave room for the dot. */
const HEIGHT = 29;
const CENTER = { x: 14.5, y: 16 };
/** The camera's dot: center and radius, in pixels. */
const DOT = { x: 26.5, y: 5.5, r: 4 };

const scale = HEIGHT / MARK_BOX.height;
const place = { scale, x: CENTER.x - MARK_BOX.cx * scale, y: CENTER.y - MARK_BOX.cy * scale };
const hand = cover(MARK.hand, SIZE, place, 32);
const prism = cover(MARK.prism, SIZE, place, 32);

function dot() {
  const mask = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) mask[y * SIZE + x] = Math.max(0, Math.min(1, DOT.r + 0.5 - Math.hypot(x + 0.5 - DOT.x, y + 0.5 - DOT.y)));
  return mask;
}

function render(color, faces, camera) {
  const canvas = new Float32Array(SIZE * SIZE * 4);
  paint(canvas, hand, color);
  if (faces) for (const face of MARK.faces) paint(canvas, both(cover(face.shape, SIZE, place, 32), prism), face.color);
  else paint(canvas, prism, color);
  if (camera) paint(canvas, dot(), color);
  return png(SIZE, canvas);
}

const previews = process.argv[2];
if (previews) mkdirSync(previews, { recursive: true });
const out = new URL("../resources/", import.meta.url);
mkdirSync(out, { recursive: true });
for (const [name, data] of [
  ["trayTemplate.png", render(BLACK, false, false)],
  ["tray.png", render(BLUE, true, false)],
  ["trayCameraTemplate.png", render(BLACK, false, true)],
  ["trayCamera.png", render(BLUE, true, true)],
]) {
  writeFileSync(new URL(name, out), data);
  if (previews) writeFileSync(join(previews, name), data);
}
