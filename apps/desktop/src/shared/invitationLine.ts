// The app's one line about signing time for the way the person is connected: the tray shows it, and so does the panel
// before the first video clip of a sign being added. An invitation's time left as our server last answered, or that
// the person's own keys are in use (no count).
import { strings } from "@signtype/core";
import type { AccountStatus } from "../main/connection";

/** "1:42" from 102 seconds. */
function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The invitation's line, from what is known now. */
export function invitationLine(a: Pick<AccountStatus, "mode" | "invitation" | "ended" | "remainingSeconds">): string {
  if (a.mode === "ownKeys") return strings.menu.ownKeys;
  if (a.mode !== "invitation" || !a.invitation) return strings.menu.noInvitation;
  if (a.ended === "ended") return strings.menu.ended;
  if (a.ended === "spent") return strings.menu.spent;
  return a.remainingSeconds === null ? strings.menu.invitationInUse : strings.menu.left(clock(a.remainingSeconds));
}
