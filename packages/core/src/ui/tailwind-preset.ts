// The panels' Tailwind preset. Layout and type sizes come from Tailwind; every color, fill and shadow from
// theme/tokens.css, which a page loads beside its own styles. A page's Tailwind `content` must include this package's
// src/**/*.{ts,tsx}, so the classes the panels use are kept.
import type { Config } from "tailwindcss";

const preset = {
  theme: {
    extend: {
      fontFamily: { sans: ["var(--st-font)"] },
      // White at these strengths, as text-white/84 and the like.
      opacity: { 6: ".06", 8: ".08", 14: ".14", 22: ".22", 78: ".78", 84: ".84", 92: ".92" },
      borderRadius: { panel: "24px", camera: "18px", well: "16px", main: "14px", btn: "12px", tile: "8px" },
    },
  },
} satisfies Partial<Config>;

export default preset;
