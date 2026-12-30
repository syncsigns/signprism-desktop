// encodeURIComponent throws on a lone surrogate (half of an emoji, cut by an edit or a paste). Each one becomes
// U+FFFD first, as String.prototype.toWellFormed does; browsers before 2023 lack it, so the same is done by hand.

export function wellFormed(text: string): string {
  const own = (String.prototype as { toWellFormed?: (this: string) => string }).toWellFormed;
  if (typeof own === "function") return own.call(text);
  // A whole pair is kept; a lone half is replaced. No lookbehind: Safari before 16.4 cannot parse one.
  return text.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (m) => (m.length === 2 ? m : "�"));
}
