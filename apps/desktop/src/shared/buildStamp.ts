import { strings } from "@signtype/core";

interface Stamp { version: string; at: string; commit?: string }
declare const __STT_BUILD_STAMP__: Stamp | undefined;

export function buildLines(stamp: Stamp | undefined, when: (iso: string) => string): string[] {
  if (!stamp) return [];
  const t = strings.settings.build;
  return [t.version(stamp.version), t.made(stamp.commit, when(stamp.at))];
}

export const buildInfo = buildLines(typeof __STT_BUILD_STAMP__ === "undefined" ? undefined : __STT_BUILD_STAMP__, (iso) => new Date(iso).toLocaleString());
