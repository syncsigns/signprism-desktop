// What the icon scripts share: the app's mark read from packages/core/assets/signprism-mark.svg (the same drawing as
// AppMark.tsx), its shapes as polygons, a rasterizer, and PNG files. No drawing library is needed.
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const SVG = readFileSync(new URL("../../../packages/core/assets/signprism-mark.svg", import.meta.url), "utf8");

/** A path's `d` (absolute M, L, Q and Z only, as the mark's are) as closed polygons, curves cut into short lines. */
function polygons(d) {
  const out = [];
  let poly = [];
  let at = [0, 0];
  const tokens = d.match(/[MLQZ]|-?\d*\.?\d+/g);
  let i = 0;
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === "M") {
      if (poly.length) out.push(poly);
      at = [num(), num()];
      poly = [at];
    } else if (cmd === "L") {
      at = [num(), num()];
      poly.push(at);
    } else if (cmd === "Q") {
      const c = [num(), num()];
      const end = [num(), num()];
      const p0 = at;
      for (let s = 1; s <= 8; s++) {
        const t = s / 8;
        const u = 1 - t;
        poly.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * end[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * end[1]]);
      }
      at = end;
    } else if (cmd === "Z") {
      if (poly.length) out.push(poly);
      poly = [];
    } else {
      throw new Error(`the mark's paths use only M, L, Q and Z; found ${cmd}`);
    }
  }
  if (poly.length) out.push(poly);
  return out;
}

const pathOf = (cls) => {
  const m = new RegExp(`class="${cls}"[^>]*? d="([^"]+)"`).exec(SVG);
  if (!m) throw new Error(`no ${cls} in the mark`);
  return polygons(m[1]);
};

/** The mark's shapes, in its own units. */
export const MARK = {
  hand: [...pathOf("sp-finger sp-finger-1"), ...pathOf("sp-finger sp-finger-2"), ...pathOf("sp-finger sp-palm")],
  /** The prism's rounded outline, which cuts the faces. */
  prism: polygons(/<clipPath[^>]*><path d="([^"]+)"/.exec(SVG)[1]),
  faces: [1, 2, 3, 4].map((n) => ({
    shape: pathOf(`sp-face sp-face-${n}`),
    color: hex(new RegExp(`class="sp-face sp-face-${n}" fill="var\\(--sp-face-${n}, (#[0-9A-Fa-f]{6})\\)"`).exec(SVG)[1]),
  })),
  navy: hex(/var\(--sp-hand, (#[0-9A-Fa-f]{6})\)/.exec(SVG)[1]),
};

export function hex(h) {
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
}

/** The box around the hand and the prism, in the mark's units. */
export const MARK_BOX = (() => {
  const pts = [...MARK.hand, ...MARK.prism].flat();
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const box = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  return { ...box, width: box.right - box.left, height: box.bottom - box.top, cx: (box.left + box.right) / 2, cy: (box.top + box.bottom) / 2 };
})();

/**
 * Coverage, 0 to 1 per pixel, of polygons filled by the nonzero rule, on a `size` square canvas. `place` maps the
 * mark's units to pixels: { scale, x, y }, x and y where the mark's (0, 0) lands. Rows are sampled `rows` times a
 * pixel; across a row the coverage is exact.
 */
export function cover(polys, size, place, rows = 16) {
  const out = new Float32Array(size * size);
  const edges = [];
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const ax = a[0] * place.scale + place.x;
      const ay = a[1] * place.scale + place.y;
      const bx = b[0] * place.scale + place.x;
      const by = b[1] * place.scale + place.y;
      if (ay !== by) edges.push(ay < by ? [ax, ay, bx, by, 1] : [bx, by, ax, ay, -1]);
    }
  }
  for (let py = 0; py < size; py++) {
    for (let s = 0; s < rows; s++) {
      const y = py + (s + 0.5) / rows;
      const hits = [];
      for (const [x0, y0, x1, y1, w] of edges) {
        if (y >= y0 && y < y1) hits.push([x0 + ((y - y0) / (y1 - y0)) * (x1 - x0), w]);
      }
      hits.sort((p, q) => p[0] - q[0]);
      let winding = 0;
      for (let k = 0; k < hits.length - 1; k++) {
        winding += hits[k][1];
        if (winding !== 0) span(out, py * size, size, hits[k][0], hits[k + 1][0], 1 / rows);
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.min(1, out[i]);
  return out;
}

/** Adds `amount` to a row's pixels for the stretch from x0 to x1, a part pixel at each end. */
function span(out, row, size, x0, x1, amount) {
  const a = Math.max(0, x0);
  const b = Math.min(size, x1);
  if (b <= a) return;
  const first = Math.floor(a);
  const last = Math.min(size - 1, Math.floor(b));
  if (first === last) {
    out[row + first] += (b - a) * amount;
    return;
  }
  out[row + first] += (first + 1 - a) * amount;
  for (let x = first + 1; x < last; x++) out[row + x] += amount;
  if (last < size) out[row + last] += (b - last) * amount;
}

/** Paints `color` over RGBA pixels (premultiplied floats, 0 to 1) where `mask` covers, at `opacity`. */
export function paint(canvas, mask, [r, g, b], opacity = 1) {
  for (let i = 0; i < mask.length; i++) {
    const a = mask[i] * opacity;
    if (!a) continue;
    const o = i * 4;
    canvas[o] = (r / 255) * a + canvas[o] * (1 - a);
    canvas[o + 1] = (g / 255) * a + canvas[o + 1] * (1 - a);
    canvas[o + 2] = (b / 255) * a + canvas[o + 2] * (1 - a);
    canvas[o + 3] = a + canvas[o + 3] * (1 - a);
  }
}

/** Two masks, both covering. */
export function both(a, b) {
  return a.map((v, i) => v * b[i]);
}

/** A premultiplied float canvas as an 8-bit RGBA PNG. */
export function png(size, canvas) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const o = y * (size * 4 + 1) + 1 + x * 4;
      const a = canvas[i + 3];
      for (let c = 0; c < 3; c++) raw[o + c] = a ? Math.round(Math.min(1, canvas[i + c] / a) * 255) : 0;
      raw[o + 3] = Math.round(a * 255);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), body.length + 4);
  return out;
}
