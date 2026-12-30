import { describe, expect, test, vi } from "vitest";
import { brand } from "@signtype/core";
import { lockDownNavigation } from "./security";
import { windowOptions } from "./window-options";

describe("windowOptions", () => {
  const options = windowOptions("/app/out/preload/index.js");

  test("the page is isolated from node and sandboxed", () => {
    expect(options.webPreferences).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      preload: "/app/out/preload/index.js",
    });
  });

  test("nothing weakens the page", () => {
    const prefs = options.webPreferences ?? {};
    expect(prefs.nodeIntegrationInWorker).not.toBe(true);
    expect(prefs.nodeIntegrationInSubFrames).not.toBe(true);
    expect(prefs.webviewTag).not.toBe(true);
    expect(prefs.enableBlinkFeatures).toBeUndefined();
  });

  test("the window is titled with the app name", () => {
    expect(options.title).toBe(brand.name);
  });
});

describe("lockDownNavigation", () => {
  function fakeContents() {
    const handlers = new Map<string, (event: { preventDefault: () => void }) => void>();
    let openHandler: ((details: { url: string }) => { action: string }) | undefined;
    return {
      contents: {
        on: (name: string, handler: (event: { preventDefault: () => void }) => void) => {
          handlers.set(name, handler);
        },
        setWindowOpenHandler: (handler: (details: { url: string }) => { action: string }) => {
          openHandler = handler;
        },
      },
      handlers,
      open: (url: string) => openHandler?.({ url }),
    };
  }

  test("every navigation is cancelled", () => {
    const fake = fakeContents();
    lockDownNavigation(fake.contents);
    for (const name of ["will-navigate", "will-redirect", "will-attach-webview"]) {
      const preventDefault = vi.fn();
      fake.handlers.get(name)?.({ preventDefault });
      expect(preventDefault, name).toHaveBeenCalledOnce();
    }
  });

  test("no new window opens", () => {
    const fake = fakeContents();
    lockDownNavigation(fake.contents);
    expect(fake.open("https://example.com")).toEqual({ action: "deny" });
  });
});
