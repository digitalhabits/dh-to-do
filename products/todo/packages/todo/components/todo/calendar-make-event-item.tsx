/**
 * "Make an event", in the menu of a task's card on the Calendar: the event
 * form opens with the task's name, day, time and notes, and the task is
 * deleted when the event is made (TodoPlannerView). Absent off the
 * Calendar, for a task that would lose something (canMakeEventOfTodo), and
 * where the host cannot make events.
 */

"use client";

import { CalendarPlus } from "lucide-react";
import React from "react";

import { TODO_TO_EVENT } from "@/components/todo/TodoPlannerView";
import type { TodoPageModel } from "@/components/todo/use-todo-page";
import { canMakeEventOfTodo } from "@/lib/todo/calendar-convert";
import { TodoPlanStorageContext } from "@/lib/todo/plan-storage";
import type { TodoTask } from "@/lib/todo/types";

export function MakeEventMenuItem({
  m,
  task,
  closeMenu,
}: {
  m: TodoPageModel;
  task: TodoTask;
  closeMenu: () => void;
}) {
  const planStorage = React.useContext(TodoPlanStorageContext);
  const card = m.view === "plan" && m.calendarCard?.taskId === task.id ? m.calendarCard : null;
  if (!card || !planStorage?.initOptions?.().onCreateCalendarEvent) return null;
  if (!canMakeEventOfTodo(task, m.state.tasks, m.mePersonIds)) return null;
  const da = m.lang === "da";
  return (
    <button
      role="menuitem"
      className="task-menu-item"
      title={
        da
          ? "Opret en begivenhed med opgavens navn, dag og tid, og slet opgaven"
          : "Make an event with this name, day and time, and delete this to-do"
      }
      onClick={(e) => {
        e.stopPropagation();
        closeMenu();
        m.setCalendarCard(null);
        window.dispatchEvent(new CustomEvent(TODO_TO_EVENT, { detail: { taskId: task.id, anchor: card.anchor } }));
      }}
    >
      <CalendarPlus size={14} />
      {da ? "Lav til begivenhed" : "Convert to event"}
    </button>
  );
}
