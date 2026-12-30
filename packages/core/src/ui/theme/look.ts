// Panels use a navy background. All accent properties in tokens.css derive from the same context color,
// so gradients never mix palette colors and components do not need to know the palette.
import { shades, vivid } from "../../shape/presets";

const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(",");
const alpha = (hex: string, a: number) => `rgba(${rgbOf(hex)},${a})`;

export type LookVars = Record<`--ctx-${string}`, string>;

/** The properties for a palette color. Set them on the element that draws in the context's color. */
export function lookVars(color: string): LookVars {
  const s = shades(color);
  const bright = vivid(color);
  return {
    // The glow rising from the camera panel's foot, over its navy.
    "--ctx-glow": alpha(s.glow, 0.6),
    // The camera's lit edge.
    "--ctx-edge": alpha(s.tileFrom, 0.55),
    "--ctx-edge-lit": alpha(s.tileFrom, 0.95),
    "--ctx-halo": alpha(bright, 0.14),
    "--ctx-halo-lit": alpha(bright, 0.24),
    "--ctx-haze": alpha(bright, 0.18),
    "--ctx-haze-lit": alpha(bright, 0.34),
    // Tiles, the main button, and the chip and the selected card on the base fill.
    "--ctx-tile-from": s.tileFrom,
    "--ctx-tile-to": s.tileTo,
    "--ctx-button-from": s.buttonFrom,
    "--ctx-button-to": s.buttonTo,
    "--ctx-button-glow": alpha(bright, 0.8),
    "--ctx-tint": alpha(bright, 0.22),
    "--ctx-tint-edge": alpha(s.tileFrom, 0.7),
    "--ctx-card-from": alpha(bright, 0.28),
    "--ctx-card-to": alpha(bright, 0.08),
    "--ctx-card-edge": alpha(s.tileFrom, 0.9),
    "--ctx-card-glow": alpha(bright, 0.75),
    "--ctx-bar": bright,
  };
}
