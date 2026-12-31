"use client";

import { calendarBoxEdges, calendarZoom } from "@/lib/todo/calendar-box";
import * as React from "react";

import type {
  CalendarDayRequest,
  CalendarTaskAnchor,
  CalendarTaskRequest,
} from "@/components/todo/TodoPlannerView";
import type { TodoView } from "@/lib/todo/list-scope";
import type { TodoState } from "@/lib/todo/types";

/** Sent by the calendar script (plan.js) when it opens a card of its own. */
const PLAN_CARD_OPEN_EVENT = "plan-calendar-card-open";

/** The card over the Calendar, and the add-task box beside a day. */
export function useCalendarCardState({ view }: { view: TodoView }) {
  /**
   * The task whose card shows over the Calendar, and where the task is
   * there. A click on a task in the Calendar opens it. The card is
   * the same card as in the lists view, so it is changed in the same way.
   */
  const [calendarCard, setCalendarCard] = React.useState<{
    taskId: string;
    anchor: CalendarTaskAnchor;
  } | null>(null);
  /** The card that a press put away a moment ago, so the click of that press does not bring it back. */
  const calendarCardClosedRef = React.useRef<{ taskId: string; at: number } | null>(null);
  /** A day of the Calendar was double-clicked: the add-task box shows beside it. */
  const [calendarNew, setCalendarNew] = React.useState<CalendarTaskRequest | null>(null);
  /**
   * The pointer rests on a task in the week: the tasks of its day, each as
   * its card, the same card a click opens.
   */
  const [calendarDay, setCalendarDay] = React.useState<CalendarDayRequest | null>(null);
  /**
   * The add-task box at the foot of the day's list is in use: the list stays
   * when the pointer leaves it, and another day's list does not take its
   * place. Off again when the list goes.
   */
  const [calendarDayAdding, setCalendarDayAdding] = React.useState(false);
  React.useEffect(() => {
    if (!calendarDay) setCalendarDayAdding(false);
  }, [calendarDay]);
  React.useEffect(() => {
    if (view !== "plan") {
      setCalendarCard(null);
      setCalendarNew(null);
      setCalendarDay(null);
    }
  }, [view]);

  return {
    calendarCard,
    setCalendarCard,
    calendarCardClosedRef,
    calendarNew,
    setCalendarNew,
    calendarDay,
    setCalendarDay,
    calendarDayAdding,
    setCalendarDayAdding,
  };
}

/**
 * The press that put a card away does only that. The Calendar starts a note
 * or a line on mousedown, which comes just after the pointerdown that closed
 * the card, so that one mousedown is stopped before it gets there. The click
 * still comes, so a press on another task opens that task.
 */
function swallowPressOnCalendar(): void {
  const swallow = (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("mousedown", swallow, { capture: true, once: true });
  // A touch can come with no mousedown. Then the trap must not wait for the next press.
  window.setTimeout(() => window.removeEventListener("mousedown", swallow, true), 150);
}

/**
 * Opening the card and the add-task box from the Calendar, where they
 * stand in the window, and when they go: a press on the Calendar or the
 * top bar, Escape, or the task ticked or deleted.
 */
export function useCalendarCard({
  calendarCardState,
  state,
  duePopoverTaskId,
  openMenuTaskId,
  openListPickerTaskId,
  openAssignTaskId,
  editingTaskId,
  openNotesTaskId,
  removeTask,
}: {
  calendarCardState: ReturnType<typeof useCalendarCardState>;
  state: TodoState;
  duePopoverTaskId: string | null;
  openMenuTaskId: string | null;
  openListPickerTaskId: string | null;
  openAssignTaskId: string | null;
  editingTaskId: string | null;
  openNotesTaskId: string | null;
  /** The board's delete, with its Undo. */
  removeTask: (taskId: string) => Promise<void> | void;
}) {
  const {
    calendarCard,
    setCalendarCard,
    calendarCardClosedRef,
    calendarNew,
    setCalendarNew,
    calendarDay,
    setCalendarDay,
    calendarDayAdding,
  } = calendarCardState;
  // The card over the Calendar goes away on a press on the Calendar or on the
  // top bar, and on Escape when nothing of the card's own is open. A menu of
  // the card is drawn outside the card, on the page, so a press there stays.
  // A task being written in a day's list keeps the list too.
  const cardBusy = Boolean(
    duePopoverTaskId || openMenuTaskId || openListPickerTaskId || openAssignTaskId ||
      editingTaskId || openNotesTaskId || calendarDayAdding
  );
  const cardBusyRef = React.useRef(cardBusy);
  React.useInsertionEffect(() => {
    cardBusyRef.current = cardBusy;
  });
  const calendarCardRef = React.useRef(calendarCard);
  React.useInsertionEffect(() => {
    calendarCardRef.current = calendarCard;
  });
  const calendarNewRef = React.useRef(calendarNew);
  React.useInsertionEffect(() => {
    calendarNewRef.current = calendarNew;
  });
  const removeTaskRef = React.useRef(removeTask);
  React.useInsertionEffect(() => {
    removeTaskRef.current = removeTask;
  });
  React.useEffect(() => {
    if (!calendarCard && !calendarNew && !calendarDay) return;
    const close = () => {
      if (calendarCard) {
        calendarCardClosedRef.current = { taskId: calendarCard.taskId, at: Date.now() };
      }
      setCalendarCard(null);
      setCalendarNew(null);
      if (calendarDay) {
        setCalendarDay(null);
        window.PlanModule?.dayTasksClosed?.();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest) return;
      if (target.closest(".calendar-task-popover")) return;
      if (target.closest(".title-bar")) close();
      else if (target.closest("#plan-mode")) {
        close();
        swallowPressOnCalendar();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const deletes = e.key === "Delete" || e.key === "Backspace";
      if ((e.key !== "Escape" && !deletes) || cardBusyRef.current) return;
      // A menu of the card or of the add-task box is drawn on the page.
      // Escape is for that menu first.
      if (document.querySelector(".todo-menu-portal-root, .assign-menu-portal-root")) return;
      if (!deletes) return close();
      // Delete or Backspace: the task whose card is up is deleted, as a
      // picked event is. Not with a modifier key, and not while the keys
      // are for words in a box.
      const typing = document.activeElement as HTMLElement | null;
      const inWords = typing && (typing.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(typing.tagName));
      if (!calendarCard || inWords || e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      void removeTaskRef.current(calendarCard.taskId);
      setCalendarCard(null);
    };
    // The Calendar opened a card of its own (a Roadmap entry's): one card
    // at a time. The press that opened it never reaches the document.
    const onPlanCard = () => close();
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(PLAN_CARD_OPEN_EVENT, onPlanCard);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(PLAN_CARD_OPEN_EVENT, onPlanCard);
    };
  }, [
    calendarCard,
    calendarNew,
    calendarDay,
    calendarCardClosedRef,
    setCalendarCard,
    setCalendarNew,
    setCalendarDay,
  ]);
  // A task that is ticked, or deleted, leaves the Calendar. Its card goes too,
  // after the tick has had its moment.
  const calendarCardTask = calendarCard
    ? state.tasks.find((item) => item.id === calendarCard.taskId)
    : undefined;
  const calendarCardGone = Boolean(calendarCard) && (!calendarCardTask || calendarCardTask.completed);
  React.useEffect(() => {
    if (!calendarCardGone) return;
    const id = window.setTimeout(() => setCalendarCard(null), 700);
    return () => window.clearTimeout(id);
  }, [calendarCardGone, setCalendarCard]);

  /**
   * `topRoom`: the empty room at the top of the popover, over its card. When
   * the popover opens below its anchor it is taken off, so the card itself
   * stands 10px under the task, as it stands 10px over it when it opens above.
   */
  function calendarPopoverPlace(
    at: CalendarTaskAnchor,
    topRoom = 0,
    /** Keep it inside the window: for a box whose inside scrolls. */
    fit = false
  ): React.CSSProperties {
    // The zoom the Calendar is drawn at, measured: in the Planner it is the
    // Planner's zoom, not the To-Do app's own. With the To-Do zoom the card
    // stood away from its task at every Planner zoom but 100%.
    const scale = calendarZoom();
    // Inside the Calendar's own box: beside other tiles it is narrower
    // than the window.
    const edges = calendarBoxEdges();
    const boxLeft = edges.left / scale;
    const boxRight = edges.right / scale;
    const winH = window.innerHeight / scale;
    const anchor = { left: at.left / scale, top: at.top / scale, bottom: at.bottom / scale };
    const width = Math.min(420, boxRight - boxLeft - 24);
    const left = Math.max(Math.min(anchor.left, boxRight - width - 12), boxLeft + 12);
    // Under the place, or over it when the place is low in the window.
    const below = anchor.bottom < winH * 0.62;
    // With `fit`, no higher than the room on its side, less a margin, and
    // no higher than the CSS cap. A list of a day's tasks ran out of the
    // window, and its last tasks could not be scrolled to: the list's
    // scroll box went on under the window's edge.
    const room = below ? winH - (anchor.bottom + 10 - topRoom) - 12 : anchor.top - 10 - 12;
    const maxHeight = fit ? { maxHeight: Math.max(160, Math.min(room, winH * 0.7, 640)) } : {};
    return below
      ? { left, width, top: anchor.bottom + 10 - topRoom, ...maxHeight }
      : { left, width, bottom: winH - anchor.top + 10, ...maxHeight };
  }

  function openCalendarTask(taskId: string, anchor: CalendarTaskAnchor) {
    // A click on the task whose card is up puts the card away. The
    // press of that click closed it a moment ago, so it stays closed.
    const closed = calendarCardClosedRef.current;
    if (closed && closed.taskId === taskId && Date.now() - closed.at < 500) return;
    setCalendarNew(null);
    setCalendarDay(null);
    setCalendarCard({ taskId, anchor });
  }

  function openCalendarNewTask(request: CalendarTaskRequest) {
    setCalendarCard(null);
    setCalendarDay(null);
    setCalendarNew(request);
  }

  /** From the calendar script: the pointer rests on a task in the week. */
  function openCalendarDay(request: CalendarDayRequest) {
    // An open card or add-task box is the reader's work: it stays. So is a
    // task being written in the open day's list.
    if (calendarCardRef.current || calendarNewRef.current || cardBusyRef.current) return;
    setCalendarDay(request);
  }

  /**
   * From the calendar script: the pointer has gone. A menu of a card in the
   * list is drawn outside the list, so while one is open the list stays.
   */
  function closeCalendarDay() {
    if (cardBusyRef.current) return;
    setCalendarDay(null);
  }

  /** The pointer is on the list of a day (true), or has left it. */
  function holdCalendarDay(held: boolean) {
    if (!held && cardBusyRef.current) return;
    window.PlanModule?.holdDayTasks?.(held);
  }

  return {
    calendarPopoverPlace,
    openCalendarTask,
    openCalendarNewTask,
    openCalendarDay,
    closeCalendarDay,
    holdCalendarDay,
  };
}
