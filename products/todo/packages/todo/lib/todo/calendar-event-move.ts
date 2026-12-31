/**
 * A calendar event dragged to another time in the Week view (plan.js,
 * `movableEvent`): what is sent to Google, and what the board draws at once.
 *
 * Only the start and the end change (`timeOnly`). The name, place, notes and
 * guests stay as Google has them, so a guest's answer is not lost.
 */

import { toast } from "sonner";

import {
  addOneDay,
  calendarViewZone,
  canModifyEventDetails,
  zonedLocalToIso,
  minutesToTimeInput,
  type CalendarEventAttendee,
  type CalendarEventDraft,
  type CalendarEventSendUpdates,
  type CalendarOpenedEvent,
  type UpdateCalendarEventInput,
} from "@/lib/todo/calendar-events";
import type { CalendarBoardEvent, PickableAccount } from "@/lib/todo/calendar-types";

/** Where the event was dropped. Minutes from midnight, local time. */
export type CalendarEventMoveTarget = {
  dateKey: string;
  startMinutes: number;
  endMinutes: number;
  /** Dropped on the All-day band: the whole of that day, the minutes unused. */
  isAllDay?: boolean;
  /**
   * The last day of an all-day event of more than one day (an end of its
   * bar was dragged). Without it, the event is the one day of `dateKey`.
   */
  endDateKey?: string;
};

const DAY_MINUTES = 24 * 60;

/**
 * Whether this event sits on a Google calendar the reader can write to.
 * While the accounts are not known yet, Google decides.
 */
export function isWritableGoogleCalendar(
  event: CalendarOpenedEvent,
  accounts: PickableAccount[]
): boolean {
  if (
    event.calendarKind !== "google" ||
    !event.accountEmail ||
    !event.providerCalendarId ||
    !event.eventId ||
    event.eventId.startsWith("temp-")
  ) {
    return false;
  }
  if (accounts.length === 0) return true;
  const email = event.accountEmail.toLowerCase();
  return accounts.some(
    (a) =>
      a.email.toLowerCase() === email &&
      a.calendars.some((c) => c.id === event.providerCalendarId && c.writable)
  );
}

/**
 * Whether the reader can change this event: a Google event on a writable
 * calendar that the reader organized or that allows guests to modify it.
 */
export function isWritableGoogleEvent(
  event: CalendarOpenedEvent,
  accounts: PickableAccount[]
): boolean {
  return isWritableGoogleCalendar(event, accounts) && canModifyEventDetails(event);
}

/** The people Google will tell about a change: the guests other than the reader. */
export function otherGuests(event: CalendarOpenedEvent): CalendarEventAttendee[] {
  return event.attendees.filter((a) => !a.self);
}

/**
 * The place an event has now, as a place to move it to: Undo puts a moved
 * event back there. Null for a timed event over more than one midnight,
 * which a move cannot describe.
 */
export function placeOfEvent(event: CalendarOpenedEvent): CalendarEventMoveTarget | null {
  const { startDate, endDate, startMinutes, endMinutes } = event;
  if (event.isAllDay) {
    return { dateKey: startDate, startMinutes: 0, endMinutes: 0, isAllDay: true, endDateKey: endDate };
  }
  if (startMinutes == null || endMinutes == null) return null;
  const nextDay = endDate !== startDate;
  if (nextDay && endDate !== addOneDay(startDate)) return null;
  return {
    dateKey: startDate,
    startMinutes,
    endMinutes: nextDay && endMinutes < DAY_MINUTES ? endMinutes + DAY_MINUTES : endMinutes,
  };
}

export function movedDraft(
  event: CalendarOpenedEvent,
  to: CalendarEventMoveTarget,
  sendUpdates: CalendarEventSendUpdates
): CalendarEventDraft {
  const endsNextDay = !to.isAllDay && to.endMinutes >= DAY_MINUTES;
  return {
    title: event.title,
    isAllDay: to.isAllDay === true,
    startDate: to.dateKey,
    endDate: endsNextDay
      ? addOneDay(to.dateKey)
      : to.isAllDay && to.endDateKey && to.endDateKey > to.dateKey
        ? to.endDateKey
        : to.dateKey,
    startTime: minutesToTimeInput(to.startMinutes),
    endTime: minutesToTimeInput(to.endMinutes % DAY_MINUTES),
    timeZone: calendarViewZone(),
    location: event.location,
    description: event.rawDescription,
    attendees: event.attendees.map((a) => a.email),
    sendUpdates,
    timeOnly: true,
  };
}

/** The event as the board draws it until Google answers. Guests keep their answers. */
export function movedBoardEvent(
  event: CalendarOpenedEvent,
  draft: CalendarEventDraft
): CalendarBoardEvent {
  return {
    uid: event.eventId,
    summary: event.title,
    description: event.rawDescription,
    location: event.location,
    // A whole day ends the morning after, as iCalendar has it.
    start: draft.isAllDay
      ? draft.startDate
      : zonedLocalToIso(draft.startDate, draft.startTime, draft.timeZone),
    end: draft.isAllDay
      ? addOneDay(draft.endDate)
      : zonedLocalToIso(draft.endDate, draft.endTime, draft.timeZone),
    isAllDay: draft.isAllDay,
    ...(event.attendees.length > 0 ? { attendees: event.attendees } : null),
    ...(event.htmlLink ? { htmlLink: event.htmlLink } : null),
    ...(event.recurringEventId ? { recurringEventId: event.recurringEventId } : null),
    ...(event.organizer ? { organizer: event.organizer } : null),
    ...(event.guestsCanModify ? { guestsCanModify: true } : null),
    ...(event.isFree ? { isFree: true } : null),
    ...(event.isPrivate ? { isPrivate: true } : null),
    ...(event.alerts ? { alerts: event.alerts } : null),
  };
}

type BoardUpsert = (payload: {
  accountEmail: string;
  providerCalendarId: string;
  event: CalendarBoardEvent;
}) => void;

/**
 * Move the event: on the board at once, then on Google. When Google says
 * no, the board reads the calendars again, so the event goes back. Answers
 * whether it was moved.
 */
export async function runCalendarEventMove(options: {
  event: CalendarOpenedEvent;
  to: CalendarEventMoveTarget;
  sendUpdates: CalendarEventSendUpdates;
  update: (input: UpdateCalendarEventInput) => Promise<CalendarBoardEvent>;
  upsert: BoardUpsert;
  resync: () => void;
  /** A repeating event: which events of its series move. Left out: this one. */
  scope?: "one" | "following" | "all";
}): Promise<boolean> {
  const { event, to, sendUpdates, update, upsert, resync } = options;
  const accountEmail = event.accountEmail;
  const calendarId = event.providerCalendarId;
  if (!accountEmail || !calendarId) return false;
  const draft = movedDraft(event, to, sendUpdates);
  upsert({ accountEmail, providerCalendarId: calendarId, event: movedBoardEvent(event, draft) });
  try {
    if (options.scope && options.scope !== "one" && event.recurringEventId) {
      const following = options.scope === "following";
      const series = { id: event.recurringEventId, openedStartDate: event.startDate, timeChanged: true, following };
      await update({ accountEmail, calendarId, eventId: event.eventId, ...draft, series });
      // The other events of the series moved too: the board reads them.
      resync();
      return true;
    }
    const updated = await update({ accountEmail, calendarId, eventId: event.eventId, ...draft });
    upsert({ accountEmail, providerCalendarId: calendarId, event: updated });
    return true;
  } catch (err) {
    resync();
    toast.error(err instanceof Error ? err.message : "Could not move the event.");
    return false;
  }
}
