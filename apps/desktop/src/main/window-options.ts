import type { BrowserWindowConstructorOptions } from "electron";
import { brand } from "@signtype/core";

/** The window's options. The page is isolated from node and sandboxed; it reaches the app only through the preload. */
export function windowOptions(preload: string): BrowserWindowConstructorOptions {
  return {
    width: 360,
    height: 240,
    show: false,
    title: brand.name,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  };
}
