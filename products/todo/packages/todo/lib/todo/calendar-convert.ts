/**
 * A calendar event made into a to-do.
 *
 * The to-do takes the event's name, day, time and notes, and the event is
 * then deleted from its calendar. So the change is offered only where the
 * delete takes nothing from other people: see canMakeTodoOfEvent.
 *
 * Pure: no network and no page.
 */

import {
  calendarViewZone,
  isEventOrganizer,
  type CalendarOpenedEvent,
  type CreateCalendarEventInput,
} from "@/lib/todo/calendar-events";
import { isWritableGoogleCalendar, otherGuests } from "@/lib/todo/calendar-event-move";
import type { PickableAccount } from "@/lib/todo/calendar-types";
import { dueTimeToMinutes } from "@/lib/todo/due-time";
import { dueOnCalendar } from "@/lib/todo/due-zone";
import type { TodoTask } from "@/lib/todo/types";

/**
 * Whether the event can be made a to-do. Not when:
 * - the calendar cannot be written to (the event could not be deleted);
 * - the reader is a guest (the delete would only be a "no" to the invite);
 * - the event has guests (the delete cancels their meeting);
 * - the event repeats (one to-do cannot stand for a series);
 * - the event is on more than one day (a to-do has one due day).
 */
export function canMakeTodoOfEvent(event: CalendarOpenedEvent, accounts: PickableAccount[]): boolean {
  if (event.calendarKind !== "google" || !event.accountEmail || !event.providerCalendarId) return false;
  if (!event.eventId || event.eventId.startsWith("temp-")) return false;
  if (event.recurringEventId) return false;
  if (otherGuests(event).length > 0) return false;
  if (!isEventOrganizer(event)) return false;
  if (event.endDate && event.endDate !== event.startDate) return false;
  return isWritableGoogleCalendar(event, accounts);
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Google's description can be HTML: its words only, a line for each break. */
function plainText(html: string): string {
  return html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/\s*(p|div|li)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** What the to-do takes from the event. */
export type TodoOfEvent = {
  text: string;
  dueOn: string;
  /** The hours of the day, for an event with a time; null for a whole day. */
  startMinutes: number | null;
  endMinutes: number | null;
  /** The event's place and notes, as note HTML; empty when it has neither. */
  notesHtml: string;
};

/** An event's place and notes as a to-do's note; empty when it has neither. */
export function eventNotesHtml(location: string, description: string): string {
  return [location.trim(), plainText(description)]
    .flatMap((block) => block.split(/\n+/))
    .filter((line) => line.trim())
    .map((line) => `<p>${escapeHtml(line.trim())}</p>`)
    .join("");
}

export function todoOfEvent(event: CalendarOpenedEvent): TodoOfEvent {
  const timed =
    !event.isAllDay &&
    event.startMinutes != null &&
    event.endMinutes != null &&
    event.endMinutes > event.startMinutes;
  return {
    text: event.title.trim() || "Event",
    dueOn: event.startDate,
    startMinutes: timed ? event.startMinutes : null,
    endMinutes: timed ? event.endMinutes : null,
    notesHtml: eventNotesHtml(event.location, event.description),
  };
}

function clock(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** The event again, for Undo: made new on its calendar, as it was. */
export function eventAgain(event: CalendarOpenedEvent): CreateCalendarEventInput {
  return {
    accountEmail: event.accountEmail ?? "",
    calendarId: event.providerCalendarId ?? "",
    title: event.title,
    isAllDay: event.isAllDay,
    startDate: event.startDate,
    endDate: event.endDate || event.startDate,
    startTime: clock(event.startMinutes ?? 9 * 60),
    endTime: clock(event.endMinutes ?? 10 * 60),
    timeZone: calendarViewZone(),
    location: event.location,
    description: event.rawDescription,
    attendees: [],
    sendUpdates: "none",
    ...(event.isFree ? { isFree: true } : null),
    ...(event.isPrivate ? { isPrivate: true } : null),
    ...(event.alerts ? { alerts: event.alerts } : null),
  };
}

/**
 * Whether the to-do can be made an event. The to-do is deleted when the
 * event is made, so not when the delete loses something an event cannot
 * hold, or takes the to-do from other people:
 * - it has no due day, or is done;
 * - it is a step of a task, or has steps;
 * - it is tied to Basecamp or to a GitHub issue;
 * - time was counted on it;
 * - its notes have a picture;
 * - it is for a person other than the reader.
 */
export function canMakeEventOfTodo(
  task: TodoTask,
  tasks: readonly TodoTask[],
  mePersonIds: readonly string[]
): boolean {
  if (!task.dueOn || task.completed || task.parentTaskId) return false;
  if (tasks.some((other) => other.parentTaskId === task.id)) return false;
  if (task.basecampId || task.githubNumber != null || task.githubRepo) return false;
  if (task.timeSpentSeconds > 0) return false;
  if (/<img\b/i.test(task.notesHtml ?? "")) return false;
  return (task.assigneeIds ?? []).every((id) => mePersonIds.includes(id));
}

/** What the event form starts with for a to-do. */
export type EventOfTodo = {
  taskId: string;
  title: string;
  dateKey: string;
  isAllDay: boolean;
  startMinutes: number | null;
  endMinutes: number | null;
  /** The to-do's notes, as plain text. */
  description: string;
};

/** A to-do with a time gives an event at that time, for its length or an
    hour; with no time, an all-day event. `day` is where it was dropped. */
export function eventOfTodo(task: TodoTask, day?: { dateKey: string; isAllDay: true }): EventOfTodo {
  const due = dueOnCalendar(task);
  const start = day ? null : dueTimeToMinutes(due.dueTime);
  const length = task.expectedDurationMinutes && task.expectedDurationMinutes > 0 ? task.expectedDurationMinutes : 60;
  return {
    taskId: task.id,
    title: task.text,
    dateKey: day?.dateKey ?? (due.dueOn as string),
    isAllDay: start == null,
    startMinutes: start,
    endMinutes: start == null ? null : Math.min(start + length, 24 * 60 - 15),
    description: plainText(task.notesHtml ?? ""),
  };
}
