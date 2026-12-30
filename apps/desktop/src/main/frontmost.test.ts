import { describe, expect, test, vi } from "vitest";
import { createFrontmost, createOursInFront, fromMacOutput, fromWindowsResult, MAC_ARGS } from "./frontmost";

/** What get-windows' Mac helper prints for a window, with no title and no URL (neither permission asked). */
const macWindow = {
  title: "",
  id: 4711,
  bounds: { x: 0, y: 25, width: 1200, height: 800 },
  owner: { name: "Slack", processId: 812, bundleId: "com.tinyspeck.slackmacgap", path: "/Applications/Slack.app" },
  memoryUsage: 120_000,
};

/** What get-windows' Windows addon gives. */
const winWindow = {
  platform: "windows",
  title: "general | Slack",
  id: 263_214,
  bounds: { x: 0, y: 0, width: 1200, height: 800 },
  owner: { processId: 9120, path: "C:\\Users\\a\\AppData\\Local\\slack\\slack.exe", name: "Slack" },
  memoryUsage: 120_000,
};

describe("reading the helper's answer", () => {
  test("a Mac window gives the app's name, process, bundle and window", () => {
    expect(fromMacOutput(JSON.stringify(macWindow))).toEqual({ name: "Slack", pid: 812, bundleId: "com.tinyspeck.slackmacgap", windowId: 4711 });
  });

  test("a Windows window gives the app's name, process and window", () => {
    expect(fromWindowsResult(winWindow)).toEqual({ name: "Slack", pid: 9120, windowId: 263_214 });
  });

  test("no window, or an answer that cannot be read, is null", () => {
    for (const out of ["null", "", "not json", "{}", JSON.stringify({ owner: { name: "" } })]) expect(fromMacOutput(out), out).toBeNull();
    for (const result of [undefined, null, {}, { owner: { name: "x" } }]) expect(fromWindowsResult(result)).toBeNull();
  });

  test("the Mac helper is asked for neither the accessibility nor the screen recording permission", () => {
    expect(MAC_ARGS).toEqual(["--no-accessibility-permission", "--no-screen-recording-permission"]);
  });

  test("a Windows name is the file name, less .exe, when the program gives no description", () => {
    expect(fromWindowsResult({ ...winWindow, owner: { ...winWindow.owner, name: "" } })).toMatchObject({ name: "slack" });
  });
});

describe("getFrontmost", () => {
  test("on a Mac, runs the helper and reads its answer", async () => {
    const run = vi.fn(async () => JSON.stringify(macWindow));
    const getFrontmost = createFrontmost({ platform: "darwin", selfPid: 1, run, loadAddon: () => null });
    expect(await getFrontmost()).toMatchObject({ name: "Slack", pid: 812 });
    expect(run).toHaveBeenCalledWith(MAC_ARGS);
  });

  test("on Windows, asks the addon", async () => {
    const getFrontmost = createFrontmost({ platform: "win32", selfPid: 1, run: async () => "", loadAddon: () => ({ getActiveWindow: () => winWindow }) });
    expect(await getFrontmost()).toMatchObject({ name: "Slack", pid: 9120 });
  });

  test("never returns this app itself", async () => {
    const self = { ...macWindow, owner: { ...macWindow.owner, processId: 42 } };
    const getFrontmost = createFrontmost({ platform: "darwin", selfPid: 42, run: async () => JSON.stringify(self), loadAddon: () => null });
    expect(await getFrontmost()).toBeNull();
    const win = createFrontmost({ platform: "win32", selfPid: 9120, run: async () => "", loadAddon: () => ({ getActiveWindow: () => winWindow }) });
    expect(await win()).toBeNull();
  });

  test("whether a window of this app's own is in front, on Windows: never an error, and no on a Mac (not asked there)", async () => {
    const addon = (w: unknown) => () => ({ getActiveWindow: () => w });
    expect(await createOursInFront({ platform: "win32", selfPid: 9120, run: async () => "", loadAddon: addon(winWindow) })()).toBe(true);
    expect(await createOursInFront({ platform: "win32", selfPid: 1, run: async () => "", loadAddon: addon(winWindow) })()).toBe(false);
    expect(await createOursInFront({ platform: "win32", selfPid: 1, run: async () => "", loadAddon: addon(undefined) })()).toBe(false);
    expect(await createOursInFront({ platform: "win32", selfPid: 1, run: async () => "", loadAddon: () => null })()).toBe(false);
    const throwing = { getActiveWindow: () => { throw new Error("no"); } };
    expect(await createOursInFront({ platform: "win32", selfPid: 1, run: async () => "", loadAddon: () => throwing })()).toBe(false);
    const run = vi.fn(async () => JSON.stringify(macWindow));
    expect(await createOursInFront({ platform: "darwin", selfPid: 812, run, loadAddon: () => null })()).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  test("a helper that fails, is missing or is slow gives null, never an error", async () => {
    const failing = createFrontmost({ platform: "darwin", selfPid: 1, run: async () => { throw new Error("gone"); }, loadAddon: () => null });
    expect(await failing()).toBeNull();
    const missing = createFrontmost({ platform: "win32", selfPid: 1, run: async () => "", loadAddon: () => null });
    expect(await missing()).toBeNull();
    const throwing = createFrontmost({ platform: "win32", selfPid: 1, run: async () => "", loadAddon: () => { throw new Error("no binary"); } });
    expect(await throwing()).toBeNull();
    const other = createFrontmost({ platform: "linux", selfPid: 1, run: async () => "", loadAddon: () => null });
    expect(await other()).toBeNull();
  });
});
