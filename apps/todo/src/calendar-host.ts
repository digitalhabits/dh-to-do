/**
 * What To-Do gives its Calendar View: the reader's Google calendars, or
 * nothing. With nothing, the calendar has the tasks and the calendars that
 * the reader pastes an address of, as in 3.4.1.
 *
 * A build that people get (the two stores, Linux) has no Google calendars
 * until Google has approved the calendar scopes for To-Do. Until then
 * Google shows the reader a warning about the app. Google Tasks is approved,
 * and is not touched by this (Settings, Integrations).
 *
 * A dev server has them. For a build to try, set VITE_TODO_GOOGLE_CALENDARS=1.
 * When Google has approved: give `standaloneCalendarHost` always.
 */

import type { TodoPlanStorage } from "@/lib/todo/plan-storage";
import { standaloneCalendarHost } from "@/lib/todo/standalone-google-calendar";

export const calendarHost: TodoPlanStorage | null =
  import.meta.env.DEV || import.meta.env.VITE_TODO_GOOGLE_CALENDARS === "1" ? standaloneCalendarHost : null;
