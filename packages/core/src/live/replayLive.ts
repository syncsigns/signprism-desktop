// Plays a saved live event log through reduceLive with its own timing: for tests, the panels page, and the app's
// replay mode. The log is the measuring tool's (scripts/realtime/run.ts): each event with the milliseconds since the
// call was opened. Its own local events are passed through too; reduceLive knows "sent slr.start" and ignores the rest.
import { initialLiveState, reduceLive } from "./events";
import type { LiveState } from "./events";

export interface LiveLog { events: { at: number; event: unknown }[] }

export interface LiveReplay {
  /** The state after the last event, or where it was stopped. */
  done: Promise<LiveState>;
  stop(): void;
}

/** `speed` 2 plays the log twice as fast. `onState` is told each change, as the engine's text would be. */
export function replayLive(log: LiveLog, opts: { onState(state: LiveState): void; speed?: number }): LiveReplay {
  const speed = opts.speed ?? 1;
  const events = [...log.events].sort((a, b) => a.at - b.at);
  const start = events[0]?.at ?? 0;
  let state = initialLiveState;
  let i = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finish!: (s: LiveState) => void;
  const done = new Promise<LiveState>((resolve) => { finish = resolve; });

  const step = () => {
    if (i >= events.length) return finish(state);
    const next = events[i]!;
    const prev = i === 0 ? start : events[i - 1]!.at;
    timer = setTimeout(() => {
      i++;
      play(next.event);
      step();
    }, (next.at - prev) / speed);
  };
  const play = (event: unknown) => {
    const before = state;
    state = reduceLive(state, event);
    if (state !== before) opts.onState(state);
  };

  step();
  return {
    done,
    stop() {
      clearTimeout(timer);
      i = events.length;
      finish(state);
    },
  };
}
