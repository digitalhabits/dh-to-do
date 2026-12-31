/**
 * A repeat rule of the reader's own, under "Custom…" in the Repeat menu:
 * how often, on which days of the week, and when it ends. The last line
 * says the rule in words.
 */

import * as React from "react";

import { CalendarDateField } from "@/components/todo/calendar-date-field";
import { plusDays } from "@/lib/todo/calendar-event-times";
import { DAY_CODES, type DayCode, type Freq } from "@/lib/todo/calendar-recurrence";
import { MOST_INTERVAL, MOST_TIMES, type RepeatRule, type RuleEnd } from "@/lib/todo/calendar-repeat-rule";
import { readWeekStart } from "@/lib/todo/calendar-week-start";
import type { TodoLang } from "@/lib/todo/i18n";

type Tx = (en: string, da: string) => string;

const UNITS: { freq: Freq; en: [string, string]; da: [string, string] }[] = [
  { freq: "DAILY", en: ["day", "days"], da: ["dag", "dage"] },
  { freq: "WEEKLY", en: ["week", "weeks"], da: ["uge", "uger"] },
  { freq: "MONTHLY", en: ["month", "months"], da: ["måned", "måneder"] },
  { freq: "YEARLY", en: ["year", "years"], da: ["år", "år"] },
];

const DAYS: Record<DayCode, { en: [string, string]; da: [string, string] }> = {
  MO: { en: ["M", "Monday"], da: ["M", "Mandag"] },
  TU: { en: ["T", "Tuesday"], da: ["T", "Tirsdag"] },
  WE: { en: ["W", "Wednesday"], da: ["O", "Onsdag"] },
  TH: { en: ["T", "Thursday"], da: ["T", "Torsdag"] },
  FR: { en: ["F", "Friday"], da: ["F", "Fredag"] },
  SA: { en: ["S", "Saturday"], da: ["L", "Lørdag"] },
  SU: { en: ["S", "Sunday"], da: ["S", "Søndag"] },
};

/** The days of the week, from the first day the reader picked in the settings. */
function daysFromWeekStart(): DayCode[] {
  const first = (readWeekStart() + 6) % 7;
  return [...DAY_CODES.slice(first), ...DAY_CODES.slice(0, first)];
}

/** A whole number from 1. The box can be empty while the reader types. */
function NumberBox({ value, most, label, onChange }: { value: number; most: number; label: string; onChange: (next: number) => void }) {
  const [text, setText] = React.useState<string | null>(null);
  return (
    <input
      type="text"
      inputMode="numeric"
      className="cal-ev-input cal-ev-rule-number"
      aria-label={label}
      value={text ?? String(value)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const typed = e.target.value.replace(/\D/g, "").slice(0, 3);
        setText(typed);
        if (Number(typed) >= 1) onChange(Math.min(Number(typed), most));
      }}
      onBlur={() => setText(null)}
    />
  );
}

export function RepeatPanel({
  rule,
  onChange,
  startDate,
  lockedDays,
  words,
  lang,
  tx,
}: {
  rule: RepeatRule;
  onChange: (next: RepeatRule) => void;
  startDate: string;
  /** Days the event is on itself: they stay picked. */
  lockedDays: DayCode[];
  words: string;
  lang: TodoLang;
  tx: Tx;
}) {
  const da = lang === "da";
  const plural = rule.interval === 1 ? 0 : 1;
  const ends: { kind: RuleEnd["kind"]; label: string; make: () => RuleEnd }[] = [
    { kind: "never", label: tx("Never", "Aldrig"), make: () => ({ kind: "never" }) },
    {
      kind: "on",
      label: tx("On a day", "På en dag"),
      make: () => ({ kind: "on", date: plusDays(startDate, rule.freq === "DAILY" ? 30 : rule.freq === "WEEKLY" ? 91 : 365) }),
    },
    { kind: "after", label: tx("After", "Efter"), make: () => ({ kind: "after", count: 10 }) },
  ];
  return (
    <div className="cal-ev-rule">
      <div className="cal-ev-rule-row">
        <span className="cal-ev-rule-label">{tx("Every", "Hver")}</span>
        <NumberBox
          value={rule.interval}
          most={MOST_INTERVAL}
          label={tx("How often", "Hvor ofte")}
          onChange={(interval) => onChange({ ...rule, interval })}
        />
        <select
          className="cal-ev-input cal-ev-rule-unit"
          aria-label={tx("Unit of time", "Tidsenhed")}
          value={rule.freq}
          onChange={(e) => {
            const freq = e.target.value as Freq;
            onChange({ ...rule, freq, days: freq === "WEEKLY" ? lockedDays : [] });
          }}
        >
          {UNITS.map((unit) => (
            <option key={unit.freq} value={unit.freq}>
              {(da ? unit.da : unit.en)[plural]}
            </option>
          ))}
        </select>
      </div>

      {rule.freq === "WEEKLY" ? (
        <div className="cal-ev-rule-row cal-ev-rule-days" role="group" aria-label={tx("Days of the week", "Ugedage")}>
          {daysFromWeekStart().map((day) => {
            const locked = lockedDays.includes(day);
            const on = locked || rule.days.includes(day);
            const [short, long] = da ? DAYS[day].da : DAYS[day].en;
            return (
              <button
                key={day}
                type="button"
                className={`cal-ev-rule-day${on ? " is-on" : ""}`}
                aria-pressed={on}
                aria-label={long}
                aria-disabled={locked || undefined}
                title={locked ? tx(`${long}: the event is on this day`, `${long}: begivenheden er på denne dag`) : long}
                onClick={() => {
                  if (locked) return;
                  onChange({ ...rule, days: on ? rule.days.filter((d) => d !== day) : [...rule.days, day] });
                }}
              >
                {short}
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="cal-ev-rule-row">
        <span className="cal-ev-rule-label">{tx("Ends", "Slutter")}</span>
        <div className="cal-ev-rule-ends" role="group" aria-label={tx("When it ends", "Hvornår det slutter")}>
          {ends.map((end) => (
            <button
              key={end.kind}
              type="button"
              className={`cal-ev-rule-end${rule.end.kind === end.kind ? " is-on" : ""}`}
              aria-pressed={rule.end.kind === end.kind}
              onClick={() => rule.end.kind !== end.kind && onChange({ ...rule, end: end.make() })}
            >
              {end.label}
            </button>
          ))}
        </div>
        {rule.end.kind === "after" ? (
          <>
            <NumberBox
              value={rule.end.count}
              most={MOST_TIMES}
              label={tx("How many times", "Hvor mange gange")}
              onChange={(count) => onChange({ ...rule, end: { kind: "after", count } })}
            />
            <span className="cal-ev-rule-label">{tx("times", "gange")}</span>
          </>
        ) : null}
      </div>
      {rule.end.kind === "on" ? (
        <div className="cal-ev-rule-row cal-ev-rule-until">
          <CalendarDateField
            lang={lang}
            value={rule.end.date}
            min={startDate}
            onChange={(date) => onChange({ ...rule, end: { kind: "on", date } })}
            label={tx("Last day", "Sidste dag")}
          />
        </div>
      ) : null}

      <div className="cal-ev-repeat-words" aria-live="polite">
        {words}
      </div>
    </div>
  );
}
