/**
 * A copy of a calendar event: "Duplicate", or copied and pasted on another
 * day or time. The copy has the name, the length, the place and the notes.
 * It has no guests: they would each get an invitation. A copy of one event
 * of a series is an event of its own.
 */

import { toast } from "sonner";

import { notePendingCreate, toLocalOptimisticBoardEvent } from "@/components/todo/calendar-event-moves";
import { eventAgain } from "@/lib/todo/calendar-convert";
import { isWritableGoogleCalendar, otherGuests } from "@/lib/todo/calendar-event-move";
import { daysBetween, endAfter, lengthOf, plusDays } from "@/lib/todo/calendar-event-times";
import {
  minutesToTimeInput,
  type CalendarEventDraft,
  type CalendarOpenedEvent,
  type DefaultWriteCalendar,
} from "@/lib/todo/calendar-events";
import type { PickableAccount } from "@/lib/todo/calendar-types";
import type { TodoPlanHostOptions } from "@/lib/todo/plan-storage";

/** Where a copy goes. With no time, it keeps the time of the event. */
export type EventCopyTarget = {
  dateKey: string;
  startMinutes: number | null;
  /** Pasted on the board of months: the copy shows there. */
  inMonths?: boolean;
};

/** The copy as the form would send it. `to` null: at the event's own time. */
export function copyDraft(event: CalendarOpenedEvent, to: EventCopyTarget | null): CalendarEventDraft {
  const { accountEmail: _account, calendarId: _calendar, ...same } = eventAgain(event);
  if (!to) return same;
  if (event.isAllDay) {
    return { ...same, startDate: to.dateKey, endDate: plusDays(to.dateKey, daysBetween(same.startDate, same.endDate)) };
  }
  const startTime = to.startMinutes == null ? same.startTime : minutesToTimeInput(to.startMinutes);
  return { ...same, startDate: to.dateKey, startTime, ...endAfter(to.dateKey, startTime, lengthOf(same)) };
}

export function copyEvent(options: {
  event: CalendarOpenedEvent;
  to: EventCopyTarget | null;
  accounts: PickableAccount[];
  /** The calendar for a copy of an event on a calendar that is only read. */
  fallback: DefaultWriteCalendar | null;
  host: TodoPlanHostOptions | undefined;
  registerUndo?: (undo: () => void) => void;
  lang: string;
}): void {
  const { event, to, accounts, host } = options;
  const tx = (en: string, da: string) => (options.lang === "da" ? da : en);
  const create = host?.onCreateCalendarEvent;
  if (!create) return;
  const target = isWritableGoogleCalendar(event, accounts)
    ? { accountEmail: event.accountEmail!, calendarId: event.providerCalendarId! }
    : options.fallback;
  if (!target) {
    toast.info(tx("Connect a calendar that you can write to first.", "Forbind først en kalender, du kan skrive i."));
    return;
  }

  const draft = copyDraft(event, to);
  const place = { accountEmail: target.accountEmail, providerCalendarId: target.calendarId };
  const tempId = `temp-${Date.now()}`;
  const marked = event.monthsMark === true || to?.inMonths === true;
  const board = () => window.PlanModule;
  const shown = board()?.upsertCalendarEvent?.({
    ...place,
    event: { ...toLocalOptimisticBoardEvent(tempId, draft), marked },
  });

  let undone = false;
  const made = create({ ...target, ...draft })
    .then(async (created): Promise<string | null> => {
      if (marked && host?.onSetCalendarEventMark) {
        // The copy is made: without its mark it is only not in Months.
        await host.onSetCalendarEventMark({ ...target, eventId: created.uid, marked: true }).catch(() => {});
      }
      if (undone) {
        board()?.removeCalendarEvent?.(tempId);
        return created.uid;
      }
      const swapped = board()?.upsertCalendarEvent?.({
        ...place,
        event: { ...created, marked },
        replaceEventId: tempId,
      });
      if (!swapped && !shown) void board()?.syncCalendars?.(true);
      return created.uid;
    })
    .catch((err) => {
      board()?.removeCalendarEvent?.(tempId);
      toast.dismiss(message.id);
      toast.error(err instanceof Error ? err.message : tx("Could not copy the event.", "Kunne ikke kopiere begivenheden."));
      return null;
    });
  notePendingCreate(tempId, made);

  const message: { id?: string | number } = {};
  const undo = () => {
    if (undone) return;
    undone = true;
    toast.dismiss(message.id);
    board()?.removeCalendarEvent?.(tempId);
    void made.then(async (eventId) => {
      if (!eventId) return;
      board()?.removeCalendarEvent?.(eventId);
      try {
        await host?.onDeleteCalendarEvent?.({ ...target, eventId, sendUpdates: "none" });
      } catch (err) {
        void board()?.syncCalendars?.(true);
        toast.error(err instanceof Error ? err.message : tx("Could not undo.", "Kunne ikke fortryde."));
      }
    });
  };
  options.registerUndo?.(undo);
  const name = event.title.trim() || tx("Event", "Begivenhed");
  message.id = toast(
    otherGuests(event).length > 0
      ? tx(`Copied "${name}" without its guests`, `"${name}" er kopieret uden gæster`)
      : tx(`Copied "${name}"`, `"${name}" er kopieret`),
    { action: { label: tx("Undo", "Fortryd"), onClick: undo }, duration: 8000 }
  );
}
