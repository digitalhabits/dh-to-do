"use client";

/*
 * Settings → Holidays, in the Calendar app's Settings drawer.
 *
 * Which holidays the calendar marks on its days: a set (England's or
 * Denmark's, or none), each day of it on or off, and the reader's own days,
 * which come back every year. The rules and the list are the calendar
 * script's (public/redd-do-calendar/calendar-holidays.js, on window as
 * PlanCalendarHolidays). The choice is kept on this device; a change sends
 * the script's event, and the calendar draws its days again.
 */

import * as React from "react";

import type { TodoLang } from "@/lib/todo/i18n";

type HolidayDay = {
  id: string;
  en: string;
  da: string;
  shown: boolean;
};

type OwnDay = { id: string; date: string; name: string };

type HolidayPrefs = {
  set: string | null;
  on: string[];
  off: string[];
  own: OwnDay[];
};

type HolidayRules = {
  HOLIDAYS_KEY: string;
  HOLIDAYS_EVENT: string;
  SETS: Record<string, { en: string; da: string; days: HolidayDay[] }>;
  SET_IDS: string[];
  readPrefs: () => HolidayPrefs;
  setIdOf: (prefs: HolidayPrefs, lang: string) => string;
  isShown: (day: HolidayDay, prefs: HolidayPrefs) => boolean;
  ruleText: (day: HolidayDay | OwnDay, lang: string) => string;
};

function holidayRules(): HolidayRules | null {
  return (window as unknown as { PlanCalendarHolidays?: HolidayRules }).PlanCalendarHolidays ?? null;
}

export function SettingsHolidays({ lang }: { lang: TodoLang }) {
  const rules = holidayRules();
  const [prefs, setPrefs] = React.useState<HolidayPrefs | null>(() => rules?.readPrefs() ?? null);
  const [date, setDate] = React.useState("");
  const [name, setName] = React.useState("");
  if (!rules || !prefs) return null;
  const da = lang === "da";
  const tx = (en: string, dk: string) => (da ? dk : en);

  const save = (next: HolidayPrefs) => {
    setPrefs(next);
    try {
      window.localStorage.setItem(rules.HOLIDAYS_KEY, JSON.stringify(next));
    } catch {
      /* private mode: it lasts until the window closes */
    }
    window.dispatchEvent(new Event(rules.HOLIDAYS_EVENT));
  };

  const setId = rules.setIdOf(prefs, lang);
  const set = rules.SETS[setId];

  const flip = (day: HolidayDay) => {
    const shown = rules.isShown(day, prefs);
    const on = prefs.on.filter((id) => id !== day.id);
    const off = prefs.off.filter((id) => id !== day.id);
    // Back to the day's own setting needs no entry.
    if (shown && day.shown) off.push(day.id);
    if (!shown && !day.shown) on.push(day.id);
    save({ ...prefs, on, off });
  };

  // An <input type="date"> gives "YYYY-MM-DD"; the day comes back every
  // year, so only its month and day are kept.
  const monthDay = date.slice(5);
  const canAdd = /^\d{2}-\d{2}$/.test(monthDay) && name.trim().length > 0;
  const add = () => {
    if (!canAdd) return;
    const day = { id: `own-${Date.now().toString(36)}`, date: monthDay, name: name.trim() };
    const own = [...prefs.own, day].sort((a, b) => a.date.localeCompare(b.date));
    save({ ...prefs, own });
    setDate("");
    setName("");
  };

  return (
    <section className="settings-section settings-holidays" data-settings-section="holidays">
      <h3 className="settings-holidays-heading">{tx("Holidays", "Helligdage")}</h3>
      <div className="settings-panel">
        <div className="settings-panel-rows">
          <div className="settings-row">
            <label className="settings-row-label" htmlFor="holiday-set-select">
              {tx("Holidays of", "Helligdage for")}
            </label>
            <div className="settings-row-control">
              <select
                id="holiday-set-select"
                className="settings-select"
                value={prefs.set ?? setId}
                onChange={(e) => save({ ...prefs, set: e.target.value })}
              >
                {rules.SET_IDS.map((id) => (
                  <option key={id} value={id}>
                    {da ? rules.SETS[id].da : rules.SETS[id].en}
                  </option>
                ))}
                <option value="none">{tx("None", "Ingen")}</option>
              </select>
            </div>
          </div>

          {set ? (
            <div className="settings-holiday-list">
              {set.days.map((day) => {
                const shown = rules.isShown(day, prefs);
                return (
                  <label key={day.id} className={`settings-holiday${shown ? "" : " is-off"}`}>
                    <input type="checkbox" checked={shown} onChange={() => flip(day)} />
                    <span className="settings-holiday-name">{da ? day.da : day.en}</span>
                    <span className="settings-holiday-rule">{rules.ruleText(day as never, lang)}</span>
                  </label>
                );
              })}
            </div>
          ) : null}

          <div className="settings-holiday-own">
            <div className="settings-holiday-own-title">{tx("Your days, every year", "Dine dage, hvert år")}</div>
            {prefs.own.map((day) => (
              <div key={day.id} className="settings-holiday">
                <span className="settings-holiday-rule is-date">{rules.ruleText(day, lang)}</span>
                <span className="settings-holiday-name">{day.name}</span>
                <button
                  type="button"
                  className="settings-holiday-remove"
                  aria-label={`${tx("Remove", "Fjern")} ${day.name}`}
                  title={tx("Remove", "Fjern")}
                  onClick={() => save({ ...prefs, own: prefs.own.filter((d) => d.id !== day.id) })}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>
            ))}
            <form
              className="settings-holiday-add"
              onSubmit={(e) => {
                e.preventDefault();
                add();
              }}
            >
              <input
                type="date"
                className="settings-holiday-date"
                aria-label={tx("Date", "Dato")}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
              <input
                type="text"
                className="settings-holiday-input"
                placeholder={tx("Name", "Navn")}
                aria-label={tx("Name", "Navn")}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <button type="submit" className="settings-holiday-add-btn" disabled={!canAdd}>
                {tx("Add", "Tilføj")}
              </button>
            </form>
          </div>
        </div>
      </div>
    </section>
  );
}
