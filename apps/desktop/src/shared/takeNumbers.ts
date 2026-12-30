// The panel page's numbers for its takes: Check on the note names one, and Type it from there replaces that one only.
// They count on from the moment the page loaded, so a page loaded again (after a crash) never reuses a number the app
// still holds for a take typed before.

/** A thousand numbers a millisecond: no page sends takes faster, and the numbers stay safe integers past 2200. */
const PER_MS = 1000;

export function takeNumbers(loadedAtMs: number): () => number {
  let n = Math.floor(loadedAtMs) * PER_MS;
  return () => ++n;
}
