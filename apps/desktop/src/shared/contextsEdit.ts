// The settings window's changes to the contexts and the names list (with My signs), as plain functions of the settings: each gives the
// new value (or the same one when nothing changes), within the settings file's limits (limits.ts). "General"
// is not in the list: it is the fallback's settings, and it can never be removed.
import { appKey, FALLBACK_LOOK, PALETTE, withoutMeaning } from "@signtype/core";
import type { Context, ContextIcon, ContextSettings, Language, MySign } from "@signtype/core";
import { keepAppIn } from "./keepAppIn";
import { LIMITS } from "./limits";

/** The id the panel's context list gives "General". */
export const FALLBACK_ID = "fallback";
const ICONS: ContextIcon[] = ["star", "code", "doc", "globe", "sparkle", "chat", "mail", "cursor"];

/**
 * A new context at the end of the list, with an icon not yet in use and the palette color used least, Everything
 * else's counted as used (the first such in the palette's order); null when the list is full.
 */
export function addContext(contexts: Context[], label: string): Context[] | null {
  if (contexts.length >= LIMITS.contexts) return null;
  const uses = (p: string) => [...contexts.map((c) => c.color), FALLBACK_LOOK.color].filter((c) => c.toUpperCase() === p).length;
  const color = PALETTE.reduce((best, p) => (uses(p) < uses(best) ? p : best));
  const icons = new Set(contexts.map((c) => c.icon));
  const icon = ICONS.find((i) => !icons.has(i)) ?? ICONS[contexts.length % ICONS.length]!;
  const ids = new Set(contexts.map((c) => c.id));
  let n = contexts.length + 1;
  while (ids.has(`context-${n}`)) n++;
  const name = label.trim().slice(0, LIMITS.label);
  return [...contexts, { id: `context-${n}`, label: name, apps: [], settings: { style: "message", after: "type", language: "en" }, color, icon }];
}

export function renameContext(contexts: Context[], id: string, label: string): Context[] {
  const name = label.trim().slice(0, LIMITS.label);
  if (!name) return contexts;
  return contexts.map((c) => (c.id === id ? { ...c, label: name } : c));
}

/** Without that context; its apps then go to General. The fallback is never in the list, so never removed. */
export function removeContext(contexts: Context[], id: string): Context[] {
  if (id === FALLBACK_ID || !contexts.some((c) => c.id === id)) return contexts;
  return contexts.filter((c) => c.id !== id);
}

export function setContextSettings(
  s: { contexts: Context[]; fallback: ContextSettings },
  id: string,
  change: Partial<ContextSettings>,
): { contexts: Context[]; fallback: ContextSettings } {
  if (id === FALLBACK_ID) return { contexts: s.contexts, fallback: { ...s.fallback, ...change } };
  return { contexts: s.contexts.map((c) => (c.id === id ? { ...c, settings: { ...c.settings, ...change } } : c)), fallback: s.fallback };
}

/**
 * A context's language. From English to another, After signing becomes Always check: a person who does not read the
 * language cannot see a mistake in what was typed. Between two other languages, or back to English, it stays as it is,
 * so a person who set it back keeps their choice.
 */
export function setContextLanguage(
  s: { contexts: Context[]; fallback: ContextSettings },
  id: string,
  language: Language,
): { contexts: Context[]; fallback: ContextSettings } {
  const now = id === FALLBACK_ID ? s.fallback : s.contexts.find((c) => c.id === id)?.settings;
  if (!now) return s;
  const change: Partial<ContextSettings> = now.language === "en" && language !== "en" ? { language, after: "check" } : { language };
  return setContextSettings(s, id, change);
}

/** The app in that context and in no other ("fallback": in none). Null when the name is blank or too long, or the context is full. */
export function addApp(contexts: Context[], id: string, app: string): Context[] | null {
  const name = app.trim();
  if (!name || name.length > LIMITS.app) return null;
  const target = contexts.find((c) => c.id === id);
  if (target && target.apps.length >= LIMITS.apps && !target.apps.some((a) => appKey(a) === appKey(name))) return null;
  return keepAppIn(contexts, name, id);
}

export function removeApp(contexts: Context[], id: string, app: string): Context[] {
  return contexts.map((c) => (c.id === id ? { ...c, apps: c.apps.filter((a) => appKey(a) !== appKey(app)) } : c));
}

/** The app moved to another context, or to General. */
export function moveApp(contexts: Context[], app: string, toId: string): Context[] {
  return keepAppIn(contexts, app, toId);
}

export type NameAdded = { ok: true; names: string[] } | { ok: false; why: "blank" | "already" | "tooLong" | "full" };

export function addName(names: string[], name: string): NameAdded {
  const n = name.trim();
  if (!n) return { ok: false, why: "blank" };
  if (n.length > LIMITS.name) return { ok: false, why: "tooLong" };
  if (names.some((x) => x.toLocaleLowerCase() === n.toLocaleLowerCase())) return { ok: false, why: "already" };
  if (names.length >= LIMITS.names) return { ok: false, why: "full" };
  return { ok: true, names: [...names, n] };
}

export const removeName = (names: string[], name: string) => names.filter((n) => n !== name);

/** A name removed from My signs and names, with what its sign was learned as. */
export const removeEntry = (s: { names: string[]; signs: MySign[] }, name: string) => ({ names: removeName(s.names, name), signs: withoutMeaning(s.signs, name) });
