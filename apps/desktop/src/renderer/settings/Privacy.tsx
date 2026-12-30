// Privacy: where the video goes (the notice's own words), the history on this computer, and corrections (on own keys
// only, for now). Both are off until the person turns them on. The history is text only, kept encrypted by the main process; this page reads it
// only while it shows, and turning it off asks first, since that deletes what is kept.
import { useCallback, useEffect, useId, useState } from "react";
import { strings } from "@signtype/core";
import { Icon } from "@signtype/core/ui";
import type { ForgetPart } from "../../main/forgetData";
import type { HistoryEntry } from "../../main/history";
import { Ask, Group, QUIET, SECONDARY, SectionHead, Switch } from "./parts";
import type { SectionProps } from "./SettingsApp";

const p = strings.settings.privacy;
/** A small text button with its icon beside it, for each entry. */
const SMALL = "st-button st-quiet inline-flex min-h-9 items-center gap-1.5 rounded-[9px] px-2.5 text-[0.8125rem] font-semibold text-white/92";

/** What happened to an entry's English, and when. */
function whatHappened(e: HistoryEntry): string {
  const when = new Date(e.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  if (e.how === "clipboard") return p.entryClipboard(when);
  if (e.how === "email") return p.entryEmail(when);
  if (e.how === "post") return p.entryPost(when);
  return e.app ? p.entryIn(e.app, when) : p.entryTyped(when);
}

/** The start of an entry's English, to name its buttons. */
const START = 32;
const startOf = (english: string) => {
  const one = english.replace(/\s+/g, " ").trim();
  return one.length > START ? `${one.slice(0, START).trimEnd()}…` : one;
};

function HistoryList({ entries, onChanged, onClear }: { entries: HistoryEntry[]; onChanged(): void; onClear(): void }) {
  const api = window.stt.settingsPage;
  const [copied, setCopied] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [notDeleted, setNotDeleted] = useState<string | null>(null);
  if (entries.length === 0) return <p className="text-[0.84375rem] text-white/78">{p.historyEmpty}</p>;
  return (
    <div className="flex flex-col gap-3">
      <ul aria-label={p.historyLabel} className="flex flex-col gap-2" data-history-list="">
        {entries.map((e) => (
          <li key={e.id} className="flex items-start gap-3 rounded-[12px] bg-white/5 px-3.5 py-2.5">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="whitespace-pre-wrap break-words text-[0.90625rem] leading-normal">{e.english}</p>
              <p className="text-[0.78125rem] text-white/70">{whatHappened(e)}</p>
              {notDeleted === e.id ? (
                <p role="alert" className="text-[0.78125rem] font-semibold text-white/92">
                  {p.deleteFailed}
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {copied === e.id ? (
                <span role="status" className="px-2 text-[0.78125rem] font-semibold text-white/88">
                  {p.copied}
                </span>
              ) : null}
              <button
                type="button"
                className={SMALL}
                aria-label={p.copyEntry(startOf(e.english))}
                onClick={() => void api.historyCopy(e.id).then(() => setCopied(e.id))}
              >
                <Icon name="copy" size={16} />
                <span>{p.copy}</span>
              </button>
              <button
                type="button"
                className={SMALL}
                aria-label={p.deleteEntry(startOf(e.english))}
                onClick={() =>
                  void api.historyRemove(e.id).then(
                    (ok) => {
                      setNotDeleted(ok ? null : e.id);
                      onChanged();
                    },
                    () => setNotDeleted(e.id),
                  )
                }
              >
                <Icon name="trash" size={16} />
                <span>{p.delete}</span>
              </button>
            </div>
          </li>
        ))}
      </ul>
      {asking ? (
        <Ask
          question={p.deleteAllQuestion}
          yes={p.deleteAll}
          no={p.keepThem}
          onNo={() => setAsking(false)}
          onYes={() => {
            setAsking(false);
            onClear();
          }}
        />
      ) : (
        <button type="button" className={`${QUIET} w-fit`} onClick={() => setAsking(true)}>
          <Icon name="trash" />
          <span>{p.deleteAll}</span>
        </button>
      )}
    </div>
  );
}

/**
 * Every part, for a delete whose answer never came: nothing is known to be gone. A record, so the typecheck refuses a
 * part left out (final desktop review M7: the video clips of the signs were).
 */
const EVERY_PART: Record<ForgetPart, true> = { secrets: true, history: true, settings: true, mySigns: true, browser: true };
const ALL_PARTS = Object.keys(EVERY_PART) as ForgetPart[];

/**
 * Delete my data from this computer: asked first, naming what goes. Yes deletes it and the app starts again as at a
 * first run (main's forgetData); this page then goes with it. Only when something is left does it answer, with what.
 */
function Forget() {
  const api = window.stt.settingsPage;
  const titleId = useId();
  const [asking, setAsking] = useState(false);
  const [working, setWorking] = useState(false);
  const [left, setLeft] = useState<ForgetPart[] | null>(null);
  const go = () => {
    setAsking(false);
    setWorking(true);
    void api.forgetData().then(
      (r) => {
        setWorking(false);
        // Kept to let a video finish sending (asked in main): nothing was deleted, and nothing is said here.
        setLeft(r.ok || !("left" in r) ? null : r.left);
      },
      () => {
        setWorking(false);
        setLeft(ALL_PARTS);
      },
    );
  };
  return (
    <section aria-labelledby={titleId} className="st-well flex flex-col gap-3 p-4" data-forget="">
      <div className="flex flex-col gap-1">
        <h2 id={titleId} className="text-[0.9375rem] font-semibold">
          {p.forgetHeading}
        </h2>
        <p className="max-w-[66ch] text-[0.8125rem] leading-normal text-white/78">{p.forgetLine}</p>
        <p className="max-w-[66ch] text-[0.8125rem] leading-normal text-white/78">{p.forgetMySigns}</p>
        <p className="max-w-[66ch] text-[0.8125rem] leading-normal text-white/78">{p.forgetInvitation}</p>
      </div>
      {left ? (
        <p role="alert" className="max-w-[66ch] text-[0.84375rem] font-semibold text-white/92">
          {p.forgetFailed(left.map((part) => p.forgetParts[part]).join(", "))}
        </p>
      ) : null}
      {asking ? (
        <Ask question={p.forgetQuestion} yes={p.forget} no={p.forgetKeep} onNo={() => setAsking(false)} onYes={go} />
      ) : (
        <button type="button" className={`${QUIET} w-fit`} disabled={working} onClick={() => setAsking(true)}>
          <Icon name="trash" />
          <span>{working ? p.forgetWorking : left ? p.tryAgain : p.forget}</span>
        </button>
      )}
    </section>
  );
}

export function Privacy({ settings, update, account, titleId }: SectionProps) {
  const api = window.stt.settingsPage;
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [askOff, setAskOff] = useState(false);
  /** A history file is still on disk: it could not be deleted. */
  const [left, setLeft] = useState(false);
  const read = useCallback(() => {
    void api.history().then(setEntries, () => setEntries([]));
  }, [api]);
  const readLeft = useCallback(() => {
    void api.historyLeft().then(setLeft, () => setLeft(false));
  }, [api]);
  // History the person asked to delete that is still on disk is said, with the history off or on again (main's left()).
  useEffect(() => {
    readLeft();
    if (!settings.history) {
      setEntries([]);
      return api.onHistory(readLeft);
    }
    read();
    return api.onHistory(() => {
      read();
      readLeft();
    });
  }, [api, read, readLeft, settings.history]);
  /** Delete all, or Try again: whether the file really went is read back. */
  const clear = () =>
    void api.historyClear().then(
      () => {
        if (settings.history) read();
        readLeft();
      },
      () => setLeft(true),
    );

  const historyChange = (on: boolean) => {
    if (on) return update({ history: true });
    // Off deletes what is kept: asked first, when there is something.
    if (entries.length) setAskOff(true);
    else update({ history: false });
  };

  return (
    <>
      <SectionHead id={titleId} title={strings.settings.sections.privacy} intro={p.intro} />
      <Group title={p.videoHeading}>
        <p className="max-w-[66ch] text-[0.84375rem] leading-normal text-white/88">{strings.notice.body}</p>
      </Group>
      <Group title={p.keysHeading}>
        <p className="max-w-[66ch] text-[0.84375rem] leading-normal text-white/88" data-keys-line="">
          {p.keysLine}
        </p>
      </Group>
      <section className="st-well flex flex-col gap-3 p-4" data-history="">
        <Switch label={p.history} line={p.historyLine} on={settings.history} onChange={historyChange} />
        {askOff ? (
          <Ask
            question={p.turnOffQuestion}
            yes={p.turnOff}
            no={p.keepOn}
            onNo={() => setAskOff(false)}
            onYes={() => {
              setAskOff(false);
              update({ history: false });
            }}
          />
        ) : null}
        {left ? (
          <div className="flex flex-wrap items-center gap-3" data-history-left="">
            <p role="alert" className="text-[0.84375rem] font-semibold text-white/92">
              {settings.history ? p.clearFailedOn : p.clearFailed}
            </p>
            <button type="button" className={SECONDARY} onClick={clear}>
              <span>{settings.history ? p.deleteAll : p.tryAgain}</span>
            </button>
          </div>
        ) : null}
        {settings.history ? <HistoryList entries={entries} onChanged={read} onClear={clear} /> : null}
      </section>
      {/* Corrections go only on the person's own keys for now: with an invitation the switch is not shown, and the
          stored setting is kept as it is for when own keys are in use again. */}
      {account.mode === "ownKeys" ? (
        <section className="st-well flex flex-col gap-3 p-4" data-corrections="">
          <Switch label={p.corrections} line={p.correctionsLine} on={settings.feedbackOptIn} onChange={(feedbackOptIn) => update({ feedbackOptIn })} />
        </section>
      ) : null}
      <Forget />
    </>
  );
}
