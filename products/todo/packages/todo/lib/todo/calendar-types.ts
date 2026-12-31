/**
 * The calendar shapes that To-Do's Calendar View shares with its host.
 *
 * To-Do's own copy of four types from the planner's
 * packages/shared/lib/plan/calendar-board.ts. TypeScript compares types by
 * shape, so the two copies fit each other while they stay the same. Change
 * both together; tests/todo-shared-copies.test.mts fails when they differ.
 */

/** A calendar the reader picked, as the board keeps it. */
export type CalendarSource = {
  id: string;
  kind: "ics" | "google";
  name: string;
  /** Set when `kind` is "ics". */
  url?: string;
  /** Both set when `kind` is "google". */
  accountEmail?: string;
  calendarId?: string;
  /**
   * Every event, not only those marked for the board (the "All events"
   * choice on a calendar). Unset is marked only.
   */
  showAll?: boolean;
  /**
   * Picked from an account the host keeps to this device (the Internal
   * Calendar's own Google sign-in). The host does not share it.
   */
  private?: boolean;
};

/**
 * An event as the Calendar tab needs it.
 *
 * The description is here because the marker that puts an event on the
 * board is the first word of it.
 */
export type CalendarBoardEvent = {
  uid: string;
  summary: string;
  description: string;
  location: string;
  /** RFC 3339 for an event with a time; "YYYY-MM-DD" for a whole day. */
  start: string;
  /** The same. A whole day ends the morning after, as iCalendar has it. */
  end: string;
  isAllDay: boolean;
  /** People invited to this event, when the provider sent them. */
  attendees?: {
    email: string;
    displayName?: string;
    responseStatus?: string;
    organizer?: boolean;
    self?: boolean;
  }[];
  /** Opens the event on the provider's site, when present. */
  htmlLink?: string;
  /** Set on one occurrence of a repeating event. */
  recurringEventId?: string;
  /** Who owns the event on Google Calendar, when known. */
  organizer?: {
    email?: string;
    displayName?: string;
    self?: boolean;
  };
  /** Whether invited guests may edit the event's details (Google Calendar). */
  guestsCanModify?: boolean;
  /** The reader's own private mark puts it in Months view (`dhMonths`). */
  marked?: boolean;
  /** The event does not block the time: others see the reader as free. */
  isFree?: boolean;
  /** People who only read the calendar see "busy", and not what it is. */
  isPrivate?: boolean;
  /** Minutes before the start of each of the reader's own alerts. Left out: not known. */
  alerts?: number[];
};

/** What one calendar gave the board, or why it gave nothing. */
export type CalendarFeed = {
  id: string;
  events: CalendarBoardEvent[];
  /** Plain words for the board to show on the calendar's own row. */
  error: string | null;
};

/** One account, and the calendars the picker may offer from it. */
export type PickableAccount = {
  email: string;
  /** `color`: the calendar's colour at its provider, as "#rrggbb". */
  calendars: { id: string; name: string; primary: boolean; writable?: boolean; color?: string }[];
  /** Set when the account cannot be read yet; `calendars` is then empty. */
  error: string | null;
  /** The account's name in the picker, when not its address. */
  label?: string;
  /** Its calendars are kept on this device only (see CalendarSource). */
  private?: boolean;
};
