// My signs and names: the person's names and unusual words, and what each one's sign has come back as (My signs).
// Each take is sent with the names (recognition's hint for a recording, and shaping for every take), so they come out
// spelled right; shaping also gets what each sign came back as, to write the name in its place. The check panel adds
// to the list ("Remember Jahn?"), and learns what a sign came back as when the person corrects it. Removing a name
// removes what was learned for it; each of those can also be removed on its own. A sign can also be added by signing it:
// what it means is typed here (and added to the list), then the panel opens to teach it (core's AddSign).
import { useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { removeReading, signToTeach, strings } from "@signtype/core";
import type { MySign } from "@signtype/core";
import { Icon } from "@signtype/core/ui";
import { addName, removeEntry } from "../../shared/contextsEdit";
import type { NameAdded } from "../../shared/contextsEdit";
import type { TeachOpened } from "../../main/ipc";
import { LIMITS } from "../../shared/limits";
import { FIELD, ICON_BUTTON, MAIN, SectionHead, Status } from "./parts";
import type { SectionProps } from "./SettingsApp";
import type { DesktopSettings } from "../../main/settingsStore";

const n = strings.settings.names;
const t = strings.settings.signs;

export function Names({ settings, update, titleId, account }: SectionProps) {
  const id = useId();
  const [name, setName] = useState("");
  const [refused, setRefused] = useState<Exclude<Exclude<NameAdded, { ok: true }>["why"], "blank"> | null>(null);
  const add = (e: FormEvent) => {
    e.preventDefault();
    const r = addName(settings.names, name);
    if (!r.ok) return setRefused(r.why === "blank" ? null : r.why);
    setRefused(null);
    update({ names: r.names });
    setName("");
  };
  // Clips of a removed sign that could not be deleted (main tries again at each save and start): said here.
  const [clipsLeft, setClipsLeft] = useState(false);
  useEffect(() => {
    const api = window.stt.settingsPage;
    void api.mySignClipsLeft().then(setClipsLeft, () => setClipsLeft(false));
    return api.onMySignClipsLeft(setClipsLeft);
  }, []);
  const signOf = (x: string): MySign | undefined => settings.signs.find((s) => s.meaning.toLocaleLowerCase() === x.toLocaleLowerCase() && s.readings.length > 0);
  // Names with what their sign came back as get a row each; the rest stay together as a list of names.
  const learned = settings.names.filter((x) => signOf(x));
  const plain = settings.names.filter((x) => !signOf(x));
  const nameChip = (x: string) => (
    <span className="st-pill flex items-center gap-1 py-1 pl-3.5 pr-1 text-[0.875rem] font-medium">
      <span>{x}</span>
      <button type="button" aria-label={n.remove(x)} className={`${ICON_BUTTON} size-7 rounded-full`} onClick={() => update(removeEntry(settings, x))}>
        <Icon name="close" size={14} />
      </button>
    </span>
  );
  return (
    <>
      <SectionHead id={titleId} title={t.title} intro={n.intro} />
      <p className="-mt-2 text-[0.84375rem] leading-relaxed text-white/84">{t.intro}</p>
      <form className="st-well flex flex-col gap-2 p-4" onSubmit={add}>
        <label htmlFor={id} className="text-[0.8125rem] font-semibold text-white/92">
          {n.label}
        </label>
        <div className="flex gap-2">
          <input id={id} className={`${FIELD} min-w-0 flex-1`} value={name} maxLength={LIMITS.name + 1} autoComplete="off" onChange={(e) => setName(e.target.value)} />
          <button type="submit" className={MAIN} disabled={name.trim() === ""}>
            <Icon name="plus" />
            <span>{n.add}</span>
          </button>
        </div>
        <Status icon="alert">{refused ? n[refused] : null}</Status>
      </form>
      {learned.length ? (
        <ul className="flex flex-col gap-2" data-signs="">
          {learned.map((x) => {
            const sign = signOf(x)!;
            return (
              <li key={x} className="st-well flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
                {nameChip(x)}
                <span className="text-[0.78125rem] font-semibold text-white/84">{t.readings}</span>
                <ul className="flex flex-wrap gap-1.5">
                  {sign.readings.map((r) => (
                    <li key={r.text} className="flex items-center gap-0.5 rounded-full bg-white/8 py-0.5 pl-3 pr-0.5 text-[0.8125rem] ring-1 ring-inset ring-white/14">
                      <span>{r.text}</span>
                      <button
                        type="button"
                        aria-label={t.removeReading(r.text, x)}
                        className={`${ICON_BUTTON} size-6 rounded-full`}
                        onClick={() => update({ signs: removeReading(settings.signs, sign.id, r.text) })}
                      >
                        <Icon name="close" size={12} />
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      ) : null}
      {plain.length ? (
        <ul className="flex flex-wrap gap-2" data-names="">
          {plain.map((x) => (
            <li key={x}>{nameChip(x)}</li>
          ))}
        </ul>
      ) : null}
      {settings.names.length ? <p className="text-[0.8125rem] leading-normal text-white/78">{t.removeLine}</p> : <p className="text-[0.84375rem] text-white/78">{n.empty}</p>}
      <div data-clips-left="">
        <Status icon="alert" tone="strong">{clipsLeft ? t.clipsLeft : null}</Status>
      </div>
      <AddSignForm settings={settings} canTranslate={account.mode !== "none"} />
    </>
  );
}

/** The settings window's controls here are 44 px high, as the panel's are. */
const TALL = (cls: string) => cls.replace("min-h-10", "min-h-11");

type AddStatus = Exclude<TeachOpened, "gone"> | "tooLong" | "full" | "failed";

/**
 * Add a sign by signing it: what it means, then the panel. The meaning goes on the names list (if it is not there) with
 * a sign of no readings yet, whose id the video clips are kept under; then main opens the panel on it. With neither an
 * invitation nor own keys there is no way to sign, and the form says so first.
 */
function AddSignForm({ settings, canTranslate }: { settings: DesktopSettings; canTranslate: boolean }) {
  const api = window.stt.settingsPage;
  const id = useId();
  const lineId = useId();
  const headingId = useId();
  const [meaning, setMeaning] = useState("");
  const [status, setStatus] = useState<AddStatus | null>(null);
  const [working, setWorking] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const typed = meaning.trim();
    if (!typed || working) return;
    if (!canTranslate) return setStatus("noWay");
    const added = addName(settings.names, typed);
    if (!added.ok && added.why !== "already") return setStatus(added.why === "blank" ? null : added.why);
    const names = added.ok ? added.names : settings.names;
    const asListed = added.ok ? typed : (settings.names.find((x) => x.toLocaleLowerCase() === typed.toLocaleLowerCase()) ?? typed);
    const { signs, id: signId } = signToTeach(settings.signs, asListed);
    setWorking(true);
    try {
      await api.save({ names, signs });
      const opened = await api.teachSign(signId);
      setStatus(opened === "gone" ? "failed" : opened);
      if (opened === "opened") setMeaning("");
    } catch {
      setStatus("failed");
    } finally {
      setWorking(false);
    }
  };
  const said: Record<AddStatus, string> = {
    opened: t.addOpened,
    busy: t.addBusy,
    noWay: t.addNoWay,
    tooLong: n.tooLong,
    full: n.full,
    failed: strings.settings.saveFailed,
  };
  return (
    <section aria-labelledby={headingId} className="st-well flex flex-col gap-2 p-4" data-add-sign-form="">
      <h2 id={headingId} className="text-[0.9375rem] font-semibold">
        {t.addHeading}
      </h2>
      <p id={lineId} className="text-[0.8125rem] leading-normal text-white/78">
        {t.addLine}
      </p>
      <form className="flex flex-col gap-2" onSubmit={(e) => void submit(e)}>
        <label htmlFor={id} className="text-[0.8125rem] font-semibold text-white/92">
          {t.addLabel}
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id={id}
            aria-describedby={lineId}
            className={`${TALL(FIELD)} min-w-0 flex-1 basis-48`}
            value={meaning}
            maxLength={LIMITS.name + 1}
            autoComplete="off"
            onChange={(e) => {
              setMeaning(e.target.value);
              setStatus(null);
            }}
          />
          <button type="submit" className={TALL(MAIN)} disabled={meaning.trim() === "" || working}>
            <Icon name="hand" />
            <span>{t.addStart}</span>
          </button>
        </div>
        <Status icon={status === "opened" ? "check" : "alert"}>{status ? said[status] : null}</Status>
      </form>
    </section>
  );
}
