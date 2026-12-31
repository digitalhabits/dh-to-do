"use client";

import * as React from "react";
import { toast } from "sonner";
import { calendarBoxEdges, calendarZoom } from "@/lib/todo/calendar-box";
import { AlertField, useEventAlert } from "@/components/todo/calendar-event-alert";
import { BusyField, PrivateCheck, useEventBusy } from "@/components/todo/calendar-event-busy";
import { CreateKindTabs } from "@/components/todo/calendar-kind-tabs";
import { CalendarDateField } from "@/components/todo/calendar-date-field";
import { NotesLinks } from "@/components/todo/calendar-notes-links";
import { clockInUse, readEventMinutes } from "@/lib/todo/calendar-prefs";
import {
  daysBetween,
  endAfter,
  lastDayFor,
  plusDays,
  withStart,
  type EventTimes,
} from "@/lib/todo/calendar-event-times";
import { CalendarTimeField } from "@/components/todo/calendar-time-field";
import type { CalendarTaskAnchor } from "@/components/todo/TodoPlannerView";
import {
  canMoveAcrossAccounts,
  guestsStayError,
  isOtherAccount,
  moveToOtherAccount,
  notePendingCreate,
  toLocalOptimisticBoardEvent,
} from "@/components/todo/calendar-event-moves";
import {
  ConnectGoogleCalendarBox,
  ReadOnlyEventBody,
  RsvpRow,
  resolvePopoverPermissions,
  submitEventRsvp,
} from "@/components/todo/calendar-event-readonly";
import {
  detectVideoLink,
  loadDefaultWriteCalendar,
  type DefaultWriteCalendar,
  loadLocationPresets,
  calendarViewZone,
  minutesToTimeInput,
  parseAttendeeInput,
  pickDefaultWriteCalendar,
  saveDefaultWriteCalendar,
  saveLocationPresets,
  suggestPresetLabel,
  timeInputToMinutes,
  uniqueEmails,
  type CalendarEventAttendee,
  type CalendarEventDefaults,
  type CalendarEventDraft,
  type CalendarLocationPreset,
  type CalendarOpenedEvent,
  type CalendarRsvpStatus,
  type CreateCalendarEventInput,
  type DeleteCalendarEventInput,
  type SetCalendarEventMarkInput,
  type UpdateCalendarEventInput,
} from "@/lib/todo/calendar-events";
import { AttendeesSection, useKeepInWindow, type InviteeSuggest } from "@/components/todo/calendar-invitees";
import {
  CalendarPickerRow,
  useCalendarColors,
  type CalendarColorLookup,
  type WritableCalendarChoice,
} from "@/components/todo/calendar-picker-select";
import { TimeZoneSelect } from "@/components/todo/calendar-time-zone-select";
import type { CalendarBoardEvent, PickableAccount } from "@/lib/todo/calendar-types";
import type { TodoLang } from "@/lib/todo/i18n";
import { eventNotesHtml } from "@/lib/todo/calendar-convert";
import { hoursForCalendarTodo } from "@/lib/todo/calendar-todo-hours";
import { useEventLiveDraft } from "@/components/todo/use-event-live-draft";
import { LocationLinksSection } from "@/components/todo/calendar-location-links";
import {
  forgetSeries,
  RepeatField,
  SeriesQuestion,
  type SeriesScope,
  useEventRepeat,
  type ReadSeries,
} from "@/components/todo/calendar-event-repeat";
import {
  EventFormFooter,
  GuestsQuestion,
  useEventChanged,
  useSaveFlow,
} from "@/components/todo/calendar-event-save-flow";

export type CalendarEventLiveDraft = {
  title: string;
  dateKey: string;
  endDateKey?: string | null;
  startMinutes: number | null;
  endMinutes?: number | null;
  isAllDay: boolean;
  accountEmail?: string | null;
  providerCalendarId?: string | null;
  /** The picked calendar's colour, when known. */
  color?: string | null;
  /**
   * The event being changed, by its id: the calendar draws the draft in
   * its place. Absent for an event being made.
   */
  replacesEventUid?: string | null;
};

export type CalendarCreateTodoRequest = {
  dateKey: string;
  startMinutes: number | null;
  endMinutes?: number | null;
  anchor: CalendarTaskAnchor;
  /** The words of the event form, for the to-do to start with. */
  name?: string;
  notesHtml?: string;
  /** Told the to-do's name as it is typed: the event form keeps it too. */
  onNameChange?: (name: string) => void;
};

export type CalendarEventPopoverState =
  | {
      mode: "create";
      dateKey: string;
      endDateKey?: string | null;
      startMinutes: number | null;
      endMinutes?: number | null;
      isAllDay?: boolean;
      initialKind?: "event" | "todo";
      /** Made in Months: the description starts with the board's mark. */
      marked?: boolean;
      /** The name typed in the add-task box before "Event" was picked. */
      title?: string;
      /** A to-do that is made an event: the form starts with its name and notes. */
      seed?: { taskId: string; title: string; description: string };
      anchor: CalendarTaskAnchor;
    }
  | {
      mode: "view";
      event: CalendarOpenedEvent;
      anchor: CalendarTaskAnchor;
    };

export type { CalendarColorLookup };

const MARKER_PREFIX_RE = /^((?:redd-do|dh-to-do)[\s:,-]*)/i;
/** Room for a date with its year beside the times and "All day". */
const POPOVER_WIDTH = 412;
/** "12:45 pm" is wider than "12:45". */
const POPOVER_WIDTH_12_HOURS = 468;
const POPOVER_MAX_ESTIMATED_HEIGHT = 540;

/** Whether saving makes an event: a new one, or this one again in another account. */
function madeAsNew(from: DefaultWriteCalendar | null, to: DefaultWriteCalendar): boolean {
  return !from || isOtherAccount(from, to);
}

/** Whether the box starts on: as made in Months, or by either mark. */
function startsInMonths(state: CalendarEventPopoverState, markerPrefix: string): boolean {
  if (state.mode === "create") return state.marked === true;
  return Boolean(markerPrefix) || state.event.monthsMark === true;
}

/**
 * "Show in Months view" on an invitation's card: changed at once, by the
 * reader's private mark. Absent where the reader cannot write the calendar.
 */
function invitationMonthsMark(input: {
  opened: CalendarOpenedEvent;
  calendarWritable: boolean;
  markerPrefix: string;
  checked: boolean;
  setChecked: (next: boolean) => void;
  toggle?: (event: CalendarOpenedEvent, on: boolean) => Promise<void>;
}): { checked: boolean; locked: boolean; onChange: (next: boolean) => void } | undefined {
  const { opened, toggle, setChecked } = input;
  if (!input.calendarWritable || opened.calendarKind !== "google" || !toggle) return undefined;
  return {
    checked: input.checked,
    // The older mark is in the organizer's words: not the reader's to change.
    locked: Boolean(input.markerPrefix),
    onChange: (next) => {
      setChecked(next);
      toggle(opened, next).catch(() => setChecked(!next));
    },
  };
}

export function writableChoicesFrom(accounts: PickableAccount[]): WritableCalendarChoice[] {
  const out: WritableCalendarChoice[] = [];
  for (const account of accounts) {
    for (const cal of account.calendars) {
      if (cal.writable) {
        out.push({
          accountEmail: account.email,
          ...(account.label ? { accountLabel: account.label } : null),
          calendarId: cal.id,
          name: cal.name,
          primary: cal.primary,
          ...(cal.color ? { color: cal.color } : null),
        });
      }
    }
  }
  return out;
}

/** The times of a new event: from the start given, or else a good guess. */
function defaultStartTime(dateKey: string, startMinutes: number | null): { start: string; end: string } {
  const from = (start: string) => ({ start, end: endAfter(dateKey, start, readEventMinutes()).endTime });
  if (startMinutes != null) return from(minutesToTimeInput(startMinutes));
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
  if (dateKey === todayKey) {
    return from(minutesToTimeInput(Math.min(now.getHours() + 1, 23) * 60));
  }
  return from("09:00");
}

/** The last day the form starts with: a new event can go past midnight. */
function initialEndDate(state: CalendarEventPopoverState, times: { start: string; end: string }): string {
  if (state.mode === "view") return state.event.endDate;
  const endDate = state.endDateKey || state.dateKey;
  if (state.isAllDay) return endDate;
  return lastDayFor({ startDate: state.dateKey, startTime: times.start, endDate, endTime: times.end });
}

/** The name and notes the form starts with: the opened event's, or those
    of the to-do that is made an event (state.seed). */
function initialWords(state: CalendarEventPopoverState): { title: string; description: string; taskId: string | null } {
  if (state.mode === "view") return { title: state.event.title, description: state.event.description, taskId: null };
  return {
    title: state.seed?.title ?? state.title ?? "",
    description: state.seed?.description ?? "",
    taskId: state.seed?.taskId ?? null,
  };
}

function initialEventTimes(state: CalendarEventPopoverState): { start: string; end: string } {
  if (state.mode === "create") {
    if (state.startMinutes != null && state.endMinutes != null && state.endMinutes > state.startMinutes) {
      return {
        start: minutesToTimeInput(state.startMinutes),
        // Down to the foot of the day is midnight, not a minute before it.
        end: state.endMinutes >= 24 * 60 ? "00:00" : minutesToTimeInput(state.endMinutes),
      };
    }
    return defaultStartTime(state.dateKey, state.startMinutes);
  }
  const ev = state.event;
  const start = ev.startMinutes != null ? minutesToTimeInput(ev.startMinutes) : "09:00";
  const end =
    ev.endMinutes != null
      ? minutesToTimeInput(ev.endMinutes)
      : ev.startMinutes != null
        ? endAfter(ev.startDate, start, 60).endTime
        : "10:00";
  return { start, end };
}

/**
 * The anchor is in the window's pixels. The popover is inside the zoomed box,
 * so its place is in the box's own pixels: everything is divided by the
 * zoom. Without that, at 130% it opened far from its place and ran off the
 * right edge of the window.
 */
function placeEventPopover(at: CalendarTaskAnchor, zoom = 1): React.CSSProperties {
  // The right edge of the Calendar's box, not of the window: beside other
  // tiles the Calendar is narrower, and the card ran out under the next tile.
  const edges = calendarBoxEdges();
  const pad = 12;
  const minLeft = edges.left / zoom + pad;
  const vw = edges.right / zoom;
  const vh = (typeof window === "undefined" ? 800 : window.innerHeight) / zoom;
  const anchor = {
    left: at.left / zoom,
    right: at.right / zoom,
    top: at.top / zoom,
    bottom: at.bottom / zoom,
    below: at.below,
  };
  const width = Math.min(clockInUse() === "12" ? POPOVER_WIDTH_12_HOURS : POPOVER_WIDTH, vw - minLeft - pad);

  if (anchor.below) {
    // Its right edge under the button's, as a menu of the button.
    const left = Math.max(minLeft, Math.min(anchor.right - width, vw - width - pad));
    return { left: Math.round(left), top: Math.round(anchor.bottom + 8), width };
  }

  let left = anchor.right + 10;
  if (left + width > vw - pad) {
    const onLeft = anchor.left - width - 10;
    if (onLeft >= minLeft) left = onLeft;
    else left = Math.max(minLeft, Math.min(anchor.left, vw - width - pad));
  }

  let top = anchor.top - 12;
  if (top + POPOVER_MAX_ESTIMATED_HEIGHT > vh - pad) {
    top = Math.max(pad, vh - POPOVER_MAX_ESTIMATED_HEIGHT - pad);
  }
  if (top < pad) top = pad;

  return { left: Math.round(left), top: Math.round(top), width };
}

/** The reader's language, for every part of the popover. */
const PopoverLang = React.createContext<TodoLang>("en");

/** The English or the Danish words, by the reader's language. */
type Tx = (en: string, da: string) => string;

function useTx(): Tx {
  const lang = React.useContext(PopoverLang);
  return React.useCallback((en: string, da: string) => (lang === "da" ? da : en), [lang]);
}

/** Nothing written in the form: a click outside puts it away and makes no event. */
function nothingWritten(words: string[], guests: CalendarEventAttendee[]): boolean {
  return guests.length === 0 && !words.some((text) => text.trim());
}

// Open, these take Escape: the form stays. Some of the menus are drawn in
// the form, but Escape there closes only the menu.
const PORTAL_MENU_SELECTOR = [
  ".todo-menu-portal-root",
  ".assign-menu-portal-root",
  ".due-popover",
  ".cal-ev-time-columns",
  ".cal-ev-cal-menu",
  ".cal-ev-zone-menu",
  ".cal-ev-guest-menu",
].join(", ");

function WhenInputsSection({
  isAllDay,
  startDate,
  endDate,
  startTime,
  endTime,
  onStartDateChange,
  onEndDateChange,
  onStartTimeChange,
  onEndTimeChange,
  onAllDayChange,
  timeZone,
  onTimeZoneChange,
}: {
  timeZone: string;
  onTimeZoneChange: (next: string) => void;
  isAllDay: boolean;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  onStartDateChange: (next: string) => void;
  onEndDateChange: (next: string) => void;
  onStartTimeChange: (next: string) => void;
  onEndTimeChange: (next: string) => void;
  onAllDayChange: (next: boolean) => void;
}) {
  const tx = useTx();
  const lang = React.useContext(PopoverLang);
  return (
    <div className="cal-ev-when-block">
      <div className="cal-ev-when-top">
        <CalendarDateField
          lang={lang}
          value={startDate}
          onChange={onStartDateChange}
          label={tx("Start date", "Startdato")}
        />
        {isAllDay ? (
          <>
            <span className="cal-ev-dash">–</span>
            <CalendarDateField
          lang={lang}
              value={endDate}
              min={startDate}
              onChange={onEndDateChange}
              label={tx("End date", "Slutdato")}
            />
          </>
        ) : (
          <>
            <CalendarTimeField
              value={startTime}
              onChange={onStartTimeChange}
              label={tx("Start time", "Starttid")}
            />
            <span className="cal-ev-dash">–</span>
            <CalendarTimeField
              value={endTime}
              onChange={onEndTimeChange}
              label={tx("End time", "Sluttid")}
            />
          </>
        )}
        {/* At the end of the row: it says if there are times at all, and
            it stays there when they go. */}
        <label className="cal-ev-check-inline cal-ev-all-day">
          <input
            type="checkbox"
            checked={isAllDay}
            onChange={(e) => onAllDayChange(e.target.checked)}
          />
          {/* Danish: the short form, so that the date beside it is not cut. */}
          <span>{tx("All day", "Hel dag")}</span>
        </label>
      </div>
      {isAllDay ? null : (
        <div className="cal-ev-when-foot">
          <TimeZoneSelect value={timeZone} onChange={onTimeZoneChange} lang={lang} />
          {/* Past midnight: the day it ends. A press picks a later one. */}
          {endDate !== startDate ? (
            <span className="cal-ev-ends">
              {tx("Ends", "Slutter")}
              <CalendarDateField
          lang={lang}
                value={endDate}
                min={startDate}
                onChange={onEndDateChange}
                label={tx("End date", "Slutdato")}
              />
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}

function useDismissOnOutsideAndEscape(
  popoverRef: React.RefObject<HTMLDivElement | null>,
  /** A press outside the card: an opened event's changes are saved. */
  onOutside: () => void,
  /** Escape, or another card opened: closed with nothing saved. */
  onClose: () => void
) {
  React.useEffect(() => {
    const swallowCanvasPress = () => {
      const swallow = (event: MouseEvent) => {
        event.stopPropagation();
        event.preventDefault();
      };
      window.addEventListener("mousedown", swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("mousedown", swallow, true), 150);
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || popoverRef.current?.contains(target)) return;
      if (target.closest?.(PORTAL_MENU_SELECTOR)) return;
      if (target.closest(".calendar-guests-question")) return;
      if (target.closest("#plan-mode")) swallowCanvasPress();
      onOutside();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (document.querySelector(PORTAL_MENU_SELECTOR)) return;
        e.stopPropagation();
        onClose();
      }
    };
    const onPlanCardOpen = () => onClose();
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("plan-calendar-card-open", onPlanCardOpen);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("plan-calendar-card-open", onPlanCardOpen);
    };
  }, [popoverRef, onOutside, onClose]);
}

/** The form is shown, not the read-only card or the box to connect a
    calendar: the event can be changed. */
function showsForm(canEdit: boolean, opened: unknown, needsCalendarConnect: boolean): boolean {
  if (!canEdit && opened) return false;
  return !needsCalendarConnect;
}

function EventPopoverHeader({
  swatchColor,
  canEdit,
  titleRef,
  title,
  openedTitle,
  onTitleChange,
  calendarPicker,
}: {
  /** Editing: the calendar's dot at the right of the title, in place of
      the square before it (as Apple's Calendar has it). */
  calendarPicker?: React.ReactNode;
  swatchColor: string;
  canEdit: boolean;
  titleRef: React.RefObject<HTMLTextAreaElement | null>;
  title: string;
  openedTitle?: string;
  onTitleChange: (next: string) => void;
}) {
  const tx = useTx();
  // The title's box is as tall as its words: a long title is on more lines,
  // as in Apple's Calendar, not cut at the box's end.
  React.useLayoutEffect(() => {
    const box = titleRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  }, [title, canEdit, titleRef]);
  return (
    <>
      <div className="cal-ev-head">
        {canEdit ? (
          <textarea
            ref={titleRef}
            rows={1}
            className="cal-ev-title-input"
            placeholder={tx("Event title", "Titel")}
            value={title}
            // One title, not lines of text: Enter saves, as in a one-line box.
            onChange={(e) => onTitleChange(e.target.value.replace(/\s*\n\s*/g, " "))}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
            maxLength={300}
          />
        ) : (
          <div className="cal-ev-title-static">
            {openedTitle || tx("Untitled event", "Begivenhed uden titel")}
          </div>
        )}
        {/* An event the reader cannot change: the mark of its calendar is
            in the same place as the picker of one the reader can change. */}
        {calendarPicker ?? (
          <span className="cal-ev-cal-static" aria-hidden="true">
            <span className="cal-ev-cal-dot" style={{ background: swatchColor }} />
          </span>
        )}
      </div>

    </>
  );
}

export function CalendarEventPopover({
  state,
  accounts,
  loadingAccounts,
  calendarDefaults,
  renderCreateTodo,
  onClose,
  onCreate,
  onUpdate,
  onDelete,
  onDeleteEvent,
  onSetMark,
  onToggleMonthsMark,
  onConnectGoogleCalendar,
  onReadSeries,
  onMakeTodo,
  onCreatedFromTodo,
  onDraftChange,
  onSuggestInvitees,
  calendarColor,
  calendarOrder,
  onOptimisticUpsert,
  onOptimisticRemove,
  onBackgroundSync,
  lang = "en",
}: {
  state: CalendarEventPopoverState;
  accounts: PickableAccount[];
  loadingAccounts: boolean;
  calendarDefaults: CalendarEventDefaults | null;
  renderCreateTodo?: (request: CalendarCreateTodoRequest, onClose: () => void) => React.ReactNode;
  onClose: () => void;
  onCreate?: (input: CreateCalendarEventInput) => Promise<CalendarBoardEvent>;
  onUpdate?: (input: UpdateCalendarEventInput) => Promise<CalendarBoardEvent>;
  onDelete?: (input: DeleteCalendarEventInput) => Promise<void>;
  /** Deletes the opened event, with Undo. `onDelete` alone is for a move to
      another account, which deletes the old copy. */
  onDeleteEvent?: (event: CalendarOpenedEvent, scope: SeriesScope, sendUpdates: "all" | "none") => void;
  /** Write the reader's own Months mark (after a save, for their own event). */
  onSetMark?: (input: SetCalendarEventMarkInput) => Promise<void>;
  /** Show or hide an event at once, for an invitation: the board shows it first. */
  onToggleMonthsMark?: (event: CalendarOpenedEvent, on: boolean) => Promise<void>;
  onConnectGoogleCalendar?: () => Promise<void>;
  /** The rule of a repeating event's series. */
  onReadSeries?: ReadSeries;
  /** Make a to-do of the opened event. Absent where that is not offered. */
  onMakeTodo?: () => void;
  /** The event of a to-do (state.seed) is on its calendar. */
  onCreatedFromTodo?: (
    taskId: string,
    eventId: string,
    target: { accountEmail: string; calendarId: string }
  ) => void;
  onDraftChange: (draft: CalendarEventLiveDraft | null) => void;
  /** People to suggest as guests for the typed words. */
  onSuggestInvitees?: InviteeSuggest;
  /** The board's colour for a calendar (PlanModule.calendarColor). */
  calendarColor?: CalendarColorLookup;
  /** The board's calendars in the Calendars drawer's order: the list of
      calendars follows it. */
  calendarOrder?: () => { accountEmail: string; calendarId: string }[];
  onOptimisticUpsert: (payload: {
    accountEmail: string;
    providerCalendarId: string;
    event: CalendarBoardEvent;
    replaceEventId?: string;
  }) => boolean;
  /** `seriesId`: every event of that series goes too. */
  onOptimisticRemove: (eventId: string, seriesId?: string) => void;
  onBackgroundSync: () => void;
  /** The reader's language: the popover's words are English or Danish. */
  lang?: TodoLang;
}) {
  const tx = React.useCallback((en: string, da: string) => (lang === "da" ? da : en), [lang]);
  const isCreate = state.mode === "create";
  const opened = state.mode === "view" ? state.event : null;
  const [createKind, setCreateKind] = React.useState<"event" | "todo">(
    state.mode === "create" ? state.initialKind ?? "event" : "event"
  );
  const [words] = React.useState(() => initialWords(state));
  // A to-do that is made an event: it is an event, so no "To-do" tab.
  const showKindTabs = isCreate && Boolean(renderCreateTodo) && !words.taskId;
  const showingTodoTab = showKindTabs && createKind === "todo";
  const writableChoices = React.useMemo(() => writableChoicesFrom(accounts), [accounts]);

  const markerPrefix = React.useMemo(() => {
    if (!opened?.rawDescription) return "";
    const match = MARKER_PREFIX_RE.exec(opened.rawDescription.trimStart());
    return match ? match[1] : "";
  }, [opened?.rawDescription]);

  const initialTimes = React.useMemo(() => initialEventTimes(state), [state]);

  const [title, setTitle] = React.useState(words.title);
  const [isAllDay, setIsAllDay] = React.useState(
    state.mode === "view" ? state.event.isAllDay : Boolean(state.isAllDay)
  );
  const [startDate, setStartDate] = React.useState(
    state.mode === "view" ? state.event.startDate : state.dateKey
  );
  const [endDate, setEndDate] = React.useState(() => initialEndDate(state, initialTimes));
  const [startTime, setStartTime] = React.useState(initialTimes.start);
  const [endTime, setEndTime] = React.useState(initialTimes.end);
  // The times are those the calendar shows, so they are in its zone.
  const [timeZone, setTimeZone] = React.useState(calendarViewZone);
  const [location, setLocation] = React.useState(opened ? opened.location : "");
  const [description, setDescription] = React.useState(words.description);
  const [attendees, setAttendees] = React.useState<CalendarEventAttendee[]>(
    opened ? opened.attendees : []
  );
  const [attendeeInput, setAttendeeInput] = React.useState("");
  const [attendeeError, setAttendeeError] = React.useState<string | null>(null);
  // The board's mark: Months shows only marked events. On for an event made
  // in Months, off for one made in Week; an opened event keeps what it has,
  // by either mark (calendar-months-mark.ts).
  const [showInMonths, setShowInMonths] = React.useState(() =>
    startsInMonths(state, markerPrefix)
  );
  const alert = useEventAlert(opened, isAllDay);

  const { calendarWritable, isOrganizer, canEdit, selfAttendee, canRsvp } = React.useMemo(
    () =>
      resolvePopoverPermissions({
        isCreate,
        opened,
        loadingAccounts,
        writableChoices,
        attendees,
        hasCreate: Boolean(onCreate),
        hasUpdate: Boolean(onUpdate),
      }),
    [isCreate, opened, loadingAccounts, writableChoices, attendees, onCreate, onUpdate]
  );

  const userPickedCalendarRef = React.useRef(false);
  const [targetKey, setTargetKey] = React.useState<string>(() => {
    if (opened?.accountEmail && opened?.providerCalendarId) {
      return `${opened.accountEmail}\0${opened.providerCalendarId}`;
    }
    const saved = loadDefaultWriteCalendar();
    const picked = pickDefaultWriteCalendar(writableChoices, saved, calendarDefaults);
    if (picked) return `${picked.accountEmail}\0${picked.calendarId}`;
    // The calendars are still loading: the last one used until they come,
    // so the new event is in its calendar's colour from the start.
    return isCreate && saved ? `${saved.accountEmail}\0${saved.calendarId}` : "";
  });

  React.useEffect(() => {
    if (!isCreate || writableChoices.length === 0 || userPickedCalendarRef.current) return;
    const picked = pickDefaultWriteCalendar(
      writableChoices,
      loadDefaultWriteCalendar(),
      calendarDefaults
    );
    if (picked) setTargetKey(`${picked.accountEmail}\0${picked.calendarId}`);
  }, [isCreate, writableChoices, calendarDefaults]);

  const [targetEmail, targetCalendar] = targetKey.split("\0");
  const busy = useEventBusy(opened, window.PlanModule?.calendarStartsPrivate?.(targetEmail, targetCalendar) ?? false);

  const defaultMeetingLink = calendarDefaults?.defaultMeetingLink ?? null;
  const [presets, setPresets] = React.useState<CalendarLocationPreset[]>(() => loadLocationPresets());
  React.useEffect(() => {
    if (!defaultMeetingLink) return;
    setPresets((current) => {
      if (current.length > 0) return current;
      const seeded: CalendarLocationPreset[] = [
        {
          id: "default-link",
          label: suggestPresetLabel(defaultMeetingLink),
          url: defaultMeetingLink,
          isDefault: true,
        },
      ];
      saveLocationPresets(seeded);
      return seeded;
    });
  }, [defaultMeetingLink]);

  const [deleting, setDeleting] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [rsvpSaving, setRsvpSaving] = React.useState<CalendarRsvpStatus | null>(null);
  const [connecting, setConnecting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const popoverRef = React.useRef<HTMLDivElement | null>(null);
  const titleRef = React.useRef<HTMLTextAreaElement | null>(null);

  React.useEffect(() => {
    if (!isCreate || createKind !== "event") return;
    const box = titleRef.current;
    box?.focus();
    // After a name that is there already, not before it.
    box?.setSelectionRange(box.value.length, box.value.length);
  }, [isCreate, createKind]);

  const times: EventTimes = { startDate, startTime, endDate, endTime };
  const setTimes = (next: EventTimes) => {
    setStartDate(next.startDate);
    setStartTime(next.startTime);
    setEndDate(next.endDate);
    setEndTime(next.endTime);
  };
  /** Another day: the event keeps its length, in days or in hours. */
  const handleStartDateChange = (next: string) => {
    if (!isAllDay) return setTimes(withStart(times, next, startTime));
    setStartDate(next);
    setEndDate(plusDays(next, Math.max(0, daysBetween(startDate, endDate))));
  };
  const handleStartTimeChange = (next: string) => setTimes(withStart(times, startDate, next));
  const handleEndTimeChange = (next: string) => {
    setEndTime(next);
    setEndDate(lastDayFor({ ...times, endTime: next }));
  };
  /** The last day; with times, never before the start. */
  const handleEndDateChange = (next: string) =>
    setEndDate(isAllDay || next > startDate ? next : lastDayFor({ ...times, endDate: startDate }));
  const handleAllDayChange = (next: boolean) => {
    setIsAllDay(next);
    // With times again: one day, or over one midnight, not all the days it had.
    if (!next) setEndDate(lastDayFor({ ...times, endDate: startDate }));
  };

  const commitAttendeeInput = (): CalendarEventAttendee[] | null => {
    if (!attendeeInput.trim()) {
      setAttendeeError(null);
      return attendees;
    }
    const { valid, invalid } = parseAttendeeInput(attendeeInput);
    if (invalid.length > 0) {
      setAttendeeError(`${tx("Check email", "Tjek e-mail")}: ${invalid.join(", ")}`);
      return null;
    }
    setAttendeeError(null);
    setAttendeeInput("");
    const existing = new Set(attendees.map((a) => a.email.toLowerCase()));
    const added = valid
      .filter((email) => !existing.has(email.toLowerCase()))
      .map((email) => ({ email }));
    const next = [...attendees, ...added];
    setAttendees(next);
    return next;
  };

  // Where the event is now: an opened event can be moved to another
  // calendar of its account (targetKey), and is deleted from this one.
  const originalTarget = React.useMemo(
    () =>
      opened?.accountEmail && opened?.providerCalendarId
        ? { accountEmail: opened.accountEmail, calendarId: opened.providerCalendarId }
        : null,
    [opened]
  );
  const selectedTarget = React.useMemo(() => {
    const [accountEmail, calendarId] = targetKey.split("\0");
    if (accountEmail && calendarId) return { accountEmail, calendarId };
    return originalTarget;
  }, [originalTarget, targetKey]);

  // The calendars an opened event can go to. Google moves an event only
  // inside its own account, only for its organizer, and cannot move one time
  // of a repeating event. An event with no guests can also go to another
  // account: it is made there again and deleted here (see moveToOtherAccount).
  const moveChoices = React.useMemo(() => {
    if (!opened || !canEdit || !isOrganizer || opened.recurringEventId || !opened.accountEmail) return [];
    if (canMoveAcrossAccounts(opened, Boolean(onCreate && onDelete))) return writableChoices;
    const email = opened.accountEmail.toLowerCase();
    return writableChoices.filter((c) => c.accountEmail.toLowerCase() === email);
  }, [opened, canEdit, isOrganizer, writableChoices, onCreate, onDelete]);

  const { colorOf, targetColor, swatchColor } = useCalendarColors(
    calendarColor,
    selectedTarget,
    writableChoices,
    opened?.color
  );

  // The calendar shows the event as the form has it, before it is saved.
  const onDraftChangeRef = useEventLiveDraft({
    onDraftChange,
    isCreate,
    opened,
    canEdit,
    initialTimes,
    showingTodoTab,
    title,
    startDate,
    endDate,
    startTime,
    endTime,
    isAllDay,
    target: selectedTarget,
    color: targetColor,
  });

  const guestNames = attendees.filter((a) => !a.self).map((a) => a.displayName?.trim() || a.email);
  const repeat = useEventRepeat({ opened, isCreate, read: onReadSeries, lang, startDate, isAllDay, timeZone });
  const changed = useEventChanged(
    isCreate,
    {
      title,
      isAllDay,
      startDate,
      endDate,
      startTime,
      endTime,
      timeZone,
      location,
      description,
      showInMonths,
      isFree: busy.isFree,
      isPrivate: busy.isPrivate,
      alert: alert.picked,
      attendeeInput: attendeeInput.trim(),
      guests: attendees.map((a) => a.email).join(","),
      repeat: repeat.ruleChanged ? `${repeat.choice} ${repeat.own.words}` : "",
    },
    userPickedCalendarRef.current
  );
  const isBlank = nothingWritten([title, location, description, attendeeInput], attendees);
  const flow = useSaveFlow({
    isCreate,
    keepNewOnOutside:
      isCreate && !isBlank && !showingTodoTab && canEdit && Boolean(onCreate && selectedTarget),
    canEdit,
    isOrganizer,
    guestNames,
    pendingGuest: attendeeInput,
    changed,
    repeats: repeat.repeats,
    ruleChanged: repeat.ruleChanged,
    submit: () => handleSubmit(),
    remove: () => handleDelete(),
    onClose,
  });
  // A new event made by a click outside the card may have no title yet:
  // it gets Apple's "New Event", not the question for a title. One with
  // nothing written in it is not made at all (isBlank).
  const untitledOkRef = React.useRef(false);
  const flowDismiss = flow.dismiss;
  const dismissOutside = React.useCallback(() => {
    untitledOkRef.current = true;
    flowDismiss();
  }, [flowDismiss]);
  useDismissOnOutsideAndEscape(popoverRef, dismissOutside, flow.closeUnsaved);

  /** The event as it was when the card opened. */
  const revertForm = () => {
    if (!opened) return;
    userPickedCalendarRef.current = false;
    if (originalTarget) setTargetKey(`${originalTarget.accountEmail}\0${originalTarget.calendarId}`);
    setTitle(opened.title);
    setIsAllDay(opened.isAllDay);
    setStartDate(opened.startDate);
    setEndDate(opened.endDate);
    setStartTime(initialTimes.start);
    setEndTime(initialTimes.end);
    setTimeZone(calendarViewZone());
    setLocation(opened.location);
    setDescription(opened.description);
    setAttendees(opened.attendees);
    setAttendeeInput("");
    setAttendeeError(null);
    setShowInMonths(Boolean(markerPrefix) || opened.monthsMark === true);
    repeat.reset();
    busy.reset();
    alert.reset();
    setConfirmDelete(false);
    setError(null);
  };

  const handleSubmit = () => {
    if (!canEdit) return;
    const trimmedTitle =
      title.trim() || (isCreate && untitledOkRef.current ? tx("New Event", "Ny begivenhed") : "");
    if (!trimmedTitle) {
      setError(tx("Enter a title for the event.", "Skriv en titel til begivenheden."));
      titleRef.current?.focus();
      return;
    }
    if (!selectedTarget) {
      setError(tx("Choose a Google calendar first.", "Vælg først en Google-kalender."));
      return;
    }

    const finalAttendees = commitAttendeeInput();
    if (!finalAttendees) return;

    if (!isAllDay && startDate === endDate) {
      const s = timeInputToMinutes(startTime);
      const en = timeInputToMinutes(endTime);
      if (s != null && en != null && en <= s) {
        setError(tx("End time must be after start time.", "Sluttiden skal være efter starttiden."));
        return;
      }
    }

    setError(null);
    // An older mark in the words stays while the box is on. A new mark is
    // the reader's private one: guests do not see it in the description.
    // Notes that were not changed go back as they came. The form has them as
    // plain words, and words with a link behind them lost the link.
    const notesAsTheyWere =
      opened && description === opened.description && showInMonths === startsInMonths(state, markerPrefix);
    const fullDescription = notesAsTheyWere ? opened.rawDescription : showInMonths && markerPrefix
      ? MARKER_PREFIX_RE.test(description.trimStart())
        ? description
        : `${markerPrefix}${description}`.trim()
      : description.trimStart().replace(MARKER_PREFIX_RE, "");
    const privateMark = showInMonths && !markerPrefix;
    const markChanged = privateMark !== (opened?.monthsMark === true);
    const writeMark = (eventId: string): Promise<void> =>
      markChanged && onSetMark && selectedTarget
        ? onSetMark({
            accountEmail: selectedTarget.accountEmail,
            calendarId: selectedTarget.calendarId,
            eventId,
            marked: privateMark,
          }).catch((err) => {
            toast.error(err instanceof Error ? err.message : tx("Could not change Show in Months view.", "Kunne ikke ændre Vis i månedsvisningen."));
          })
        : Promise.resolve();
    const attendeeEmails = uniqueEmails(finalAttendees.map((a) => a.email));
    const draft: CalendarEventDraft = {
      title: trimmedTitle,
      isAllDay,
      startDate,
      endDate: endDate >= startDate ? endDate : startDate,
      startTime,
      endTime,
      timeZone,
      location: location.trim(),
      description: fullDescription,
      attendees: attendeeEmails,
      ...(opened ? { attendeesBefore: opened.attendees.map((a) => a.email) } : {}),
      sendUpdates: attendeeEmails.length > 0 && flow.notifyRef.current ? "all" : "none",
      ...busy.change(madeAsNew(originalTarget, selectedTarget)),
      ...alert.change(madeAsNew(originalTarget, selectedTarget)),
    };
    const recurrence = repeat.recurrence();
    if (recurrence) draft.recurrence = recurrence;

    if (isCreate && onCreate) {
      const tempId = `temp-${Date.now()}`;
      const optimistic = { ...toLocalOptimisticBoardEvent(tempId, draft), marked: privateMark };
      onDraftChangeRef.current(null);
      const updatedLocally = onOptimisticUpsert({
        accountEmail: selectedTarget.accountEmail,
        providerCalendarId: selectedTarget.calendarId,
        event: optimistic,
      });
      saveDefaultWriteCalendar(selectedTarget);
      onClose();

      const realId = onCreate({ ...selectedTarget, ...draft })
        .then(async (made): Promise<string | null> => {
          await writeMark(made.uid);
          const created = { ...made, marked: privateMark };
          const swapped = onOptimisticUpsert({
            accountEmail: selectedTarget.accountEmail,
            providerCalendarId: selectedTarget.calendarId,
            event: created,
            replaceEventId: tempId,
          });
          if (words.taskId) onCreatedFromTodo?.(words.taskId, created.uid, selectedTarget);
          // A new repeating event: Google made its events, the board reads them.
          if (recurrence) {
            onOptimisticRemove(created.uid);
            onBackgroundSync();
            return null;
          }
          if (!swapped && !updatedLocally) onBackgroundSync();
          return created.uid;
        })
        .catch((err) => {
          onOptimisticRemove(tempId);
          toast.error(err instanceof Error ? err.message : tx("Could not create event.", "Kunne ikke oprette begivenheden."));
          return null;
        });
      notePendingCreate(tempId, realId);
      return;
    }

    if (opened && originalTarget && selectedTarget && isOtherAccount(originalTarget, selectedTarget)) {
      if (attendeeEmails.length > 0 || !onCreate || !onDelete) return setError(guestsStayError(tx));
      const from = originalTarget;
      const to = selectedTarget;
      const handlers = { onCreate, onDelete, onOptimisticUpsert, onOptimisticRemove, onBackgroundSync };
      moveToOtherAccount({ eventId: opened.eventId, from, to, draft, tx, ...handlers });
      onClose();
      return;
    }

    if (opened && onUpdate) {
      const optimistic = {
        ...toLocalOptimisticBoardEvent(
          opened.eventId,
          draft,
          opened.htmlLink,
          opened.recurringEventId,
          { organizer: opened.organizer, guestsCanModify: opened.guestsCanModify, attendeeRecords: finalAttendees }
        ),
        marked: privateMark,
        isFree: busy.isFree,
        isPrivate: busy.isPrivate,
        alerts: alert.alerts,
      };
      const fromCalendarId =
        originalTarget && originalTarget.calendarId !== selectedTarget.calendarId
          ? originalTarget.calendarId
          : undefined;
      const shown = onOptimisticUpsert({
        accountEmail: selectedTarget.accountEmail,
        providerCalendarId: selectedTarget.calendarId,
        event: optimistic,
      });
      // Moved to a calendar the board does not show: gone from here.
      if (fromCalendarId && !shown) onOptimisticRemove(opened.eventId);
      onClose();

      // More than this event: one change of the series itself.
      const scope = flow.scopeRef.current;
      const seriesId = scope === "one" ? null : opened.recurringEventId;
      const series = seriesId
        ? {
            id: seriesId,
            following: scope === "following",
            openedStartDate: opened.startDate,
            timeChanged:
              isAllDay !== opened.isAllDay ||
              startDate !== opened.startDate ||
              endDate !== opened.endDate ||
              startTime !== initialTimes.start ||
              endTime !== initialTimes.end,
          }
        : null;
      void onUpdate({
        ...selectedTarget,
        eventId: opened.eventId,
        ...draft,
        ...(fromCalendarId ? { fromCalendarId } : {}),
        ...(series ? { series } : {}),
      })
        .then(async (changed) => {
          // On the series: a repeating event's events all show in Months.
          await writeMark((scope !== "following" && opened.recurringEventId) || changed.uid);
          const updated = { ...changed, marked: privateMark };
          // More events than the one changed: the board reads them again.
          if (series || recurrence) {
            forgetSeries(seriesId);
            if (!series) onOptimisticRemove(opened.eventId);
            return onBackgroundSync();
          }
          onOptimisticUpsert({
            accountEmail: selectedTarget.accountEmail,
            providerCalendarId: selectedTarget.calendarId,
            event: updated,
          });
          // The mark is on the whole series: its other events are read again.
          if (markChanged && opened.recurringEventId) onBackgroundSync();
        })
        .catch((err) => {
          onBackgroundSync();
          toast.error(err instanceof Error ? err.message : tx("Could not update event.", "Kunne ikke ændre begivenheden."));
        });
    }
  };

  const handleDelete = () => {
    if (!opened || !onDeleteEvent || deleting) return;
    setError(null);
    setDeleting(true);
    onClose();
    onDeleteEvent(
      opened,
      flow.scopeRef.current,
      isOrganizer && attendees.length > 0 && flow.notifyRef.current ? "all" : "none"
    );
  };

  const handleRsvp = (nextStatus: CalendarRsvpStatus) => {
    if (!opened || !onUpdate || !originalTarget || !selfAttendee || rsvpSaving) return;
    if (selfAttendee.responseStatus === nextStatus) return;
    submitEventRsvp({
      opened,
      target: originalTarget,
      attendees,
      selfEmail: selfAttendee.email,
      nextStatus,
      startTime,
      endTime,
      timeZone,
      lang,
      onUpdate,
      onOptimisticUpsert,
      onBackgroundSync,
      setAttendees,
      setRsvpSaving,
    });
  };

  const handleConnectGoogle = async () => {
    if (!onConnectGoogleCalendar || connecting) return;
    setConnecting(true);
    setError(null);
    try {
      await onConnectGoogleCalendar();
    } catch (err) {
      setError(err instanceof Error ? err.message : tx("Could not connect Google Calendar.", "Kunne ikke forbinde Google Kalender."));
    } finally {
      setConnecting(false);
    }
  };

  // No way in to the call while the event is being made: it is not an
  // event yet, and the link is in the field under it.
  const videoLink = React.useMemo(
    () => (isCreate ? null : detectVideoLink(location, description)),
    [isCreate, location, description]
  );
  const zoom = calendarZoom();
  useKeepInWindow(popoverRef, zoom);
  const needsCalendarConnect = isCreate && !loadingAccounts && writableChoices.length === 0;
  const formShown = showsForm(canEdit, opened, needsCalendarConnect);
  // In the form the title is the first group's, with the place under it,
  // as Apple's Calendar groups them; elsewhere it heads the card.
  const header = (
    <EventPopoverHeader
      swatchColor={swatchColor}
      canEdit={canEdit}
      titleRef={titleRef}
      title={title}
      openedTitle={opened?.title}
      onTitleChange={setTitle}
      calendarPicker={
        formShown ? (
        <CalendarPickerRow
          compact
          boardOrder={calendarOrder}
          isCreate={isCreate}
          targetKey={targetKey}
          writableChoices={writableChoices}
          loadingAccounts={loadingAccounts}
          colorOf={colorOf}
          lang={lang}
          opened={opened}
          fallbackCalendarId={selectedTarget?.calendarId ?? null}
          moveChoices={moveChoices}
          onSelectTarget={(next) => {
            userPickedCalendarRef.current = true;
            setTargetKey(next);
          }}
        />
        ) : undefined
      }
    />
  );

  return (
    <PopoverLang.Provider value={lang}>
    <div
      ref={popoverRef}
      className="calendar-event-popover"
      role="dialog"
      aria-label={
        isCreate ? tx("New calendar event", "Ny kalenderbegivenhed") : opened?.title || tx("Calendar event", "Kalenderbegivenhed")
      }
      style={placeEventPopover(state.anchor, zoom)}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (!showingTodoTab && (e.metaKey || e.ctrlKey) && e.key === "Enter" && canEdit) {
          e.preventDefault();
          flow.requestSave();
        }
      }}
    >
      {showKindTabs ? (
        <CreateKindTabs tx={tx} kind={createKind} onChange={setCreateKind} />
      ) : null}

      {showingTodoTab && renderCreateTodo && state.mode === "create" ? (
        renderCreateTodo(
          {
            dateKey: startDate,
            ...hoursForCalendarTodo({
              clickedStartMinutes: state.startMinutes,
              openedAllDay: Boolean(state.isAllDay),
              isAllDay,
              initial: {
                startMinutes: timeInputToMinutes(initialTimes.start),
                endMinutes: timeInputToMinutes(initialTimes.end),
              },
              current: {
                startMinutes: timeInputToMinutes(startTime),
                endMinutes: timeInputToMinutes(endTime),
              },
            }),
            anchor: state.anchor,
            name: title,
            notesHtml: eventNotesHtml(location, description),
            onNameChange: setTitle,
          },
          onClose
        )
      ) : (
        <>
          {formShown ? null : header}

      {!canEdit && opened ? (
        <ReadOnlyEventBody
          opened={opened}
          attendees={attendees}
          lang={lang}
          calendarWritable={calendarWritable}
          canRsvp={canRsvp}
          selfStatus={selfAttendee?.responseStatus}
          rsvpSaving={rsvpSaving}
          onRespond={handleRsvp}
          canRemove={Boolean(calendarWritable && onDelete)}
          deleting={deleting}
          confirmDelete={confirmDelete}
          onConfirmDeleteChange={setConfirmDelete}
          onRemove={flow.requestDelete}
          videoLink={videoLink}
          repeatWords={repeat.words}
          monthsMark={invitationMonthsMark({
            opened,
            calendarWritable,
            markerPrefix,
            checked: showInMonths,
            setChecked: setShowInMonths,
            toggle: onToggleMonthsMark,
          })}
        />
      ) : needsCalendarConnect ? (
        <ConnectGoogleCalendarBox
          connecting={connecting}
          lang={lang}
          onConnect={onConnectGoogleCalendar ? () => void handleConnectGoogle() : undefined}
        />
      ) : (
        <form
          className="cal-ev-form"
          onSubmit={(e) => {
            e.preventDefault();
            flow.requestSave();
          }}
        >
          {/* The groups, as Apple's Calendar has them: what and where,
              when, who, and the notes. */}
          <div className="cal-ev-group cal-ev-group--what">
            {header}
            <LocationLinksSection
              tx={tx}
              location={location}
              onLocationChange={setLocation}
              presets={presets}
              onSavePresets={(next) => {
                setPresets(next);
                saveLocationPresets(next);
              }}
              videoLink={videoLink}
            />
          </div>

          <div className="cal-ev-group">
          <WhenInputsSection
            isAllDay={isAllDay}
            startDate={startDate}
            endDate={endDate}
            startTime={startTime}
            endTime={endTime}
            onStartDateChange={handleStartDateChange}
            onEndDateChange={handleEndDateChange}
            onStartTimeChange={handleStartTimeChange}
            onEndTimeChange={handleEndTimeChange}
            onAllDayChange={handleAllDayChange}
            timeZone={timeZone}
            onTimeZoneChange={setTimeZone}
          />
          <RepeatField repeat={repeat} tx={tx} />
          <AlertField alert={alert} lang={lang} tx={tx} />
          <BusyField busy={busy} tx={tx} />
          {/* Not about when the event is, only where it shows: last, under a line. */}
          <div className="cal-ev-group-foot">
          <label className="cal-ev-check-inline">
            <input
              type="checkbox"
              checked={showInMonths}
              onChange={(e) => setShowInMonths(e.target.checked)}
            />
            <span>{tx("Show in Months view", "Vis i månedsvisningen")}</span>
          </label>
          <PrivateCheck busy={busy} tx={tx} />
          </div>
          </div>

          <div className="cal-ev-group cal-ev-group--field">
          <AttendeesSection
            attendees={attendees}
            input={attendeeInput}
            error={attendeeError}
            lang={lang}
            suggest={onSuggestInvitees}
            onPick={(person) => {
              setAttendeeError(null);
              setAttendeeInput("");
              setAttendees((prev) => [
                ...prev,
                { email: person.email, ...(person.name ? { displayName: person.name } : null) },
              ]);
            }}
            onInputChange={(next) => {
              setAttendeeInput(next);
              if (attendeeError) setAttendeeError(null);
            }}
            onCommit={() => {
              commitAttendeeInput();
            }}
            onRemove={(email) =>
              setAttendees((prev) => prev.filter((a) => a.email.toLowerCase() !== email.toLowerCase()))
            }
          />
          </div>

          <textarea
            className="cal-ev-notes cal-ev-group"
            placeholder={tx("Add notes or description", "Tilføj noter eller beskrivelse")}
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <NotesLinks
            notes={description}
            rawNotes={opened?.rawDescription}
            except={[videoLink?.url, location.trim()]}
            tx={tx}
          />

          {canRsvp ? (
            <RsvpRow
              status={selfAttendee?.responseStatus}
              saving={rsvpSaving}
              lang={lang}
              onRespond={handleRsvp}
            />
          ) : null}

          {error ? <div className="cal-ev-error">{error}</div> : null}

          <EventFormFooter
            tx={tx}
            isCreate={isCreate}
            isOrganizer={isOrganizer}
            canDelete={Boolean(onDeleteEvent)}
            changed={changed}
            deleting={deleting}
            confirmDelete={confirmDelete}
            askOnDelete={flow.askOnDelete}
            onRevert={revertForm}
            onConfirmDeleteChange={setConfirmDelete}
            onDelete={flow.requestDelete}
            onMakeTodo={onMakeTodo}
          />
        </form>
      )}
        </>
      )}
    </div>
    <SeriesQuestion ask={flow.seriesAsk} title={title} tx={tx} onChoose={flow.answerSeries} />
    <GuestsQuestion ask={flow.ask} title={title} guests={guestNames} tx={tx} onChoose={flow.answer} />
    </PopoverLang.Provider>
  );
}
