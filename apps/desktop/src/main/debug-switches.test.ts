import { describe, expect, test } from "vitest";
import { refusesDebugging } from "./debug-switches";

const none = () => false;

describe("refusesDebugging", () => {
  test("a packaged app refuses both remote debugging switches, in any spelling", () => {
    for (const arg of [
      "--remote-debugging-port=9222",
      "--remote-debugging-port",
      "--remote-debugging-port=0",
      "--remote-debugging-pipe",
      "--remote-debugging-pipe=json",
      "--REMOTE-DEBUGGING-PORT=1",
      "-remote-debugging-port=1",
      "/remote-debugging-pipe",
    ]) {
      expect(refusesDebugging({ packaged: true, argv: ["app", arg], hasSwitch: none }), arg).toBe(true);
    }
  });

  test("a packaged app also refuses what Chromium's own command line reports", () => {
    for (const name of ["remote-debugging-port", "remote-debugging-pipe"]) {
      expect(refusesDebugging({ packaged: true, argv: ["app"], hasSwitch: (s) => s === name }), name).toBe(true);
    }
  });

  test("there is no exception for the packaged app", () => {
    // No environment variable, no other switch and no argument position lets it through.
    const argv = ["app", "--allow-debugging", "--remote-debugging-port=9222", "--dev"];
    expect(refusesDebugging({ packaged: true, argv, hasSwitch: none })).toBe(true);
    expect(refusesDebugging({ packaged: true, argv: ["app", "--", "--remote-debugging-pipe"], hasSwitch: none })).toBe(true);
  });

  test("an app run from source may be debugged", () => {
    expect(refusesDebugging({ packaged: false, argv: ["app", "--remote-debugging-port=9222"], hasSwitch: () => true })).toBe(false);
  });

  test("a packaged app with no debugging switch starts", () => {
    const argv = ["app", "--user-data-dir=/tmp/x", "--remote-debugging-portal", "remote-debugging-port"];
    expect(refusesDebugging({ packaged: true, argv, hasSwitch: none })).toBe(false);
  });
});
