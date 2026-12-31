/**
 * The time zone of a task's time.
 *
 * Most times have none: "14:00" is two in the afternoon wherever the reader
 * is (due-time.ts). A time given a zone is a moment instead, as an event's
 * is: "16:00 in New York". The task keeps its day and time as they read in
 * that zone (`dueOn`, `dueTime`, `dueZone`), and what shows them turns them
 * into the reader's, which can be the day before or after.
 */

import { calendarViewZone, isTimeZone, localTimeZone, zonedLocalToIso } from "./calendar-events";
import { isDueTime } from "./due-time";

export type DueParts = {
  dueOn?: string | null;
  dueTime?: string | null;
  dueZone?: string | null;
};

/** What was stored, or null for anything that is not a time zone. */
export function readDueZone(value: unknown): string | null {
  return typeof value === "string" && value !== "" && isTimeZone(value) ? value : null;
}

/** Whether the time is a moment in a zone, not only a clock time. */
export function hasDueZone<T extends DueParts>(
  task: T
): task is T & { dueOn: string; dueTime: string; dueZone: string } {
  return Boolean(task.dueOn && isDueTime(task.dueTime) && readDueZone(task.dueZone));
}

/** The day and the time as they read in `zone`. With no zone of its own, as they are. */
export function dueAt(
  task: DueParts,
  zone: string
): { dueOn: string | null; dueTime: string | null } {
  const asIs = { dueOn: task.dueOn ?? null, dueTime: task.dueTime ?? null };
  if (!hasDueZone(task) || task.dueZone === zone || !isTimeZone(zone)) return asIs;
  const parts: Record<string, string> = {};
  new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
    .formatToParts(new Date(zonedLocalToIso(task.dueOn, task.dueTime, task.dueZone)))
    .forEach((p) => {
      parts[p.type] = p.value;
    });
  return {
    dueOn: `${parts.year}-${parts.month}-${parts.day}`,
    dueTime: `${parts.hour}:${parts.minute}`,
  };
}

/** The day and the time where the reader is: what a card shows. */
export function dueHere(task: DueParts) {
  return dueAt(task, localTimeZone());
}

/** The day and the time in the zone the calendar is read in. */
export function dueOnCalendar(task: DueParts) {
  return dueAt(task, calendarViewZone());
}
