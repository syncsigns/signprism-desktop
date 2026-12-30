// The browser version's own-keys box: a person's own Sign-Speak secret key, and their model key if they want one.
// With the desktop app's own-keys settings, the one place that names Sign-Speak and the model provider.
//
// The box never holds a key once it is in use: `use` checks a key with its provider and the page keeps it (in the tab's
// session storage: forgotten when the tab closes); the box is told only which keys are in use, and shows each as dots with Forget this key. A key is never shown
// back, logged or put in an address. A key that is refused, or that could not be checked, is not kept, and the field
// keeps what was pasted so it can be fixed. The field is a text field drawn as dots, not a password field: browsers offer
// to save what is typed in a password field, and a key must not go into a password list.
import { useId, useState } from "react";
import type { FormEvent } from "react";
import { strings } from "../copy/strings";
import { Button } from "./primitives/button";
import { Icon } from "./theme/icons";

const b = strings.ownKeys.browser;

export type OwnKeyName = "signSpeak" | "model";
/** What the check of a key found: taken, refused by its provider, or no answer to tell. */
export type OwnKeyCheck = "accepted" | "refused" | "unreachable";

export interface OwnKeysBoxProps {
  /** Which keys are in use now. */
  kept: Record<OwnKeyName, boolean>;
  /** Checks a key with its provider and keeps it only when it is accepted. Gets the key trimmed. */
  use(name: OwnKeyName, key: string): Promise<OwnKeyCheck>;
  /** Forgets a key at once. */
  forget(name: OwnKeyName): void;
  /** Asked for outright: the invitation has no signing time left. Then the box has no Close. */
  asked?: boolean;
  onClose?(): void;
}

/** Longer than any key Sign-Speak or the model provider gives. */
const MAX_KEY = 512;

/** A key as pasted, trimmed; null when blank, too long, or with a space or a control character inside. */
export function cleanOwnKey(value: string): string | null {
  const key = value.trim();
  if (!key || key.length > MAX_KEY || /\s/.test(key) || [...key].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)) return null;
  return key;
}

type Said = "checking" | "accepted" | "refused" | "unreachable" | "notAKey" | "forgotten";

function KeyRow({ name, label, line, more, kept, use, forget }: { name: OwnKeyName; label: string; line: string; more?: string; kept: boolean } & Pick<OwnKeysBoxProps, "use" | "forget">) {
  const id = useId();
  const lineId = useId();
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const busy = said === "checking";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const key = cleanOwnKey(value);
    if (!key) return setSaid("notAKey");
    setSaid("checking");
    const found = await use(name, key).catch((): OwnKeyCheck => "unreachable");
    setSaid(found);
    if (found === "accepted") {
      setValue("");
      setShown(false);
    }
  };
  const words: Record<Said, string> = {
    checking: b.checking,
    accepted: b.accepted,
    refused: name === "signSpeak" ? b.refusedSignSpeak : b.refusedModel,
    unreachable: b.unreachable,
    notAKey: b.notAKey,
    forgotten: b.forgotten,
  };
  const good = said === "accepted" || said === "forgotten" || said === "checking";
  return (
    <div className="flex flex-col gap-2" data-own-key={name}>
      {kept ? (
        <p className="text-[0.9375rem] font-semibold">{label}</p>
      ) : (
        <label htmlFor={id} className="text-[0.9375rem] font-semibold">
          {label}
        </label>
      )}
      <div id={lineId} className="flex flex-col gap-1 text-pretty text-[0.8125rem] leading-snug text-white/84">
        <p>{line}</p>
        {more ? <p>{more}</p> : null}
      </div>
      {kept ? (
        <div className="flex flex-wrap items-center gap-2" data-own-key-kept={name}>
          <span className="st-field flex min-h-11 min-w-0 flex-1 basis-40 items-center overflow-hidden whitespace-nowrap rounded-[10px] px-3 text-[0.9375rem] tracking-[0.2em]">
            <span aria-hidden="true">••••••••••••</span>
            <span className="sr-only">{b.inUse}</span>
          </span>
          <Button
            variant="secondary"
            onClick={() => {
              forget(name);
              setSaid("forgotten");
            }}
          >
            <Icon name="trash" />
            <span>{b.forget}</span>
          </Button>
        </div>
      ) : (
        <form className="flex flex-wrap gap-2" onSubmit={(e) => void submit(e)}>
          <input
            id={id}
            aria-describedby={lineId}
            type="text"
            name={`own-${name}`}
            className={`st-field min-h-11 min-w-0 flex-1 basis-40 rounded-[10px] px-3 font-mono text-[0.875rem]${shown ? "" : " [-webkit-text-security:disc]"}`}
            value={value}
            autoComplete="off"
            data-1p-ignore=""
            data-lpignore="true"
            data-form-type="other"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            disabled={busy}
            onChange={(e) => setValue(e.target.value)}
          />
          <Button variant="quiet" aria-pressed={shown} onClick={() => setShown(!shown)}>
            <Icon name="eye" />
            <span>{shown ? b.hide : b.show}</span>
          </Button>
          <Button type="submit" variant="secondary" disabled={busy || value.trim() === ""}>
            <Icon name="key" />
            <span>{b.use}</span>
          </Button>
        </form>
      )}
      {said ? (
        <p role={good ? "status" : "alert"} className="flex items-start gap-2 text-[0.8125rem] font-medium leading-snug text-white">
          <span className="mt-px">
            <Icon name={good ? (said === "checking" ? "clock" : "check") : "alert"} />
          </span>
          <span>{words[said]}</span>
        </p>
      ) : null}
    </div>
  );
}

export function OwnKeysBox({ kept, use, forget, asked = false, onClose }: OwnKeysBoxProps) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="st-panel st-base st-rise flex w-full max-w-[440px] flex-col gap-4 p-[18px]" data-own-keys-box="">
      <div className="flex items-start justify-between gap-3">
        <h2 id={titleId} className="flex items-center gap-2 text-[1.0625rem] font-semibold">
          <Icon name="key" />
          <span>{b.title}</span>
        </h2>
        {onClose && !asked ? (
          <Button variant="quiet" size="sm" onClick={onClose}>
            <Icon name="close" />
            <span>{b.close}</span>
          </Button>
        ) : null}
      </div>
      <div className="st-well flex flex-col gap-2 p-4">
        {asked ? <p className="text-[0.9375rem] font-semibold leading-relaxed">{b.ask}</p> : null}
        <p className="flex items-start gap-2 text-[0.875rem] leading-relaxed text-white/92">
          <span className="mt-0.5">
            <Icon name="shield" />
          </span>
          <span>{b.where}</span>
        </p>
      </div>
      <KeyRow name="signSpeak" label={b.signSpeak} line={b.signSpeakLine} more={b.billedTwice} kept={kept.signSpeak} use={use} forget={forget} />
      {kept.signSpeak || kept.model ? <KeyRow name="model" label={b.model} line={b.modelLine} kept={kept.model} use={use} forget={forget} /> : null}
    </section>
  );
}
