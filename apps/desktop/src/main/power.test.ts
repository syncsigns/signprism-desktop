import { EventEmitter } from "node:events";
import { describe, expect, test, vi } from "vitest";
import { POWER_EVENTS, watchPower } from "./power";

describe("watchPower", () => {
  test("the screen locking or unlocking, sleep and wake, and a change of user each start the keys clean", () => {
    expect([...POWER_EVENTS].sort()).toEqual(["lock-screen", "resume", "suspend", "unlock-screen", "user-did-become-active", "user-did-resign-active"]);
    const monitor = new EventEmitter();
    const reset = vi.fn();
    watchPower(monitor, reset);
    for (const event of POWER_EVENTS) monitor.emit(event);
    expect(reset).toHaveBeenCalledTimes(POWER_EVENTS.length);
    monitor.emit("on-battery");
    expect(reset).toHaveBeenCalledTimes(POWER_EVENTS.length);
  });
});
