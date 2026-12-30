import { describe, expect, test } from "vitest";
import { saveChange } from "./saveSettings";

type S = { noticeSeen: boolean; names: string[] };

/** A settings holder like React's state: set with a value or an updater. */
function holder(initial: S) {
  let value = initial;
  return {
    get: () => value,
    set: (next: S | ((s: S) => S)) => {
      value = typeof next === "function" ? next(value) : next;
    },
  };
}

describe("saveChange", () => {
  test("shows the change at once and then the settings as saved", async () => {
    const h = holder({ noticeSeen: false, names: [] });
    const saving = saveChange<S>({ noticeSeen: true }, { set: h.set, save: async () => ({ noticeSeen: true, names: ["Ana"] }), reload: async () => h.get() });
    expect(h.get().noticeSeen).toBe(true);
    await saving;
    expect(h.get()).toEqual({ noticeSeen: true, names: ["Ana"] });
    expect(await saving).toBe(true);
  });

  test("it says whether the change was kept, so the window can say when it was put back", async () => {
    const h = holder({ noticeSeen: false, names: [] });
    expect(await saveChange<S>({ noticeSeen: true }, { set: h.set, save: () => Promise.reject(new Error("no")), reload: async () => h.get() })).toBe(false);
  });

  test("a save that fails puts back what the settings file holds", async () => {
    const h = holder({ noticeSeen: false, names: ["Ana"] });
    await saveChange<S>({ noticeSeen: true }, {
      set: h.set,
      save: () => Promise.reject(new Error("disk full")),
      reload: async () => ({ noticeSeen: false, names: ["Ana"] }),
    });
    expect(h.get().noticeSeen).toBe(false);
  });

  test("when the file cannot be read either, the change is undone", async () => {
    const h = holder({ noticeSeen: false, names: ["Ana"] });
    await saveChange<S>({ names: ["Ana", "Ben"] }, { set: h.set, save: () => Promise.reject(new Error("no")), reload: () => Promise.reject(new Error("no")) });
    expect(h.get()).toEqual({ noticeSeen: false, names: ["Ana"] });
  });
});
