// Whether the page is on a phone, decided once for every part of the browser version that changes on one: the
// destinations (Share in place of Email draft and Post), the hand tracker (off), the keyboard hints (none), the
// download buttons (one line instead) and the line for a phone that cannot record.
//
// Read from what the browser says it can do, never from its name: a screen touched with a finger, with no mouse to
// hover (the primary pointer coarse, and no hover), and a phone's screen, whose shorter side is under 600 px (a tablet's
// is 744 px or more, an iPad mini's included). The screen's size, not the window's: a phone held sideways is still a
// phone, and a tablet's narrow split window is not one. A touch laptop has a fine primary pointer that hovers, so it is
// not a phone; nor is a computer's window made as narrow as one.
import { createContext, useContext, useSyncExternalStore } from "react";

/** What isPhone reads of the browser's window, so it can be tested without one. */
export interface PhoneWindow {
  matchMedia?(query: string): { matches: boolean; addEventListener?(type: "change", cb: () => void): void; removeEventListener?(type: "change", cb: () => void): void };
  screen?: { width: number; height: number };
}

/** A finger on the screen, and no mouse to hover with. */
export const TOUCH_ONLY = "(pointer: coarse) and (hover: none)";
/** A screen whose shorter side is under this, in CSS pixels, is a phone's. */
export const PHONE_SCREEN_MAX = 600;

export function isPhone(win: PhoneWindow | undefined): boolean {
  if (!win || typeof win.matchMedia !== "function" || !win.screen) return false;
  const shorter = Math.min(win.screen.width, win.screen.height);
  return win.matchMedia(TOUCH_ONLY).matches && shorter > 0 && shorter < PHONE_SCREEN_MAX;
}

/** Whether this browser has the system's share sheet for text (navigator.share). */
export function hasShareSheet(nav: { share?: unknown } | undefined): boolean {
  return typeof nav?.share === "function";
}

/**
 * isPhone for the page's window, kept current if the pointer changes (a keyboard and mouse connected). False on the
 * server and in the first render after it, so a page drawn on the server is a computer's until it reaches the browser.
 */
export function usePhone(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const list = typeof window.matchMedia === "function" ? window.matchMedia(TOUCH_ONLY) : null;
      list?.addEventListener?.("change", changed);
      return () => list?.removeEventListener?.("change", changed);
    },
    () => isPhone(window),
    () => false,
  );
}

/** Set by a page on a phone, around the panels: the panels then show no keyboard hints (Enter, Esc, 1, 2). */
const PhoneContext = createContext(false);
export const PhoneProvider = PhoneContext.Provider;
/** Whether the panels are drawn on a phone (PhoneProvider); false unless a page says so. */
export const useOnPhone = () => useContext(PhoneContext);
