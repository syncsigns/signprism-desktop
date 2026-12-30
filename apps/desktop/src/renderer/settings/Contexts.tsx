// Contexts: a card for each, and "General" last. Choosing a card opens it in place: its name, its style, what
// happens after signing, its language, and its apps, each of which can be moved to another context with a menu (so by keyboard) or
// removed. An app is added by typing its name or picking one the app has seen in front lately (that list is kept in
// memory only). "General" has only its style, After signing and language, and cannot be removed.
import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { FALLBACK_LOOK, languageName, strings, usedLanguage } from "@signtype/core";
import type { AfterSigning, Context, ContextSettings, Language, Preset } from "@signtype/core";
import { colorOf, ContextTile, Icon, LanguagePicker } from "@signtype/core/ui";
import { addApp, addContext, FALLBACK_ID, moveApp, removeApp, removeContext, renameContext, setContextLanguage, setContextSettings } from "../../shared/contextsEdit";
import { LIMITS } from "../../shared/limits";
import { FIELD, ICON_BUTTON, QUIET, SECONDARY, SectionHead, Status } from "./parts";
import type { SectionProps, Update } from "./SettingsApp";

const STYLES: Preset[] = ["message", "email", "prompt", "exact"];
const AFTER: AfterSigning[] = ["type", "checkWhenUnsure", "check"];
const c = strings.settings.contexts;

/** "Claude, ChatGPT, Copilot and 17 more". */
function appsLine(apps: string[]): string {
  if (apps.length === 0) return c.noApps;
  return c.apps(apps.slice(0, 3).join(", "), Math.max(0, apps.length - 3));
}

/** One choice of a few, as a row of segments; the arrow keys move along it. */
function Choice<T extends string>({ label, value, options, name, onChange }: { label: string; value: T; options: T[]; name(o: T): string; onChange(v: T): void }) {
  const id = useId();
  const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = options[(i + step + options.length) % options.length]!;
    onChange(next);
    (e.currentTarget.parentElement?.children[(i + step + options.length) % options.length] as HTMLElement | undefined)?.focus();
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="text-[0.8125rem] font-semibold text-white/92">
        {label}
      </span>
      <div role="radiogroup" aria-labelledby={id} className="st-pill flex w-fit flex-wrap gap-0.5 p-[3px]">
        {options.map((o, i) => (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={o === value}
            tabIndex={o === value ? 0 : -1}
            onClick={() => onChange(o)}
            onKeyDown={(e) => move(e, i)}
            className="st-segment st-button min-h-8 px-3 text-[0.8125rem] font-semibold"
          >
            {name(o)}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * The settings every context has: its style, After signing, and its language. Choosing a language other than English
 * sets After signing to Always check, and a line beside it says so; the person can set it back.
 */
function Settings({ id, settings, all, recent, update }: {
  id: string;
  settings: ContextSettings;
  all: { contexts: Context[]; fallback: ContextSettings };
  recent: Language[];
  update: Update;
}) {
  const labelId = useId();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-x-6 gap-y-4">
        <Choice label={c.style} value={settings.style} options={STYLES} name={(s) => strings.styles[s]} onChange={(style) => update(setContextSettings(all, id, { style }))} />
        <Choice label={c.after} value={settings.after} options={AFTER} name={(a) => c.afterChoices[a]} onChange={(after) => update(setContextSettings(all, id, { after }))} />
      </div>
      <div className="flex flex-col gap-1.5" role="group" aria-labelledby={labelId} data-context-language="">
        <span id={labelId} className="text-[0.8125rem] font-semibold text-white/92">
          {c.language}
        </span>
        <div className="max-w-[420px]">
          <LanguagePicker
            value={settings.language}
            recent={recent}
            onChange={(language) => update({ ...setContextLanguage(all, id, language), recentLanguages: usedLanguage(recent, language) })}
          />
        </div>
        {settings.language !== "en" && settings.after === "check" ? (
          <p className="max-w-[520px] text-[0.78125rem] leading-snug text-white/84" data-language-check="">
            {c.languageCheck}
          </p>
        ) : null}
      </div>
    </div>
  );
}

interface CardProps {
  id: string;
  label: string;
  apps: string[] | null;
  look: { color: string; icon: Context["icon"] };
  settings: ContextSettings;
  open: boolean;
  onToggle(): void;
}

/** The card as it shows closed: tile, name, its apps, its style, After signing and language, and the way in. */
function CardHead({ label, apps, look, settings, open, onToggle, id }: CardProps) {
  return (
    <div className="flex min-h-[72px] cursor-pointer items-center gap-3.5 px-4 py-3" onClick={onToggle}>
      <ContextTile look={look} size={32} />
      <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="truncate text-[0.9375rem] font-semibold">{label}</span>
        <span className="truncate text-[0.78125rem] text-white/78">{apps === null ? c.fallbackApps : appsLine(apps)}</span>
      </div>
      <span className="hidden shrink-0 rounded-full bg-white/8 px-2.5 py-[5px] text-[0.78125rem] font-semibold sm:inline">{strings.styles[settings.style]}</span>
      <span className="hidden shrink-0 rounded-full bg-white/8 px-2.5 py-[5px] text-[0.78125rem] font-semibold md:inline">{c.afterChoices[settings.after]}</span>
      {settings.language !== "en" ? (
        <span className="hidden shrink-0 rounded-full bg-white/8 px-2.5 py-[5px] text-[0.78125rem] font-semibold sm:inline">{languageName(settings.language)}</span>
      ) : null}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-editor`}
        aria-label={c.edit(label)}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        className={`${ICON_BUTTON} border border-white/14`}
      >
        <span className={`transition-transform duration-150 ${open ? "rotate-90" : ""}`}>
          <Icon name="next" />
        </span>
      </button>
    </div>
  );
}

/** The editor of one context, in its card. */
function Editor({ context, all, recent, seen, update, onRemoved, onClose, nameFocus }: {
  context: Context;
  all: { contexts: Context[]; fallback: ContextSettings };
  recent: Language[];
  seen: string[];
  update: Update;
  onRemoved(): void;
  onClose(): void;
  nameFocus: boolean;
}) {
  const nameId = useId();
  const appId = useId();
  const hintId = useId();
  const listId = useId();
  const [name, setName] = useState(context.label);
  const [app, setApp] = useState("");
  const [refused, setRefused] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  useEffect(() => setName(context.label), [context.label]);
  useEffect(() => {
    if (nameFocus) nameField.current?.select();
  }, [nameFocus]);

  const rename = () => {
    const next = renameContext(all.contexts, context.id, name);
    if (next === all.contexts) return setName(context.label);
    if (next.find((x) => x.id === context.id)?.label !== context.label) update({ contexts: next });
  };
  const add = (e: FormEvent) => {
    e.preventDefault();
    const next = addApp(all.contexts, context.id, app);
    setRefused(next === null && app.trim() !== "");
    if (!next) return;
    update({ contexts: next });
    setApp("");
  };
  const targets = [...all.contexts.map((x) => ({ id: x.id, label: x.label })), { id: FALLBACK_ID, label: FALLBACK_LOOK.label }];
  const offered = seen.filter((s) => !context.apps.some((a) => a.toLowerCase() === s.toLowerCase()));

  return (
    <div id={`${context.id}-editor`} className="st-fade flex flex-col gap-4 border-t border-white/10 px-4 pb-4 pt-3.5">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={nameId} className="text-[0.8125rem] font-semibold text-white/92">
          {c.name}
        </label>
        <input
          ref={nameField}
          id={nameId}
          className={`${FIELD} max-w-[320px]`}
          value={name}
          maxLength={LIMITS.label}
          onChange={(e) => setName(e.target.value)}
          onBlur={rename}
          onKeyDown={(e) => {
            if (e.key === "Enter") rename();
          }}
          data-context-name=""
        />
      </div>
      <Settings id={context.id} settings={context.settings} all={all} recent={recent} update={update} />
      <div className="flex flex-col gap-2">
        <h3 className="text-[0.8125rem] font-semibold text-white/92">{c.appsHeading}</h3>
        {context.apps.length ? (
          <ul className="flex flex-col gap-1.5" data-apps="">
            {context.apps.map((a) => (
              <li key={a} className="flex items-center gap-2 rounded-[10px] bg-white/5 py-1 pl-3 pr-1">
                <span className="min-w-0 flex-1 truncate text-[0.875rem] font-medium">{a}</span>
                <select
                  aria-label={c.moveTo(a)}
                  className={`${FIELD} min-h-9 max-w-[180px] text-[0.8125rem]`}
                  value={context.id}
                  onChange={(e) => update({ contexts: moveApp(all.contexts, a, e.target.value) })}
                >
                  {targets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <button type="button" aria-label={c.removeApp(a)} className={ICON_BUTTON} onClick={() => update({ contexts: removeApp(all.contexts, context.id, a) })}>
                  <Icon name="close" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[0.8125rem] text-white/78">{c.noApps}</p>
        )}
        <form className="flex flex-col gap-1.5" onSubmit={add}>
          <label htmlFor={appId} className="sr-only">
            {c.addAppLabel}
          </label>
          <div className="flex flex-wrap gap-2">
            <input
              id={appId}
              className={`${FIELD} min-w-0 flex-1 basis-56`}
              value={app}
              placeholder={c.addApp}
              list={offered.length ? listId : undefined}
              maxLength={LIMITS.app}
              autoComplete="off"
              spellCheck={false}
              aria-describedby={hintId}
              onChange={(e) => setApp(e.target.value)}
            />
            {offered.length ? (
              <datalist id={listId}>
                {offered.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            ) : null}
            <button type="submit" className={SECONDARY} disabled={app.trim() === ""}>
              <Icon name="plus" />
              <span>{c.addAppButton}</span>
            </button>
          </div>
          <p id={hintId} className="text-[0.78125rem] text-white/78">
            {c.addAppHint}
          </p>
          <Status icon="alert">{refused ? c.full : null}</Status>
        </form>
        {offered.length ? (
          <div className="flex flex-wrap items-center gap-1.5" aria-label={c.seen} role="group">
            <span className="text-[0.78125rem] text-white/78">{c.seen}</span>
            {offered.slice(0, 8).map((s) => (
              <button key={s} type="button" className="st-button st-secondary min-h-8 rounded-full px-3 text-[0.78125rem] font-semibold" onClick={() => {
                const next = addApp(all.contexts, context.id, s);
                if (next) update({ contexts: next });
              }}>
                {s}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button type="button" className={QUIET} onClick={() => {
            update({ contexts: removeContext(all.contexts, context.id) });
            onRemoved();
          }}>
            <Icon name="trash" />
            <span>{c.remove}</span>
          </button>
          <span className="text-[0.78125rem] text-white/78">{c.removedLine}</span>
        </div>
        <button type="button" className={SECONDARY} onClick={onClose}>
          <Icon name="check" />
          <span>{c.close}</span>
        </button>
      </div>
    </div>
  );
}

export function Contexts({ settings, update, titleId }: SectionProps) {
  const [open, setOpen] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [seen, setSeen] = useState<string[]>([]);
  useEffect(() => {
    void window.stt.settingsPage.seenApps().then(setSeen, () => {});
  }, []);
  const all = { contexts: settings.contexts, fallback: settings.fallback };
  const toggle = (id: string) => setOpen((o) => (o === id ? null : id));
  const back = (id: string) => queueMicrotask(() => document.querySelector<HTMLElement>(`[data-context="${id}"] button[aria-expanded]`)?.focus());

  return (
    <>
      <SectionHead id={titleId} title={strings.settings.sections.contexts} intro={c.intro} />
      <ul className="flex flex-col gap-2.5" data-contexts="">
        {settings.contexts.map((x) => (
          <li key={x.id} data-context={x.id} className="st-card overflow-hidden" style={colorOf(x)} data-selected={open === x.id || undefined}>
            <CardHead id={x.id} label={x.label} apps={x.apps} look={x} settings={x.settings} open={open === x.id} onToggle={() => toggle(x.id)} />
            {open === x.id ? (
              <Editor
                context={x}
                all={all}
                recent={settings.recentLanguages}
                seen={seen}
                update={update}
                nameFocus={fresh === x.id}
                onClose={() => {
                  setOpen(null);
                  back(x.id);
                }}
                onRemoved={() => {
                  setOpen(null);
                  queueMicrotask(() => document.querySelector<HTMLElement>("[data-add-context]")?.focus());
                }}
              />
            ) : null}
          </li>
        ))}
        <li data-context={FALLBACK_ID} className="st-card overflow-hidden" style={colorOf(FALLBACK_LOOK)} data-selected={open === FALLBACK_ID || undefined}>
          <CardHead id={FALLBACK_ID} label={FALLBACK_LOOK.label} apps={null} look={FALLBACK_LOOK} settings={settings.fallback} open={open === FALLBACK_ID} onToggle={() => toggle(FALLBACK_ID)} />
          {open === FALLBACK_ID ? (
            <div id={`${FALLBACK_ID}-editor`} className="st-fade flex flex-col gap-4 border-t border-white/10 px-4 pb-4 pt-3.5">
              <Settings id={FALLBACK_ID} settings={settings.fallback} all={all} recent={settings.recentLanguages} update={update} />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[0.78125rem] text-white/78">{c.fallbackLine}</p>
                <button type="button" className={SECONDARY} onClick={() => {
                  setOpen(null);
                  back(FALLBACK_ID);
                }}>
                  <Icon name="check" />
                  <span>{c.close}</span>
                </button>
              </div>
            </div>
          ) : null}
        </li>
      </ul>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          data-add-context=""
          className="st-button st-set-add inline-flex min-h-10 w-fit items-center gap-2 px-3.5 text-[0.875rem] font-semibold text-white/92"
          onClick={() => {
            const next = addContext(settings.contexts, c.newName);
            setFull(next === null);
            if (!next) return;
            const made = next.at(-1)!;
            update({ contexts: next });
            setOpen(made.id);
            setFresh(made.id);
          }}
        >
          <Icon name="plus" />
          <span>{c.add}</span>
        </button>
        <Status icon="alert">{full ? c.full : null}</Status>
      </div>
    </>
  );
}
