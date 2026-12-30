// The question before a quit while a video is on its way: quitting stops its clips, and the link then shows the English
// only. It sits in Electron's before-quit, which every quit by the person's hand goes through: the tray's Quit, the
// Mac's app menu and Cmd+Q, the Dock's Quit (while settings is open the app has a Dock icon), and a quit sent by another
// app such as Activity Monitor. On Windows the tray's Quit is the only one: the app has no menu bar there, and closing a
// window never quits it.
//
// A quit by the system is never asked: nobody may be there to answer (a restart for an update at night). On Windows,
// Electron does not send before-quit for a shut down, a restart or a log out at all. On a Mac the system's notice that
// it is about to power off or log out (powerMonitor's "shutdown") comes first, and calls systemEnding(). A quit the app
// starts itself without the person (Delete my data's restart) uses app.exit, which skips before-quit.

/** Electron's before-quit event, as far as it is used. */
export interface QuitEvent {
  preventDefault(): void;
}

export function createQuitQuestion(o: {
  /** A clip of this run is on its way. */
  sending(): boolean;
  /** The question: true for Quit anyway, false for Keep sending. */
  ask(): Promise<boolean>;
  /** Quit again, after Quit anyway. */
  quit(): void;
}) {
  /** "through": quitting goes on unasked from here (answered, nothing was on its way, or the system is ending). */
  let state: "open" | "asking" | "through" = "open";
  return {
    /** The system is shutting down, restarting or logging out: its quit goes through, and an open question with it. */
    systemEnding() {
      const wasAsking = state === "asking";
      state = "through";
      if (wasAsking) o.quit();
    },
    /** Electron's before-quit. True when the quit is held here (the rest of before-quit then waits for the next). */
    beforeQuit(event: QuitEvent): boolean {
      if (state === "through") return false;
      if (state === "open" && !o.sending()) {
        state = "through";
        return false;
      }
      event.preventDefault();
      if (state === "asking") return true;
      state = "asking";
      void o
        .ask()
        // A question that cannot be shown must not trap the person in an app they asked to quit.
        .catch(() => true)
        .then((yes) => {
          if (state !== "asking") return;
          state = yes ? "through" : "open";
          if (yes) o.quit();
        });
      return true;
    },
  };
}
