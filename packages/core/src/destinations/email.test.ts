import { expect, test } from "vitest";
import { buildMailto, MAX_MAILTO_LENGTH } from "./email";

const urlOf = (r: ReturnType<typeof buildMailto>) => {
  if (r.kind !== "ok") throw new Error("expected ok");
  return r.url;
};

test("buildMailto encodes line breaks, '&' and '?' in the body", () => {
  const url = urlOf(buildMailto("Dinner & a film?\nSee you at 7.", null));
  expect(url).toBe("mailto:?body=Dinner%20%26%20a%20film%3F%0D%0ASee%20you%20at%207.");
  // Read back as a mail app would, the body is the English with each line break as CRLF.
  expect(new URLSearchParams(url.slice("mailto:?".length).replace(/%20/g, "+")).get("body")).toBe("Dinner & a film?\r\nSee you at 7.");
});

test("buildMailto puts the subject first, encoded the same way", () => {
  expect(urlOf(buildMailto("Yes.", "Friday & Saturday?"))).toBe("mailto:?subject=Friday%20%26%20Saturday%3F&body=Yes.");
});

test("buildMailto with no English is an empty draft", () => {
  expect(urlOf(buildMailto("", null))).toBe("mailto:");
  expect(urlOf(buildMailto("", "Plans"))).toBe("mailto:?subject=Plans");
});

test("buildMailto over 1,900 characters is too_long", () => {
  expect(MAX_MAILTO_LENGTH).toBe(1900);
  const fits = "a".repeat(1900 - "mailto:?body=".length);
  expect(urlOf(buildMailto(fits, null))).toHaveLength(1900);
  expect(buildMailto(`${fits}a`, null)).toEqual({ kind: "too_long" });
  // The length that counts is the address's, after encoding: 700 spaces are 2,100 characters.
  expect(buildMailto(" ".repeat(700), null)).toEqual({ kind: "too_long" });
});

test("a lone surrogate never throws: it becomes U+FFFD, with or without String.prototype.toWellFormed", () => {
  const broken = "Hi \uD83D there \uDE00.";
  expect(urlOf(buildMailto(broken, "\uD800"))).toBe("mailto:?subject=%EF%BF%BD&body=Hi%20%EF%BF%BD%20there%20%EF%BF%BD.");
  const own = Object.getOwnPropertyDescriptor(String.prototype, "toWellFormed");
  try {
    delete (String.prototype as { toWellFormed?: unknown }).toWellFormed;
    expect(urlOf(buildMailto(broken, null))).toBe("mailto:?body=Hi%20%EF%BF%BD%20there%20%EF%BF%BD.");
    // A pair that belongs together is kept.
    expect(urlOf(buildMailto("😀", null))).toBe("mailto:?body=%F0%9F%98%80");
  } finally {
    if (own) Object.defineProperty(String.prototype, "toWellFormed", own);
  }
});
