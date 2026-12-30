// The settings file's limits, shared by the main process (settingsStore.ts) and the settings window.

/**
 * The most a settings file may hold: a file edited by hand, or written by a fault, cannot make the panel lay out
 * thousands of chips or carry a key name the size of a book. Over-long entries are dropped; long lists are cut.
 */
export const LIMITS = {
  /** A key setting's length ("RightOption+RightShift", "CommandOrControl+Alt+Shift+F19"). */
  key: 64,
  /** A phone number as typed, for a voicemail ("+1 (617) 555-0123" with room to spare); our server takes no longer. */
  videophone: 40,
  names: 200,
  name: 80,
  contexts: 40,
  id: 64,
  label: 40,
  apps: 100,
  app: 200,
} as const;

/** Used when the app cannot watch for a lone key on this system: shortcuts Electron registers itself. */
export const FALLBACK_KEYS = { signKey: "Alt+Shift+S", signToMeKey: "Alt+Shift+A" } as const;
