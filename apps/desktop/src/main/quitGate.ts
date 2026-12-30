// Quitting finishes what the app has started, for a bounded time: the person's clipboard put back after a paste, and
// a live call's last "finished" and its hang-up. The first Quit is held while they finish, each for its own limit at
// most, then the app quits for real. With nothing under way it is not held at all, so log out and shut down never wait.

export interface QuitWait {
  wait(): Promise<unknown>;
  /** The longest this may hold the quit. */
  limitMs: number;
  /** Whether there is anything to wait for now. */
  pending(): boolean;
}

export function createQuitGate(o: { waits: QuitWait[]; quit(): void }) {
  let state: "open" | "waiting" | "done" = "open";
  const bounded = ({ wait, limitMs }: QuitWait) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, limitMs);
      Promise.resolve()
        .then(wait)
        .catch(() => {})
        .finally(() => {
          clearTimeout(timer);
          resolve();
        });
    });
  return {
    /** A Quit has begun (held or not): nothing new is to start, such as a take, that the quit would cut short. */
    quitting: () => state !== "open",
    /** Electron's before-quit: held once while the waits run; the quit asked for after them goes through. */
    beforeQuit(event: { preventDefault(): void }) {
      if (state === "done") return;
      if (state === "open") {
        const busy = o.waits.filter((w) => w.pending());
        if (busy.length === 0) {
          state = "done";
          return;
        }
        event.preventDefault();
        state = "waiting";
        void Promise.all(busy.map(bounded)).then(() => {
          state = "done";
          o.quit();
        });
        return;
      }
      event.preventDefault();
    },
  };
}
