import { describe, expect, test } from "vitest";
import { contentSecurityPolicy } from "./csp";

const directives = (policy: string) =>
  Object.fromEntries(
    policy.split(";").map((part) => {
      const [name, ...sources] = part.trim().split(/\s+/);
      return [name, sources];
    }),
  );

describe("contentSecurityPolicy", () => {
  test("the shipped page loads nothing but its own files", () => {
    const csp = directives(contentSecurityPolicy({ dev: false }));
    expect(csp["default-src"]).toEqual(["'none'"]);
    expect(csp["style-src"]).toEqual(["'self'"]);
    expect(csp["font-src"]).toEqual(["'self'"]);
    expect(csp["img-src"]).toEqual(["'self'", "data:", "blob:"]);
    expect(csp["base-uri"]).toEqual(["'none'"]);
    expect(csp["form-action"]).toEqual(["'none'"]);
    expect(csp["object-src"]).toEqual(["'none'"]);
  });

  test("the shipped page may compile WebAssembly and start workers from its own files, for the hand tracker and the frame encoder", () => {
    const csp = directives(contentSecurityPolicy({ dev: false }));
    expect(csp["script-src"]).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(csp["worker-src"]).toEqual(["'self'"]);
    // The hand tracker's model and WebAssembly are fetched from the app's own files.
    expect(csp["connect-src"]).toEqual(["'self'"]);
  });

  test("the check panel's clip plays from a blob: address", () => {
    expect(directives(contentSecurityPolicy({ dev: false }))["media-src"]).toEqual(["'self'", "blob:"]);
  });

  test("the shipped page allows no inline or eval script and no remote host", () => {
    const policy = contentSecurityPolicy({ dev: false });
    expect(policy).not.toMatch(/unsafe-inline|'unsafe-eval'|https?:|\*|ws:/);
  });

  test("the dev page may reach the dev server and run its reload script, and only there", () => {
    const csp = directives(contentSecurityPolicy({ dev: true }));
    expect(csp["connect-src"]).toContain("ws://localhost:*");
    expect(csp["script-src"]).toContain("'unsafe-inline'");
    expect(contentSecurityPolicy({ dev: false })).not.toContain("localhost");
  });
});
