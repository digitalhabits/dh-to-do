/**
 * Where the To-Do calendar (TodoPlannerView) keeps what it draws, and what a
 * host adds to it.
 *
 * plan.js keeps its data in the window's localStorage. The standalone app is
 * one window at one address, so that is enough there, and it gives nothing
 * here. The Planner keeps the whole calendar on its server, the same one its
 * Calendar tab shows, and adds its Google calendars, deadlines and Roadmap
 * (the Planner's lib/plan/planner-calendar-host.ts): it says how through
 * this context. `prepare` runs before the calendar starts (to
 * load the shared data into localStorage), `start` once it is up (to send
 * changes on), and what `start` returns when it closes.
 */

import type { CalendarSeries, ReadCalendarSeriesInput } from "@/lib/todo/calendar-recurrence";
import * as React from "react";

import type {
  CalendarEventDefaults,
  CalendarInvitee,
  CreateCalendarEventInput,
  DeleteCalendarEventInput,
  SetCalendarEventMarkInput,
  UpdateCalendarEventInput,
} from "@/lib/todo/calendar-events";
import type {
  CalendarBoardEvent,
  CalendarFeed,
  CalendarSource,
  PickableAccount,
} from "@/lib/todo/calendar-types";

/** What a host adds to the calendar script's own options. */
export type TodoPlanHostOptions = {
  /**
   * Whose tasks show is picked in the Lists menu, not by a row of faces in
   * the bar. The Calendar app sets it: the faces took too much of its bar.
   */
  peopleInListsMenu?: boolean;
  /** The accounts and calendars the picker offers. Left out: pasted addresses. */
  onListCalendarChoices?: () => Promise<PickableAccount[]>;
  /** The events of the calendars given, read by the host. */
  onReadCalendarEvents?: (
    sources: CalendarSource[],
    options?: { full?: boolean }
  ) => Promise<CalendarFeed[]>;
  /**
   * The events of the calendars given that have the words, of all years: the
   * search of the bar. Left out, the search finds what the board has.
   */
  onSearchCalendarEvents?: (sources: CalendarSource[], query: string) => Promise<CalendarFeed[]>;
  /** Create an event on a connected calendar. */
  onCreateCalendarEvent?: (input: CreateCalendarEventInput) => Promise<CalendarBoardEvent>;
  /** Update an existing event on a connected calendar. */
  onUpdateCalendarEvent?: (input: UpdateCalendarEventInput) => Promise<CalendarBoardEvent>;
  /** Delete an existing event from a connected calendar. */
  onDeleteCalendarEvent?: (input: DeleteCalendarEventInput) => Promise<void>;
  /** Set or clear the reader's own Months mark, on their copy only. */
  onSetCalendarEventMark?: (input: SetCalendarEventMarkInput) => Promise<void>;
  /** The rule and the first event of a repeating event's series. */
  onReadCalendarSeries?: (input: ReadCalendarSeriesInput) => Promise<CalendarSeries>;
  /**
   * People to suggest as guests for the words typed in the event box (the
   * Planner: its CRM contacts). The guests of the events on the board are
   * suggested in every host.
   */
  onSuggestInvitees?: (query: string) => Promise<CalendarInvitee[]>;
  /** Optional host defaults: signed-in email, default calendar, and standing meeting link. */
  onLoadCalendarDefaults?: () => Promise<CalendarEventDefaults | null>;
  /** Start Google sign-in with Calendar scope (used by standalone To-Do). */
  onConnectGoogleCalendar?: () => Promise<void>;
  /**
   * Sign one Google account in again, for a team calendar the server can no
   * longer read ("Google is not connected"). Opens the sign-in in the browser.
   */
  onReconnectGoogleAccount?: (email: string) => Promise<void>;
  /** The words on that button in the calendar picker: a string, or the words in each language. */
  connectGoogleCalendarLabel?: string | { en: string; da?: string };
  /** What the board draws besides calendars, each with a name and whether it is on. */
  boardSources?: { id: string; name: string; detail?: string; colour?: string; shown?: boolean }[];
  /** The reader turned one of those on or off. */
  onBoardSourceToggle?: (id: string, shown: boolean) => Promise<void> | void;
  /** A Roadmap band was moved or made longer; ISO dates. */
  onRoadmapItemChange?: (id: string, start: string, end: string) => Promise<void> | void;
  /** A Roadmap entry's card was saved: its name, track and ISO dates. */
  onRoadmapItemEdit?: (
    id: string,
    changes: { title: string; category: string; start: string; end: string }
  ) => Promise<void> | void;
  /** A Roadmap entry was deleted from its card. */
  onRoadmapItemDelete?: (id: string) => Promise<void> | void;
};

export type TodoPlanStorage = {
  /**
   * The calendar's localStorage keys start with this. Unset: To-Do's own,
   * kept on the device. The Planner gives the team calendar's.
   */
  storagePrefix?: string;
  prepare: (storagePrefix: string) => Promise<void>;
  start: (storagePrefix: string) => () => void;
  /** What the host adds to the calendar: its calendars, its layers. */
  initOptions?: () => TodoPlanHostOptions;
};

export const TodoPlanStorageContext = React.createContext<TodoPlanStorage | null>(null);
