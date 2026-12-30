import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { APP_ORIGIN, contentType, createAppHandler, isAppUrl, resolveAppPath, SCHEME_PRIVILEGES } from "./appProtocol";

const root = mkdtempSync(join(tmpdir(), "signtype-app-"));
mkdirSync(join(root, "panel"));
writeFileSync(join(root, "panel", "index.html"), "<!doctype html><title>x</title>");
writeFileSync(join(root, "hand.wasm"), "\0asm");
writeFileSync(join(root, "..secret"), "no");
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("resolveAppPath", () => {
  test("a file of the app's own build", () => {
    expect(resolveAppPath(root, `${APP_ORIGIN}/panel/index.html`)).toBe(join(root, "panel", "index.html"));
    expect(resolveAppPath(root, `${APP_ORIGIN}/panel/index.html?x=1#y`)).toBe(join(root, "panel", "index.html"));
  });

  test("nothing outside the build folder, by any spelling", () => {
    for (const url of [
      `${APP_ORIGIN}/../etc/passwd`,
      `${APP_ORIGIN}/%2e%2e/etc/passwd`,
      `${APP_ORIGIN}/panel/%2e%2e%2f%2e%2e%2fetc/passwd`,
      `${APP_ORIGIN}/panel/..%5c..%5cwindows`,
      `${APP_ORIGIN}/%00`,
      `${APP_ORIGIN}/`,
    ]) {
      // An address may name a file inside the folder once its dots are read (app://panel/../x is app://panel/x),
      // or nothing at all; never one outside it.
      const file = resolveAppPath(root, url);
      expect(file === null || file.startsWith(join(root, "/")), url).toBe(true);
    }
    expect(resolveAppPath(root, `${APP_ORIGIN}/%2e%2e%2f..secret`)).toBeNull();
    expect(resolveAppPath(root, `${APP_ORIGIN}/panel/%2e%2e%2f%2e%2e%2fetc`)).toBeNull();
  });

  test("only the app's own host and scheme", () => {
    expect(resolveAppPath(root, "app://other/panel/index.html")).toBeNull();
    expect(resolveAppPath(root, "file:///etc/passwd")).toBeNull();
    expect(resolveAppPath(root, "https://panel/panel/index.html")).toBeNull();
    expect(resolveAppPath(root, "not a url")).toBeNull();
  });
});

describe("contentType", () => {
  test("names each kind of file the page loads, WebAssembly as application/wasm for streaming compilation", () => {
    expect(contentType("a.html")).toBe("text/html; charset=utf-8");
    expect(contentType("a.js")).toBe("text/javascript; charset=utf-8");
    expect(contentType("a.css")).toBe("text/css; charset=utf-8");
    expect(contentType("a.wasm")).toBe("application/wasm");
    expect(contentType("a.woff2")).toBe("font/woff2");
    expect(contentType("a.task")).toBe("application/octet-stream");
  });
});

describe("createAppHandler", () => {
  const handle = createAppHandler(root, "default-src 'none'");

  test("serves a file with its type, the page's policy, and no sniffing", async () => {
    const response = await handle(new Request(`${APP_ORIGIN}/panel/index.html`));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("content-security-policy")).toBe("default-src 'none'");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toContain("<title>x</title>");
    expect((await handle(new Request(`${APP_ORIGIN}/hand.wasm`))).headers.get("content-type")).toBe("application/wasm");
  });

  test("a missing file or one outside the build is not found", async () => {
    expect((await handle(new Request(`${APP_ORIGIN}/nothing.js`))).status).toBe(404);
    expect((await handle(new Request(`${APP_ORIGIN}/%2e%2e/x`))).status).toBe(404);
    expect((await handle(new Request(`${APP_ORIGIN}/panel`))).status).toBe(404);
  });
});

describe("the scheme", () => {
  test("is a standard, secure scheme the page can fetch from, so the camera, workers and WebAssembly work", () => {
    expect(SCHEME_PRIVILEGES).toEqual({ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } });
  });

  test("isAppUrl is true for the app's own pages only", () => {
    expect(isAppUrl(`${APP_ORIGIN}/panel/index.html`)).toBe(true);
    expect(isAppUrl("app://elsewhere/panel/index.html")).toBe(false);
    expect(isAppUrl("file:///panel/index.html")).toBe(false);
    expect(isAppUrl("")).toBe(false);
  });
});
