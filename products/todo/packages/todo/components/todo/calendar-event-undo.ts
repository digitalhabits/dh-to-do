/**
 * Undo for a calendar event that was deleted, or dragged to another time.
 *
 * A delete, in one of two ways:
 * - An event with no guests that does not repeat: it is deleted at once,
 *   and Undo makes it again on its calendar.
 * - An event with guests, or events of a series: made again, it
 *   would be another event, and its guests would get a cancellation first.
 *   So it goes from the board at once, but from its calendar only when the
 *   time to undo is over. If the app stops before that, the event stays.
 *
 * A move: the event goes back to where it was.
 */

import { toast } from "sonner";

import type { SeriesScope } from "@/components/todo/calendar-event-repeat";
import { eventAgain } from "@/lib/todo/calendar-convert";
import { otherGuests } from "@/lib/todo/calendar-event-move";
import {
  isEventOrganizer,
  type CalendarEventSendUpdates,
  type CalendarOpenedEvent,
} from "@/lib/todo/calendar-events";
import { ruleStartOf } from "@/lib/todo/calendar-following";
import type { TodoPlanHostOptions } from "@/lib/todo/plan-storage";

/** How long the message with Undo is up, and how long a held delete waits. */
export const UNDO_MS = 8000;

type RegisterUndo = (undo: () => void) => void;

/** Whether Undo can make this event again just as it was. */
export function canMakeEventAgain(event: CalendarOpenedEvent): boolean {
  return !event.recurringEventId && otherGuests(event).length === 0 && isEventOrganizer(event);
}

export function deleteEventWithUndo(options: {
  event: CalendarOpenedEvent;
  /** Which events of its series. */
  scope: SeriesScope;
  sendUpdates: CalendarEventSendUpdates;
  host: TodoPlanHostOptions | undefined;
  /** Gives the Undo to Cmd+Z, beside the message's button. */
  registerUndo?: RegisterUndo;
  lang: string;
}): void {
  const { event, host, sendUpdates } = options;
  const tx = (en: string, da: string) => (options.lang === "da" ? da : en);
  const remove = host?.onDeleteCalendarEvent;
  const accountEmail = event.accountEmail;
  const calendarId = event.providerCalendarId;
  if (!remove || !accountEmail || !calendarId) return;

  const following = options.scope === "following";
  const seriesId = (options.scope !== "one" && event.recurringEventId) || undefined;
  const from = (following && (ruleStartOf(event.eventId) ?? event.rawStart)) || undefined;
  const offBoard = () => window.PlanModule?.removeCalendarEvent?.(event.eventId, seriesId, from);
  const readAgain = () => void window.PlanModule?.syncCalendars?.(true);
  const message: { id?: string | number } = {};

  /** Delete it on its calendar. False when that failed: the event is back. */
  const deleteNow = async (): Promise<boolean> => {
    try {
      await remove({
        accountEmail,
        calendarId,
        eventId: event.eventId,
        sendUpdates,
        ...(seriesId ? { seriesId, ...(following ? { following } : {}) } : {}),
      });
      return true;
    } catch (err) {
      toast.dismiss(message.id);
      readAgain();
      toast.error(err instanceof Error ? err.message : tx("Could not delete event.", "Kunne ikke slette begivenheden."));
      return false;
    }
  };

  offBoard();
  const undo = canMakeEventAgain(event) && host?.onCreateCalendarEvent
    ? undoByMakingAgain(event, host, deleteNow(), readAgain, tx)
    : undoByNotDeleting(deleteNow, offBoard, readAgain);

  // The key and the button are the same Undo: it runs once.
  let used = false;
  const undoOnce = () => {
    if (used) return;
    used = true;
    toast.dismiss(message.id);
    undo();
  };
  options.registerUndo?.(undoOnce);
  const title = event.title.trim();
  message.id = toast(title ? tx(`Deleted "${title}"`, `"${title}" er slettet`) : tx("Event deleted", "Begivenheden er slettet"), {
    action: { label: tx("Undo", "Fortryd"), onClick: undoOnce },
    duration: UNDO_MS,
  });
}

function undoByMakingAgain(
  event: CalendarOpenedEvent,
  host: TodoPlanHostOptions,
  deleted: Promise<boolean>,
  readAgain: () => void,
  tx: (en: string, da: string) => string
): () => void {
  return () => {
    void (async () => {
      // Not deleted after all: a second one would be a copy.
      if (!(await deleted)) return;
      try {
        const made = await host.onCreateCalendarEvent!(eventAgain(event));
        const marked = event.monthsMark === true && Boolean(host.onSetCalendarEventMark);
        if (marked) {
          await host.onSetCalendarEventMark!({
            accountEmail: event.accountEmail!,
            calendarId: event.providerCalendarId!,
            eventId: made.uid,
            marked: true,
          });
        }
        const shown = window.PlanModule?.upsertCalendarEvent?.({
          accountEmail: event.accountEmail!,
          providerCalendarId: event.providerCalendarId!,
          event: marked ? { ...made, marked: true } : made,
        });
        if (!shown) readAgain();
      } catch (err) {
        readAgain();
        toast.error(err instanceof Error ? err.message : tx("Could not undo.", "Kunne ikke fortryde."));
      }
    })();
  };
}

function undoByNotDeleting(
  deleteNow: () => Promise<boolean>,
  offBoard: () => void,
  readAgain: () => void
): () => void {
  let open = true;
  const finish = () => {
    if (!open) return;
    open = false;
    window.clearTimeout(timer);
    window.removeEventListener("pagehide", finish);
    // A sync since the delete can have brought it back.
    offBoard();
    void deleteNow();
  };
  const timer = window.setTimeout(finish, UNDO_MS);
  window.addEventListener("pagehide", finish);
  return () => {
    if (!open) return;
    open = false;
    window.clearTimeout(timer);
    window.removeEventListener("pagehide", finish);
    readAgain();
  };
}
