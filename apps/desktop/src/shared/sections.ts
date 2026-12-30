import { strings } from "@signtype/core";

/** The settings window's sections, in the order the window lists them. */
export const SECTIONS = ["general", "contexts", "names", "invitation", "ownKeys", "privacy"] as const;
export type Section = (typeof SECTIONS)[number];

export const isSection = (v: unknown): v is Section => typeof v === "string" && (SECTIONS as readonly string[]).includes(v);

/** A section's name in the window. The names section is My signs and names; its id stays "names". */
export const sectionTitle = (s: Section): string => (s === "names" ? strings.settings.signs.title : strings.settings.sections[s]);
