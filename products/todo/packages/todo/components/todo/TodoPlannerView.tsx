"use client";

/**
 * The calendar: To-Do's Calendar View, and the Planner's one calendar.
 *
 * It mounts the vanilla plan.js served from /redd-do-calendar. Everything
 * the calendar does with tasks and people is wired here, once. A host adds
 * what only it has through TodoPlanStorageContext (see plan-storage):
 *
 *  - The To-Do desktop app adds nothing. Its calendar keeps its data on the
 *    device ('redd-todo-plan-*') and reads the addresses pasted into it,
 *    fetched with the Tauri HTTP plugin.
 *  - The Planner adds its team calendar: the data on the server under the
 *    'redd-do-plan-*' keys, its Google calendars, the application deadlines
 *    and the Roadmap (lib/plan/planner-calendar-host.ts). Its To-Do tab and
 *    its Calendar tab (the To-Do page with `calendarOnly`) both show this
 *    component with that host, so they are one calendar. A pasted address
 *    is fetched through /api/calendar-proxy.
 */

import * as React from "react";
import { toast } from "sonner";

import { TodoPlanStorageContext } from "@/lib/todo/plan-storage";

import { isStandaloneTodo } from "@/lib/todo/product-flavor";
import type { TodoLang } from "@/lib/todo/i18n";
import {
  calendarTaskSources,
  loadCalendarListIcons,
  loadCalendarTaskIcons,
  toCalendarLists,
  toCalendarTasks,
  type CalendarTask,
  type CalendarTaskList,
} from "@/lib/todo/calendar-tasks";
import {
  CalendarEventPopover,
  writableChoicesFrom,
  type CalendarCreateTodoRequest,
  type CalendarEventPopoverState,
} from "@/components/todo/CalendarEventPopover";
import { TaskAssignMenu } from "@/components/todo/TodoPeopleEditor";
import { colourForPerson, initialsOf, shortPersonName } from "@/lib/todo/people";
import {
  calendarViewZone,
  canModifyEventDetails,
  loadDefaultWriteCalendar,
  pickDefaultWriteCalendar,
  type CalendarEventDefaults,
  type CalendarInvitee,
  type CalendarOpenedEvent,
  type SetCalendarEventMarkInput,
} from "@/lib/todo/calendar-events";
import {
  isWritableGoogleCalendar,
  otherGuests,
  placeOfEvent,
  runCalendarEventMove,
  type CalendarEventMoveTarget,
} from "@/lib/todo/calendar-event-move";
import { pendingCreate } from "@/components/todo/calendar-event-moves";

/**
 * A new event that Google has not confirmed yet has a temporary id, and the
 * board cannot change it. A click, a drag or a delete waits for its real id
 * and then goes on with it. true: it waits; the caller does nothing more now.
 */
function afterSaved(event: CalendarOpenedEvent, go: (saved: CalendarOpenedEvent) => void): boolean {
  const realId = pendingCreate(event.eventId);
  if (!realId) return false;
  void realId.then((eventId) => {
    if (eventId) go({ ...event, eventId });
  });
  return true;
}
import { CalendarMoveConfirm, type CalendarMoveRequest } from "@/components/todo/CalendarMoveConfirm";
import { forgetSeries, SeriesQuestion, type SeriesScope } from "@/components/todo/calendar-event-repeat";
import { convertEventToTodo } from "@/components/todo/calendar-event-to-todo";
import { copyEvent, type EventCopyTarget } from "@/components/todo/calendar-event-copy";
import { deleteEventWithUndo } from "@/components/todo/calendar-event-undo";
import {
  canMakeEventOfTodo,
  canMakeTodoOfEvent,
  eventOfTodo,
  type TodoOfEvent,
} from "@/lib/todo/calendar-convert";
import type {
  CalendarFeed,
  CalendarSource,
  PickableAccount,
} from "@/lib/todo/calendar-types";
import type { CalendarTimeChange } from "@/lib/todo/due-time";
import type { TodoGroup, TodoList, TodoPerson, TodoTask } from "@/lib/todo/types";

const ASSET_BASE = "/redd-do-calendar";
/**
 * To-Do's own calendar, on the device: the desktop app's. In the Planner the
 * host gives the team calendar's prefix instead (see plan-storage).
 */
const STORAGE_PREFIX = "redd-todo-plan-";

declare global {
  interface Window {
    PlanModule?: {
      init: (
        el: HTMLElement,
        options?: {
          storagePrefix?: string;
          language?: string;
          /** Who a week goal can be for: the To-Do people list. */
          people?: { id: string; name: string; colour: string; photoUrl?: string | null; initials?: string; shortName?: string }[];
          /** Adds a person to that list, and answers with the person. */
          onAddPerson?: (
            name: string,
          ) => Promise<{ id: string; name: string; colour: string; photoUrl?: string | null; initials?: string; shortName?: string } | null>;
          /**
           * The host's menu for who a goal is for: the one a task is
           * assigned from. A request opens it, null puts it away. Left out,
           * the goal card draws a plain list of its own.
           */
          onPickGoalPerson?: (
            request: {
              anchorEl: HTMLElement;
              /** Everybody the goal is for, in the order they were picked. */
              assigneeIds?: string[];
              /** The first of them, for a host that knows one person only. */
              assigneeId: string | null;
              onPick: (people: string[]) => void;
              onLeave: () => void;
            } | null,
          ) => void;
          tasks?: CalendarTask[];
          /** Every task of the board, for a week goal to be linked to. */
          linkableTasks?: { id: string; name: string; listName: string | null; completed: boolean }[];
          /** The person who is the reader: a new goal is theirs. */
          mePersonId?: string | null;
          /**
           * A task was dragged to another day in the week view: give it that
           * due date. Left out, a task stays in its own day.
           */
          onTaskDueChange?: (taskId: string, dateKey: string) => Promise<void> | void;
          /**
           * A task's hours changed in the week view: write its time (and
           * its day and Duration, when those changed with it). Left out,
           * the script keeps the hours on this device alone, as it did
           * before a task had a time of its own.
           */
          onTaskTimeChange?: (taskId: string, change: CalendarTimeChange) => Promise<void> | void;
          /**
           * A task was dragged to a place among its day's tasks in the week
           * view: the ids of the day, in the new order. Left out, a task
           * keeps its place.
           */
          onTaskReorder?: (dateKey: string, taskIds: string[]) => Promise<void> | void;
          /** A Roadmap band was moved or made longer; ISO dates. */
          onRoadmapItemChange?: (id: string, start: string, end: string) => Promise<void> | void;
          /** A Roadmap entry's card was saved: its name, track and ISO dates. */
          onRoadmapItemEdit?: (
            id: string,
            changes: { title: string; category: string; start: string; end: string },
          ) => Promise<void> | void;
          /** A Roadmap entry was deleted from its card. */
          onRoadmapItemDelete?: (id: string) => Promise<void> | void;
          /**
           * A task was double-clicked: open it for editing, beside the place
           * given (in the window's own pixels). Left out, nothing opens.
           */
          onTaskOpen?: (
            taskId: string,
            anchor: { left: number; top: number; right: number; bottom: number },
          ) => void;
          /**
           * The pointer rests on a task in the week: show the day's tasks as
           * task cards. Left out, the script draws a list of its own.
           */
          /** The lists the Lists pill offers (setTaskLists later). */
          taskLists?: CalendarTaskList[];
          onDayTasksOpen?: (request: CalendarDayRequest) => void;
          /** That list of a day goes. */
          onDayTasksClose?: () => void;
          /** A task was ticked done, or not done, in the list of its day. */
          onTaskComplete?: (taskId: string, completed: boolean) => Promise<void> | void;
          /** The host's settings: a gear at the right of the bar. */
          onOpenSettings?: () => void;
          /**
           * A day was double-clicked: make a task for that day. `startMinutes`
           * is the time, when the click was in the hours of the week view.
           * Left out, a double click on a day makes no task.
           */
          onTaskCreate?: (request: {
            dateKey: string;
            startMinutes: number | null;
            anchor: { left: number; top: number; right: number; bottom: number };
          }) => void;
          /** A calendar event was double-clicked (or Enter pressed): open the React event card beside it. */
          onEventOpen?: (
            event: CalendarOpenedEvent,
            anchor: { left: number; top: number; right: number; bottom: number },
          ) => void;
          /** Backspace or Delete was pressed while a calendar event was selected. */
          onEventDelete?: (event: CalendarOpenedEvent) => void;
          /** Set or clear the reader's own Months mark; fails when not written. */
          onEventMark?: (input: SetCalendarEventMarkInput) => Promise<void>;
          /** A Google event was dragged to another time in the Week view. */
          onEventMove?: (event: CalendarOpenedEvent, to: CalendarEventMoveTarget) => void;
          /** Duplicate (`to` null: at its own time), or paste on a day. */
          onEventCopy?: (event: CalendarOpenedEvent, to: EventCopyTarget | null) => void;
          /** Whether a task dropped on the All-day band is made an event. */
          canTaskBeEvent?: (taskId: string) => boolean;
          /** A task was dropped on the All-day band of a day: open the event form for it. */
          onTaskToEvent?: (taskId: string, dateKey: string, anchor: CalendarTaskAnchor) => void;
          /** A Google event was dropped on the Due row of its day or another: make it a to-do. */
          onEventToTask?: (event: CalendarOpenedEvent, dateKey: string) => void;
          /** "+ Event", week drag, blank-space double-click, or right-click "Add event". */
          onEventCreate?: (request: {
            dateKey: string;
            endDateKey?: string | null;
            startMinutes: number | null;
            endMinutes?: number | null;
            isAllDay?: boolean;
            initialKind?: "event" | "todo";
            /** Made in Months: the new event gets the board's mark. */
            marked?: boolean;
            anchor: { left: number; top: number; right: number; bottom: number };
          }) => void;
          /** Optional incremental Google Calendar sign-in trigger (standalone To-Do). */
          onConnectGoogleCalendar?: () => Promise<void>;
          /**
           * The accounts and calendars the picker offers. Left out, the
           * reader pastes a calendar address instead (the desktop app).
           */
          onListCalendarChoices?: () => Promise<PickableAccount[]>;
          /**
           * The events of the calendars given, in one answer. The board
           * says which: it knows a calendar as soon as it is picked.
           */
          onReadCalendarEvents?: (
            sources: CalendarSource[],
            options?: { full?: boolean },
          ) => Promise<CalendarFeed[]>;
          /**
           * What the board draws besides calendars, each with a name and
           * whether it is on: in the Planner, the application deadlines.
           */
          boardSources?: {
            id: string;
            name: string;
            detail?: string;
            colour?: string;
            shown?: boolean;
          }[];
          /** The reader turned one of those on or off. */
          onBoardSourceToggle?: (
            id: string,
            shown: boolean,
          ) => Promise<void> | void;
        },
      ) => void;
      destroy: () => void;
      refresh: () => void;
      syncCalendars?: (force?: boolean) => Promise<void>;
      /**
       * Adds a calendar from its address (a webcal: link opened in the
       * Calendar app); `isPrivate` keeps it on this device. False when the
       * list has it already or the calendar is not up yet.
       */
      addCalendarFeed?: (name: string, url: string, isPrivate?: boolean) => Promise<boolean>;
      /** The task being written in the form, drawn on its due day. */
      /** Open the form of a new event, as from the + of the bar. */
      newEvent?: () => void;
      /** Whether new events of a calendar start as private (its settings). */
      calendarStartsPrivate?: (accountEmail: string, calendarId: string) => boolean;
      /** The events with alerts, on the calendars that show. */
      alertEvents?: () => CalendarOpenedEvent[];
      /** Go to an event of the calendar. False when it is not there (yet). */
      showEvent?: (eventId: string) => boolean;
      setTaskDraft?: (draft: { dateKey: string; name: string } | null) => void;
      /** The host has a change for Cmd+Z to take back (true), or used it (false). */
      noteHostUndo?: (waiting: boolean) => void;
      /** Whose tasks the calendar shows: null for everyone. */
      pickedTaskPeople?: () => string[] | null;
      setEventDraft?: (
        draft: {
          title: string;
          dateKey: string;
          endDateKey?: string | null;
          startMinutes: number | null;
          endMinutes?: number | null;
          isAllDay: boolean;
          accountEmail?: string | null;
          providerCalendarId?: string | null;
          color?: string | null;
        } | null,
      ) => void;
      /** The guests of the events on the board, the most met first. */
      knownGuests?: () => CalendarInvitee[];
      /** A board calendar's colour; null when it is not on the board. */
      calendarColor?: (accountEmail: string, calendarId: string) => string | null;
      /** The board's Google calendars, in the Calendars drawer's order. */
      calendarOrder?: () => { accountEmail: string; calendarId: string }[];
      /** Show or hide an event (its whole series) in Months by the reader's own mark. */
      setEventMonthsMark?: (
        ref: { eventId: string; calendarSourceId: string | null },
        on: boolean
      ) => Promise<unknown>;
      upsertCalendarEvent?: (payload: {
        accountEmail: string;
        providerCalendarId: string;
        event: {
          uid: string;
          summary: string;
          description: string;
          location: string;
          start: string;
          end: string;
          isAllDay: boolean;
          /** The reader's own Months mark. */
          marked?: boolean;
          isFree?: boolean;
          isPrivate?: boolean;
          alerts?: number[];
          attendees?: {
            email: string;
            displayName?: string;
            responseStatus?: string;
            organizer?: boolean;
            self?: boolean;
          }[];
          htmlLink?: string;
          recurringEventId?: string;
          organizer?: {
            email?: string;
            displayName?: string;
            self?: boolean;
          };
          guestsCanModify?: boolean;
        };
        replaceEventId?: string;
      }) => boolean;
      removeCalendarEvent?: (eventId: string, seriesId?: string, from?: string) => void;
      setPeople: (
        people: { id: string; name: string; colour: string; photoUrl?: string | null; initials?: string; shortName?: string }[],
      ) => void;
      /** Tasks to draw on their due day: the ones ticked "Show in Months view". */
      setTasks: (tasks: CalendarTask[]) => void;
      /** The lists the Lists pill offers, under their tab groups. */
      setTaskLists?: (lists: CalendarTaskList[]) => void;
      /** Give a task its hours in the week view, in minutes from midnight. */
      /** `sized`: the reader chose the length, so it is the task's Duration too. */
      setTaskTime: (
        taskId: string,
        startMinutes: number,
        endMinutes: number,
        sized?: boolean
      ) => void;
      /** The pointer is on the host's list of a day (true), or has left it. */
      holdDayTasks?: (held: boolean) => void;
      /** The host put its list of a day away itself. */
      dayTasksClosed?: () => void;
      /** A task taken out of the host's list of a day: the Calendar drags it on. */
      carryTask?: (taskId: string, clientX: number, clientY: number) => boolean;
      /** A task just made from an event dropped on a day: first in that day's Due row. */
      putTaskFirst?: (taskId: string, dateKey: string) => void;
      /** Every task of the board, for a week goal to be linked to. */
      /** New Roadmap entries, drawn at once (the Planner's Calendar tab). */
      setRoadmap?: (data: {
        items: { id: string; title: string; category: string; kind: string; start: string; end: string }[];
        categories: { id: string; label: string }[];
      }) => void;
      setLinkableTasks: (
        tasks: { id: string; name: string; listName: string | null; completed: boolean }[],
      ) => void;
      /** The person who is the reader: a new goal is theirs. */
      setMe: (personId: string | null) => void;
    };
    tauriAPI?: { fetch: typeof fetch };
  }
}

// Same data attribute as components/CalendarView.tsx, so in the planner the
// two surfaces share one loaded copy of each script.
/** The colour the board draws a calendar in (plan.js, calendarColor). */
const boardCalendarColor = (accountEmail: string, calendarId: string) =>
  window.PlanModule?.calendarColor?.(accountEmail, calendarId) ?? null;
/** The board's calendars in the drawer's order (plan.js, calendarOrder). */
const boardCalendarOrder = () => window.PlanModule?.calendarOrder?.() ?? [];

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[data-redd-do-calendar="${src}"]`,
    );
    if (existing) {
      if (existing.dataset.loaded === "true") {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error(`Failed to load ${src}`)),
        { once: true },
      );
      return;
    }

    const script = document.createElement("script");
    script.src = src;
    script.async = false;
    script.dataset.reddDoCalendar = src;
    script.addEventListener(
      "load",
      () => {
        script.dataset.loaded = "true";
        resolve();
      },
      { once: true },
    );
    script.addEventListener(
      "error",
      () => reject(new Error(`Failed to load ${src}`)),
      { once: true },
    );
    document.head.appendChild(script);
  });
}

const STYLES_WAIT_MS = 3000;

/**
 * Resolves when the styles are in. The calendar measures itself as it
 * starts: with no styles yet, its scroll to the working hours did nothing,
 * and the week opened at midnight. It does not wait for ever.
 */
function loadStylesheet(href: string): Promise<void> {
  if (document.querySelector(`link[data-redd-do-calendar="${href}"]`)) return Promise.resolve();
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  link.dataset.reddDoCalendar = href;
  return new Promise((resolve) => {
    link.addEventListener("load", () => resolve(), { once: true });
    link.addEventListener("error", () => resolve(), { once: true });
    window.setTimeout(resolve, STYLES_WAIT_MS);
    document.head.appendChild(link);
  });
}

let calendarScriptsPromise: Promise<void> | null = null;

function ensureCalendarScriptsLoaded(): Promise<void> {
  if (!calendarScriptsPromise) {
    calendarScriptsPromise = (async () => {
      await loadScript(`${ASSET_BASE}/ical.js`);
      await loadScript(`${ASSET_BASE}/calendar-sync.js`);
      // plan.js reads these rules as window.PlanCalendarEvents the moment
      // it draws a day, so they go up first. The Calendar tab loads the
      // same four in the same order (see components/CalendarView.tsx).
      await loadScript(`${ASSET_BASE}/calendar-events.js`);
      // The holidays' rules, read by plan.js and by Settings.
      await loadScript(`${ASSET_BASE}/calendar-holidays.js`);
      // The list under the search box.
      await loadScript(`${ASSET_BASE}/calendar-search.js`);
      await loadScript(`${ASSET_BASE}/plan.js`);
    })();
  }
  return calendarScriptsPromise;
}

function toPlannerPeople(people: TodoPerson[]): PlannerPerson[] {
  return people.map((p) => ({
    id: p.id,
    name: p.name,
    colour: colourForPerson(p.name, p.colour),
    photoUrl: p.photoUrl ?? null,
    initials: initialsOf(p.name),
    shortName: shortPersonName(p.name),
    email: p.email ?? null,
  }));
}

/** calendar-sync.js fetches ICS feeds through window.tauriAPI.fetch. */
function installCalendarFetch() {
  if (isStandaloneTodo()) {
    window.tauriAPI = {
      fetch: async (input, init) => {
        const { fetch: nativeFetch } = await import("@tauri-apps/plugin-http");
        return nativeFetch(input as Parameters<typeof nativeFetch>[0], init);
      },
    } as { fetch: typeof fetch };
    return;
  }
  window.tauriAPI = {
    fetch: (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const proxied = `/api/calendar-proxy?url=${encodeURIComponent(url)}`;
      return fetch(proxied, init);
    },
  } as { fetch: typeof fetch };
}

/**
 * Where a task is on the Calendar, in the window's own pixels. `below`: open
 * under it, not beside it (a button in the toolbar, where beside it the
 * popover covered the toolbar).
 */
export type CalendarTaskAnchor = { left: number; top: number; right: number; bottom: number; below?: boolean };

/** A double click on a day of the Calendar: a new task is wanted there. */
/** Asked by a task's card on the Calendar: make this to-do an event. */
export const TODO_TO_EVENT = "plan-calendar-todo-to-event";

export type CalendarTaskRequest = {
  dateKey: string;
  /** The time, when the click was in the hours of the week view. */
  startMinutes: number | null;
  anchor: CalendarTaskAnchor;
};

/** The pointer rests on a task in the week: the tasks of its day. */
export type CalendarDayRequest = {
  dateKey: string;
  /** "Due Monday 19", in the reader's language. */
  title: string;
  taskIds: string[];
  anchor: CalendarTaskAnchor;
};

/** A person as the calendar script needs one: who a week goal can be for. */
export type PlannerPerson = {
  id: string;
  name: string;
  colour: string;
  /** As on a task: the photo, the two letters, and "Vera H.". */
  photoUrl: string | null;
  initials: string;
  shortName: string;
  /** Whose calendars show with the people switch: matched to a calendar's address. */
  email?: string | null;
};

/**
 * The goal card asks who the goal is for. A goal can be for several people,
 * so `onPick` takes the whole list. An empty list is nobody.
 */
export type GoalPersonRequest = {
  anchorEl: HTMLElement;
  /** Everybody the goal is for now, in the order they were picked. */
  assigneeIds?: string[];
  /** The first of them, for a host that knows one person only. */
  assigneeId: string | null;
  onPick: (people: string[]) => void;
  /** "Edit people…" was chosen: the card keeps what it has and closes. */
  onLeave: () => void;
};

/** Who the goal is for while its menu is up: the question and the answer. */
type GoalPick = { request: GoalPersonRequest; people: string[] };

function goalPickOf(request: GoalPersonRequest): GoalPick {
  const people =
    request.assigneeIds ?? (request.assigneeId ? [request.assigneeId] : []);
  return { request, people: [...people] };
}

export function TodoPlannerView({
  lang,
  people,
  onAddPerson,
  tasks,
  lists,
  groups = [],
  onTaskDueChange,
  onTaskTimeChange,
  onTaskReorder,
  onTaskOpen,
  onDayTasksOpen,
  onDayTasksClose,
  onTaskCreate,
  renderCreateTodo,
  onEventToTodo,
  onTodoRemove,
  onRegisterUndo,
  onTodoBecameEvent,
  onTaskComplete,
  onOpenSettings,
  mePersonId,
  makerKeys,
  t,
  onEditPeople,
}: {
  lang: TodoLang;
  /** For the assign menu of a goal, the same menu a task has. */
  t: (key: string) => string;
  onEditPeople: () => void;
  /** The board's people, the list a task is assigned from. */
  people: TodoPerson[];
  /** Adds a person to that list, and answers with the person. */
  onAddPerson: (name: string) => Promise<TodoPerson | null>;
  /** The board's tasks. The ones to show here are picked out below. */
  tasks: TodoTask[];
  /** The board's lists: a task on the Calendar shows the mark of its list. */
  lists: TodoList[];
  /** The board's tab groups, when it has them on: the Lists pill shows the lists under them. */
  groups?: TodoGroup[];
  /** A task was dragged to another day in the week view. */
  onTaskDueChange: (taskId: string, dueOn: string) => Promise<void> | void;
  /** A task's hours changed in the week view: see CalendarTimeChange. */
  onTaskTimeChange: (taskId: string, change: CalendarTimeChange) => Promise<void> | void;
  /** A task was dragged to another place among its day's tasks in the week view. */
  onTaskReorder: (dateKey: string, taskIds: string[]) => void;
  /** A task was double-clicked on the Calendar: show its card beside it. */
  onTaskOpen: (taskId: string, anchor: CalendarTaskAnchor) => void;
  /** The pointer rests on a task in the week: show its day's tasks. */
  onDayTasksOpen: (request: CalendarDayRequest) => void;
  onDayTasksClose: () => void;
  /** A day was double-clicked on the Calendar: show the add-task box beside it. */
  onTaskCreate: (request: CalendarTaskRequest) => void;
  /** Renders the To-Do tab (new or existing task) inside the unified calendar create popover. */
  renderCreateTodo?: (request: CalendarCreateTodoRequest, onClose: () => void) => React.ReactNode;
  /** Make a to-do of a calendar event; the new task's id, or null. */
  onEventToTodo?: (todo: TodoOfEvent) => Promise<string | null>;
  /** Take that to-do away again (Undo). */
  onTodoRemove?: (taskId: string) => Promise<void> | void;
  /** The board's Undo key (Cmd+Z) takes back the last change: this is it. */
  onRegisterUndo?: (undo: () => void) => void;
  /**
   * A to-do was made an event, and the event is on its calendar: delete
   * the to-do, with an Undo that also calls `undoEvent`.
   */
  onTodoBecameEvent?: (taskId: string, undoEvent: () => Promise<void>) => void;
  /** A task was ticked in the list of its day, which shows over a task in the week. */
  onTaskComplete: (taskId: string, completed: boolean) => void;
  /** The Calendar app's settings: a gear at the right of the bar. */
  onOpenSettings?: () => void;
  /** The person who is the reader, when the board knows. A new goal is theirs. */
  mePersonId: string | null;
  /**
   * The keys the reader's tasks carry as their maker. With them, "Me" shows
   * the tasks nobody is on that the reader made, as the board does.
   */
  makerKeys?: readonly string[];
}) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  /** The goal card's question, while the assign menu is up for it. */
  const [goalPick, setGoalPick] = React.useState<GoalPick | null>(null);
  /** The React event popover (view/edit an existing event or create a new one). */
  const [eventPopover, setEventPopover] = React.useState<CalendarEventPopoverState | null>(null);
  // An event with guests dragged to another time: the question before it moves.
  const [moveRequest, setMoveRequest] = React.useState<CalendarMoveRequest | null>(null);
  // A repeating event dragged, or deleted with the key: this one, or all?
  const [seriesAsk, setSeriesAsk] = React.useState<
    | { kind: "move"; event: CalendarOpenedEvent; to: CalendarEventMoveTarget }
    | { kind: "delete"; event: CalendarOpenedEvent }
    | null
  >(null);
  const [calendarAccounts, setCalendarAccounts] = React.useState<PickableAccount[]>([]);
  const calendarAccountsRef = React.useRef(calendarAccounts);
  calendarAccountsRef.current = calendarAccounts;
  const [loadingAccounts, setLoadingAccounts] = React.useState(false);
  const [calendarDefaults, setCalendarDefaults] = React.useState<CalendarEventDefaults | null>(null);
  const calendarDefaultsRef = React.useRef(calendarDefaults);
  calendarDefaultsRef.current = calendarDefaults;

  // The script is started once for each language. It reads the newest people
  // and the newest callback through these, so a change to either does not
  // start it again and lose an open form.
  const plannerPeople = React.useMemo(() => toPlannerPeople(people), [people]);
  const peopleRef = React.useRef(plannerPeople);
  peopleRef.current = plannerPeople;
  const onAddPersonRef = React.useRef(onAddPerson);
  onAddPersonRef.current = onAddPerson;
  const onTaskDueChangeRef = React.useRef(onTaskDueChange);
  onTaskDueChangeRef.current = onTaskDueChange;
  const onTaskTimeChangeRef = React.useRef(onTaskTimeChange);
  onTaskTimeChangeRef.current = onTaskTimeChange;
  const onTaskReorderRef = React.useRef(onTaskReorder);
  onTaskReorderRef.current = onTaskReorder;
  const onTaskOpenRef = React.useRef(onTaskOpen);
  onTaskOpenRef.current = onTaskOpen;
  const onDayTasksOpenRef = React.useRef(onDayTasksOpen);
  onDayTasksOpenRef.current = onDayTasksOpen;
  const onDayTasksCloseRef = React.useRef(onDayTasksClose);
  onDayTasksCloseRef.current = onDayTasksClose;
  const onTaskCreateRef = React.useRef(onTaskCreate);
  onTaskCreateRef.current = onTaskCreate;
  const eventToTodoRef = React.useRef({ make: onEventToTodo, remove: onTodoRemove, registerUndo: onRegisterUndo });
  eventToTodoRef.current = { make: onEventToTodo, remove: onTodoRemove, registerUndo: onRegisterUndo };
  const onTaskCompleteRef = React.useRef(onTaskComplete);
  onTaskCompleteRef.current = onTaskComplete;
  const onOpenSettingsRef = React.useRef(onOpenSettings);
  onOpenSettingsRef.current = onOpenSettings;

  React.useEffect(() => {
    window.PlanModule?.setPeople(plannerPeople);
  }, [plannerPeople]);

  // A task with a due day that is still to do is in the week on that day.
  // The months show it only when the reader ticked "Show in Months view".
  // Each one carries the mark of its list, as the board shows that list.
  // A time with a zone of its own moves when the calendar's zone is changed.
  const [viewZone, setViewZone] = React.useState(calendarViewZone);
  React.useEffect(() => {
    const read = () => setViewZone(calendarViewZone());
    window.addEventListener("plan-view-zone", read);
    return () => window.removeEventListener("plan-view-zone", read);
  }, []);
  const taskSources = React.useMemo(
    () => calendarTaskSources(tasks, lists, makerKeys, viewZone),
    [tasks, lists, makerKeys, viewZone],
  );
  // Every task, for a goal to be linked to, and to count how many of a goal's
  // tasks are done. Steps of a task are not offered.
  const linkable = React.useMemo(() => {
    const listsById = new Map(lists.map((l) => [l.id, l.name]));
    return tasks
      .filter((t) => !t.parentTaskId)
      .map((t) => ({
        id: t.id,
        name: t.text,
        listName: t.listId ? (listsById.get(t.listId) ?? null) : null,
        completed: t.completed,
      }));
  }, [tasks, lists]);
  const linkableRef = React.useRef(linkable);
  linkableRef.current = linkable;
  React.useEffect(() => {
    window.PlanModule?.setLinkableTasks(linkable);
  }, [linkable]);
  const meRef = React.useRef(mePersonId);
  meRef.current = mePersonId;
  React.useEffect(() => {
    window.PlanModule?.setMe(mePersonId);
  }, [mePersonId]);

  const tasksRef = React.useRef<CalendarTask[]>([]);
  tasksRef.current = toCalendarTasks(taskSources);
  React.useEffect(() => {
    let live = true;
    // An icon is loaded on first use. Give the tasks when the icons are in,
    // so a task does not show its letters first and its icon a moment later.
    void loadCalendarTaskIcons(taskSources).then(() => {
      if (!live) return;
      tasksRef.current = toCalendarTasks(taskSources);
      window.PlanModule?.setTasks(tasksRef.current);
    });
    return () => {
      live = false;
    };
  }, [taskSources]);

  // The lists for the Lists pill, as the board has them: every list, not
  // only the tab group the list view has open.
  const calendarListsRef = React.useRef<CalendarTaskList[]>([]);
  calendarListsRef.current = toCalendarLists(lists, groups);
  React.useEffect(() => {
    let live = true;
    void loadCalendarListIcons(lists).then(() => {
      if (!live) return;
      calendarListsRef.current = toCalendarLists(lists, groups);
      window.PlanModule?.setTaskLists?.(calendarListsRef.current);
    });
    return () => {
      live = false;
    };
  }, [lists, groups]);

  // The host's own keeping of some of the calendar's data: see plan-storage.
  const planStorage = React.useContext(TodoPlanStorageContext);
  const hostOptions = React.useMemo(() => planStorage?.initOptions?.(), [planStorage]);
  const hostOptionsRef = React.useRef(hostOptions);
  hostOptionsRef.current = hostOptions;

  /** Cmd+Z takes back this change next. The calendar's script keeps a history
      of its own, and is told, so that one press takes back only the newest. */
  const registerUndo = React.useCallback((undo: () => void) => {
    window.PlanModule?.noteHostUndo?.(true);
    eventToTodoRef.current.registerUndo?.(() => {
      window.PlanModule?.noteHostUndo?.(false);
      undo();
    });
  }, []);

  // An event dragged to another time: on the board at once, then on Google.
  const moveEventNow = React.useCallback(
    (request: CalendarMoveRequest, sendUpdates: "all" | "none") => {
      const update = hostOptionsRef.current?.onUpdateCalendarEvent;
      if (!update) return;
      const run = (move: CalendarMoveRequest) => {
        forgetSeries(move.event.recurringEventId);
        return runCalendarEventMove({
          ...move,
          sendUpdates,
          update,
          upsert: (payload) => {
            window.PlanModule?.upsertCalendarEvent?.(payload);
          },
          resync: () => {
            void window.PlanModule?.syncCalendars?.(true);
          },
        });
      };
      const moved = run(request);
      const from = placeOfEvent(request.event);
      // The following events are a series of their own now: a drag back does not join the two.
      if (!from || request.scope === "following") return;
      registerUndo(() => {
        // Not before the move is on Google: the two would cross.
        void moved.then((done) => {
          if (done) void run({ ...request, event: { ...request.event, startDate: request.to.dateKey }, to: from });
        });
      });
    },
    [registerUndo]
  );

  // Guests hear about a new time: ask first.
  const requestMove = React.useCallback(
    (request: CalendarMoveRequest) => {
      if (otherGuests(request.event).length > 0) setMoveRequest(request);
      else moveEventNow(request, "none");
    },
    [moveEventNow]
  );

  // Off the board at once, with Undo: from the Delete key, the menu and the card.
  const langRef = React.useRef(lang);
  langRef.current = lang;
  const deleteEventNow = React.useCallback(
    (event: CalendarOpenedEvent, scope: SeriesScope, sendUpdates?: "all" | "none") => {
      deleteEventWithUndo({
        event,
        scope,
        sendUpdates: sendUpdates ?? (event.attendees.length > 0 ? "all" : "none"),
        host: hostOptionsRef.current,
        registerUndo,
        lang: langRef.current,
      });
    },
    [registerUndo]
  );

  const copyEventNow = React.useCallback(
    (event: CalendarOpenedEvent, to: EventCopyTarget | null) =>
      copyEvent({
        event,
        to,
        accounts: calendarAccountsRef.current,
        fallback: pickDefaultWriteCalendar(
          writableChoicesFrom(calendarAccountsRef.current),
          loadDefaultWriteCalendar(),
          calendarDefaultsRef.current
        ),
        host: hostOptionsRef.current,
        registerUndo,
        lang: langRef.current,
      }),
    [registerUndo]
  );

  // An event made a to-do: the task first, then the event off its calendar.
  const makeTodoOfEvent = React.useCallback((event: CalendarOpenedEvent, dateKey?: string) => {
    const make = eventToTodoRef.current.make;
    void convertEventToTodo({
      // Dropped on a day's Due row: due on that day, with no time. From
      // the card, in place: the to-do keeps the event's day and time.
      event: dateKey ? { ...event, startDate: dateKey, endDate: dateKey, isAllDay: true } : event,
      original: event,
      accounts: calendarAccountsRef.current,
      host: hostOptionsRef.current,
      // Dropped on a day: the new to-do goes first in that day's Due row,
      // so the reader sees that it landed there.
      make:
        make && dateKey
          ? async (todo) => {
              const id = await make(todo);
              if (id) window.PlanModule?.putTaskFirst?.(id, dateKey);
              return id;
            }
          : make,
      // Read when Undo runs, not now: the board's delete finds the task in
      // the tasks it has, and the one it has now is from before this task
      // was made. With that one, Undo made the event again and left the task.
      remove: (taskId) => eventToTodoRef.current.remove?.(taskId),
      registerUndo,
      lang,
    });
    setEventPopover(null);
  }, [lang, registerUndo]);

  // A to-do made an event: the event form, filled from the to-do. The
  // to-do goes when the event is on its calendar (todoBecameEvent).
  const todoEventRef = React.useRef({ tasks, mePersonId, done: onTodoBecameEvent });
  todoEventRef.current = { tasks, mePersonId, done: onTodoBecameEvent };
  // The form's calendars and defaults are read again when it opens; the
  // readers are declared below.
  const eventFormLoadRef = React.useRef<() => void>(() => {});
  const todoCanBeEvent = React.useCallback((taskId: string) => {
    const now = todoEventRef.current;
    const task = now.tasks.find((each) => each.id === taskId);
    if (!task || !now.done || !hostOptionsRef.current?.onCreateCalendarEvent) return null;
    return canMakeEventOfTodo(task, now.tasks, now.mePersonId ? [now.mePersonId] : []) ? task : null;
  }, []);
  const openEventOfTodo = React.useCallback(
    (taskId: string, anchor: CalendarTaskAnchor, dateKey?: string) => {
      const task = todoCanBeEvent(taskId);
      if (!task) return;
      const from = eventOfTodo(task, dateKey ? { dateKey, isAllDay: true } : undefined);
      setEventPopover({
        mode: "create",
        dateKey: from.dateKey,
        startMinutes: from.startMinutes,
        endMinutes: from.endMinutes,
        isAllDay: from.isAllDay,
        initialKind: "event",
        seed: { taskId, title: from.title, description: from.description },
        anchor,
      });
      eventFormLoadRef.current();
    },
    [todoCanBeEvent]
  );
  // "Make an event" in a task's card (todo-calendar-popover.tsx).
  React.useEffect(() => {
    const onAsk = (event: Event) => {
      const detail = (event as CustomEvent<{ taskId: string; anchor: CalendarTaskAnchor }>).detail;
      if (detail) openEventOfTodo(detail.taskId, detail.anchor);
    };
    window.addEventListener(TODO_TO_EVENT, onAsk);
    return () => window.removeEventListener(TODO_TO_EVENT, onAsk);
  }, [openEventOfTodo]);
  const todoBecameEvent = (
    taskId: string,
    eventId: string,
    target: { accountEmail: string; calendarId: string }
  ) => {
    onTodoBecameEvent?.(taskId, async () => {
      window.PlanModule?.removeCalendarEvent?.(eventId);
      await hostOptionsRef.current?.onDeleteCalendarEvent?.({ ...target, eventId, sendUpdates: "none" });
    });
  };

  const answerSeries = (scope: SeriesScope | null) => {
    const asked = seriesAsk;
    setSeriesAsk(null);
    if (!asked || !scope) return;
    if (asked.kind === "delete") deleteEventNow(asked.event, scope);
    else requestMove({ event: asked.event, to: asked.to, scope });
  };

  const refreshCalendarAccounts = React.useCallback(async () => {
    const list = hostOptionsRef.current?.onListCalendarChoices;
    if (!list) return;
    setLoadingAccounts(true);
    try {
      const next = await list();
      setCalendarAccounts(next);
    } catch (err) {
      console.warn("[TodoPlannerView] Failed to load calendar accounts:", err);
    } finally {
      setLoadingAccounts(false);
    }
  }, []);

  const loadCalendarDefaults = React.useCallback(async () => {
    const loader = hostOptionsRef.current?.onLoadCalendarDefaults;
    if (!loader) return;
    try {
      const next = await loader();
      if (next) setCalendarDefaults(next);
    } catch {
      // Optional enhancement only.
    }
  }, []);
  eventFormLoadRef.current = () => {
    void refreshCalendarAccounts();
    void loadCalendarDefaults();
  };

  // Allow CalendarNewTask's "Event" tab to open the event popover at the same slot.
  React.useEffect(() => {
    const onOpenNewEvent = (e: Event) => {
      const detail = (e as CustomEvent<CalendarTaskRequest & { title?: string }>).detail;
      if (!detail) return;
      setEventPopover({
        mode: "create",
        dateKey: detail.dateKey,
        startMinutes: detail.startMinutes,
        anchor: detail.anchor,
        title: detail.title,
      });
      void refreshCalendarAccounts();
      void loadCalendarDefaults();
    };
    window.addEventListener("dh-calendar-open-new-event", onOpenNewEvent);
    return () => window.removeEventListener("dh-calendar-open-new-event", onOpenNewEvent);
  }, [refreshCalendarAccounts, loadCalendarDefaults]);

  React.useEffect(() => {
    let cancelled = false;
    let stopKeeping: (() => void) | null = null;
    // The host's calendar (the Planner's team calendar), or To-Do's own.
    const prefix = planStorage?.storagePrefix ?? STORAGE_PREFIX;

    installCalendarFetch();
    const styles = loadStylesheet(`${ASSET_BASE}/plan.css`);

    void (async () => {
      try {
        await Promise.all([ensureCalendarScriptsLoaded(), styles]);
        // Before the calendar reads localStorage: the host's copy goes in.
        await planStorage?.prepare(prefix);
        if (cancelled || !containerRef.current || !window.PlanModule) return;
        const resolvedHost = planStorage?.initOptions?.();
        hostOptionsRef.current = resolvedHost;
        // The calendars a new event can go to, loaded now, so the first new
        // event knows its calendar, and its colour, from the first frame.
        void refreshCalendarAccounts();
        void loadCalendarDefaults();
        window.PlanModule.init(containerRef.current, {
          // The host's calendars and layers first: the board's own
          // options below are the same in every host.
          ...resolvedHost,
          storagePrefix: prefix,
          language: lang,
          people: peopleRef.current,
          tasks: tasksRef.current,
          taskLists: calendarListsRef.current,
          linkableTasks: linkableRef.current,
          mePersonId: meRef.current,
          onTaskDueChange: (taskId: string, dateKey: string) =>
            onTaskDueChangeRef.current(taskId, dateKey),
          onTaskTimeChange: (taskId: string, change: CalendarTimeChange) =>
            onTaskTimeChangeRef.current(taskId, change),
          onTaskReorder: (dateKey: string, taskIds: string[]) =>
            onTaskReorderRef.current(dateKey, taskIds),
          onTaskOpen: (taskId: string, anchor: CalendarTaskAnchor) => {
            setEventPopover(null);
            onTaskOpenRef.current(taskId, anchor);
          },
          onDayTasksOpen: (request: CalendarDayRequest) => onDayTasksOpenRef.current(request),
          onDayTasksClose: () => onDayTasksCloseRef.current(),
          onTaskCreate: (request: CalendarTaskRequest) => {
            setEventPopover(null);
            onTaskCreateRef.current(request);
          },
          onEventOpen: function open(event: CalendarOpenedEvent, anchor: CalendarTaskAnchor) {
            if (afterSaved(event, (saved) => open(saved, anchor))) return;
            setEventPopover({ mode: "view", event, anchor });
            void refreshCalendarAccounts();
            void loadCalendarDefaults();
          },
          // The reader's own Months mark, from an event's menu or card.
          onEventMark: resolvedHost?.onSetCalendarEventMark
            ? async (input: SetCalendarEventMarkInput) => {
                const marker = hostOptionsRef.current?.onSetCalendarEventMark;
                const accounts = calendarAccountsRef.current;
                const email = input.accountEmail.toLowerCase();
                const writable =
                  accounts.length === 0 ||
                  accounts.some(
                    (a) =>
                      a.email.toLowerCase() === email &&
                      a.calendars.some((c) => c.id === input.calendarId && c.writable)
                  );
                if (!marker || !writable) {
                  toast.info("This calendar is read-only.");
                  throw new Error("This calendar is read-only");
                }
                try {
                  await marker(input);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not change Show in Months view.");
                  throw err;
                }
              }
            : undefined,
          onEventDelete: resolvedHost?.onDeleteCalendarEvent
            ? function remove(event: CalendarOpenedEvent) {
                const deleter = hostOptionsRef.current?.onDeleteCalendarEvent;
                if (!deleter) return;
                if (afterSaved(event, remove)) return;
                if (!isWritableGoogleCalendar(event, calendarAccountsRef.current)) {
                  toast.info("This calendar is read-only.");
                  return;
                }
                if (!canModifyEventDetails(event)) {
                  toast.info("Open this event to decline or remove it from your calendar.");
                  return;
                }
                setEventPopover((open) =>
                  open?.mode === "view" && open.event.eventId === event.eventId ? null : open
                );
                // A repeating event: this one, or all of them?
                if (event.recurringEventId) setSeriesAsk({ kind: "delete", event });
                else deleteEventNow(event, "one");
              }
            : undefined,
          onEventCopy: resolvedHost?.onCreateCalendarEvent ? copyEventNow : undefined,
          onEventMove: resolvedHost?.onUpdateCalendarEvent
            ? function move(event: CalendarOpenedEvent, to: CalendarEventMoveTarget) {
                if (afterSaved(event, (saved) => move(saved, to))) return;
                if (!isWritableGoogleCalendar(event, calendarAccountsRef.current)) {
                  toast.info("This calendar is read-only.");
                  return;
                }
                if (!canModifyEventDetails(event)) {
                  toast.info("Only the organizer can edit this event.");
                  return;
                }
                setEventPopover(null);
                // A repeating event: this one, or all of them?
                if (event.recurringEventId) setSeriesAsk({ kind: "move", event, to });
                else requestMove({ event, to });
              }
            : undefined,
          canTaskBeEvent: (taskId: string) => Boolean(todoCanBeEvent(taskId)),
          onTaskToEvent: (taskId: string, dateKey: string, anchor: CalendarTaskAnchor) =>
            openEventOfTodo(taskId, anchor, dateKey),
          onEventToTask:
            resolvedHost?.onDeleteCalendarEvent && eventToTodoRef.current.make
              ? (event: CalendarOpenedEvent, dateKey: string) => makeTodoOfEvent(event, dateKey)
              : undefined,
          onEventCreate: resolvedHost?.onCreateCalendarEvent
            ? (request) => {
                window.dispatchEvent(new CustomEvent("plan-calendar-card-open"));
                setEventPopover({
                  mode: "create",
                  dateKey: request.dateKey,
                  endDateKey: request.endDateKey ?? null,
                  startMinutes: request.startMinutes,
                  endMinutes: request.endMinutes ?? null,
                  isAllDay: request.isAllDay ?? false,
                  initialKind: request.initialKind ?? "event",
                  marked: request.marked === true,
                  anchor: request.anchor,
                });
                void refreshCalendarAccounts();
                void loadCalendarDefaults();
              }
            : undefined,
          onTaskComplete: (taskId: string, completed: boolean) =>
            onTaskCompleteRef.current(taskId, completed),
          onOpenSettings: onOpenSettings ? () => onOpenSettingsRef.current?.() : undefined,
          onAddPerson: async (name: string) => {
            const person = await onAddPersonRef.current(name);
            return person ? toPlannerPeople([person])[0] : null;
          },
          // A second press on the card's button puts the menu away.
          onPickGoalPerson: (request) =>
            setGoalPick((open) =>
              !request || open?.request.anchorEl === request.anchorEl
                ? null
                : goalPickOf(request)
            ),
        });
        stopKeeping = planStorage?.start(prefix) ?? null;
      } catch (err) {
        console.error("[TodoPlannerView] Failed to initialise calendar:", err);
      }
    })();

    return () => {
      cancelled = true;
      stopKeeping?.();
      setEventPopover(null);
      try {
        window.PlanModule?.destroy();
      } catch (err) {
        console.error("[TodoPlannerView] destroy failed:", err);
      }
    };
  }, [lang, planStorage, refreshCalendarAccounts, loadCalendarDefaults, moveEventNow, copyEventNow]);

  // plan.css scopes every calendar rule under #plan-mode.
  // People for the event box's guest field: the guests of the events on
  // the board, then the host's (the Planner: its CRM contacts).
  const suggestInvitees = React.useCallback(async (query: string): Promise<CalendarInvitee[]> => {
    const q = query.toLowerCase();
    const known = (window.PlanModule?.knownGuests?.() ?? []).filter((p) =>
      `${p.name ?? ""} ${p.email}`.toLowerCase().includes(q)
    );
    const fromHost = (await hostOptionsRef.current?.onSuggestInvitees?.(query)) ?? [];
    const seen = new Set<string>();
    return [...known, ...fromHost].filter((p) => {
      const key = p.email.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, []);

  return (
    <>
      <div id="plan-mode" ref={containerRef} className="todo-plan-view" />
      {eventPopover ? (
        <CalendarEventPopover
          key={
            eventPopover.mode === "create"
              ? `create-${eventPopover.initialKind ?? "event"}-${eventPopover.dateKey}-${eventPopover.endDateKey ?? ""}-${eventPopover.startMinutes ?? "day"}-${eventPopover.endMinutes ?? ""}-${eventPopover.seed?.taskId ?? ""}`
              : `view-${eventPopover.event.itemId}`
          }
          state={eventPopover}
          accounts={calendarAccounts}
          loadingAccounts={loadingAccounts}
          calendarDefaults={calendarDefaults}
          renderCreateTodo={renderCreateTodo}
          onClose={() => setEventPopover(null)}
          onCreate={hostOptionsRef.current?.onCreateCalendarEvent}
          onUpdate={hostOptionsRef.current?.onUpdateCalendarEvent}
          onDelete={hostOptionsRef.current?.onDeleteCalendarEvent}
          onDeleteEvent={deleteEventNow}
          onSetMark={hostOptionsRef.current?.onSetCalendarEventMark}
          onToggleMonthsMark={
            hostOptionsRef.current?.onSetCalendarEventMark
              ? async (event, on) => {
                  await window.PlanModule?.setEventMonthsMark?.(
                    { eventId: event.eventId, calendarSourceId: event.calendarSourceId },
                    on
                  );
                }
              : undefined
          }
          onReadSeries={hostOptionsRef.current?.onReadCalendarSeries}
          onCreatedFromTodo={todoBecameEvent}
          onMakeTodo={
            eventPopover.mode === "view" &&
            onEventToTodo &&
            hostOptionsRef.current?.onDeleteCalendarEvent &&
            canMakeTodoOfEvent(eventPopover.event, calendarAccounts)
              ? () => makeTodoOfEvent((eventPopover as { event: CalendarOpenedEvent }).event)
              : undefined
          }
          onConnectGoogleCalendar={
            hostOptionsRef.current?.onConnectGoogleCalendar
              ? async () => {
                  await hostOptionsRef.current?.onConnectGoogleCalendar?.();
                  await refreshCalendarAccounts();
                }
              : undefined
          }
          onDraftChange={(draft) => {
            window.PlanModule?.setEventDraft?.(draft);
          }}
          calendarColor={boardCalendarColor}
          calendarOrder={boardCalendarOrder}
          onSuggestInvitees={suggestInvitees}
          onOptimisticUpsert={(payload) =>
            window.PlanModule?.upsertCalendarEvent?.(payload) ?? false
          }
          onOptimisticRemove={(eventId, seriesId) => {
            window.PlanModule?.removeCalendarEvent?.(eventId, seriesId);
          }}
          onBackgroundSync={() => {
            void window.PlanModule?.syncCalendars?.(true);
          }}
          lang={lang}
        />
      ) : null}
      <SeriesQuestion
        ask={seriesAsk?.kind ?? null}
        title={seriesAsk?.event.title ?? ""}
        tx={(en, da) => (lang === "da" ? da : en)}
        onChoose={answerSeries}
      />
      {moveRequest ? (
        <CalendarMoveConfirm
          request={moveRequest}
          onChoose={(sendUpdates) => {
            const request = moveRequest;
            setMoveRequest(null);
            if (sendUpdates) moveEventNow(request, sendUpdates);
          }}
        />
      ) : null}
      {/* Who a goal is for: the menu a task is assigned from. A goal can be
          for several people, so the menu stays open and each name goes on or
          off, the way it does for a task. */}
      <TaskAssignMenu
        open={goalPick != null}
        anchorEl={goalPick?.request.anchorEl ?? null}
        people={people}
        assigneeIds={goalPick?.people ?? []}
        t={t}
        onToggle={(personId) => {
          if (!goalPick) return;
          const next = goalPick.people.includes(personId)
            ? goalPick.people.filter((other) => other !== personId)
            : [...goalPick.people, personId];
          goalPick.request.onPick(next);
          setGoalPick({ ...goalPick, people: next });
        }}
        onEditPeople={() => {
          goalPick?.request.onLeave();
          setGoalPick(null);
          onEditPeople();
        }}
        onClose={() => setGoalPick(null)}
      />
    </>
  );
}
