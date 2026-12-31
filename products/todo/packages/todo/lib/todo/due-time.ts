/**
 * A task's time of day.
 *
 * A task has a due day and, only if the reader gives it one, a time on that
 * day. Most tasks have none, and a task with none is what every task was
 * before: nothing reads the time but the things that show it.
 *
 * The time is "HH:MM" on the 24-hour clock, with no zone, as the due day
 * has none: "14:00" is two in the afternoon wherever the reader is, unless
 * the reader gave the time a zone (due-zone.ts). How
 * long the task takes is not kept here. That is its Duration
 * (expectedDurationMinutes), and the Calendar draws the block that long.
 */

import { clockText, pickedClock } from "./calendar-prefs";

export const DUE_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A block on the Calendar for a task with no Duration is this long. */
export const DEFAULT_TIMED_TASK_MINUTES = 30;

export function isDueTime(value: unknown): value is string {
  return typeof value === "string" && DUE_TIME_RE.test(value);
}

/** What was stored, or null for anything that is not a time. */
export function readDueTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // The column is text, but a file from elsewhere may carry "14:00:00".
  const short = value.length > 5 ? value.slice(0, 5) : value;
  return isDueTime(short) ? short : null;
}

/** Minutes from midnight, or null for no time. */
export function dueTimeToMinutes(time: string | null | undefined): number | null {
  if (!isDueTime(time)) return null;
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

/** "HH:MM" for minutes from midnight, kept inside the day. */
export function minutesToDueTime(minutes: number): string {
  const inDay = Math.min(Math.max(Math.round(minutes), 0), 24 * 60 - 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(inDay / 60))}:${pad(inDay % 60)}`;
}

/**
 * A patch with the rule of the time put on it: a task with no due day has
 * no time. Taking the day away takes the time too. Everything else is left
 * as it was given. With the time goes its zone, when the task has one
 * (`current`).
 */
export function withDueTimeRule<
  P extends { dueOn?: string | null; dueTime?: string | null; dueZone?: string | null },
>(patch: P, current?: { dueZone?: string | null } | null): P {
  const ruled =
    patch.dueOn === null && patch.dueTime !== null ? { ...patch, dueTime: null } : patch;
  return ruled.dueTime === null && current?.dueZone ? { ...ruled, dueZone: null } : ruled;
}

/**
 * What the Calendar says when a task's hours change there: a drag onto the
 * hours of a day, a block moved or made longer, a block put back among the
 * day's tasks.
 */
export type CalendarTimeChange = {
  /** Minutes from midnight; null takes the time away. */
  startMinutes: number | null;
  /** The task went to another day too. */
  dateKey?: string;
  /** The block was made this long: the task's new Duration. */
  minutes?: number;
  /** Not done by hand just now (hours carried over from the device): no undo. */
  quiet?: boolean;
};

/** The time and, when the block was sized, the Duration, as a task patch. */
export function calendarTimePatch(change: CalendarTimeChange): {
  dueTime: string | null;
  expectedDurationMinutes?: number;
} {
  const dueTime =
    change.startMinutes == null || !Number.isFinite(change.startMinutes)
      ? null
      : minutesToDueTime(change.startMinutes);
  const sized =
    dueTime != null &&
    change.minutes != null &&
    Number.isFinite(change.minutes) &&
    change.minutes > 0;
  return sized
    ? { dueTime, expectedDurationMinutes: Math.round(change.minutes as number) }
    : { dueTime };
}

/**
 * The time "Add time" starts on: the next full hour for a task due today
 * (or with no day yet, which becomes today), and nine in the morning for
 * any other day.
 */
export function defaultDueTime(
  dueOn: string | null,
  today: string,
  now: Date = new Date()
): string {
  if (dueOn && dueOn !== today) return "09:00";
  return minutesToDueTime(Math.min(now.getHours() + 1, 23) * 60);
}

/** The day as it is said, with the time after it when there is one. */
export function withDueTime(day: string, dueTime: string | null | undefined): string {
  if (!isDueTime(dueTime)) return day;
  // On the 24-hour clock, unless the reader picked the other.
  return `${day} ${pickedClock() === "12" ? clockText(dueTime, "12") : dueTime}`;
}
