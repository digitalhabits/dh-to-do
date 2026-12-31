/**
 * "This and the following events" of a series.
 *
 * Google has no such change. The old series ends just before the event, and
 * a new series starts at it. The new one is made first: when the second
 * step fails it is taken away again, and nothing is lost.
 *
 * The Planner's server and the app on the Mac both use this, each with its
 * own way to ask Google (`GoogleEvents`).
 */

import { daysBetween } from "@/lib/todo/calendar-event-times";
import {
  buildGoogleEventBody,
  withGuestAnswers,
  type CalendarEventDraft,
  type CalendarEventSendUpdates,
  type GoogleGuest,
} from "@/lib/todo/calendar-events";
import { dayInZone, daysMoved, parseRule } from "@/lib/todo/calendar-recurrence";
import { untilOf } from "@/lib/todo/calendar-repeat-rule";

/** One question to Google about the events of one calendar. `path` comes after ".../events". */
export type GoogleEvents = (
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: Record<string, unknown>
) => Promise<unknown>;

type GoogleTime = { dateTime?: string; date?: string; timeZone?: string };

type GoogleSeries = {
  id?: string;
  recurrence?: string[];
  start?: GoogleTime;
  end?: GoogleTime;
  attendees?: GoogleGuest[];
} & Record<string, unknown>;

/** What the new series takes over from the old one, when the reader did not change it. */
const KEPT = [
  "summary",
  "description",
  "location",
  "attendees",
  "colorId",
  "transparency",
  "visibility",
  "reminders",
  "guestsCanModify",
  "guestsCanInviteOthers",
  "guestsCanSeeOtherGuests",
  "extendedProperties",
  "conferenceData",
  "source",
];

/**
 * When an event of a series was to start by its rule: Google puts it at the
 * end of the event's id. An event that was moved alone keeps it.
 */
export function ruleStartOf(eventId: string): string | null {
  const match = /_(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z)?$/.exec(eventId);
  if (!match) return null;
  const [, y, m, d, hh, mm, ss] = match;
  return hh ? `${y}-${m}-${d}T${hh}:${mm}:${ss}Z` : `${y}-${m}-${d}`;
}

const isRule = (line: string) => /^RRULE:/i.test(line.trim());
const withoutEnd = (line: string) =>
  line
    .trim()
    .replace(/;?(COUNT|UNTIL)=[^;]*/gi, "")
    .replace(/^RRULE:;/i, "RRULE:");

/** The old series, ended just before `start`. */
export function linesBefore(recurrence: readonly string[], start: string): string[] {
  const last = start.includes("T")
    ? new Date(Date.parse(start) - 1000).toISOString().slice(0, 19).replace(/[-:]/g, "") + "Z"
    : new Date(Date.parse(`${start}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10).replace(/-/g, "");
  return recurrence.map((line) => (isRule(line) ? `${withoutEnd(line)};UNTIL=${last}` : line));
}

/** The rule for the rest of the series. `done`: how many events came before. */
export function linesAfter(
  recurrence: readonly string[],
  done: number,
  event: { isAllDay: boolean; timeZone: string }
): string[] {
  const rule = parseRule(recurrence, event.timeZone);
  return recurrence.filter(isRule).map((line) => {
    if (rule?.count != null) return `${withoutEnd(line)};COUNT=${Math.max(1, rule.count - done)}`;
    // The end is a day, or a moment, as the event is all day or has times.
    if (rule?.until) return `${withoutEnd(line)};UNTIL=${untilOf(rule.until, event.isAllDay, event.timeZone)}`;
    return line.trim();
  });
}

async function readSeries(google: GoogleEvents, seriesId: string): Promise<GoogleSeries> {
  return (await google("GET", `/${encodeURIComponent(seriesId)}`)) as GoogleSeries;
}

/** The series and the event's start in it; null when the event is the first one. */
async function placeInSeries(google: GoogleEvents, seriesId: string, eventId: string) {
  const start = ruleStartOf(eventId);
  if (!start) throw new Error("This event is not one of a series");
  const series = await readSeries(google, seriesId);
  const first = series.start?.dateTime ?? series.start?.date;
  if (!first || !series.recurrence) throw new Error("Google returned an incomplete event");
  return { series, recurrence: series.recurrence, start, isFirst: Date.parse(start) <= Date.parse(first) };
}

/** How many events of the series are before `start`, deleted ones too: COUNT counts them. */
async function countBefore(google: GoogleEvents, seriesId: string, start: string): Promise<number> {
  const timeMax = start.includes("T") ? start : `${start}T00:00:00Z`;
  let count = 0;
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      timeMax,
      showDeleted: "true",
      maxResults: "2500",
      fields: "nextPageToken,items(id)",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const page = (await google("GET", `/${encodeURIComponent(seriesId)}/instances?${params}`)) as {
      items?: { id?: string }[];
      nextPageToken?: string;
    };
    // An event that was moved over the line is counted where its rule has it.
    count += (page.items ?? []).filter(({ id }) => {
      const at = ruleStartOf(id ?? "");
      return at !== null && Date.parse(at) < Date.parse(start);
    }).length;
    pageToken = page.nextPageToken;
  } while (pageToken);
  return count;
}

/** The start and the end that the rule gives an event, as long as the series' own. */
function timesByRule(series: GoogleSeries, start: string): { start: GoogleTime; end: GoogleTime } | null {
  const at = ({ dateTime, date }: GoogleTime = {}) => Date.parse(dateTime ?? date ?? "");
  const length = at(series.end) - at(series.start);
  if (!Number.isFinite(length)) return null;
  const timed = start.includes("T");
  const time = (ms: number, zone: string | undefined): GoogleTime => {
    const iso = new Date(ms).toISOString();
    return timed ? { dateTime: `${iso.slice(0, 19)}Z`, ...(zone ? { timeZone: zone } : null) } : { date: iso.slice(0, 10) };
  };
  return {
    start: time(Date.parse(start), series.start?.timeZone),
    end: time(Date.parse(start) + length, series.end?.timeZone ?? series.start?.timeZone),
  };
}

/** A body for a new event has no "take this away" in it: that is for a change. */
function withoutNulls(body: Record<string, unknown>): Record<string, unknown> {
  const clean = (value: unknown): unknown =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).filter(([, part]) => part !== null).map(([key, part]) => [key, clean(part)]))
      : value;
  return clean(body) as Record<string, unknown>;
}

/**
 * Change this event and the following ones. Answers the new series, or null
 * when the event is the first one: then it is a change of all of them.
 */
export async function changeFollowing(
  google: GoogleEvents,
  draft: CalendarEventDraft,
  /** `timeChanged`: the reader changed the day, the time or "All day". */
  { seriesId, eventId, timeChanged }: { seriesId: string; eventId: string; timeChanged: boolean }
): Promise<unknown | null> {
  const { series, recurrence, start, isFirst } = await placeInSeries(google, seriesId, eventId);
  if (isFirst) return null;

  const counts = parseRule(recurrence)?.count != null && draft.recurrence === undefined;
  const done = counts ? await countBefore(google, seriesId, start) : 0;
  const rest = linesAfter(recurrence, done, draft);
  // From the day the rule has it on, not from where it was moved to alone.
  const ruleDay = dayInZone(start, draft.timeZone);
  const moved = timeChanged ? daysBetween(ruleDay, draft.startDate) : 0;
  const changed = await withGuestAnswers(buildGoogleEventBody(draft), draft, async () => series.attendees ?? []);
  const kept = Object.fromEntries(KEPT.filter((key) => series[key] !== undefined).map((key) => [key, series[key]]));

  const updates = `sendUpdates=${sendUpdatesOf(draft.sendUpdates)}`;
  const made = (await google("POST", `?${updates}&conferenceDataVersion=1`, {
    ...kept,
    ...withoutNulls(changed),
    // An event that was moved alone does not pull the others to its time.
    ...(timeChanged ? null : timesByRule(series, start)),
    recurrence: draft.recurrence ?? daysMoved(rest, moved) ?? rest,
  })) as { id?: string };
  try {
    await google("PATCH", `/${encodeURIComponent(seriesId)}?${updates}`, { recurrence: linesBefore(recurrence, start) });
  } catch (err) {
    if (made.id) await google("DELETE", `/${encodeURIComponent(made.id)}?${updates}`).catch(() => {});
    throw err;
  }
  return made;
}

/** Delete this event and the following ones. False when it is the first one: then the whole series goes. */
export async function deleteFollowing(
  google: GoogleEvents,
  { seriesId, eventId, sendUpdates }: { seriesId: string; eventId: string; sendUpdates: CalendarEventSendUpdates }
): Promise<boolean> {
  const { recurrence, start, isFirst } = await placeInSeries(google, seriesId, eventId);
  if (isFirst) return false;
  await google("PATCH", `/${encodeURIComponent(seriesId)}?sendUpdates=${sendUpdatesOf(sendUpdates)}`, {
    recurrence: linesBefore(recurrence, start),
  });
  return true;
}

function sendUpdatesOf(sendUpdates: CalendarEventSendUpdates): "all" | "none" {
  return sendUpdates === "all" ? "all" : "none";
}
