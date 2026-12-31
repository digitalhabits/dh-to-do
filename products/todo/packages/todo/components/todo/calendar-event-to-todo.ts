/**
 * A calendar event made into a to-do, step by step:
 *
 * 1. The task is made. If that fails, nothing has changed.
 * 2. The event goes from the board, then from its calendar. If the delete
 *    fails, the reader is told that both are there.
 * 3. A message with Undo: the task is taken away and the event is made
 *    again on its calendar.
 *
 * The change is refused for an event whose delete would take something
 * from other people (canMakeTodoOfEvent).
 */

import { toast } from "sonner";

import { canMakeTodoOfEvent, eventAgain, todoOfEvent, type TodoOfEvent } from "@/lib/todo/calendar-convert";
import type { CalendarOpenedEvent } from "@/lib/todo/calendar-events";
import type { PickableAccount } from "@/lib/todo/calendar-types";
import type { TodoPlanHostOptions } from "@/lib/todo/plan-storage";

const UNDO_TOAST = "calendar-event-to-todo";

export async function convertEventToTodo(options: {
  /** The event, on the day the to-do is to be due. */
  event: CalendarOpenedEvent;
  /** The event as it is on its calendar: Undo makes this one again. */
  original: CalendarOpenedEvent;
  accounts: PickableAccount[];
  host: TodoPlanHostOptions | undefined;
  make: ((todo: TodoOfEvent) => Promise<string | null>) | undefined;
  remove: ((taskId: string) => Promise<void> | void) | undefined;
  /** Gives the Undo to the key (Cmd+Z), beside the message's button. */
  registerUndo?: (undo: () => void) => void;
  lang: string;
}): Promise<void> {
  const { event, original, accounts, host, make, remove } = options;
  const tx = (en: string, da: string) => (options.lang === "da" ? da : en);
  const deleter = host?.onDeleteCalendarEvent;
  if (!make || !deleter) return;
  if (!canMakeTodoOfEvent(original, accounts)) {
    toast.info(
      tx(
        "This event stays an event: it repeats, has guests, is on more than one day, or is not yours to delete.",
        "Denne begivenhed forbliver en begivenhed: den gentages, har gæster, varer flere dage eller er ikke din at slette."
      )
    );
    return;
  }

  let taskId: string | null = null;
  try {
    taskId = await make(todoOfEvent(event));
  } catch (err) {
    toast.error(err instanceof Error ? err.message : tx("Could not make the to-do.", "Kunne ikke oprette opgaven."));
    return;
  }
  if (!taskId) return;

  window.PlanModule?.removeCalendarEvent?.(original.eventId);
  try {
    await deleter({
      accountEmail: original.accountEmail as string,
      calendarId: original.providerCalendarId as string,
      eventId: original.eventId,
      sendUpdates: "none",
    });
  } catch (err) {
    void window.PlanModule?.syncCalendars?.(true);
    toast.error(
      tx(
        "The to-do is made, but the event could not be deleted. Both are on the calendar.",
        "Opgaven er oprettet, men begivenheden kunne ikke slettes. Begge er i kalenderen."
      ),
      { description: err instanceof Error ? err.message : undefined }
    );
    return;
  }

  const made = taskId;
  let undone = false;
  const undo = async () => {
    // The key and the button are the same Undo: it runs once.
    if (undone) return;
    undone = true;
    toast.dismiss(UNDO_TOAST);
    try {
      await remove?.(made);
      const create = host?.onCreateCalendarEvent;
      if (!create) return;
      const created = await create(eventAgain(original));
      const shown = window.PlanModule?.upsertCalendarEvent?.({
        accountEmail: original.accountEmail as string,
        providerCalendarId: original.providerCalendarId as string,
        event: created,
      });
      if (!shown) void window.PlanModule?.syncCalendars?.(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tx("Could not undo.", "Kunne ikke fortryde."));
    }
  };
  options.registerUndo?.(() => void undo());
  toast(tx("Event converted to a to-do", "Begivenheden er nu en opgave"), {
    id: UNDO_TOAST,
    action: { label: tx("Undo", "Fortryd"), onClick: () => void undo() },
    duration: 8000,
  });
}
