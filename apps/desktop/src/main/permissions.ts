// The one permission typing needs: on a Mac, Accessibility, to send the paste shortcut and to watch for the sign key.
// The app only ever asks whether it has it without a prompt, except when the person chooses to grant it on the first
// run: then macOS lists the app (and shows its own prompt), and the Accessibility settings open. Windows needs none.

/** System Settings, Privacy and Security, Accessibility. */
export const ACCESSIBILITY_PANE = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";
/** How often the first run looks for the grant while it is open. */
export const PERMISSION_POLL_MS = 1000;

export interface PermissionDeps {
  platform: NodeJS.Platform;
  /** Electron's systemPreferences.isTrustedAccessibilityClient: with `true`, macOS lists the app and prompts. */
  isTrusted(prompt: boolean): boolean;
}

export function canType(d: PermissionDeps): boolean {
  return d.platform !== "darwin" || d.isTrusted(false);
}

/**
 * The keys are let go and taken again once typing is allowed: a Mac whose lone sign key waits on the fallback for the
 * permission, with no listener running. Never on Windows: there is no permission to wait for, and a listener that did
 * not start is tried again by the listener keeper alone, so each start is in its record (listenerKeeper.ts).
 */
export function keysAgainDue(d: { platform: NodeJS.Platform; using: "single" | "fallback"; listening: boolean; canType: boolean }): boolean {
  return d.platform === "darwin" && d.using === "fallback" && !d.listening && d.canType;
}

/** The person chose to grant it (first run). */
export async function askToType(d: PermissionDeps & { openExternal(url: string): Promise<void> }): Promise<void> {
  if (d.platform !== "darwin") return;
  d.isTrusted(true);
  await d.openExternal(ACCESSIBILITY_PANE);
}

/** Looks for a change every PERMISSION_POLL_MS until stopped; tells each change. */
export function watchTyping(d: PermissionDeps, onChange: (canType: boolean) => void): () => void {
  let last = canType(d);
  const timer = setInterval(() => {
    const now = canType(d);
    if (now === last) return;
    last = now;
    onChange(now);
  }, PERMISSION_POLL_MS);
  return () => clearInterval(timer);
}
