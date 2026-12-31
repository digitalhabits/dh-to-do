/**
 * The alerts of an event: how many minutes before its start each comes.
 *
 * They are Google's reminders of the kind "popup", so a phone with Google
 * Calendar gives the same alerts. Google keeps them for each person: a
 * change here is the reader's own, and the guests are not told.
 *
 * For an event of whole days the minutes are before midnight at its start:
 * 900 is the day before at 9:00. Google has no alert on the day itself.
 * packages/shared/lib/plan/calendar-board.ts reads them the same way for the
 * Planner's server; tests/calendar-alerts.test.mts keeps the two equal.
 */

import { clockText } from "@/lib/todo/calendar-prefs";

type GoogleReminder = { method?: string; minutes?: number };
export type GoogleReminders = { useDefault?: boolean; overrides?: GoogleReminder[] };

/** The event's alerts, soonest before the start first; undefined when it is not known. */
export function alertsOf(reminders: GoogleReminders | undefined, isAllDay: boolean): number[] | undefined {
  if (!reminders) return undefined;
  if (reminders.useDefault) {
    // The calendar's own alerts are for events with times.
    if (isAllDay) return [];
    if (!reminders.overrides) return undefined;
  }
  const minutes = (reminders.overrides ?? [])
    .filter(({ method, minutes: at }) => method === "popup" && Number.isInteger(at))
    .map(({ minutes: at }) => at as number);
  return [...new Set(minutes)].sort((a, b) => a - b);
}

/** An event with the calendar's own alerts says only that. Google gives those once, with the list. */
export function withDefaultAlerts<T extends { reminders?: GoogleReminders }>(items: T[], defaults?: GoogleReminder[]): T[] {
  if (!defaults) return items;
  return items.map((item) =>
    item.reminders?.useDefault ? { ...item, reminders: { useDefault: true, overrides: defaults } } : item
  );
}

/** For Google. Left out of a change: the alerts stay as they are. */
export function alertsBody(alerts: number[] | undefined): { reminders?: GoogleReminders } {
  if (alerts === undefined) return {};
  return { reminders: { useDefault: false, overrides: alerts.map((minutes) => ({ method: "popup", minutes })) } };
}

export const ALERT_CHOICES: readonly number[] = [0, 5, 10, 30, 60, 24 * 60];
/** The day before at 9:00 and at 17:00, and the week before at 9:00. */
export const ALL_DAY_ALERT_CHOICES: readonly number[] = [900, 420, 7 * 1440 - 540];

export const alertChoices = (isAllDay: boolean) => (isAllDay ? ALL_DAY_ALERT_CHOICES : ALERT_CHOICES);

/** "10 minutes before", or for whole days "1 day before, 9:00". */
export function alertWords(minutes: number, isAllDay: boolean, lang: string): string {
  const da = lang === "da";
  const before = (n: number, en: string, one: string, many: string) =>
    da ? `${n} ${n === 1 ? one : many} før` : `${n} ${en}${n === 1 ? "" : "s"} before`;
  if (isAllDay) {
    const days = Math.ceil(minutes / 1440);
    const time = days * 1440 - minutes;
    const clock = clockText(`${String(Math.floor(time / 60)).padStart(2, "0")}:${String(time % 60).padStart(2, "0")}`);
    if (days === 0) return da ? `Samme dag, ${clock}` : `On the day, ${clock}`;
    const words = days % 7 === 0 ? before(days / 7, "week", "uge", "uger") : before(days, "day", "dag", "dage");
    return `${words}, ${clock}`;
  }
  if (minutes === 0) return da ? "Ved start" : "At the start";
  if (minutes % 10080 === 0) return before(minutes / 10080, "week", "uge", "uger");
  if (minutes % 1440 === 0) return before(minutes / 1440, "day", "dag", "dage");
  if (minutes % 60 === 0) return before(minutes / 60, "hour", "time", "timer");
  return before(minutes, "minute", "minut", "minutter");
}
