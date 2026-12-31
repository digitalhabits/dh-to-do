/**
 * The event of the card, drawn on the calendar as the form has it, before
 * it is saved (plan.js, setEventDraft).
 *
 * An event being made: always. An opened event: once its name, day or time
 * is changed in the form, and then in the event's own place (All day
 * ticked: the event is in the All-day band at once). With the change
 * undone, or the card closed, the calendar shows the event itself again.
 */

import * as React from "react";

import type { CalendarEventLiveDraft } from "@/components/todo/CalendarEventPopover";
import { timeInputToMinutes, type CalendarOpenedEvent } from "@/lib/todo/calendar-events";

export function useEventLiveDraft(form: {
  onDraftChange: (draft: CalendarEventLiveDraft | null) => void;
  isCreate: boolean;
  /** The opened event, or null for one being made. */
  opened: CalendarOpenedEvent | null;
  /** Whether the reader can change the opened event. */
  canEdit: boolean;
  /** The times the form opened with. */
  initialTimes: { start: string; end: string };
  showingTodoTab: boolean;
  title: string;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  isAllDay: boolean;
  /** The calendar the event goes to. */
  target: { accountEmail: string; calendarId: string } | null | undefined;
  color: string | null | undefined;
}): React.RefObject<(draft: CalendarEventLiveDraft | null) => void> {
  const {
    isCreate,
    opened,
    initialTimes,
    showingTodoTab,
    title,
    startDate,
    endDate,
    startTime,
    endTime,
    isAllDay,
    color,
  } = form;
  const accountEmail = form.target?.accountEmail ?? null;
  const providerCalendarId = form.target?.calendarId ?? null;
  const onDraftChangeRef = React.useRef(form.onDraftChange);
  React.useInsertionEffect(() => {
    onDraftChangeRef.current = form.onDraftChange;
  });

  const openedChanged =
    opened != null &&
    form.canEdit &&
    (title !== opened.title ||
      isAllDay !== opened.isAllDay ||
      startDate !== opened.startDate ||
      endDate !== opened.endDate ||
      (!isAllDay && (startTime !== initialTimes.start || endTime !== initialTimes.end)));
  const openedEventId = opened?.eventId ?? null;

  React.useLayoutEffect(() => {
    if ((!isCreate && !openedChanged) || showingTodoTab) {
      onDraftChangeRef.current(null);
      return;
    }
    onDraftChangeRef.current({
      title,
      dateKey: startDate,
      endDateKey: endDate,
      startMinutes: isAllDay ? null : timeInputToMinutes(startTime),
      endMinutes: isAllDay ? null : timeInputToMinutes(endTime),
      isAllDay,
      accountEmail,
      providerCalendarId,
      color,
      ...(isCreate ? null : { replacesEventUid: openedEventId }),
    });
  }, [
    isCreate,
    openedChanged,
    openedEventId,
    showingTodoTab,
    title,
    startDate,
    endDate,
    startTime,
    endTime,
    isAllDay,
    accountEmail,
    providerCalendarId,
    color,
  ]);

  React.useLayoutEffect(() => {
    return () => {
      onDraftChangeRef.current(null);
    };
  }, []);

  return onDraftChangeRef;
}
