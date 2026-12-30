// The page is served from app://panel/, a scheme of the app's own, and not from file://. A standard, secure origin
// gives the page what the camera, workers and WebAssembly need, under a policy where 'self' means the app's own build
// and nothing else on disk; and file:// keeps none of its old extra privileges (the fuse is off in builder-config.ts).
import { readFile, stat } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";

export const SCHEME = "app";
export const HOST = "panel";
export const APP_ORIGIN = `${SCHEME}://${HOST}`;

/** Registered before the app is ready (protocol.registerSchemesAsPrivileged). */
export const SCHEME_PRIVILEGES = {
  scheme: SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
} as const;

export const isAppUrl = (url: string): boolean => {
  try {
    const u = new URL(url);
    return u.protocol === `${SCHEME}:` && u.host === HOST;
  } catch {
    return false;
  }
};

/** The file under `root` that an app:// address names, or null for anything outside it or not the app's own. */
export function resolveAppPath(root: string, url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== `${SCHEME}:` || u.host !== HOST) return null;
  let path: string;
  try {
    path = decodeURIComponent(u.pathname);
  } catch {
    return null;
  }
  if (path.includes("\0") || path.includes("\\")) return null;
  const file = resolve(root, `.${path}`);
  const inside = relative(resolve(root), file);
  if (!inside || inside.startsWith("..") || isAbsolute(inside) || inside.split(sep).includes("..")) return null;
  return file;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

export const contentType = (file: string): string => TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";

/** The protocol handler: the build's files, each with its type and the page's policy; anything else is not found. */
export function createAppHandler(root: string, csp: string): (request: Request) => Promise<Response> {
  const notFound = () => new Response(null, { status: 404 });
  return async (request) => {
    const file = resolveAppPath(root, request.url);
    if (!file) return notFound();
    try {
      if (!(await stat(file)).isFile()) return notFound();
      const body = await readFile(file);
      return new Response(body, {
        status: 200,
        headers: { "content-type": contentType(file), "content-security-policy": csp, "x-content-type-options": "nosniff" },
      });
    } catch {
      return notFound();
    }
  };
}
