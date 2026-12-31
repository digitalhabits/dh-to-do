/**
 * Direct Google Calendar read/write host for the standalone To-Do desktop app.
 *
 * Uses the native Google OAuth transport installed by standalone-google.ts
 * (refresh tokens stay in the OS Keychain; this module only sends requests
 * to Google Calendar API v3 through googleFetch).
 */

import {
  buildSeriesEventBody,
  toCalendarSeries,
  type CalendarSeries,
  type GoogleSeriesItem,
  type ReadCalendarSeriesInput,
  type SeriesChange,
} from "@/lib/todo/calendar-recurrence";
import {
  buildGoogleEventBody,
  type GoogleGuest,
  withGuestAnswers,
  googleMoveEventUrl,
  movesToOtherCalendar,
  parseGoogleCalendarErrorMessage,
  type CreateCalendarEventInput,
  type DeleteCalendarEventInput,
  type SetCalendarEventMarkInput,
  type UpdateCalendarEventInput,
} from "@/lib/todo/calendar-events";
import { hasMonthsMark, isMarkedForMonths, monthsMarkBody } from "@/lib/todo/calendar-months-mark";
import type {
  CalendarBoardEvent,
  CalendarFeed,
  CalendarSource,
  PickableAccount,
} from "@/lib/todo/calendar-types";
import {
  accountCanReadCalendar,
  accountCanWriteCalendar,
  googleFetch,
  googleTransport,
} from "@/lib/todo/google-client";
import { changeFollowing, deleteFollowing, type GoogleEvents } from "@/lib/todo/calendar-following";
import { oneOfEach, searchWindows, type SearchWindow } from "@/lib/todo/calendar-search-window";
import { alertsOf, withDefaultAlerts, type GoogleReminders } from "@/lib/todo/calendar-alerts";
import { busyAndPrivate } from "@/lib/todo/calendar-busy";
import type { TodoPlanStorage } from "@/lib/todo/plan-storage";
import { listenGoogleSignIn, readGoogleStatus, startGoogleSignIn } from "@/lib/todo/standalone-google";

const CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const BOARD_EVENTS_PER_PAGE = 250;
const BOARD_EVENTS_MAX = 2500;
const MONTHS_BACK = 2;
const MONTHS_AHEAD = 12;

type GoogleApiEvent = {
  id?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  recurringEventId?: string;
  organizer?: {
    email?: string;
    displayName?: string;
    self?: boolean;
  };
  guestsCanModify?: boolean;
  /** "transparent": free. Left out, or "opaque": busy. */
  transparency?: string;
  visibility?: string;
  reminders?: GoogleReminders;
  attendees?: {
    email?: string;
    displayName?: string;
    responseStatus?: string;
    organizer?: boolean;
    self?: boolean;
  }[];
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  /** Only `private`: the properties of the reader's own copy. */
  extendedProperties?: { private?: Record<string, string | undefined> };
};

function toBoardEvent(item: GoogleApiEvent): CalendarBoardEvent | null {
  if (!item.id || item.status === "cancelled") return null;
  const start = item.start?.dateTime ?? item.start?.date;
  const end = item.end?.dateTime ?? item.end?.date;
  if (!start || !end) return null;
  const attendees = (item.attendees ?? [])
    .filter((a): a is typeof a & { email: string } => typeof a.email === "string" && a.email.length > 0)
    .map((a) => ({
      email: a.email,
      ...(a.displayName ? { displayName: a.displayName } : null),
      ...(a.responseStatus ? { responseStatus: a.responseStatus } : null),
      ...(a.organizer ? { organizer: true } : null),
      ...(a.self ? { self: true } : null),
    }));
  const organizer =
    item.organizer && (item.organizer.email || item.organizer.displayName || item.organizer.self)
      ? {
          ...(item.organizer.email ? { email: item.organizer.email } : null),
          ...(item.organizer.displayName ? { displayName: item.organizer.displayName } : null),
          ...(item.organizer.self ? { self: true } : null),
        }
      : null;
  const isAllDay = Boolean(item.start?.date && !item.start?.dateTime);
  const alerts = alertsOf(item.reminders, isAllDay);
  return {
    uid: item.id,
    summary: item.summary ?? "",
    description: item.description ?? "",
    location: item.location ?? "",
    start,
    end,
    isAllDay,
    ...(attendees.length > 0 ? { attendees } : null),
    ...(item.htmlLink ? { htmlLink: item.htmlLink } : null),
    ...(item.recurringEventId ? { recurringEventId: item.recurringEventId } : null),
    ...(organizer ? { organizer } : null),
    ...(item.guestsCanModify ? { guestsCanModify: true } : null),
    ...(hasMonthsMark(item) ? { marked: true } : null),
    ...busyAndPrivate(item),
    ...(alerts ? { alerts } : null),
  };
}

function boardWindow(now = new Date()): { timeMin: string; timeMax: string } {
  const timeMin = new Date(now.getFullYear(), now.getMonth() - MONTHS_BACK, 1);
  const timeMax = new Date(now.getFullYear(), now.getMonth() + MONTHS_AHEAD + 1, 1);
  return { timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString() };
}

async function readGoogleError(res: Response, fallback: string): Promise<Error> {
  const text = await res.text().catch(() => "");
  return new Error(parseGoogleCalendarErrorMessage(res.status, text, fallback));
}

export async function listStandaloneGoogleCalendars(): Promise<PickableAccount[]> {
  const status = await readGoogleStatus();
  if (!status.configured) return [];
  return Promise.all(
    status.accounts.map(async (account): Promise<PickableAccount> => {
      if (!accountCanReadCalendar(account)) {
        return {
          email: account.email,
          calendars: [],
          error: "Connect Google Calendar to pick calendars from this account",
        };
      }
      const canWriteAccount = accountCanWriteCalendar(account);
      try {
        const res = await googleFetch(
          account.email,
          `${CALENDAR_API}/users/me/calendarList?minAccessRole=reader&maxResults=250`,
          { method: "GET" }
        );
        if (!res.ok) throw await readGoogleError(res, "Could not list calendars");
        const json = (await res.json()) as {
          items?: {
            id: string;
            summary?: string;
            summaryOverride?: string;
            primary?: boolean;
            accessRole?: string;
            backgroundColor?: string;
          }[];
        };
        return {
          email: account.email,
          calendars: (json.items ?? []).map((item) => ({
            id: item.id,
            name: (item.summaryOverride || item.summary || item.id).trim(),
            primary: Boolean(item.primary),
            writable:
              canWriteAccount &&
              (item.accessRole === "owner" || item.accessRole === "writer"),
            ...(item.backgroundColor ? { color: item.backgroundColor } : null),
          })),
          error: null,
        };
      } catch (err) {
        return {
          email: account.email,
          calendars: [],
          error: err instanceof Error ? err.message : "Could not read calendars",
        };
      }
    })
  );
}

async function fetchCalendarWindow(
  accountEmail: string,
  calendarId: string,
  { timeMin, timeMax }: SearchWindow = boardWindow(),
  /** Only the events with these words. */
  query?: string
): Promise<CalendarBoardEvent[]> {
  const events: CalendarBoardEvent[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      singleEvents: "true",
      orderBy: "startTime",
      showDeleted: "false",
      maxResults: String(BOARD_EVENTS_PER_PAGE),
      timeMin,
      timeMax,
      fields:
        "nextPageToken,items(id,status,summary,description,location,start,end,organizer(email,displayName,self),guestsCanModify,attendees(email,displayName,responseStatus,organizer,self),htmlLink,recurringEventId,extendedProperties(private),transparency,visibility,reminders),defaultReminders",
    });
    if (query) params.set("q", query);
    if (pageToken) params.set("pageToken", pageToken);
    const res = await googleFetch(
      accountEmail,
      `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events?${params}`,
      { method: "GET" }
    );
    if (!res.ok) throw await readGoogleError(res, "Could not read calendar");
    const page = (await res.json()) as {
      items?: GoogleApiEvent[];
      nextPageToken?: string;
      defaultReminders?: GoogleReminders["overrides"];
    };
    for (const item of withDefaultAlerts(page.items ?? [], page.defaultReminders)) {
      const converted = toBoardEvent(item);
      if (converted) {
        events.push(converted);
        if (events.length >= BOARD_EVENTS_MAX) return events;
      }
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  return events;
}

export async function readStandaloneGoogleFeeds(
  sources: CalendarSource[]
): Promise<CalendarFeed[]> {
  const google = sources.filter((source) => source.kind === "google");
  if (google.length === 0) return [];
  const accounts = await googleTransport().accounts();
  return Promise.all(
    google.map(async (source): Promise<CalendarFeed> => {
      const email = source.accountEmail ?? "";
      const calendarId = source.calendarId ?? "";
      if (!email || !calendarId) {
        return { id: source.id, events: [], error: "Calendar details are missing" };
      }
      const account = accounts.find((a) => a.email.toLowerCase() === email.toLowerCase());
      if (account && !accountCanReadCalendar(account)) {
        return {
          id: source.id,
          events: [],
          error: "Connect Google Calendar to read this account",
        };
      }
      try {
        const all = await fetchCalendarWindow(email, calendarId);
        const events = source.showAll
          ? all
          : all.filter(isMarkedForMonths);
        return { id: source.id, events, error: null };
      } catch (err) {
        return {
          id: source.id,
          events: [],
          error: err instanceof Error ? err.message : "Could not read this calendar",
        };
      }
    })
  );
}

/** The events of all years that have the words. */
export async function searchStandaloneGoogle(sources: CalendarSource[], query: string): Promise<CalendarFeed[]> {
  return Promise.all(
    sources
      .filter(({ kind, accountEmail, calendarId }) => kind === "google" && accountEmail && calendarId)
      .map(async ({ id, accountEmail, calendarId }): Promise<CalendarFeed> => {
        try {
          const answers = await Promise.all(
            searchWindows().map((window) => fetchCalendarWindow(accountEmail!, calendarId!, window, query))
          );
          return { id, events: oneOfEach(answers), error: null };
        } catch (err) {
          return { id, events: [], error: err instanceof Error ? err.message : "Could not search this calendar" };
        }
      })
  );
}

export async function createStandaloneGoogleEvent(
  input: CreateCalendarEventInput
): Promise<CalendarBoardEvent> {
  const sendUpdates = input.sendUpdates === "all" ? "all" : "none";
  const res = await googleFetch(
    input.accountEmail,
    `${CALENDAR_API}/calendars/${encodeURIComponent(
      input.calendarId
    )}/events?sendUpdates=${sendUpdates}`,
    {
      method: "POST",
      body: JSON.stringify(buildGoogleEventBody(input)),
    }
  );
  if (!res.ok) throw await readGoogleError(res, "Could not create event");
  const created = toBoardEvent((await res.json()) as GoogleApiEvent);
  if (!created) throw new Error("Google returned an incomplete event");
  return created;
}

/** The rule and the first event of a series. */
export async function readStandaloneGoogleSeries(input: ReadCalendarSeriesInput): Promise<CalendarSeries> {
  const res = await googleFetch(
    input.accountEmail,
    `${CALENDAR_API}/calendars/${encodeURIComponent(input.calendarId)}/events/${encodeURIComponent(
      input.eventId
    )}?fields=${encodeURIComponent("id,recurrence,start,end")}`,
    { method: "GET" }
  );
  if (!res.ok) throw await readGoogleError(res, "Could not read the repeating event");
  const series = toCalendarSeries((await res.json()) as GoogleSeriesItem);
  if (!series) throw new Error("Google returned an incomplete event");
  return series;
}

/** The guests of an event, as Google holds them. */
async function readGuests(input: UpdateCalendarEventInput, eventId: string): Promise<GoogleGuest[]> {
  const res = await googleFetch(
    input.accountEmail,
    `${CALENDAR_API}/calendars/${encodeURIComponent(input.calendarId)}/events/${encodeURIComponent(
      eventId
    )}?fields=attendees`,
    { method: "GET" }
  );
  if (!res.ok) throw await readGoogleError(res, "Could not read the guests");
  return ((await res.json()) as { attendees?: GoogleGuest[] }).attendees ?? [];
}

/** Questions to Google about one calendar's events, for calendar-following.ts. */
function googleEvents(accountEmail: string, calendarId: string, failed: string): GoogleEvents {
  return async (method, path, body) => {
    const res = await googleFetch(
      accountEmail,
      `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events${path}`,
      { method, ...(body ? { body: JSON.stringify(body) } : null) }
    );
    if (!res.ok) throw await readGoogleError(res, failed);
    return res.status === 204 ? {} : res.json();
  };
}

/** A change to all the events of a series: one change of the series itself. */
async function updateStandaloneGoogleSeries(
  input: UpdateCalendarEventInput,
  change: SeriesChange
): Promise<CalendarBoardEvent> {
  if (change.following) {
    const google = googleEvents(input.accountEmail, input.calendarId, "Could not update the repeating event");
    const made = await changeFollowing(google, input, { seriesId: change.id, eventId: input.eventId, timeChanged: change.timeChanged });
    if (made) {
      const event = toBoardEvent(made as GoogleApiEvent);
      if (!event) throw new Error("Google returned an incomplete event");
      return event;
    }
    // The first event: a change of all of them.
  }
  const sendUpdates = input.sendUpdates === "all" ? "all" : "none";
  const series = await readStandaloneGoogleSeries({ ...input, eventId: change.id });
  const body = await withGuestAnswers(buildSeriesEventBody(input, change, series), input, () =>
    readGuests(input, change.id)
  );
  const res = await googleFetch(
    input.accountEmail,
    `${CALENDAR_API}/calendars/${encodeURIComponent(input.calendarId)}/events/${encodeURIComponent(
      change.id
    )}?sendUpdates=${sendUpdates}`,
    { method: "PATCH", body: JSON.stringify(body) }
  );
  if (!res.ok) throw await readGoogleError(res, "Could not update the repeating event");
  const updated = toBoardEvent((await res.json()) as GoogleApiEvent);
  if (!updated) throw new Error("Google returned an incomplete event");
  return updated;
}

export async function updateStandaloneGoogleEvent(
  input: UpdateCalendarEventInput
): Promise<CalendarBoardEvent> {
  const sendUpdates = input.sendUpdates === "all" ? "all" : "none";
  if (input.series) return updateStandaloneGoogleSeries(input, input.series);
  // To another calendar first, then the change there.
  if (movesToOtherCalendar(input)) {
    const moved = await googleFetch(input.accountEmail, googleMoveEventUrl(input), {
      method: "POST",
      body: "{}",
    });
    if (!moved.ok) throw await readGoogleError(moved, "Could not move event to the other calendar");
  }
  const body = await withGuestAnswers(buildGoogleEventBody(input), input, () =>
    readGuests(input, input.eventId)
  );
  const res = await googleFetch(
    input.accountEmail,
    `${CALENDAR_API}/calendars/${encodeURIComponent(input.calendarId)}/events/${encodeURIComponent(
      input.eventId
    )}?sendUpdates=${sendUpdates}`,
    {
      method: "PATCH",
      body: JSON.stringify(body),
    }
  );
  if (!res.ok) throw await readGoogleError(res, "Could not update event");
  const updated = toBoardEvent((await res.json()) as GoogleApiEvent);
  if (!updated) throw new Error("Google returned an incomplete event");
  return updated;
}

export async function deleteStandaloneGoogleEvent(
  input: DeleteCalendarEventInput
): Promise<void> {
  const sendUpdates = input.sendUpdates === "all" ? "all" : "none";
  if (input.seriesId && input.following) {
    const google = googleEvents(input.accountEmail, input.calendarId, "Could not delete the events");
    if (await deleteFollowing(google, { ...input, seriesId: input.seriesId })) return;
  }
  const res = await googleFetch(
    input.accountEmail,
    `${CALENDAR_API}/calendars/${encodeURIComponent(input.calendarId)}/events/${encodeURIComponent(
      input.seriesId || input.eventId
    )}?sendUpdates=${sendUpdates}`,
    { method: "DELETE" }
  );
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    throw await readGoogleError(res, "Could not delete event");
  }
}

/** Set or clear the reader's Months mark on their own copy, telling nobody. */
export async function setStandaloneGoogleMark(input: SetCalendarEventMarkInput): Promise<void> {
  const res = await googleFetch(
    input.accountEmail,
    `${CALENDAR_API}/calendars/${encodeURIComponent(input.calendarId)}/events/${encodeURIComponent(
      input.eventId
    )}?sendUpdates=none`,
    { method: "PATCH", body: JSON.stringify(monthsMarkBody(input.marked)) }
  );
  if (!res.ok) throw await readGoogleError(res, "Could not change Show in Months view");
}

export async function connectStandaloneGoogleCalendar(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      unsub();
      if (err) reject(err);
      else resolve();
    };
    const unsub = listenGoogleSignIn({
      onSuccess: () => finish(),
      onError: (message) => finish(new Error(message || "Google sign-in failed")),
    });
    startGoogleSignIn({ includeCalendar: true }).catch((err) => {
      finish(err instanceof Error ? err : new Error(String(err)));
    });
  });
}

export const standaloneCalendarHost: TodoPlanStorage = {
  prepare: async () => {
    await readGoogleStatus();
  },
  start: () => () => {},
  initOptions: () => ({
    onListCalendarChoices: listStandaloneGoogleCalendars,
    onReadCalendarEvents: readStandaloneGoogleFeeds,
    onSearchCalendarEvents: searchStandaloneGoogle,
    onCreateCalendarEvent: createStandaloneGoogleEvent,
    onUpdateCalendarEvent: updateStandaloneGoogleEvent,
    onDeleteCalendarEvent: deleteStandaloneGoogleEvent,
    onSetCalendarEventMark: setStandaloneGoogleMark,
    onReadCalendarSeries: readStandaloneGoogleSeries,
    onConnectGoogleCalendar: connectStandaloneGoogleCalendar,
  }),
};
