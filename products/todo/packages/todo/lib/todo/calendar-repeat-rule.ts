/**
 * The repeat rule that the event form can make: every so many days, weeks,
 * months or years, on which days of the week, and when it ends.
 *
 * A rule from elsewhere can say more ("the last Friday"). editableRule
 * answers null for such a rule, and the form leaves it alone.
 */

import { zonedLocalToIso } from "@/lib/todo/calendar-events";
import { DAY_CODES, parseRule, type DayCode, type Freq } from "@/lib/todo/calendar-recurrence";

export type RuleEnd = { kind: "never" } | { kind: "on"; date: string } | { kind: "after"; count: number };

export type RepeatRule = {
  freq: Freq;
  interval: number;
  /** Days of the week, for a rule of weeks only. */
  days: DayCode[];
  end: RuleEnd;
};

export const MOST_INTERVAL = 99;
export const MOST_TIMES = 730;

/** The day of the week of "YYYY-MM-DD". */
export function dayCodeOf(dateKey: string): DayCode {
  const [y, m, d] = dateKey.split("-").map(Number);
  return DAY_CODES[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7];
}

const inWeekOrder = (days: Iterable<DayCode>): DayCode[] => {
  const picked = new Set(days);
  return DAY_CODES.filter((day) => picked.has(day));
};

export function newRule(startDate: string): RepeatRule {
  return { freq: "WEEKLY", interval: 1, days: [dayCodeOf(startDate)], end: { kind: "never" } };
}

/** The form's rule for the lines of a series, or null when it says more than the form can. */
export function editableRule(recurrence: readonly string[], startDate: string, zone: string): RepeatRule | null {
  const rule = parseRule(recurrence, zone);
  if (!rule || rule.other) return null;
  const plainDays = rule.byDay.every((day) => (DAY_CODES as readonly string[]).includes(day));
  if (!plainDays || (rule.freq !== "WEEKLY" && rule.byDay.length > 0)) return null;
  const end: RuleEnd =
    rule.until !== null
      ? { kind: "on", date: rule.until }
      : rule.count !== null
        ? { kind: "after", count: rule.count }
        : { kind: "never" };
  const days = rule.byDay.length > 0 ? (rule.byDay as DayCode[]) : [dayCodeOf(startDate)];
  return { freq: rule.freq, interval: rule.interval, days: rule.freq === "WEEKLY" ? inWeekOrder(days) : [], end };
}

/** The last moment of a day, as a rule's UNTIL has it: UTC for an event with times. */
export function untilOf(date: string, isAllDay: boolean, zone: string): string {
  if (isAllDay) return date.replace(/-/g, "");
  const minute = new Date(zonedLocalToIso(date, "23:59", zone)).toISOString();
  return `${minute.slice(0, 17).replace(/[-:]/g, "")}59Z`;
}

/**
 * The rule as iCalendar lines. The day the event is on is always one of
 * its days: Google shows the first event also when the rule leaves its day
 * out, and the count is then one too many.
 */
export function ruleLines(
  rule: RepeatRule,
  event: { startDate: string; isAllDay: boolean; timeZone: string }
): string[] {
  const parts = [`FREQ=${rule.freq}`];
  if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.freq === "WEEKLY") {
    const days = inWeekOrder([...rule.days, dayCodeOf(event.startDate)]);
    if (days.length > 1) parts.push(`BYDAY=${days.join(",")}`);
  }
  if (rule.end.kind === "after") parts.push(`COUNT=${rule.end.count}`);
  if (rule.end.kind === "on") {
    const last = rule.end.date > event.startDate ? rule.end.date : event.startDate;
    parts.push(`UNTIL=${untilOf(last, event.isAllDay, event.timeZone)}`);
  }
  return [`RRULE:${parts.join(";")}`];
}
