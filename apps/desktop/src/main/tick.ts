// The system's tick on Windows: milliseconds since the machine started, as a 32-bit count in the key hook's stamp on
// each event (KBDLLHOOKSTRUCT.time) and as a 64-bit count in GetTickCount64 (os.uptime() there). The 32-bit count goes
// round every 49.7 days, so stamps are compared by their difference, never by their size.

const WRAP = 2 ** 32;

/** Milliseconds from one stamp of the system's tick to another, the 32-bit count's going round allowed for. */
export function tickSince(later: number, earlier: number): number {
  const d = (((later - earlier) % WRAP) + WRAP) % WRAP;
  return d >= WRAP / 2 ? d - WRAP : d;
}
