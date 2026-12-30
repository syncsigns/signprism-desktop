// The keys start clean when the screen locks or unlocks, the machine sleeps or wakes, or the user changes: a key let go
// while the hook could not see it (a password typed on the lock screen) must not leave the sign key dead. Which of
// these each system sends (Electron 45's powerMonitor): lock-screen, unlock-screen, suspend and resume on Mac and
// Windows; user-did-become-active and user-did-resign-active on a Mac only. Listening for one a system never sends is
// harmless.
export const POWER_EVENTS = ["lock-screen", "unlock-screen", "suspend", "resume", "user-did-become-active", "user-did-resign-active"] as const;

/** The part of Electron's powerMonitor used here. */
export interface PowerEvents {
  on(event: string, listener: () => void): unknown;
}

export function watchPower(monitor: PowerEvents, reset: () => void): void {
  for (const event of POWER_EVENTS) monitor.on(event, reset);
}
