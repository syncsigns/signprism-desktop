/**
 * The Content-Security-Policy of the app's own page. The shipped page loads only its own files: no inline or eval
 * script, no remote host, no form. It may compile WebAssembly ('wasm-unsafe-eval', which allows no JavaScript eval)
 * and start workers from its own files, for the hand tracker and the live session's frame encoder, and fetch its own
 * files (the tracker's model). The camera's picture needs no source; the check panel's clip plays from blob:.
 * The dev page also runs the dev server's reload script and connects back to it.
 */
export function contentSecurityPolicy({ dev }: { dev: boolean }): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'none'"],
    "script-src": dev ? ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'"] : ["'self'", "'wasm-unsafe-eval'"],
    "worker-src": ["'self'"],
    "style-src": dev ? ["'self'", "'unsafe-inline'"] : ["'self'"],
    "font-src": ["'self'"],
    "img-src": ["'self'", "data:", "blob:"],
    "media-src": ["'self'", "blob:"],
    "connect-src": dev ? ["'self'", "http://localhost:*", "ws://localhost:*"] : ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");
}
