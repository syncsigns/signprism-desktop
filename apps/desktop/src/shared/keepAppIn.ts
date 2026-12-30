import { appKey } from "@signtype/core";
import type { Context } from "@signtype/core";

/** The contexts with the app listed in the chosen one and in no other; "fallback" takes it out of all of them. */
export function keepAppIn(contexts: Context[], appName: string | null, contextId: string): Context[] {
  if (!appName?.trim()) return contexts;
  const key = appKey(appName);
  return contexts.map((c) => {
    const apps = c.apps.filter((a) => appKey(a) !== key);
    return { ...c, apps: c.id === contextId ? [...apps, appName.trim()] : apps };
  });
}
