// The language picker: a button with the language's name, and, once opened, a search box over the list, the languages
// used lately first. In settings and on the browser page it opens in place. On the camera panel (the chip) it opens
// over the camera picture, above the chip, so the panel keeps its size and stays on the screen. It works by keyboard
// alone: the arrows move through the list, Enter chooses, Escape closes and gives the focus back.
// With `search` off (the desktop camera panel, whose window never takes the keyboard, so keys would reach the app the
// message is for) it has no text field and moves no focus: the list is worked by the pointer, and a second click on
// the button closes it.
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { strings } from "../copy/strings";
import { languageName, searchLanguages } from "../shape/language";
import type { Language, LanguageInfo } from "../shape/language";
import { Icon } from "./theme/icons";

export interface LanguagePickerProps {
  value: Language;
  /** The languages used lately, newest first: they are listed first. */
  recent: readonly Language[];
  onChange(code: Language): void;
  /** "chip" on the camera panel; "field" in settings and on the browser page. */
  variant?: "chip" | "field";
  /** The button's words; its language's name by default. */
  text?: string;
  /** The button's name for screen readers; "Language: Spanish. Change" by default. */
  label?: string;
  /** Fixed: the button shows the language and does nothing (the camera panel once the take is done). */
  disabled?: boolean;
  /** Opened or closed, for a page that sizes itself. */
  onOpenChange?(open: boolean): void;
  /** False where the page cannot take the keyboard: no search box, no focus moved, the pointer only. True by default. */
  search?: boolean;
}

export function LanguagePicker({ value, recent, onChange, variant = "field", text, label, disabled = false, onOpenChange, search: withSearch = true }: LanguagePickerProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const found = searchLanguages(query, recent);
  const flat: LanguageInfo[] = [...found.recent, ...found.rest];
  const at = Math.min(active, Math.max(0, flat.length - 1));
  const activeCode = flat[at]?.code;

  const toggle = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
    if (next) {
      setQuery("");
      const all = searchLanguages("", recent);
      setActive(Math.max(0, [...all.recent, ...all.rest].findIndex((l) => l.code === value)));
    }
  };
  useEffect(() => {
    if (open && withSearch) search.current?.focus();
  }, [open, withSearch]);
  useEffect(() => {
    if (!open || !activeCode) return;
    list.current?.querySelector<HTMLElement>(`[data-code="${activeCode}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, activeCode]);

  const choose = (code: Language) => {
    toggle(false);
    onChange(code);
    if (withSearch) queueMicrotask(() => button.current?.focus());
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // A key that belongs to an input method is the input method's.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return e.stopPropagation();
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step && flat.length) {
      e.preventDefault();
      setActive((at + step + flat.length) % flat.length);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      setActive(e.key === "Home" ? 0 : flat.length - 1);
    } else if (e.key === "Enter") {
      // Enter here is the picker's, never the panel's.
      e.preventDefault();
      e.stopPropagation();
      if (activeCode) choose(activeCode);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      toggle(false);
      button.current?.focus();
    }
  };

  const option = (l: LanguageInfo) => {
    const selected = l.code === value;
    return (
      <li
        key={l.code}
        id={`${id}-${l.code}`}
        data-code={l.code}
        role="option"
        aria-selected={selected}
        data-active={(withSearch && l.code === activeCode) || undefined}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => choose(l.code)}
        className="st-option flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 py-1.5 text-[0.875rem]"
      >
        <span className="min-w-0 flex-1 truncate font-semibold">{l.english}</span>
        {l.own !== l.english ? (
          <span lang={l.code} dir="auto" className="truncate text-[0.8125rem] text-white/78">
            {l.own}
          </span>
        ) : null}
        <span className={`shrink-0 ${selected ? "" : "invisible"}`}>
          <Icon name="check" size={14} />
        </span>
      </li>
    );
  };

  const name = languageName(value);
  const look =
    variant === "chip"
      ? // The drawn chip is 32 px; the hit area reaches 44 (6 px above and below), which changes nothing that is drawn.
        "st-chip st-button relative flex min-h-8 items-center gap-1.5 py-0 pl-2 pr-2.5 text-[0.78125rem] font-semibold after:absolute after:inset-x-0 after:-inset-y-[7px] after:content-['']"
      : // Drawn 40 px; the hit area reaches 44 (offsets count from inside the 1 px border).
        "st-button st-secondary relative inline-flex min-h-10 w-fit items-center gap-2 rounded-btn px-3.5 text-[0.875rem] font-semibold after:absolute after:inset-x-0 after:-inset-y-[3px] after:content-['']";

  return (
    <div className={`flex min-w-0 flex-col gap-2 ${variant === "chip" ? "relative" : ""}`} data-language-picker="">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={open ? `${id}-box` : undefined}
        aria-label={label ?? strings.languages.choose(name)}
        disabled={disabled}
        onClick={() => toggle(!open)}
        // Pointer only: a press does not take the focus either.
        onMouseDown={withSearch ? undefined : (e) => e.preventDefault()}
        className={look}
      >
        <Icon name="globe" size={variant === "chip" ? 14 : 16} />
        <span>{text ?? name}</span>
        <Icon name="chevron" size={14} />
      </button>
      {open && !disabled ? (
        <div
          id={`${id}-box`}
          className={`st-fade flex flex-col gap-2 p-2.5 ${variant === "chip" ? "st-pop absolute inset-x-0 bottom-full z-20 mb-2" : "st-well"}`}
        >
          {withSearch ? (
            <>
              <label htmlFor={`${id}-search`} className="sr-only">
                {strings.languages.search}
              </label>
              <input
                ref={search}
                id={`${id}-search`}
                type="search"
                role="combobox"
                aria-expanded="true"
                aria-controls={`${id}-list`}
                aria-autocomplete="list"
                aria-activedescendant={activeCode ? `${id}-${activeCode}` : undefined}
                aria-describedby={`${id}-hint`}
                placeholder={strings.languages.search}
                autoComplete="off"
                spellCheck={false}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                onKeyDown={onKeyDown}
                className="st-field min-h-11 w-full rounded-[10px] px-3 text-[0.875rem]"
              />
              <p id={`${id}-hint`} className="text-[0.75rem] text-white/78">
                {strings.languages.searchHint}
              </p>
            </>
          ) : null}
          <ul ref={list} id={`${id}-list`} role="listbox" aria-label={strings.languages.label} className={`flex flex-col gap-0.5 overflow-y-auto ${variant === "chip" ? "max-h-[196px]" : "max-h-[232px]"}`}>
            {found.recent.length ? (
              <li role="presentation" className="px-2.5 pb-0.5 pt-1 text-[0.71875rem] font-semibold uppercase tracking-[0.04em] text-white/70">
                {strings.languages.lately}
              </li>
            ) : null}
            {found.recent.map(option)}
            {found.recent.length && found.rest.length ? (
              <li role="presentation" className="px-2.5 pb-0.5 pt-2 text-[0.71875rem] font-semibold uppercase tracking-[0.04em] text-white/70">
                {strings.languages.all}
              </li>
            ) : null}
            {found.rest.map(option)}
          </ul>
          {flat.length === 0 ? (
            <p role="status" className="px-1 text-[0.8125rem] text-white/84">
              {strings.languages.none}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
