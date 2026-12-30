// The line under the sign key in General: what a change got, why it was refused, or that the key is not held.
import { strings } from "@signtype/core";

export type Told = { ok: true; key: string } | { ok: false; why: keyof typeof strings.settings.general.refused } | null;

/**
 * `held`: whether the sign key really works now (main's keys). A change that could not be saved puts the old key back;
 * when even that fails, the line says no key works rather than that the key has not changed.
 */
export function signKeyLine(o: { told: Told; held: boolean; fileKey: string; waiting: boolean; label(setting: string): string }): string | null {
  const g = strings.settings.general;
  const { told } = o;
  if (told?.ok) return g.got(o.label(told.key));
  if (told && told.why === "storage" && !o.held) return g.storageLost(o.label(o.fileKey));
  if (told) return g.refused[told.why];
  return !o.held && !o.waiting ? g.refused.taken : null;
}
