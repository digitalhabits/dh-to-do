"use client";

import * as React from "react";
import { Calendar as CalendarIcon, Check, ChevronsUpDown } from "lucide-react";

import type { CalendarOpenedEvent } from "@/lib/todo/calendar-events";
import type { TodoLang } from "@/lib/todo/i18n";

/** A calendar the event can go to, with the colour of its dot. */
export type CalendarPickerChoice = {
  accountEmail: string;
  /** The account's name in the list, when not its address. */
  accountLabel?: string;
  calendarId: string;
  name: string;
  /** Null: no colour is known for it. Its dot is then an empty ring. */
  color: string | null;
};

export const calendarChoiceKey = (choice: { accountEmail: string; calendarId: string }) =>
  `${choice.accountEmail}\0${choice.calendarId}`;

function Dot({ color }: { color: string | null }) {
  return (
    <span
      className={`cal-ev-cal-dot${color ? "" : " is-unknown"}`}
      style={color ? { background: color } : undefined}
      aria-hidden="true"
    />
  );
}

/**
 * The event's calendar, as Apple's Calendar shows the choice: the picked
 * calendar with a dot of its colour, and a list of the calendars under the
 * name of each account, each with its dot, and a tick on the picked one.
 * The list opens in the form, under the row, as the time zones' list does:
 * the form scrolls, and a box over it was cut at its edge.
 */
export function CalendarPickerSelect({
  value,
  choices,
  onChange,
  disabled,
  compact,
  lang,
}: {
  value: string;
  choices: CalendarPickerChoice[];
  onChange: (next: string) => void;
  disabled?: boolean;
  /** Only the dot and the arrows, as Apple's Calendar has it by the
      title; the calendar's name is in its tip and in the list. */
  compact?: boolean;
  lang: TodoLang;
}) {
  const tx = (en: string, da: string) => (lang === "da" ? da : en);
  const [open, setOpen] = React.useState(false);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const picked = choices.find((choice) => calendarChoiceKey(choice) === value) ?? null;

  // The accounts in the order they came, each with its calendars.
  const groups = React.useMemo(() => {
    const byAccount = new Map<string, { label: string; choices: CalendarPickerChoice[] }>();
    for (const choice of choices) {
      const key = choice.accountEmail.toLowerCase();
      const group = byAccount.get(key) ?? { label: choice.accountLabel || choice.accountEmail, choices: [] };
      group.choices.push(choice);
      byAccount.set(key, group);
    }
    return Array.from(byAccount.values());
  }, [choices]);

  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    // The picked calendar in view, and the keys on it.
    const timer = window.setTimeout(() => {
      const list = listRef.current;
      const on = list?.querySelector<HTMLElement>(".is-on") ?? list?.querySelector<HTMLElement>("[role=option]");
      on?.scrollIntoView({ block: "nearest" });
      on?.focus();
    }, 0);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.clearTimeout(timer);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const pick = (choice: CalendarPickerChoice) => {
    onChange(calendarChoiceKey(choice));
    close();
  };

  // The arrows go through the calendars: the Mac's web view does not go
  // to a button with Tab.
  const onListKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const items = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[role=option]") ?? []);
    if (items.length === 0) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === "Home" ? 0
      : e.key === "End" ? items.length - 1
      : e.key === "ArrowDown" ? Math.min(items.length - 1, at + 1)
      : Math.max(0, at - 1);
    items[next]?.focus();
  };

  return (
    <div className="cal-ev-cal-wrap" ref={wrapRef}>
      <button
        type="button"
        id="cal-ev-calendar"
        ref={buttonRef}
        className={`cal-ev-cal-button${compact ? " cal-ev-cal-button--compact" : ""}${open ? " is-open" : ""}`}
        title={compact && picked ? `${picked.name} · ${picked.accountLabel || picked.accountEmail}` : undefined}
        aria-label={
          compact
            ? `${tx("Calendar", "Kalender")}: ${picked ? picked.name : tx("Choose a calendar", "Vælg en kalender")}`
            : undefined
        }
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled || choices.length === 0}
        onClick={() => setOpen((was) => !was)}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {compact ? (
          <Dot color={picked?.color ?? null} />
        ) : choices.length === 0 ? (
          <span className="cal-ev-cal-name">{tx("Loading calendars…", "Henter kalendere…")}</span>
        ) : (
          <>
            <Dot color={picked?.color ?? null} />
            <span className="cal-ev-cal-name">{picked ? picked.name : tx("Choose a calendar", "Vælg en kalender")}</span>
            {picked && groups.length > 1 ? (
              <span className="cal-ev-cal-account">{picked.accountLabel || picked.accountEmail}</span>
            ) : null}
          </>
        )}
        <ChevronsUpDown size={13} className="cal-ev-cal-chevron" aria-hidden="true" />
      </button>
      {open ? (
        <div
          className="cal-ev-cal-menu"
          role="listbox"
          aria-label={tx("Calendar", "Kalender")}
          ref={listRef}
          onKeyDown={onListKeyDown}
        >
          {groups.map((group, i) => (
            <div className="cal-ev-cal-group" key={group.label + i} role="group" aria-label={group.label}>
              {groups.length > 1 ? <div className="cal-ev-cal-heading">{group.label}</div> : null}
              {group.choices.map((choice) => {
                const key = calendarChoiceKey(choice);
                const on = key === value;
                return (
                  <button
                    type="button"
                    role="option"
                    aria-selected={on}
                    key={key}
                    className={`cal-ev-cal-item${on ? " is-on" : ""}`}
                    onClick={() => pick(choice)}
                  >
                    <span className="cal-ev-cal-tick" aria-hidden="true">
                      {on ? <Check size={13} strokeWidth={2.6} /> : null}
                    </span>
                    <Dot color={choice.color} />
                    <span className="cal-ev-cal-name">{choice.name}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** A calendar the reader can write to, as the event box lists it. */
export type WritableCalendarChoice = {
  accountEmail: string;
  /** The account's name in the list, when not its address. */
  accountLabel?: string;
  calendarId: string;
  name: string;
  primary: boolean;
  /** The calendar's colour at its provider, when the host sent it. */
  color?: string;
};

/** The colour the board draws a calendar in; null when it is not there. */
export type CalendarColorLookup = (accountEmail: string, calendarId: string) => string | null;

type ColorOf = (choice: { accountEmail: string; calendarId: string; color?: string }) => string | null;

/**
 * The colours of the event box. `colorOf`: a calendar's colour, the one the
 * board draws it in or, for a calendar that is not on the board, its colour
 * at its provider. `targetColor`: the picked calendar's, for the draft on
 * the board. `swatchColor`: the square by the title.
 */
export function useCalendarColors(
  calendarColor: CalendarColorLookup | undefined,
  selectedTarget: { accountEmail: string; calendarId: string } | null,
  writableChoices: WritableCalendarChoice[],
  /** An opened event's own colour: the square by its title shows it. */
  openedColor?: string
): { colorOf: ColorOf; targetColor: string | null; swatchColor: string } {
  const colorOf = React.useCallback<ColorOf>(
    (choice) => calendarColor?.(choice.accountEmail, choice.calendarId) ?? choice.color ?? null,
    [calendarColor]
  );
  const targetColor = React.useMemo(() => {
    if (!selectedTarget) return null;
    const key = calendarChoiceKey(selectedTarget);
    return colorOf(writableChoices.find((c) => calendarChoiceKey(c) === key) ?? selectedTarget);
  }, [selectedTarget, writableChoices, colorOf]);
  return { colorOf, targetColor, swatchColor: openedColor || targetColor || "#1f5f55" };
}

/**
 * The calendars in the Calendars drawer's order: the accounts in the order
 * of their first calendar there, and in each account its calendars as the
 * drawer has them. Those not on the board come after the others of their
 * account, and accounts with none on the board come last, as they came.
 */
export function inBoardOrder<T extends { accountEmail: string; calendarId: string }>(
  choices: T[],
  order: { accountEmail: string; calendarId: string }[]
): T[] {
  const calendarRank = new Map<string, number>();
  const accountRank = new Map<string, number>();
  order.forEach((cal, i) => {
    const account = cal.accountEmail.toLowerCase();
    calendarRank.set(`${account}\0${cal.calendarId}`, i);
    if (!accountRank.has(account)) accountRank.set(account, i);
  });
  const none = Number.MAX_SAFE_INTEGER;
  return choices
    .map((choice, i) => {
      const account = choice.accountEmail.toLowerCase();
      return {
        choice,
        i,
        account: accountRank.get(account) ?? none,
        calendar: calendarRank.get(`${account}\0${choice.calendarId}`) ?? none,
      };
    })
    .sort((a, b) => a.account - b.account || a.calendar - b.calendar || a.i - b.i)
    .map((entry) => entry.choice);
}

/** The row of the event box that says which calendar the event is in. */
export function CalendarPickerRow({
  isCreate,
  targetKey,
  writableChoices,
  loadingAccounts,
  colorOf,
  lang,
  opened,
  fallbackCalendarId,
  moveChoices,
  onSelectTarget,
  compact,
  boardOrder,
}: {
  /** The board's calendars in the drawer's order; the list follows it. */
  boardOrder?: () => { accountEmail: string; calendarId: string }[];
  /** By the title: the dot alone, no row of its own, no icon. */
  compact?: boolean;
  isCreate: boolean;
  targetKey: string;
  writableChoices: WritableCalendarChoice[];
  loadingAccounts: boolean;
  /** The colour of a calendar's dot: the board's, or its provider's. */
  colorOf: ColorOf;
  lang: TodoLang;
  opened: CalendarOpenedEvent | null;
  fallbackCalendarId: string | null;
  /** For an opened event: the calendars it can be moved to, its own too. */
  moveChoices: WritableCalendarChoice[];
  onSelectTarget: (next: string) => void;
}) {
  const tx = (en: string, da: string) => (lang === "da" ? da : en);
  const choices = isCreate ? writableChoices : moveChoices;
  const pickerChoices = React.useMemo(
    () => inBoardOrder(choices, boardOrder?.() ?? []).map((choice) => ({ ...choice, color: colorOf(choice) })),
    [choices, colorOf, boardOrder]
  );
  if (compact) {
    if (isCreate || moveChoices.length > 1) {
      return (
        <CalendarPickerSelect
          value={targetKey}
          choices={pickerChoices}
          onChange={onSelectTarget}
          disabled={loadingAccounts && writableChoices.length === 0}
          compact
          lang={lang}
        />
      );
    }
    // Not to be moved: its colour, with its name in the tip.
    const name = opened?.calendarName || fallbackCalendarId || "";
    // Its own calendar is not among the choices when it cannot be moved at
    // all (one time of a repeating event, a guest's copy): then the colour
    // comes from the event, or from its calendar.
    const own = pickerChoices.find((choice) => calendarChoiceKey(choice) === targetKey);
    const ownColor =
      own?.color ??
      opened?.color ??
      (opened?.accountEmail && opened.providerCalendarId
        ? colorOf({ accountEmail: opened.accountEmail, calendarId: opened.providerCalendarId })
        : null);
    return (
      <span
        className="cal-ev-cal-static"
        title={opened?.accountEmail ? `${name} · ${opened.accountEmail}` : name}
        aria-label={`${tx("Calendar", "Kalender")}: ${name}`}
      >
        <Dot color={ownColor || null} />
      </span>
    );
  }
  return (
    <div className="cal-ev-row cal-ev-row--calendar">
      <label className="cal-ev-icon" htmlFor="cal-ev-calendar" title={tx("Calendar", "Kalender")}>
        <CalendarIcon size={14} />
      </label>
      {isCreate || moveChoices.length > 1 ? (
        <CalendarPickerSelect
          value={targetKey}
          choices={pickerChoices}
          onChange={onSelectTarget}
          disabled={loadingAccounts && writableChoices.length === 0}
          lang={lang}
        />
      ) : (
        <div className="cal-ev-calendar-name">
          {opened?.calendarName || fallbackCalendarId}
          {opened?.accountEmail ? (
            <span className="cal-ev-account-sub"> · {opened.accountEmail}</span>
          ) : null}
        </div>
      )}
    </div>
  );
}
