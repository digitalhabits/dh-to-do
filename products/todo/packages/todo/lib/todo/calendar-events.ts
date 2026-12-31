/**
 * Pure event editing helpers shared by Planner and standalone To-Do.
 *
 * Covers the event payload sent to Google Calendar, saved meeting location
 * presets (such as a default Zoom link), attendee email parsing, and video
 * link detection for one-click Join buttons.
 */

import { alertsBody } from "@/lib/todo/calendar-alerts";
import { busyBody } from "@/lib/todo/calendar-busy";
import type { SeriesChange } from "@/lib/todo/calendar-recurrence";

export type CalendarEventAttendee = {
  email: string;
  displayName?: string;
  responseStatus?: string;
  organizer?: boolean;
  self?: boolean;
};

export type CalendarEventOrganizer = {
  email?: string;
  displayName?: string;
  self?: boolean;
};

export type CalendarRsvpStatus = "accepted" | "tentative" | "declined";

/** A person the event box suggests as a guest. */
export type CalendarInvitee = {
  email: string;
  name?: string;
};
export type CalendarEventSendUpdates = "all" | "none";

export type CalendarEventDraft = {
  title: string;
  isAllDay: boolean;
  /** "YYYY-MM-DD" */
  startDate: string;
  /** Inclusive "YYYY-MM-DD" for all-day events (or the end date for timed events). */
  endDate: string;
  /** "HH:MM" in local time (ignored when isAllDay is true). */
  startTime: string;
  /** "HH:MM" in local time (ignored when isAllDay is true). */
  endTime: string;
  /** IANA time zone name such as "Europe/London". */
  timeZone: string;
  location: string;
  description: string;
  attendees: string[];
  /** The guests when the reader opened the event: see `withGuestAnswers`. */
  attendeesBefore?: string[];
  sendUpdates: CalendarEventSendUpdates;
  /**
   * Change only the start and the end (an event dragged to another time).
   * The name, place, notes and guests, with their answers, stay as Google
   * has them.
   */
  timeOnly?: boolean;
  /**
   * Change only the reader's RSVP response on an invited event.
   * Sends only `attendees` (from `rsvpAttendees`) so Google does not reject
   * non-organizer fields.
   */
  rsvpOnly?: boolean;
  /** Full attendee list with the reader's updated `responseStatus` when `rsvpOnly` is true. */
  rsvpAttendees?: CalendarEventAttendee[];
  /**
   * The repeat rule, as iCalendar lines ("RRULE:FREQ=WEEKLY"). Left out:
   * the rule stays as it is. Empty: the event repeats no more.
   */
  recurrence?: string[];
  /** Whether the event leaves the time free, and is private. Left out: as it is. */
  isFree?: boolean;
  isPrivate?: boolean;
  /** Minutes before the start of each of the reader's own alerts. Left out: not known. */
  alerts?: number[];
};

export type CreateCalendarEventInput = CalendarEventDraft & {
  accountEmail: string;
  calendarId: string;
};

export type UpdateCalendarEventInput = CalendarEventDraft & {
  accountEmail: string;
  calendarId: string;
  eventId: string;
  /**
   * The calendar the event is on now, when it goes to another calendar of
   * the same account (`calendarId`). Google moves it first, so it keeps its
   * id, its guests and their answers.
   */
  fromCalendarId?: string;
  /**
   * Set: the change is for all the events of the series, not for the one
   * event `eventId` (see buildSeriesEventBody).
   */
  series?: SeriesChange;
};

/** Whether this change also moves the event to another calendar. */
export function movesToOtherCalendar(input: UpdateCalendarEventInput): input is UpdateCalendarEventInput & {
  fromCalendarId: string;
} {
  return Boolean(input.fromCalendarId) && input.fromCalendarId !== input.calendarId;
}

/** Google's address that moves an event to another calendar. */
export function googleMoveEventUrl(input: UpdateCalendarEventInput & { fromCalendarId: string }): string {
  const sendUpdates = input.sendUpdates === "all" ? "all" : "none";
  return (
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(input.fromCalendarId)}` +
    `/events/${encodeURIComponent(input.eventId)}/move` +
    `?destination=${encodeURIComponent(input.calendarId)}&sendUpdates=${sendUpdates}`
  );
}

export type DeleteCalendarEventInput = {
  accountEmail: string;
  calendarId: string;
  eventId: string;
  sendUpdates: CalendarEventSendUpdates;
  /** Set: delete all the events of this series, not the one event. */
  seriesId?: string;
  /** With `seriesId`: only the event and the ones after it. */
  following?: boolean;
};

/**
 * Set or clear the reader's own Months mark on an event (calendar-months-mark.ts).
 * Only the reader's copy changes: nobody is told, and a guest may do it.
 */
export type SetCalendarEventMarkInput = {
  accountEmail: string;
  calendarId: string;
  /** For a repeating event, the series: the mark is on every event of it. */
  eventId: string;
  marked: boolean;
};

/** What `plan.js` sends to React when a reader clicks an event on the board. */
export type CalendarOpenedEvent = {
  /** Local plan.js item id (for example "cal-<uid>"). */
  itemId: string;
  /** Provider event id / iCal uid. */
  eventId: string;
  /** Local board source id (matches CalendarSource.id). */
  calendarSourceId: string | null;
  /** "google" or "ics". */
  calendarKind: "google" | "ics";
  accountEmail: string | null;
  providerCalendarId: string | null;
  calendarName: string;
  color: string;
  title: string;
  isAllDay: boolean;
  /** "YYYY-MM-DD" */
  startDate: string;
  /** Inclusive "YYYY-MM-DD" */
  endDate: string;
  startMinutes: number | null;
  endMinutes: number | null;
  /** Original RFC 3339 or "YYYY-MM-DD" strings when known. */
  rawStart: string | null;
  rawEnd: string | null;
  location: string;
  /** Description without any REDD-DO board marker. */
  description: string;
  /** Original provider description (kept when editing so markers are not lost). */
  rawDescription: string;
  attendees: CalendarEventAttendee[];
  htmlLink: string | null;
  recurringEventId: string | null;
  organizer?: CalendarEventOrganizer | null;
  guestsCanModify?: boolean;
  /** The reader's own private Months mark is on (not the description's). */
  monthsMark?: boolean;
  /** The event does not block the time: others see the reader as free. */
  isFree?: boolean;
  /** People who only read the calendar see "busy", and not what it is. */
  isPrivate?: boolean;
  /** Minutes before the start of each of the reader's own alerts. Left out: not known. */
  alerts?: number[];
};

/** Whether the calendar's owner organized this event. */
export function isEventOrganizer(event: {
  organizer?: CalendarEventOrganizer | null;
  attendees?: CalendarEventAttendee[];
}): boolean {
  if (event.organizer) {
    if (event.organizer.self === true) return true;
    if (event.organizer.self === false) return false;
    const selfAttendee = (event.attendees ?? []).find((a) => a.self);
    if (selfAttendee?.organizer) return true;
    if (event.organizer.email) return false;
  }
  const organizerAttendee = (event.attendees ?? []).find((a) => a.organizer);
  if (organizerAttendee) return Boolean(organizerAttendee.self);
  return true;
}

/** Whether the reader can edit the event's title, time, location, notes, or guests. */
export function canModifyEventDetails(event: {
  organizer?: CalendarEventOrganizer | null;
  guestsCanModify?: boolean;
  attendees?: CalendarEventAttendee[];
}): boolean {
  return isEventOrganizer(event) || event.guestsCanModify === true;
}

/** The reader's own attendee entry on an invited event, when present. */
export function selfAttendeeOf(event: {
  attendees?: CalendarEventAttendee[];
  accountEmail?: string | null;
}): CalendarEventAttendee | null {
  const list = event.attendees ?? [];
  const bySelf = list.find((a) => a.self);
  if (bySelf) return bySelf;
  const email = event.accountEmail?.trim().toLowerCase();
  if (!email) return null;
  return list.find((a) => a.email.toLowerCase() === email) ?? null;
}

/** Display name or email of an invited event's organizer, when known. */
export function organizerLabelOf(event: {
  organizer?: CalendarEventOrganizer | null;
  attendees?: CalendarEventAttendee[];
}): string | null {
  if (event.organizer?.displayName) return event.organizer.displayName;
  if (event.organizer?.email) return event.organizer.email;
  const org = (event.attendees ?? []).find((a) => a.organizer);
  return org?.displayName || org?.email || null;
}

/** Return a copy of `attendees` with the reader's `responseStatus` updated. */
export function withAttendeeRsvp(
  attendees: CalendarEventAttendee[],
  selfEmail: string,
  status: CalendarRsvpStatus
): CalendarEventAttendee[] {
  const target = selfEmail.trim().toLowerCase();
  return attendees.map((a) =>
    a.self || a.email.toLowerCase() === target ? { ...a, responseStatus: status } : a
  );
}

const AUTH_ERROR_REASONS = new Set([
  "authError",
  "insufficientPermissions",
  "accessNotConfigured",
]);

/**
 * Turn a Google Calendar API error response into a clear message.
 * Only ask the reader to reconnect Google when the error is an OAuth or scope
 * problem, not when Google refuses an edit on an invited event.
 */
export function parseGoogleCalendarErrorMessage(
  status: number,
  body: string,
  fallback: string,
  accountEmail?: string
): string {
  let message = "";
  const reasons: string[] = [];
  try {
    const parsed = JSON.parse(body) as {
      error?: {
        message?: string;
        errors?: { reason?: string; message?: string }[];
      };
    };
    if (typeof parsed.error?.message === "string") message = parsed.error.message.trim();
    if (Array.isArray(parsed.error?.errors)) {
      for (const item of parsed.error.errors) {
        if (typeof item?.reason === "string") reasons.push(item.reason);
      }
    }
  } catch {
    // Non-JSON error body.
  }

  const reconnect = accountEmail
    ? `Google Calendar access denied for ${accountEmail}. Reconnect it in Settings.`
    : "Google Calendar access denied. Connect Google Calendar again.";

  if (status === 401) return reconnect;

  if (status === 403) {
    if (reasons.includes("forbiddenForNonOrganizer")) {
      return "Only the organizer can edit this event.";
    }
    const isAuthProblem =
      reasons.some((r) => AUTH_ERROR_REASONS.has(r)) ||
      /insufficient.*(permission|scope)|invalid credentials/i.test(message);
    if (isAuthProblem) return reconnect;
    if (message && message.toLowerCase() !== "forbidden") return message;
    if (reasons.includes("forbidden")) return "You do not have permission to change this event.";
    return reconnect;
  }

  if (message) return message;
  return body.trim().slice(0, 160) || `${fallback} (HTTP ${status})`;
}

export type CalendarLocationPreset = {
  id: string;
  label: string;
  url: string;
  isDefault?: boolean;
};

export type DefaultWriteCalendar = {
  accountEmail: string;
  calendarId: string;
};

export type CalendarEventDefaults = {
  /** Standing meeting link (e.g. Zoom) from host settings, if configured. */
  defaultMeetingLink?: string | null;
  /** Account email configured for the user's invites/events, if any. */
  defaultAccountEmail?: string | null;
  /** Calendar name configured for the user's invites/events, if any. */
  defaultCalendarName?: string | null;
  /** Email address of the person signed in to the host. */
  signedInEmail?: string | null;
};

export type WritableCalendarOption = {
  accountEmail: string;
  calendarId: string;
  name: string;
  primary: boolean;
};

/**
 * Pick the default target calendar for a new event.
 *
 * Priority:
 * 1. Host-configured default account + calendar name (e.g. Planner Meeting invites).
 * 2. Primary writable calendar for the signed-in person (or configured account).
 * 3. Any writable calendar for the signed-in person (or configured account).
 * 4. The user's last explicitly chosen calendar (for hosts without a signed-in user).
 * 5. First primary writable calendar, then first writable calendar overall.
 */
export function pickDefaultWriteCalendar(
  choices: WritableCalendarOption[],
  saved: DefaultWriteCalendar | null,
  defaults: CalendarEventDefaults | null
): WritableCalendarOption | null {
  if (choices.length === 0) return null;

  const preferredAccount = (defaults?.defaultAccountEmail || defaults?.signedInEmail || "")
    .trim()
    .toLowerCase();
  const preferredCalName = (defaults?.defaultCalendarName || "").trim().toLowerCase();
  const signedIn = (defaults?.signedInEmail || "").trim().toLowerCase();

  if (preferredAccount && preferredCalName) {
    const exactConfigured = choices.find(
      (c) =>
        c.accountEmail.toLowerCase() === preferredAccount &&
        c.name.trim().toLowerCase() === preferredCalName
    );
    if (exactConfigured) return exactConfigured;
  }

  for (const email of [preferredAccount, signedIn]) {
    if (!email) continue;
    const primaryForUser = choices.find(
      (c) => c.accountEmail.toLowerCase() === email && c.primary
    );
    if (primaryForUser) return primaryForUser;
    const anyForUser = choices.find((c) => c.accountEmail.toLowerCase() === email);
    if (anyForUser) return anyForUser;
  }

  if (saved) {
    const savedMatch = choices.find(
      (c) =>
        c.accountEmail.toLowerCase() === saved.accountEmail.toLowerCase() &&
        c.calendarId === saved.calendarId
    );
    if (savedMatch) return savedMatch;
  }

  return choices.find((c) => c.primary) ?? choices[0];
}

const LOCATION_PRESETS_KEY = "dh-calendar-location-presets-v1";
const DEFAULT_CALENDAR_KEY = "dh-calendar-default-write-calendar-v1";

/** Local browser time zone, falling back to UTC. */
export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** Add one day to a "YYYY-MM-DD" date key using UTC arithmetic. */
/**
 * The zone the calendar is read in, picked over the week's hours (plan.js
 * and calendar-sync.js keep it under this key). An event made or moved on
 * the calendar is in this zone: its times are the ones the reader sees.
 */
export const VIEW_ZONE_KEY = "redd-plan-view-zone";
const VIEW_ZONE_RECENT_KEY = "redd-plan-view-zone-recent";

export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function calendarViewZone(): string {
  try {
    const zone = typeof localStorage !== "undefined" ? localStorage.getItem(VIEW_ZONE_KEY) : null;
    if (zone && isTimeZone(zone)) return zone;
  } catch {
    /* no storage */
  }
  return localTimeZone();
}

/** The zones to offer first: the view zone, this device's, and those picked before. */
export function suggestedTimeZones(current: string): string[] {
  let recent: string[] = [];
  try {
    const list = JSON.parse(localStorage.getItem(VIEW_ZONE_RECENT_KEY) || "[]");
    if (Array.isArray(list)) recent = list.filter((z): z is string => typeof z === "string" && isTimeZone(z));
  } catch {
    /* no storage */
  }
  return [...new Set([current, calendarViewZone(), localTimeZone(), ...recent])];
}

export function allTimeZones(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  const list = typeof intl.supportedValuesOf === "function" ? intl.supportedValuesOf("timeZone") : [];
  return list.includes("UTC") ? list : [...list, "UTC"];
}

/** "GMT+1" for a zone, at a moment (default now). */
export function zoneOffsetLabel(zone: string, at: Date = new Date()): string {
  try {
    const part = new Intl.DateTimeFormat("en-GB", { timeZone: zone, timeZoneName: "shortOffset" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName");
    return part ? part.value : "";
  } catch {
    return "";
  }
}

/** How far a zone's clock is ahead of UTC at a moment, in ms. */
function zoneOffsetMs(zone: string, at: number): number {
  const parts: Record<string, number> = {};
  new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  })
    .formatToParts(new Date(at))
    .forEach((p) => {
      if (p.type !== "literal") parts[p.type] = Number(p.value);
    });
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second);
  return asUtc - Math.floor(at / 1000) * 1000;
}

/**
 * The moment a date and a clock time name in a zone, as ISO text in UTC.
 * Twice, for a time near a change of the clocks.
 */
export function zonedLocalToIso(dateKey: string, time: string, zone: string): string {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  const t = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!d || !t || !isTimeZone(zone)) return new Date(`${dateKey}T${time}:00`).toISOString();
  const wall = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]));
  let at = wall - zoneOffsetMs(zone, wall);
  at = wall - zoneOffsetMs(zone, at);
  return new Date(at).toISOString();
}

export function addOneDay(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(
    date.getUTCDate()
  ).padStart(2, "0")}`;
}

/** Subtract one day from a "YYYY-MM-DD" date key using UTC arithmetic. */
export function subtractOneDay(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) - 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(
    date.getUTCDate()
  ).padStart(2, "0")}`;
}

/** Convert minutes from midnight to "HH:MM". */
export function minutesToTimeInput(minutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(minutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Parse "HH:MM" to minutes from midnight, or null when invalid. */
export function timeInputToMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/** Add ":00" seconds when missing so Google Calendar accepts local RFC 3339 timestamps. */
export function ensureTimeSeconds(localDateTime: string): string {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localDateTime)
    ? `${localDateTime}:00`
    : localDateTime;
}

/**
 * Build the Google Calendar v3 event JSON body from a draft.
 *
 * For all-day events, Google expects `end.date` to be exclusive (the morning
 * after the final day), so an event on 2026-12-03 sends end.date = 2026-12-04.
 */
export function buildGoogleEventBody(draft: CalendarEventDraft): Record<string, unknown> {
  const title = draft.title.trim();
  const location = draft.location.trim();
  const description = draft.description;
  const tz = draft.timeZone.trim() || localTimeZone();
  const attendees = uniqueEmails(draft.attendees);

  const when = draft.isAllDay
    ? {
        start: { date: draft.startDate },
        end: { date: addOneDay(draft.endDate >= draft.startDate ? draft.endDate : draft.startDate) },
      }
    : {
        start: {
          dateTime: ensureTimeSeconds(`${draft.startDate}T${draft.startTime || "09:00"}`),
          timeZone: tz,
        },
        end: {
          dateTime: ensureTimeSeconds(
            `${draft.endDate >= draft.startDate ? draft.endDate : draft.startDate}T${
              draft.endTime || "10:00"
            }`
          ),
          timeZone: tz,
        },
      };

  if (draft.rsvpOnly) {
    return {
      attendees: (draft.rsvpAttendees ?? []).map((a) => ({
        email: a.email,
        ...(a.displayName ? { displayName: a.displayName } : null),
        ...(a.responseStatus ? { responseStatus: a.responseStatus } : null),
      })),
    };
  }

  // A drag in the Week view. It can make a timed event an all-day one, so
  // the nulls take the other form away: the update is a PATCH, which keeps
  // what it is not told of, and Google refuses a start with both a day and
  // a time.
  if (draft.timeOnly) {
    const gone = draft.isAllDay ? { dateTime: null, timeZone: null } : { date: null };
    return {
      start: { ...when.start, ...gone },
      end: { ...when.end, ...gone },
    };
  }

  const body: Record<string, unknown> = {
    summary: title,
    location,
    description,
    ...when,
    ...busyBody(draft),
    ...alertsBody(draft.alerts),
  };

  // Always include attendees when the caller passes an array (even empty on
  // edit so removing the last guest clears attendees on Google).
  body.attendees = attendees.map((email) => ({ email }));
  if (draft.recurrence !== undefined) body.recurrence = draft.recurrence;
  return body;
}

/** A guest as Google holds them: the answer, the comment, "optional" and more. */
export type GoogleGuest = { email?: string } & Record<string, unknown>;

/**
 * The body of a change to an event, with its guests as Google has them.
 *
 * A list of guests in a change takes the place of the whole list. Bare
 * addresses in it are new guests, who have not answered, so each edit of an
 * event reset what everybody had answered. Google keeps a list that the
 * change does not name. So the guests are sent only when the reader added
 * or removed one, and then each of the others as Google holds them, also
 * one that joined after the reader opened the event.
 */
export async function withGuestAnswers(
  body: Record<string, unknown>,
  draft: CalendarEventDraft,
  readGuests: () => Promise<GoogleGuest[]>
): Promise<Record<string, unknown>> {
  if (draft.rsvpOnly || !("attendees" in body)) return body;
  const key = (email: string | undefined) => (email ?? "").trim().toLowerCase();
  const after = uniqueEmails(draft.attendees);
  const wanted = new Set(after.map(key));
  const before = draft.attendeesBefore && new Set(draft.attendeesBefore.map(key).filter(Boolean));
  const { attendees: _bare, ...rest } = body;
  if (before && before.size === wanted.size && [...before].every((email) => wanted.has(email))) return rest;
  const held = await readGuests();
  const heldKeys = new Set(held.map((guest) => key(guest.email)));
  const stay = held.filter((guest) => wanted.has(key(guest.email)) || (before && !before.has(key(guest.email))));
  const added = after.filter((email) => !heldKeys.has(key(email)) && !before?.has(key(email)));
  if (stay.length === held.length && !added.length) return rest;
  return { ...rest, attendees: [...stay, ...added.map((email) => ({ email }))] };
}

const SIMPLE_EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/;

export function isValidEmail(value: string): boolean {
  return SIMPLE_EMAIL_RE.test(value.trim());
}

/** Deduplicate emails case-insensitively while keeping order. */
export function uniqueEmails(emails: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of emails) {
    const email = raw.trim();
    const key = email.toLowerCase();
    if (!email || seen.has(key)) continue;
    seen.add(key);
    out.push(email);
  }
  return out;
}

/** Split free-typed attendee text (commas, semicolons, spaces, newlines) into valid and invalid entries. */
export function parseAttendeeInput(raw: string): { valid: string[]; invalid: string[] } {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((part) => part.trim().replace(/^<|>$/g, ""))
    .filter(Boolean);
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const token of tokens) {
    if (isValidEmail(token)) valid.push(token);
    else invalid.push(token);
  }
  return { valid: uniqueEmails(valid), invalid };
}

const VIDEO_HOSTS: { match: RegExp; label: string }[] = [
  { match: /(?:^|\.)zoom\.us$/i, label: "Zoom" },
  { match: /^meet\.google\.com$/i, label: "Google Meet" },
  { match: /(?:^|\.)teams\.microsoft\.com$/i, label: "Teams" },
  { match: /(?:^|\.)teams\.live\.com$/i, label: "Teams" },
  { match: /(?:^|\.)whereby\.com$/i, label: "Whereby" },
  { match: /(?:^|\.)meet\.jit\.si$/i, label: "Jitsi" },
  { match: /(?:^|\.)webex\.com$/i, label: "Webex" },
  { match: /(?:^|\.)around\.co$/i, label: "Around" },
];

const URL_RE = /https?:\/\/[^\s<>()]+/gi;

/**
 * Find the first video call URL in an event's location or description.
 * Checks location first because saved meeting links are placed there.
 */
export function detectVideoLink(
  location: string | null | undefined,
  description?: string | null | undefined
): { url: string; label: string } | null {
  for (const field of [location ?? "", description ?? ""]) {
    const matches = field.match(URL_RE);
    if (!matches) continue;
    for (const raw of matches) {
      const cleaned = raw.replace(/[.,;!?)]+$/, "");
      try {
        const parsed = new URL(cleaned);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
        const host = parsed.hostname.toLowerCase();
        const found = VIDEO_HOSTS.find((entry) => entry.match.test(host));
        if (found) return { url: cleaned, label: found.label };
      } catch {
        // Ignore malformed URLs in free text.
      }
    }
  }
  return null;
}

/** Label to suggest for a pasted video link when creating a preset. */
export function suggestPresetLabel(url: string): string {
  const detected = detectVideoLink(url);
  if (detected) return detected.label;
  return "Video link";
}

/** Read saved location presets from localStorage. */
export function loadLocationPresets(): CalendarLocationPreset[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LOCATION_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is CalendarLocationPreset =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof item.id === "string" &&
          typeof item.label === "string" &&
          typeof item.url === "string" &&
          item.url.trim().length > 0
      )
      .map((item) => ({
        id: item.id,
        label: item.label.trim() || suggestPresetLabel(item.url),
        url: item.url.trim(),
        ...(item.isDefault ? { isDefault: true } : null),
      }));
  } catch {
    return [];
  }
}

/** Save location presets to localStorage. */
export function saveLocationPresets(presets: CalendarLocationPreset[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCATION_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    // Ignore storage errors in private mode.
  }
}

/** Read the last-used writable calendar from localStorage. */
export function loadDefaultWriteCalendar(): DefaultWriteCalendar | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(DEFAULT_CALENDAR_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DefaultWriteCalendar>;
    if (typeof parsed.accountEmail === "string" && typeof parsed.calendarId === "string") {
      return { accountEmail: parsed.accountEmail, calendarId: parsed.calendarId };
    }
    return null;
  } catch {
    return null;
  }
}

/** Remember the last-used writable calendar for new events. */
export function saveDefaultWriteCalendar(target: DefaultWriteCalendar): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DEFAULT_CALENDAR_KEY, JSON.stringify(target));
  } catch {
    // Ignore storage errors.
  }
}
