// My signs on the panel page: the check panel's callbacks that learn what the person's own signs came back
// as, put a reading back, or forget one. They build on the signs as last changed, not on what the page last drew: one
// edit can learn for several names before the page draws again, and each change must keep the one before it.
import { forget, learn, learnNew, putBack } from "@signtype/core";
import type { Learned, MySign } from "@signtype/core";
import type { DesktopSettings } from "../../main/settingsStore";
import { addName } from "../../shared/contextsEdit";

type Change = Partial<Pick<DesktopSettings, "names" | "signs">>;

export interface MySignsDeps {
  /** Saves a change, showing it at once (the page goes back to what is kept if it cannot be written). */
  update(change: Change): void;
  /** The same, giving whether it was kept: Remember says so. */
  keep(change: Change): Promise<boolean>;
}


export function createMySigns(d: MySignsDeps) {
  let names: string[] = [];
  let signs: MySign[] = [];
  const change = (f: (s: MySign[]) => MySign[]) => (signs = f(signs));
  /** What each learn from an edit added, by meaning and reading, for its Forget to take back (review N3). */
  const learned = new Map<string, Learned>();
  const at = (meaning: string, reading: string) => `${meaning.trim().toLocaleLowerCase()}\n${reading.trim().toLocaleLowerCase()}`;
  return {
    /** The names and signs as the page draws them now: the newest kept, so later changes build on them. */
    seen(nowNames: string[], nowSigns: MySign[]) {
      names = nowNames;
      signs = nowSigns;
    },
    /**
     * A name typed in while correcting, added to the list with the words it replaced. Learned only once the name is
     * known to be on the list (M8): false when the list is full or the change was not kept.
     */
    async onRemember(name: string, reading?: string): Promise<boolean> {
      const added = addName(names, name);
      if (!added.ok && added.why !== "already") return false;
      if (added.ok) names = added.names;
      const before = signs;
      const next = reading ? change((s) => learn(s, name, reading)) : before;
      if (!added.ok) return next === before || d.keep({ signs: next });
      return d.keep({ names: added.names, signs: next });
    },
    /** A name already on the list, typed in place of other words. True when the words are new to its sign. */
    onLearn(meaning: string, reading: string): boolean {
      const { signs: next, learned: l } = learnNew(signs, meaning, reading);
      d.update({ signs: change(() => next) });
      if (l) learned.set(at(meaning, reading), l);
      return l !== null;
    },
    /** A change put back: counted against that reading. */
    onPutBack(meaning: string, reading: string) {
      d.update({ signs: change((s) => putBack(s, meaning, reading)) });
    },
    /** "Forget it" on words learned unasked: what that learn added is taken back, and nothing the person had before. */
    onForget(meaning: string, reading: string) {
      const l = learned.get(at(meaning, reading));
      if (!l) return;
      learned.delete(at(meaning, reading));
      d.update({ signs: change((s) => forget(s, l)) });
    },
  };
}
