import { expect, test } from "vitest";
import { strings } from "../copy/strings";
import { composeLinks } from "./post";

const textOf = (url: string) => {
  const u = new URL(url);
  return u.searchParams.get("text");
};

test("composeLinks gives one compose address per network, each with the text filled in", () => {
  const links = composeLinks("Dinner & a film? #weekend");
  expect(links.map((l) => l.id)).toEqual(["x", "bluesky", "threads", "linkedin"]);
  for (const link of links) {
    expect(link.url.startsWith("https://")).toBe(true);
    expect(textOf(link.url)).toBe("Dinner & a film? #weekend");
    expect(link.label).toBe(strings.post.networks[link.id]);
  }
});

test("composeLinks appends the link after the text when given", () => {
  for (const link of composeLinks("Watch my message.", "https://signprism.app/m/abc")) {
    expect(textOf(link.url)).toBe("Watch my message.\n\nhttps://signprism.app/m/abc");
  }
});

test("composeLinks encodes line breaks and never lets the text add a field", () => {
  const [x] = composeLinks("one\ntwo&url=https://elsewhere.example");
  const u = new URL(x!.url);
  expect(u.searchParams.get("text")).toBe("one\ntwo&url=https://elsewhere.example");
  expect([...u.searchParams.keys()]).toEqual(["text"]);
});

test("composeLinks never throws on a lone surrogate", () => {
  const [x] = composeLinks("Hi \uD83D.");
  expect(x!.url).toBe("https://x.com/intent/post?text=Hi%20%EF%BF%BD.");
});
