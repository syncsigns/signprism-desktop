// The saved example: in the e2e run, and in an app run from source with SIGNTYPE_REPLAY=1 (main/connection.ts), the
// panel runs on core's replay backend, and every take comes back as this saved answer; nothing leaves this computer.
// A packaged app never uses it.
import type { ReplayFixture } from "@signtype/core/replay";

const RAW = "I can meet on Friday. Please send the forms before then.";

export const REPLAY: ReplayFixture[] = [
  {
    translation: {
      takeId: "replay",
      phrases: [
        { id: "replay-1", text: "I can meet on Friday.", startMs: 400, endMs: 2200 },
        { id: "replay-2", text: "Please send the forms before then.", startMs: 2400, endMs: 4600 },
      ],
      raw: RAW,
      confidence: 0.92,
    },
  },
];

/** A short wait, as a real answer has. */
export const REPLAY_DELAY = { translate: 600, shape: 300 };
