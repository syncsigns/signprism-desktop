// The contexts the chip lists: the person's own, then "General", which holds every app no context lists.
import { contextFor, FALLBACK_LOOK } from "../shape/presets";
import type { Context, ContextIcon, ContextSettings } from "../types";

export interface ContextChoice {
  id: string;
  label: string;
  color: string;
  icon: ContextIcon;
  settings: ContextSettings;
}

export const FALLBACK_ID = "fallback";

export function contextChoices(contexts: Context[], fallback: ContextSettings): ContextChoice[] {
  return [
    ...contexts.map(({ id, label, color, icon, settings }) => ({ id, label, color, icon, settings })),
    { id: FALLBACK_ID, label: FALLBACK_LOOK.label, color: FALLBACK_LOOK.color, icon: FALLBACK_LOOK.icon, settings: fallback },
  ];
}

/** The id of the context that lists the app, else the fallback's. */
export function choiceFor(appName: string | null, contexts: Context[]): string {
  const none: ContextSettings = { style: "exact", after: "check", language: "en" };
  return contexts.find((c) => contextFor(appName, [c], none) !== none)?.id ?? FALLBACK_ID;
}
