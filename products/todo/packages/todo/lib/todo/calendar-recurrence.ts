/**
 * Repeating events: the rule in words, the choices of the card's Repeat
 * menu, and the body of a change to all the events of a series.
 *
 * Google gives each time of a repeating event as an event of its own, with
 * the id of its series (`recurringEventId`). The rule is on the series only,
 * as iCalendar lines ("RRULE:FREQ=WEEKLY;BYDAY=TH").
 *
 * Pure: no network and no page, so the Planner's server, the standalone
 * To-Do and the tests all use the same code.
 */

import { buildGoogleEventBody, type CalendarEventDraft } from "@/lib/todo/calendar-events";

/** A series as its host read it: its rule, and when its first event is. */
export type CalendarSeries = {
  /** The rule's lines, as Google has them. */
  recurrence: string[];
  /** RFC 3339 for an event with a time; "YYYY-MM-DD" for a whole day. */
  start: string;
  end: string;
  isAllDay: boolean;
};

/** The parts of Google's event that make a CalendarSeries. */
export type GoogleSeriesItem = {
  recurrence?: string[];
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
};

/** Google's event of a series, as the card wants it; null with no start or end. */
export function toCalendarSeries(item: GoogleSeriesItem): CalendarSeries | null {
  const start = item.start?.dateTime ?? item.start?.date;
  const end = item.end?.dateTime ?? item.end?.date;
  if (!start || !end) return null;
  return {
    recurrence: Array.isArray(item.recurrence) ? item.recurrence.filter((l) => typeof l === "string") : [],
    start,
    end,
    isAllDay: Boolean(item.start?.date && !item.start?.dateTime),
  };
}

export type ReadCalendarSeriesInput = {
  accountEmail: string;
  calendarId: string;
  /** The id of the series (an event's `recurringEventId`). */
  eventId: string;
};

/** The Repeat menu's choices. "custom": a rule the menu cannot make. */
export type RepeatChoice = "none" | "daily" | "weekly" | "monthly" | "yearly" | "custom";

export type Freq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

type Rule = {
  freq: Freq;
  interval: number;
  /** "TH", or "2TU" for the second Tuesday. */
  byDay: string[];
  count: number | null;
  /** "YYYY-MM-DD". */
  until: string | null;
  /** A part the words here do not cover (BYSETPOS, BYMONTHDAY lists…). */
  other: boolean;
};

const FREQS: readonly string[] = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"];
export const DAY_CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
export type DayCode = (typeof DAY_CODES)[number];
const DAYS_EN = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DAYS_DA = ["mandag", "tirsdag", "onsdag", "torsdag", "fredag", "lørdag", "søndag"];
const NTH_EN = ["first", "second", "third", "fourth", "fifth"];
const NTH_DA = ["første", "anden", "tredje", "fjerde", "femte"];
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_DA = ["jan.", "feb.", "mar.", "apr.", "maj", "jun.", "jul.", "aug.", "sep.", "okt.", "nov.", "dec."];

/** The parts that only say again what the start of the event says. */
const PLAIN_PARTS = new Set(["FREQ", "INTERVAL", "BYDAY", "COUNT", "UNTIL", "WKST", "BYMONTHDAY", "BYMONTH"]);

/**
 * The first RRULE of the lines, or null (no rule, or one not understood).
 * With a time zone, the last day is the day there: UNTIL is in UTC, and the
 * end of a day in New York is the next day in UTC.
 */
export function parseRule(recurrence: readonly string[] | null | undefined, zone?: string): Rule | null {
  const line = (recurrence ?? []).find((l) => /^RRULE:/i.test(l.trim()));
  if (!line) return null;
  const parts = new Map<string, string>();
  for (const part of line.trim().slice(6).split(";")) {
    const at = part.indexOf("=");
    if (at > 0) parts.set(part.slice(0, at).toUpperCase(), part.slice(at + 1));
  }
  const freq = (parts.get("FREQ") ?? "").toUpperCase();
  if (!FREQS.includes(freq)) return null;
  const interval = Number.parseInt(parts.get("INTERVAL") ?? "1", 10);
  const count = Number.parseInt(parts.get("COUNT") ?? "", 10);
  const until = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z)?/.exec(parts.get("UNTIL") ?? "");
  const untilDay = until ? `${until[1]}-${until[2]}-${until[3]}` : null;
  const byDay = (parts.get("BYDAY") ?? "")
    .split(",")
    .map((d) => d.trim().toUpperCase())
    .filter(Boolean);
  // A list of days of the month, or of months, is more than the start says.
  const lists = ["BYMONTHDAY", "BYMONTH"].some((key) => (parts.get(key) ?? "").includes(","));
  const unknown = [...parts.keys()].some((key) => !PLAIN_PARTS.has(key));
  return {
    freq: freq as Freq,
    interval: Number.isFinite(interval) && interval > 0 ? interval : 1,
    byDay,
    count: Number.isFinite(count) && count > 0 ? count : null,
    until: until?.[4] && zone ? dayInZone(`${untilDay}T${until[4]}:${until[5]}:${until[6]}Z`, zone) : untilDay,
    other: lists || unknown || (recurrence ?? []).filter((l) => /^(RRULE|RDATE):/i.test(l.trim())).length > 1,
  };
}

/** Which of the menu's choices a rule is. */
export function repeatChoiceOf(recurrence: readonly string[] | null | undefined): RepeatChoice {
  if (!(recurrence ?? []).some((l) => /^RRULE:/i.test(l.trim()))) return "none";
  const rule = parseRule(recurrence);
  if (!rule || rule.other || rule.interval !== 1 || rule.count !== null || rule.until !== null) return "custom";
  if (rule.freq === "DAILY") return rule.byDay.length === 0 ? "daily" : "custom";
  // One day of the week, with no number: the day the event is on.
  if (rule.freq === "WEEKLY") {
    return rule.byDay.length === 0 || (rule.byDay.length === 1 && /^[A-Z]{2}$/.test(rule.byDay[0])) ? "weekly" : "custom";
  }
  if (rule.byDay.length > 0) return "custom";
  return rule.freq === "MONTHLY" ? "monthly" : "yearly";
}

/** The rule's lines for a choice of the menu. The start of the event says the day. */
export function recurrenceForChoice(choice: Exclude<RepeatChoice, "custom">): string[] {
  if (choice === "none") return [];
  return [`RRULE:FREQ=${choice.toUpperCase()}`];
}

function dayName(code: string, da: boolean): string {
  const match = /^(-?\d)?([A-Z]{2})$/.exec(code);
  if (!match) return code;
  const at = DAY_CODES.indexOf(match[2] as (typeof DAY_CODES)[number]);
  if (at < 0) return code;
  const name = (da ? DAYS_DA : DAYS_EN)[at];
  if (!match[1]) return name;
  const n = Number(match[1]);
  if (n === -1) return da ? `sidste ${name}` : `last ${name}`;
  const nth = (da ? NTH_DA : NTH_EN)[n - 1];
  return nth ? `${nth} ${name}` : name;
}

function joinWords(words: string[], da: boolean): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} ${da ? "og" : "and"} ${words[words.length - 1]}`;
}

function everyWords(rule: Rule, da: boolean): string {
  const n = rule.interval;
  if (da) {
    const unit = { DAILY: "dag", WEEKLY: "uge", MONTHLY: "måned", YEARLY: "år" }[rule.freq];
    const one = { DAILY: "dagligt", WEEKLY: "ugentligt", MONTHLY: "månedligt", YEARLY: "årligt" }[rule.freq];
    return n === 1 ? one : `hver ${n}. ${unit}`;
  }
  const unit = { DAILY: "days", WEEKLY: "weeks", MONTHLY: "months", YEARLY: "years" }[rule.freq];
  const one = { DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly", YEARLY: "yearly" }[rule.freq];
  return n === 1 ? one : `every ${n} ${unit}`;
}

/**
 * The rule in words: "Repeats weekly on Thursday", "Repeats every 2 weeks
 * on Tuesday and Thursday, until 12 Mar 2027". Empty for no rule. A rule
 * with parts the words do not cover says only how often, with "(custom)".
 */
export function describeRecurrence(
  recurrence: readonly string[] | null | undefined,
  lang: "en" | "da" = "en",
  zone?: string
): string {
  const rule = parseRule(recurrence, zone);
  if (!rule) return "";
  const da = lang === "da";
  const weekdays = rule.byDay.length === 5 && ["MO", "TU", "WE", "TH", "FR"].every((d) => rule.byDay.includes(d));
  let words = `${da ? "Gentages" : "Repeats"} ${everyWords(rule, da)}`;
  if (rule.freq === "WEEKLY" && weekdays && rule.interval === 1) {
    words = da ? "Gentages alle hverdage" : "Repeats every weekday";
  } else if (rule.byDay.length > 0 && (rule.freq === "WEEKLY" || rule.freq === "MONTHLY")) {
    const days = joinWords(rule.byDay.map((d) => dayName(d, da)), da);
    words += da ? ` ${rule.freq === "MONTHLY" ? "den" : "om"} ${days}` : ` on ${rule.freq === "MONTHLY" ? "the " : ""}${days}`;
  }
  if (rule.until) {
    const [y, m, d] = rule.until.split("-").map(Number);
    words += da ? `, indtil ${d}. ${MONTHS_DA[m - 1]} ${y}` : `, until ${d} ${MONTHS_EN[m - 1]} ${y}`;
  } else if (rule.count !== null) {
    words += da ? `, ${rule.count} gange` : `, ${rule.count} times`;
  }
  return rule.other ? `${words} ${da ? "(tilpasset)" : "(custom)"}` : words;
}

function dayNumber(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

function shiftDay(dateKey: string, days: number): string {
  return new Date((dayNumber(dateKey) + days) * 86_400_000).toISOString().slice(0, 10);
}

/** The day of an instant in a time zone, as "YYYY-MM-DD". */
export function dayInZone(iso: string, zone: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

/**
 * The lines of a weekly rule when its events move by some days, or null
 * when they stay the same. A rule of one day ("BYDAY=TH") loses that part:
 * the start says the day. In a rule of more, each day moves as far.
 */
export function daysMoved(recurrence: readonly string[], moved: number): string[] | null {
  const rule = parseRule(recurrence);
  if (rule?.freq !== "WEEKLY" || rule.byDay.length === 0 || rule.other || moved % 7 === 0) return null;
  const at = rule.byDay.map((day) => (DAY_CODES as readonly string[]).indexOf(day));
  if (at.includes(-1)) return null;
  const days = DAY_CODES.filter((_, i) => at.some((day) => (((day + moved) % 7) + 7) % 7 === i));
  return recurrence.map((line) => {
    if (!/^RRULE:/i.test(line.trim())) return line;
    if (days.length > 1) return line.trim().replace(/BYDAY=[^;]*/i, `BYDAY=${days.join(",")}`);
    return line.trim().replace(/;?BYDAY=[^;]*/i, "").replace(/^RRULE:;/i, "RRULE:");
  });
}

/** What a change to all events of a series needs besides the draft. */
export type SeriesChange = {
  /** The id of the series. */
  id: string;
  /** The day the opened event was on before the change. */
  openedStartDate: string;
  /** Whether the reader changed the day, the time or "All day". */
  timeChanged: boolean;
  /** Only the opened event and the ones after it (calendar-following.ts). */
  following?: boolean;
};

/**
 * The body of a change to the series itself, from a change made in the
 * card of one of its events.
 *
 * The name, place, notes and guests go as they are. The time is another
 * matter: the card holds the day of ONE event, and the series starts on
 * the day of its first. So the series keeps its own first day, moved by as
 * many days as the reader moved the opened event, and takes the new time
 * of day and length. With no change of time, the start is not sent at all:
 * an event that was moved alone before must not pull the series to it.
 *
 * A weekly rule that names its days moves with them (daysMoved).
 */
export function buildSeriesEventBody(
  draft: CalendarEventDraft,
  change: SeriesChange,
  series: CalendarSeries
): Record<string, unknown> {
  const zone = draft.timeZone.trim() || "UTC";
  const moved = dayNumber(draft.startDate) - dayNumber(change.openedStartDate);
  const length = Math.max(0, dayNumber(draft.endDate) - dayNumber(draft.startDate));
  const firstDay = shiftDay(dayInZone(series.start, zone), moved);
  const body = buildGoogleEventBody({
    ...draft,
    startDate: firstDay,
    endDate: shiftDay(firstDay, length),
    timeOnly: false,
    rsvpOnly: false,
  });
  // A drag in the Week view changes the time and nothing else.
  if (draft.timeOnly) {
    for (const key of Object.keys(body)) if (key !== "start" && key !== "end") delete body[key];
  }
  if (!change.timeChanged) {
    delete body.start;
    delete body.end;
  } else {
    // The change is a PATCH, which keeps what it is not told of: the other
    // form of the start (a day, or a time) is taken away by name.
    const gone = draft.isAllDay ? { dateTime: null, timeZone: null } : { date: null };
    body.start = { ...(body.start as object), ...gone };
    body.end = { ...(body.end as object), ...gone };
    if (moved !== 0 && draft.recurrence === undefined) {
      const lines = daysMoved(series.recurrence, moved);
      if (lines) body.recurrence = lines;
    }
  }
  return body;
}
