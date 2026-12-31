import { toast } from "sonner";
import {
  addOneDay,
  isEventOrganizer,
  zonedLocalToIso,
  type CalendarEventAttendee,
  type CalendarEventDraft,
  type CalendarEventOrganizer,
  type CalendarOpenedEvent,
  type CreateCalendarEventInput,
  type DeleteCalendarEventInput,
} from "@/lib/todo/calendar-events";
import type { CalendarBoardEvent } from "@/lib/todo/calendar-types";

/**
 * New events that Google has not confirmed yet, by their temporary id. Each
 * promise gives the event's real id, or null when it was not made or comes
 * back as more than one event (a repeating event). A click, a drag or a
 * delete on the event waits for it: until then the board knows no event
 * to change.
 */
const pendingCreates = new Map<string, Promise<string | null>>();

export function notePendingCreate(tempId: string, realId: Promise<string | null>): void {
  pendingCreates.set(tempId, realId);
  void realId.finally(() => pendingCreates.delete(tempId));
}

/** The real id of a new event that is being saved, or null when it is not one. */
export function pendingCreate(eventId: string | null | undefined): Promise<string | null> | null {
  return eventId ? (pendingCreates.get(eventId) ?? null) : null;
}

type Tx = (en: string, da: string) => string;
type Target = { accountEmail: string; calendarId: string };
type UpsertPayload = {
  accountEmail: string;
  providerCalendarId: string;
  event: CalendarBoardEvent;
  replaceEventId?: string;
};

export function toLocalOptimisticBoardEvent(
  uid: string,
  draft: CalendarEventDraft,
  htmlLink?: string | null,
  recurringEventId?: string | null,
  meta?: {
    organizer?: CalendarEventOrganizer | null;
    guestsCanModify?: boolean;
    attendeeRecords?: CalendarEventAttendee[];
  }
): CalendarBoardEvent {
  const safeEndDate = draft.endDate >= draft.startDate ? draft.endDate : draft.startDate;
  const start = draft.isAllDay
    ? draft.startDate
    : zonedLocalToIso(draft.startDate, draft.startTime || "09:00", draft.timeZone);
  const end = draft.isAllDay
    ? addOneDay(safeEndDate)
    : zonedLocalToIso(safeEndDate, draft.endTime || "10:00", draft.timeZone);
  const attendees =
    meta?.attendeeRecords && meta.attendeeRecords.length > 0
      ? meta.attendeeRecords
      : draft.attendees.length > 0
        ? draft.attendees.map((email) => ({ email }))
        : null;
  return {
    uid,
    summary: draft.title.trim(),
    description: draft.description,
    location: draft.location.trim(),
    start,
    end,
    isAllDay: draft.isAllDay,
    ...(attendees ? { attendees } : null),
    ...(htmlLink ? { htmlLink } : null),
    ...(recurringEventId ? { recurringEventId } : null),
    ...(meta?.organizer ? { organizer: meta.organizer } : null),
    ...(meta?.guestsCanModify ? { guestsCanModify: true } : null),
    ...(draft.isFree ? { isFree: true } : null),
    ...(draft.isPrivate ? { isPrivate: true } : null),
    ...(draft.alerts ? { alerts: draft.alerts } : null),
  };
}

/**
 * Google moves an event only between calendars of one account. An event
 * with no guests that does not repeat can go to another account as a new
 * event there, with the old one deleted: nobody gets a cancellation.
 */
export function canMoveAcrossAccounts(opened: CalendarOpenedEvent, canCreateAndDelete: boolean): boolean {
  return (
    canCreateAndDelete &&
    isEventOrganizer(opened) &&
    !opened.recurringEventId &&
    opened.attendees.length === 0
  );
}

/**
 * Make the event in the other account, then delete it here. The board
 * shows it in its new place at once. If the new event cannot be made, the
 * old one stays; if the old one cannot be deleted, the reader is told that
 * there are now two.
 */
export function moveToOtherAccount({
  eventId,
  from,
  to,
  draft,
  onCreate,
  onDelete,
  onOptimisticUpsert,
  onOptimisticRemove,
  onBackgroundSync,
  tx,
}: {
  eventId: string;
  from: Target;
  to: Target;
  draft: CalendarEventDraft;
  onCreate: (input: CreateCalendarEventInput) => Promise<CalendarBoardEvent>;
  onDelete: (input: DeleteCalendarEventInput) => Promise<void>;
  onOptimisticUpsert: (payload: UpsertPayload) => boolean;
  onOptimisticRemove: (eventId: string) => void;
  onBackgroundSync: () => void;
  tx: Tx;
}): void {
  const quiet: CalendarEventDraft = { ...draft, attendees: [], sendUpdates: "none" };
  const tempId = `temp-${Date.now()}`;
  onOptimisticRemove(eventId);
  const shown = onOptimisticUpsert({
    accountEmail: to.accountEmail,
    providerCalendarId: to.calendarId,
    event: toLocalOptimisticBoardEvent(tempId, quiet),
  });

  void onCreate({ ...to, ...quiet })
    .then(async (created) => {
      const swapped = onOptimisticUpsert({
        accountEmail: to.accountEmail,
        providerCalendarId: to.calendarId,
        event: created,
        replaceEventId: tempId,
      });
      if (!swapped && !shown) onBackgroundSync();
      try {
        await onDelete({ ...from, eventId, sendUpdates: "none" });
      } catch {
        onBackgroundSync();
        toast.error(
          tx(
            `The event is now in ${to.accountEmail}, but the old one in ${from.accountEmail} could not be deleted. Delete it there.`,
            `Begivenheden er nu i ${to.accountEmail}, men den gamle i ${from.accountEmail} kunne ikke slettes. Slet den der.`
          )
        );
      }
    })
    .catch((err) => {
      onOptimisticRemove(tempId);
      onBackgroundSync();
      toast.error(
        err instanceof Error
          ? err.message
          : tx("Could not move the event to the other account.", "Kunne ikke flytte begivenheden til den anden konto.")
      );
    });
}

export function isOtherAccount(from: Target, to: Target): boolean {
  return from.accountEmail.toLowerCase() !== to.accountEmail.toLowerCase();
}

export function guestsStayError(tx: Tx): string {
  return tx(
    "An event with guests can only move to a calendar of its own account.",
    "En begivenhed med gæster kan kun flyttes til en kalender på samme konto."
  );
}
