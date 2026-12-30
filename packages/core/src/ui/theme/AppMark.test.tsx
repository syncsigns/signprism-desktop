// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, test } from "vitest";
import { AppMark, MARK_FACES, MARK_HAND, MARK_PRISM_OUTLINE, MARK_VIEW_BOX } from "./AppMark";

afterEach(cleanup);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SVG = fs.readFileSync(path.join(HERE, "../../../assets/signprism-mark.svg"), "utf8");
const TOKENS = fs.readFileSync(path.join(HERE, "tokens.css"), "utf8");

describe("the app's mark", () => {
  test("is the same drawing as assets/signprism-mark.svg, which the icon scripts draw from", () => {
    expect(SVG).toContain(`viewBox="${MARK_VIEW_BOX}"`);
    expect(SVG).toContain(`<clipPath id="sp-prism-clip"><path d="${MARK_PRISM_OUTLINE}"/>`);
    for (const p of MARK_HAND) expect(SVG).toContain(`class="${p.className}" d="${p.d}"`);
    for (const f of MARK_FACES) expect(SVG).toContain(`class="${f.className}" fill="${f.color}" d="${f.d}"`);
    expect(SVG.match(/<path /g)).toHaveLength(MARK_HAND.length + MARK_FACES.length + 1);
  });

  test("keeps its parts apart, each with a class and a color property, so a page can recolor and animate them", () => {
    const { container } = render(createElement(AppMark));
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.querySelector(".sp-hand")!.getAttribute("fill")).toBe("var(--sp-hand, #142F6A)");
    expect(svg.querySelectorAll(".sp-hand .sp-finger")).toHaveLength(3);
    const faces = [...svg.querySelectorAll(".sp-prism .sp-face")].map((f) => f.getAttribute("fill"));
    expect(faces).toEqual(["var(--sp-face-1, #33DCE8)", "var(--sp-face-2, #F79D5C)", "var(--sp-face-3, #FAC231)", "var(--sp-face-4, #E854AC)"]);
  });

  test("two marks on one page each cut the prism with a clip of their own", () => {
    const { container } = render(createElement("div", null, createElement(AppMark), createElement(AppMark, { className: "sp-arrive" })));
    const marks = [...container.querySelectorAll("svg")];
    const ids = marks.map((m) => m.querySelector("clipPath")!.id);
    expect(new Set(ids).size).toBe(2);
    marks.forEach((m, i) => {
      expect(ids[i]).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(m.querySelector(".sp-prism")!.getAttribute("clip-path")).toBe(`url(#${ids[i]})`);
    });
    expect(marks[1]!.getAttribute("class")).toBe("shrink-0 sp-arrive");
  });

  test("its hand is white on the panels, and the system's text color when the system sets the colors", () => {
    const panel = /\.st-panel \{[^}]*\}/.exec(TOKENS)![0];
    expect(panel).toContain("--sp-hand: #FFFFFF");
    const forced = TOKENS.slice(TOKENS.indexOf("@media (forced-colors: active)"));
    expect(/\.st-panel \{[^}]*\}/.exec(forced)![0]).toContain("--sp-hand: CanvasText");
  });
});
