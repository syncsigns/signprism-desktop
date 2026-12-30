// The notice while the sign key cannot be seen, in the tray menu and in settings: a title, what to do, and until then
// what still works. On Windows, that the app keeps trying (or, stuck, to quit and open it again). On a Mac: without the
// permission, where the Accessibility switch is (with a way there); a listener that did not start, that the app keeps
// trying; one that runs and gives nothing, to quit and open it again, since the app never stops a running listener
// there (listenerKeeper.ts).
import { strings } from "@signtype/core";

/** As listenerKeeper.ts's Seeing: what the person is told. */
export type SeeingState = { kind: "ok" } | { kind: "off" } | { kind: "down"; why: "permission" | "load" | "start" | "stuck" | "silent"; code?: string; quit?: true };

export interface SeeingWords {
  title: string;
  lines: string[];
  /** A way to System Settings at Accessibility goes with it (a Mac without the permission). */
  accessibility: boolean;
}

/**
 * The notice for this state, or null when there is none. `standIn`: the fallback key in words while it stands in and
 * works ("Alt+Shift+S"), else null.
 */
export function seeingWords(s: SeeingState, platform: string, where: "menu" | "settings", standIn: string | null): SeeingWords | null {
  if (s.kind !== "down") return null;
  const w = strings.seeing;
  const mac = platform === "darwin";
  const until = where === "menu" ? w.menuUntil(standIn) : w.settingsUntil(standIn, mac ? "menuBar" : "taskbar");
  if (mac && s.why === "permission") return { title: w.title, lines: [w.macPermission, ...(s.quit ? [w.macQuitAfter] : []), until], accessibility: true };
  const what = s.why === "stuck" || (mac && s.why === "silent") ? w.stuck : w.keepsTrying;
  return { title: w.title, lines: [what, until], accessibility: false };
}
