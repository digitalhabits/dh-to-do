/**
 * Repeating events in the event card: the rule in words, the Repeat menu,
 * and the question "this event, or all events?".
 *
 * The board holds each event of a series as an event of its own, without
 * the rule. So the card asks its host for the series when it opens one.
 */

import * as React from "react";
import { Repeat } from "lucide-react";

import { RowSelect } from "@/components/todo/calendar-row-select";
import { RepeatPanel } from "@/components/todo/calendar-repeat-panel";
import { daysBetween, plusDays } from "@/lib/todo/calendar-event-times";
import type { CalendarOpenedEvent } from "@/lib/todo/calendar-events";
import { dayCodeOf, editableRule, newRule, ruleLines, type RepeatRule } from "@/lib/todo/calendar-repeat-rule";
import {
  dayInZone,
  describeRecurrence,
  recurrenceForChoice,
  repeatChoiceOf,
  type CalendarSeries,
  type ReadCalendarSeriesInput,
  type RepeatChoice,
} from "@/lib/todo/calendar-recurrence";
import type { TodoLang } from "@/lib/todo/i18n";

type Tx = (en: string, da: string) => string;

/** "one": the opened event only. "following": it and the ones after it. "all": every event of its series. */
export type SeriesScope = "one" | "following" | "all";

export type ReadSeries = (input: ReadCalendarSeriesInput) => Promise<CalendarSeries>;

/** Series read in this window, so a card opened again shows its rule at once. */
const seriesCache = new Map<string, CalendarSeries>();

/** After a change to a series, its rule is read again. */
export function forgetSeries(seriesId: string | null | undefined): void {
  if (!seriesId) return;
  for (const key of [...seriesCache.keys()]) if (key.endsWith(`\0${seriesId}`)) seriesCache.delete(key);
}

/** The menu's value. "other": a rule from elsewhere that the form cannot make. */
type FormChoice = RepeatChoice | "other";

/** The first day of a series, as the form's time zone has it. */
const firstDayOf = (series: CalendarSeries, zone: string) => dayInZone(series.start, zone);

/**
 * The repeat rule of the card's event, and the reader's pick in the menu.
 *
 * `pick` is null until the reader picks: the rule stays as it is.
 */
export function useEventRepeat(options: {
  opened: CalendarOpenedEvent | null;
  isCreate: boolean;
  read?: ReadSeries;
  lang: TodoLang;
  /** When the event is, as the form has it now. */
  startDate: string;
  isAllDay: boolean;
  timeZone: string;
}) {
  const { opened, isCreate, read, lang, startDate, isAllDay, timeZone } = options;
  const seriesId = opened?.recurringEventId ?? null;
  const accountEmail = opened?.accountEmail ?? "";
  const calendarId = opened?.providerCalendarId ?? "";
  const key = `${accountEmail}\0${calendarId}\0${seriesId}`;
  const [series, setSeries] = React.useState<CalendarSeries | null>(
    seriesId ? seriesCache.get(key) ?? null : null
  );
  const [pick, setPick] = React.useState<FormChoice | null>(null);
  const [ownRule, setOwnRule] = React.useState<RepeatRule | null>(null);

  React.useEffect(() => {
    if (!seriesId || !read || !accountEmail || !calendarId) return;
    let live = true;
    read({ accountEmail, calendarId, eventId: seriesId })
      .then((next) => {
        seriesCache.set(key, next);
        if (live) setSeries(next);
      })
      .catch(() => {
        // The card still says that the event repeats, without the rule.
      });
    return () => {
      live = false;
    };
  }, [seriesId, read, accountEmail, calendarId, key]);

  const event = { startDate, isAllDay, timeZone };
  /** The rule the series has now, when the form can show it. */
  const heldRule = series ? editableRule(series.recurrence, firstDayOf(series, timeZone), timeZone) : null;
  // The day of the event, and of the first of its series, which moves as far.
  const lockedDays = [dayCodeOf(startDate)];
  if (series && opened) {
    const first = dayCodeOf(plusDays(firstDayOf(series, timeZone), daysBetween(opened.startDate, startDate)));
    if (!lockedDays.includes(first)) lockedDays.push(first);
  }
  const rule = ownRule ?? heldRule ?? newRule(startDate);
  const linesOf = (of: RepeatRule) => ruleLines({ ...of, days: [...of.days, ...lockedDays] }, event);

  const simple: FormChoice = series ? repeatChoiceOf(series.recurrence) : "other";
  const base: FormChoice = !seriesId ? "none" : simple === "custom" && !heldRule ? "other" : simple;
  const sameRule = heldRule !== null && linesOf(rule).join() === linesOf(heldRule).join();
  const ruleChanged = pick === "custom" ? !sameRule : pick !== null && pick !== base;
  const inWords = (lines: readonly string[]) => describeRecurrence(lines, lang === "da" ? "da" : "en", timeZone);
  const words = series ? inWords(series.recurrence) : seriesId ? (lang === "da" ? "Gentages" : "Repeats") : "";
  return {
    /** The event is one of a series. */
    repeats: Boolean(seriesId),
    /** The rule is known (or there is none): the menu can be used. */
    ready: !seriesId || series !== null,
    words,
    choice: pick ?? base,
    base,
    pick: setPick,
    ruleChanged,
    /** The reader's own rule, for the panel under "Custom…". */
    own: { shown: pick === "custom", rule, set: setOwnRule, lockedDays, words: inWords(linesOf(rule)), startDate, lang },
    /** The rule to send with the save; undefined: no change of rule. */
    recurrence: (): string[] | undefined => {
      if (pick === null || pick === "other" || !ruleChanged) return undefined;
      if (pick === "custom") return linesOf(rule);
      if (isCreate && pick === "none") return undefined;
      return recurrenceForChoice(pick);
    },
    reset: () => {
      setPick(null);
      setOwnRule(null);
    },
  };
}

export type EventRepeat = ReturnType<typeof useEventRepeat>;

const CHOICES: { value: RepeatChoice; en: string; da: string }[] = [
  { value: "none", en: "Does not repeat", da: "Gentages ikke" },
  { value: "daily", en: "Every day", da: "Hver dag" },
  { value: "weekly", en: "Every week", da: "Hver uge" },
  { value: "monthly", en: "Every month", da: "Hver måned" },
  { value: "yearly", en: "Every year", da: "Hvert år" },
  { value: "custom", en: "Custom…", da: "Tilpasset…" },
];

/** The Repeat menu of an event the reader can change. */
export function RepeatField({ repeat, tx }: { repeat: EventRepeat; tx: Tx }) {
  const { own } = repeat;
  // The words say more than the menu when the rule has an end or is custom.
  const more = repeat.repeats && !repeat.ruleChanged && !own.shown && repeat.words;
  return (
    <div className="cal-ev-repeat">
      <label className="cal-ev-repeat-row">
        <Repeat size={13} aria-hidden="true" />
        <span className="cal-ev-repeat-label">{tx("Repeat", "Gentag")}</span>
        <RowSelect
          value={repeat.choice}
          disabled={!repeat.ready}
          onChange={(value) => repeat.pick(value as FormChoice)}
          choices={[
            // While the rule is read it is not known what it is.
            ...(repeat.base === "other"
              ? [{ value: "other", label: repeat.ready ? tx("Another rule", "En anden regel") : "…" }]
              : []),
            ...CHOICES.map((c) => ({ value: c.value, label: tx(c.en, c.da) })),
          ]}
        />
      </label>
      {more ? (
        <div className="cal-ev-repeat-words">
          {repeat.words}
          {/* It is "Custom…" already, and a menu says nothing of the same pick. */}
          {repeat.base === "custom" ? (
            <button type="button" className="cal-ev-repeat-change" onClick={() => repeat.pick("custom")}>
              {tx("Change", "Ret")}
            </button>
          ) : null}
        </div>
      ) : null}
      {own.shown ? (
        <RepeatPanel
          rule={own.rule}
          onChange={own.set}
          startDate={own.startDate}
          lockedDays={own.lockedDays}
          words={own.words}
          lang={own.lang}
          tx={tx}
        />
      ) : null}
    </div>
  );
}

/** The rule in words, in a card the reader cannot change. */
export function RepeatLine({ words }: { words: string }) {
  if (!words) return null;
  return (
    <div className="cal-ev-meta-line">
      <Repeat size={13} />
      <span>{words}</span>
    </div>
  );
}

/** What the reader is doing to an event of a series. "rule": another repeat rule. */
export type SeriesAsk = "save" | "rule" | "delete" | "move";

/** "This event, or all events?" Same look as the question about the guests. */
export function SeriesQuestion(props: {
  ask: SeriesAsk | null;
  title: string;
  tx: Tx;
  onChoose: (scope: SeriesScope | null) => void;
}) {
  return props.ask ? <SeriesQuestionOpen {...props} ask={props.ask} /> : null;
}

function SeriesQuestionOpen({
  ask,
  title,
  tx,
  onChoose,
}: {
  ask: SeriesAsk;
  title: string;
  tx: Tx;
  onChoose: (scope: SeriesScope | null) => void;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onChoose(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onChoose]);

  const every: { scope: SeriesScope; label: string }[] = [
    { scope: "one", label: tx("This event", "Denne begivenhed") },
    { scope: "following", label: tx("This and the following events", "Denne og de følgende begivenheder") },
    { scope: "all", label: tx("All events", "Alle begivenheder") },
  ];
  const scopes = every.filter(({ scope }) => ask !== "rule" || scope !== "one");
  const name = title.trim() ? `"${title.trim()}"` : tx("this event", "denne begivenhed");
  const heading =
    ask === "delete"
      ? tx(`Delete ${name}?`, `Slet ${name}?`)
      : ask === "move"
        ? tx(`Move ${name}?`, `Flyt ${name}?`)
        : tx(`Change ${name}?`, `Ret ${name}?`);
  const body =
    ask === "delete"
      ? tx(
          "This event repeats. Which events do you want to delete?",
          "Begivenheden gentages. Hvilke begivenheder vil du slette?"
        )
      : ask === "move"
        ? tx(
            "This event repeats. Which events do you want to move?",
            "Begivenheden gentages. Hvilke begivenheder vil du flytte?"
          )
        : tx(
            "This event repeats. Which events do you want to change?",
            "Begivenheden gentages. Hvilke begivenheder vil du rette?"
          );

  return (
    <div
      className="modal-overlay calendar-move-confirm calendar-guests-question"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) onChoose(null);
      }}
    >
      <div className="modal-content" role="dialog" aria-modal="true">
        <h3>{heading}</h3>
        <p className="calendar-confirm-text">{body}</p>
        <div className="calendar-confirm-buttons">
          {/* Another rule is not for one event: that one does not repeat. */}
          {scopes.map(({ scope, label }, i) => (
            <button
              key={scope}
              type="button"
              className={`calendar-confirm-btn${i === 0 ? " calendar-confirm-btn--primary" : ""}`}
              autoFocus={i === 0}
              onClick={() => onChoose(scope)}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            className="calendar-confirm-btn calendar-confirm-btn--quiet"
            onClick={() => onChoose(null)}
          >
            {tx("Cancel", "Annuller")}
          </button>
        </div>
      </div>
    </div>
  );
}
