// Your own keys: the one place that names Sign-Speak and the model provider. Each key goes to the main process once,
// when Save is pressed, and never comes back: the window is told only whether it was saved, and shows a saved key as
// dots, with Replace and Remove. A wrong key shows at first use. The Sign-Speak key alone is enough; the model key is
// not needed. Who tidies the English is said in one line: the model key, else the invitation, else no one.
// With own keys, Sign-Speak (and the model provider, with that key) bill the person directly; one way of translating
// is in use at a time, and switching is one press.
import { useId, useState } from "react";
import type { FormEvent } from "react";
import { strings } from "@signtype/core";
import { Icon } from "@signtype/core/ui";
import type { KeySaved, OwnKeyName } from "../../main/connection";
import { FIELD, Group, InUse, MAIN, QUIET, SECONDARY, SectionHead, Status } from "./parts";
import type { SectionProps } from "./SettingsApp";

const o = strings.ownKeys;
const SAID: Record<KeySaved, string> = { saved: o.saved, removed: o.removed, refused: o.refused, storage: o.storage };

function KeyBox({ name, label, line, saved, children }: { name: OwnKeyName; label: string; line: string; saved: boolean; children?: React.ReactNode }) {
  const api = window.stt.settingsPage;
  const id = useId();
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [said, setSaid] = useState<KeySaved | null>(null);
  const [busy, setBusy] = useState(false);
  const keep = (v: string | null) => {
    setBusy(true);
    void api.saveKey(name, v).then(
      (r) => {
        setBusy(false);
        setSaid(r);
        if (r === "saved" || r === "removed") {
          setValue("");
          setShown(false);
          setReplacing(false);
        }
      },
      () => {
        setBusy(false);
        setSaid("refused");
      },
    );
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (value.trim()) keep(value);
  };
  const editing = !saved || replacing;
  return (
    <Group title={label} line={line}>
      {editing ? (
        <form className="flex flex-col gap-2" onSubmit={submit} data-key-box={name}>
          <label htmlFor={id} className="sr-only">
            {label}
          </label>
          <div className="flex flex-wrap gap-2">
            <input
              id={id}
              type={shown ? "text" : "password"}
              className={`${FIELD} min-w-0 flex-1 basis-64 font-mono`}
              value={value}
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="off"
              disabled={busy}
              onChange={(e) => setValue(e.target.value)}
            />
            <button type="button" className={QUIET} aria-pressed={shown} onClick={() => setShown(!shown)}>
              <Icon name="eye" />
              <span>{shown ? o.hide : o.show}</span>
            </button>
            <button type="submit" className={MAIN} disabled={busy || value.trim() === ""}>
              <Icon name="check" />
              <span>{o.save}</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2" data-key-saved={name}>
          <span className="st-set-field flex min-h-10 flex-1 basis-64 items-center px-3 text-[0.9375rem] tracking-[0.2em] text-white/84">
            <span aria-hidden="true">••••••••••••••••</span>
            <span className="sr-only">{o.savedKey}</span>
          </span>
          <button type="button" className={SECONDARY} onClick={() => setReplacing(true)}>
            <Icon name="edit" />
            <span>{o.replace}</span>
          </button>
          <button type="button" className={QUIET} onClick={() => keep(null)} disabled={busy}>
            <Icon name="trash" />
            <span>{o.remove}</span>
          </button>
        </div>
      )}
      <Status icon={said === "saved" || said === "removed" ? "check" : "alert"} tone="strong">
        {said ? SAID[said] : null}
      </Status>
      {children}
    </Group>
  );
}

export function OwnKeys({ account, titleId }: SectionProps) {
  const api = window.stt.settingsPage;
  const ready = account.keys.signSpeakKey;
  const inUse = account.mode === "ownKeys";
  const tidied = account.keys.modelKey ? o.tidiedByModel : account.invitation ? o.tidiedByInvitation : o.untidied;
  return (
    <>
      <SectionHead id={titleId} title={strings.settings.sections.ownKeys} intro={o.intro} />
      <div className="st-well flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <p className="text-[0.875rem] font-semibold" data-pays="">
          {ready ? (account.keys.modelKey ? o.paysBoth : o.pays) : o.needSignSpeak}
        </p>
        {inUse ? (
          <InUse>{strings.settings.inUse}</InUse>
        ) : ready ? (
          <button type="button" className={SECONDARY} onClick={() => void api.useMode("ownKeys")}>
            <Icon name="key" />
            <span>{o.use}</span>
          </button>
        ) : null}
      </div>
      <KeyBox name="signSpeakKey" label={o.signSpeak} line={o.signSpeakLine} saved={account.keys.signSpeakKey} />
      <KeyBox name="modelKey" label={o.model} line={o.modelLine} saved={account.keys.modelKey}>
        <p className="text-pretty text-[0.78125rem] leading-normal text-white/70" data-local-line="">
          {o.local}
        </p>
      </KeyBox>
      <p className="text-[0.78125rem] text-white/78">{o.firstUse}</p>
      {ready ? (
        <p className="text-pretty text-[0.78125rem] text-white/78" data-billed-twice="">
          {o.billedTwice}
        </p>
      ) : null}
      {ready ? (
        <p className="text-pretty text-[0.78125rem] text-white/78" data-tidied="">
          {tidied}
        </p>
      ) : null}
      {/* With no invitation the panel offers no Video message: our server keeps a video message's video, for an invitation. */}
      {account.invitation ? null : (
        <p className="text-[0.78125rem] text-white/78" data-no-video="">
          {o.noVideo}
        </p>
      )}
    </>
  );
}
