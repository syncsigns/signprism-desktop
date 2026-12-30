import { describe, expect, test } from "vitest";
import { BANNED, VENDORS, scan } from "./guard";
import { strings } from "./strings";

const rules = (tree: unknown) => scan(tree).map((f) => f.rule);

describe("the real strings", () => {
  test("no banned idiom in any string", () => {
    expect(scan(strings).filter((f) => f.rule === "banned")).toEqual([]);
  });

  test("vendor names appear nowhere", () => {
    expect(scan(strings).filter((f) => f.rule === "vendor")).toEqual([]);
  });

  test("Sign-Speak is named only under strings.notice and strings.ownKeys", () => {
    expect(scan(strings).filter((f) => f.rule === "sign-speak")).toEqual([]);
  });

  test("a credit zone also allows the name (a credit line), and no other key does", () => {
    expect(scan({ credit: { footer: "ASL to text powered by Sign-Speak" } })).toEqual([]);
    expect(scan({ home: { footer: "ASL to text powered by Sign-Speak" } }).map((f) => f.rule)).toEqual(["sign-speak"]);
  });

  test("the model provider is named only under strings.ownKeys", () => {
    expect(scan(strings).filter((f) => f.rule === "model-provider")).toEqual([]);
  });

  test("the browser's own-keys box names both, from strings.ownKeys.browser: the one more place, inside the zone, and nothing else moved", () => {
    const box = JSON.stringify(strings.ownKeys.browser);
    expect(box).toMatch(/Sign-Speak/);
    expect(box).toMatch(/Anthropic/);
    expect(scan({ ownKeys: { browser: strings.ownKeys.browser } })).toEqual([]);
    // The same words anywhere else are caught.
    expect(rules({ sign: { browser: strings.ownKeys.browser } })).toEqual(expect.arrayContaining(["sign-speak", "model-provider"]));
    expect(rules({ check: { untidied: strings.check.untidied } })).toEqual([]);
  });

  test("'voice' appears only under strings.spoken", () => {
    expect(scan(strings).filter((f) => f.rule === "voice")).toEqual([]);
  });

  test("every string can be scanned", () => {
    expect(scan(strings).filter((f) => f.rule === "unscannable")).toEqual([]);
  });

  test("the signer's recording is a video clip: 'take' as a noun appears nowhere", () => {
    expect(scan(strings).filter((f) => f.rule === "take")).toEqual([]);
  });

  // The home page alone connects the app to dictation, in the hosted strings. The app's own words
  // have no such place: in them the whole family stays refused.
  test("the app's own strings have no dictation zone", () => {
    expect(Object.keys(strings)).not.toContain("dictation");
  });
});

describe("'take' as a noun, and the verb", () => {
  test.each([
    "The camera stopped, so your take was cut short.",
    "The key that starts and ends each take.",
    "Each take is sent with them.",
    "Take too large",
    "Takes are kept for a week.",
    "That take had no video in it.",
    "Sign again, or send this take again.",
    "Too few seconds for a take.",
    "You have 3 takes left.",
    "The takes of a message.",
    "A short take: sign again.",
    "No English came back from that take.",
  ])("a noun is caught: %s", (text) => {
    expect(scan({ x: text }).map((f) => f.rule)).toEqual(["take"]);
  });

  test.each([
    "This takes about half a minute.",
    "This one will take about half a minute.",
    "Once it is sent, you cannot take it back.",
    "A new code takes the place of the invitation on this computer.",
    "This number's phone company does not take voicemails this way.",
    "Take it back.",
    "Another app took the camera.",
    "That key is taken by another app.",
    "This is taking longer than usual.",
  ])("the verb passes: %s", (text) => {
    expect(scan({ x: text })).toEqual([]);
  });
});

describe("planted violations are caught", () => {
  test("the guard catches a planted line", () => {
    expect(scan({ x: "Say it again" })).toHaveLength(1);
  });

  test("each banned idiom is caught, in any case", () => {
    for (const phrase of BANNED) {
      expect(scan({ x: `Please ${phrase.toUpperCase()} now` }).map((f) => f.rule)).toContain("banned");
    }
  });

  test("a banned idiom is reported with its path and match", () => {
    expect(scan({ check: { title: "Sounds good" } })).toEqual([
      { path: "check.title", rule: "banned", match: "sounds good", text: "Sounds good" },
    ]);
  });

  test("a curly apostrophe does not hide an idiom", () => {
    expect(rules({ x: "Let’s chat" })).toEqual(["banned"]);
  });

  const FAMILIES: Record<string, string[]> = {
    say: ["say", "says", "saying", "said"],
    speak: ["speak", "speaks", "speaking", "spoke", "speaker", "speakers"],
    talk: ["talk", "talks", "talking", "talked", "talker", "talkers"],
    listen: ["listen", "listens", "listening", "listened", "listener", "listeners"],
    dictate: ["dictate", "dictates", "dictating", "dictated", "dictation"],
  };

  for (const [family, forms] of Object.entries(FAMILIES)) {
    test(`every form of "${family}" is caught`, () => {
      for (const form of forms) {
        expect(scan({ x: `Now ${form}.` })).toEqual([
          { path: "x", rule: "banned", match: form, text: `Now ${form}.` },
        ]);
        expect(rules({ x: `${form.toUpperCase()}…` })).toEqual(["banned"]);
      }
    });
  }

  test("'a spoken version' passes", () => {
    expect(scan({ x: "Add a spoken version" })).toEqual([]);
    expect(scan({ spoken: { title: "Spoken version", add: "Add a spoken version" } })).toEqual([]);
  });

  test("Sign-Speak in an allowed place does not trip the speak family", () => {
    expect(scan({ notice: { body: "Sign-Speak's speaker" } })).toEqual([
      { path: "notice.body", rule: "banned", match: "speaker", text: "Sign-Speak's speaker" },
    ]);
    expect(scan({ notice: { body: "Sign-Speak keeps video" } })).toEqual([]);
  });

  test("a vendor name is caught anywhere, even where Sign-Speak is allowed", () => {
    expect(rules({ app: { about: "Hosted on Vercel" } })).toEqual(["vendor"]);
    expect(rules({ notice: { body: "Stored by Mux" } })).toEqual(["vendor"]);
    expect(rules({ ownKeys: { body: "Stored by Supabase" } })).toEqual(["vendor"]);
    for (const name of VENDORS) {
      expect(rules({ x: `Powered by ${name}` })).toEqual(["vendor"]);
    }
  });

  test("the voicemail service's name is caught anywhere, the voicemail's own words included", () => {
    expect(VENDORS).toContain("slybroadcast");
    expect(rules({ voicemail: { outside: "It goes through Slybroadcast." } })).toEqual(["vendor"]);
    expect(rules({ notice: { body: "Left by slybroadcast" } })).toEqual(["vendor"]);
  });

  test("Sign-Speak outside notice and ownKeys is caught once, not also as a banned word", () => {
    expect(scan({ app: { about: "Made with Sign-Speak" } })).toEqual([
      { path: "app.about", rule: "sign-speak", match: "sign-speak", text: "Made with Sign-Speak" },
    ]);
    expect(rules({ x: "Made with SignSpeak" })).toEqual(["sign-speak"]);
  });

  test("the model provider outside ownKeys is caught", () => {
    expect(rules({ notice: { body: "Written by Anthropic" } })).toEqual(["model-provider"]);
    expect(rules({ app: { about: "Ask Claude" } })).toEqual(["model-provider"]);
  });

  test("'voice' outside spoken is caught", () => {
    expect(rules({ app: { about: "Pick a voice" } })).toEqual(["voice"]);
    expect(rules({ x: "Two voices" })).toEqual(["voice"]);
  });
});

describe("the company name", () => {
  test("SyncSigns in the right case passes", () => {
    expect(scan({ x: "by SyncSigns", y: "SyncSigns's team" })).toEqual([]);
  });

  test("wrong casing or spacing is caught, with a planted line for each", () => {
    for (const bad of ["Syncsigns", "syncsigns", "SYNCSIGNS", "Sync Signs", "sync signs"]) {
      expect(scan({ x: `Made by ${bad}.` })).toEqual([
        { path: "x", rule: "company-name", match: bad, text: `Made by ${bad}.` },
      ]);
    }
  });

  test("an address that contains the name is fine", () => {
    expect(scan({ x: "Visit syncsigns.com or write to hello@syncsigns.com" })).toEqual([]);
  });
});

describe("what is allowed", () => {
  test("Sign-Speak is allowed under notice and ownKeys without tripping the word 'speak'", () => {
    const tree = {
      notice: { body: "Your video is sent to Sign-Speak, the company whose AI translates ASL." },
      ownKeys: { label: "Your Sign-Speak key", possessive: "Sign-Speak's terms apply" },
    };
    expect(scan(tree)).toEqual([]);
  });

  test("the model provider is allowed under ownKeys", () => {
    expect(scan({ ownKeys: { model: "Your Anthropic key", also: "Claude" } })).toEqual([]);
  });

  test("'voice' is allowed under spoken, nested", () => {
    expect(scan({ spoken: { picker: { label: "Choose a voice" } } })).toEqual([]);
  });

  test("a banned idiom is still caught inside an allowed place", () => {
    expect(rules({ spoken: { label: "A voice to talk with" } })).toEqual(["banned", "banned"]);
  });

  test("a place is allowed only by its top-level name", () => {
    expect(rules({ app: { notice: "Sign-Speak" } })).toEqual(["sign-speak"]);
    expect(rules({ app: { spoken: "A voice" } })).toEqual(["voice"]);
  });

  test("the noun 'dictation', and 'voice', are allowed under dictation, nested", () => {
    expect(scan({ dictation: { kind: "ASL dictation", meta: { gap: "Dictation used to need a voice. Now it works in ASL." } } })).toEqual([]);
  });

  test("under dictation the verb is still caught in every form, and so is every other idiom", () => {
    for (const form of ["dictate", "dictates", "dictating", "dictated"]) {
      expect(scan({ dictation: { x: `Now ${form}.` } })).toEqual([{ path: "dictation.x", rule: "banned", match: form, text: `Now ${form}.` }]);
    }
    expect(rules({ dictation: { x: "Dictation, so you can talk less" } })).toEqual(["banned"]);
    expect(rules({ dictation: { x: "Dictation by Sign-Speak" } })).toEqual(["sign-speak"]);
  });

  test("the noun is allowed only by the top-level name: anywhere else it is caught", () => {
    expect(rules({ home: { dictation: "ASL dictation" } })).toEqual(["banned"]);
    expect(rules({ spoken: { x: "ASL dictation" } })).toEqual(["banned"]);
  });
});

describe("matching", () => {
  test("matches whole words only", () => {
    expect(scan({ x: "An essay about a talkative, listed, saydo or dictator" })).toEqual([]);
    expect(scan({ x: "Muxed, vercelian, neonatal" })).toEqual([]);
  });

  test("matches whole words in any case, next to punctuation", () => {
    expect(rules({ x: "SAY." })).toEqual(["banned"]);
    expect(rules({ x: "(speak)" })).toEqual(["banned"]);
    expect(rules({ x: "Neon-lit" })).toEqual(["vendor"]);
  });

  test("'spoken' is not 'speak'", () => {
    expect(scan({ x: "Add a spoken version" })).toEqual([]);
  });

  test("reports every violation in one string", () => {
    expect(rules({ x: "Say it, then listen" })).toEqual(["banned", "banned"]);
  });
});

describe("walking the tree", () => {
  test("walks nested objects and arrays and reports the path", () => {
    const found = scan({ a: { b: ["fine", { c: "Talk soon" }] } });
    expect(found.map((f) => f.path)).toEqual(["a.b.1.c"]);
  });

  test("ignores values that are not text", () => {
    expect(scan({ n: 3, b: true, z: null, u: undefined })).toEqual([]);
  });

  test("scans the result of a function string, called with a placeholder for each parameter", () => {
    const tree = { x: (name: string) => `Hello ${name}, say it` };
    expect(scan(tree)).toEqual([
      { path: "x", rule: "banned", match: "say", text: "Hello x, say it" },
    ]);
    expect(scan({ y: (a: string, b: string) => `${a} ${b}` })).toEqual([]);
  });

  test("also calls a function with the numbers 1 and 2, so each plural branch is scanned", () => {
    const tree = { x: (n: number) => (n === 1 ? "One item" : `${n} items, talk soon`) };
    expect(scan(tree)).toEqual([
      { path: "x", rule: "banned", match: "talk soon", text: "x items, talk soon" },
    ]);
    const one = { x: (n: number) => (n === 1 ? "Say hi" : "Fine") };
    expect(rules(one)).toEqual(["banned"]);
  });

  test("a function that works only on numbers is scanned, not reported as unscannable", () => {
    const tree = { x: (n: number) => `${n.toFixed(0)} left` };
    expect(scan(tree)).toEqual([]);
  });

  test("the same finding from several calls is reported once", () => {
    expect(rules({ x: (n: number) => `Say ${n}` })).toEqual(["banned"]);
  });

  test("a function that throws is reported, not swallowed", () => {
    const tree = {
      x: () => {
        throw new Error("boom");
      },
    };
    expect(rules(tree)).toEqual(["unscannable"]);
  });

  test("unscannable is reported only when every call fails", () => {
    const partly = { x: (n: unknown) => (typeof n === "string" ? "Fine" : (() => { throw new Error("no"); })()) };
    expect(scan(partly)).toEqual([]);
  });

  test("a function that returns something other than text is reported", () => {
    expect(rules({ x: (() => 42) as unknown as () => string })).toEqual(["unscannable"]);
  });
});
