/**
 * The start and the end of a timed event in the form, over midnight too.
 *
 * The form has one date, two times. An end at or before the start is on the
 * next day: 23:00 – 01:00. An event of more days keeps its last day.
 *
 * Pure: no page and no clock.
 */

const DAY_MINUTES = 24 * 60;

export type EventTimes = {
  /** "YYYY-MM-DD" */
  startDate: string;
  /** "HH:MM" */
  startTime: string;
  endDate: string;
  endTime: string;
};

const minutesOf = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const pad = (n: number) => String(n).padStart(2, "0");
const timeOf = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

const dayNumber = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
};

export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

export function plusDays(key: string, days: number): string {
  return new Date((dayNumber(key) + days) * 86400000).toISOString().slice(0, 10);
}

/** The end of an event that starts here and is this long. */
export function endAfter(startDate: string, startTime: string, minutes: number): { endDate: string; endTime: string } {
  const at = minutesOf(startTime) + minutes;
  return { endDate: plusDays(startDate, Math.floor(at / DAY_MINUTES)), endTime: timeOf(((at % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES) };
}

/** How long the event is, in minutes; over a change of the clocks, by the clock. */
export function lengthOf(times: EventTimes): number {
  return daysBetween(times.startDate, times.endDate) * DAY_MINUTES + minutesOf(times.endTime) - minutesOf(times.startTime);
}

/**
 * The last day, after a change of the times: the start's own day, or the
 * next one when the end is at or before the start. An event of more days
 * keeps the last day it has.
 */
export function lastDayFor(times: EventTimes): string {
  if (daysBetween(times.startDate, times.endDate) > 1) return times.endDate;
  return minutesOf(times.endTime) <= minutesOf(times.startTime) ? plusDays(times.startDate, 1) : times.startDate;
}

/** Another start: the event keeps its length. */
export function withStart(times: EventTimes, startDate: string, startTime: string): EventTimes {
  const minutes = lengthOf(times);
  const end = minutes > 0 ? endAfter(startDate, startTime, minutes) : { endDate: startDate, endTime: times.endTime };
  return { startDate, startTime, ...end };
}
