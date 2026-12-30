import { describe, expect, test } from "vitest";
import { CAMERA_REST, cameraLayout, panelWidth } from "./panelSize";

describe("panelWidth", () => {
  test("the camera panel is 380 wide, the check panel 700, the others 440", () => {
    expect(panelWidth("camera", false)).toBe(380);
    expect(panelWidth("signing", false)).toBe(380);
    expect(panelWidth("check", false)).toBe(700);
    expect(panelWidth("shaping", false)).toBe(700);
    expect(panelWidth("translating", false)).toBe(440);
    expect(panelWidth("notice", false)).toBe(440);
    expect(panelWidth("error", false)).toBe(440);
  });

  test("while a live take's English is finished the camera panel keeps its width", () => {
    expect(panelWidth("check", true)).toBe(380);
    expect(panelWidth("translating", true)).toBe(380);
  });
});

describe("cameraLayout", () => {
  test("with English while signing, a tall screen gets the full image and 136 px for the English", () => {
    expect(cameraLayout(1000, true)).toEqual({ cameraPx: 232, wellPx: 136, short: false });
  });

  test("a short screen keeps 108 px for the English (two lines) and the whole panel fits", () => {
    const room = CAMERA_REST + 232 + 136 - 1 + 32;
    const layout = cameraLayout(room, true);
    expect(layout).toMatchObject({ wellPx: 108, short: true });
    expect(CAMERA_REST + layout.cameraPx + layout.wellPx).toBeLessThanOrEqual(room - 32);
    const small = cameraLayout(600, true);
    expect(small).toMatchObject({ wellPx: 108, short: true });
    expect(CAMERA_REST + small.cameraPx + small.wellPx).toBeLessThanOrEqual(600 - 32);
  });

  test("the image is never under 104 px, however short the screen", () => {
    expect(cameraLayout(300, true).cameraPx).toBe(104);
    expect(cameraLayout(300, false).cameraPx).toBe(104);
  });

  test("without English while signing there is no room kept for it", () => {
    expect(cameraLayout(1000, false)).toEqual({ cameraPx: 232, wellPx: 0, short: false });
    expect(cameraLayout(600, false)).toEqual({ cameraPx: Math.min(232, 600 - 32 - CAMERA_REST), wellPx: 0, short: false });
  });
});

test("CAMERA_REST is the camera panel as measured with English while signing and three destinations (2026-12-17)", () => {
  // scripts/realtime/desktop.browser.test.ts: a 695 px panel with a 232 px image and a 122 px well (136 with its gap),
  // and a 539 px panel with a 104 px image and a 94 px well (108) on a short screen: 327 px of everything else, both.
  expect(CAMERA_REST).toBe(695 - 232 - 136);
  expect(CAMERA_REST).toBe(539 - 104 - 108);
});
