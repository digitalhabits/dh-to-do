"use client";

/*
 * The task's card over the Calendar, and the add-task box beside a day.
 *
 * Part of TodoPage's markup, moved out of TodoPage.tsx. Each function takes
 * the page's model (`m`, from useTodoPage) first and reads the names it
 * needs from it. The JSX is TodoPage's own, word for word.
 */

import React from "react";
import { AddTaskComposer } from "@/components/todo/AddTaskComposer";
import { CalendarDayPopover } from "@/components/todo/calendar-day-list";
import { TaskSwitchPicker } from "@/components/todo/TaskSwitchPicker";
import { newTaskAssigneeIds } from "@/components/todo/new-task-people";
import { toast } from "sonner";
import type { CalendarTaskRequest } from "@/components/todo/TodoPlannerView";
import { renderTask } from "@/components/todo/todo-task-card";
import type { TodoPageModel } from "@/components/todo/use-todo-page";
import { resolveBasecampImage } from "@/lib/todo/basecamp-image";
import type { TodoOfEvent } from "@/lib/todo/calendar-convert";
import { calendarLengthMinutes } from "@/lib/todo/duration-input";
import { EMPTY_TASK_DRAFT, type TaskDraft } from "@/lib/todo/task-draft";
import { TodoPlanStorageContext } from "@/lib/todo/plan-storage";
import type { TodoTask } from "@/lib/todo/types";

/** The room over a task's card for its hover bubble: the padding-top of
    .calendar-task-popover in todo.css. */
const CALENDAR_CARD_TOP_ROOM = 22;

export function renderCalendarCard(m: TodoPageModel) {
  const {
    state,
    view,
    calendarCard,
    calendarNew,
    calendarPopoverPlace,
  } = m;
  if (view !== "plan") return null;
  if (calendarNew) return renderCalendarNewTask(m, calendarNew);
  if (!calendarCard) return renderCalendarDay(m);
  const task = state.tasks.find((item) => item.id === calendarCard.taskId);
  if (!task) return null;
  return (
    <div
      className="calendar-task-popover"
      role="dialog"
      aria-label={task.text}
      style={calendarPopoverPlace(calendarCard.anchor, CALENDAR_CARD_TOP_ROOM)}
    >
      {renderTask(m, task)}
    </div>
  );
}

/**
 * The event of a to-do is on its calendar: the to-do goes. Undo puts the
 * to-do back and takes the event away.
 */
const TODO_TO_EVENT_TOAST = "calendar-todo-to-event";

export async function removeTodoMadeEvent(m: TodoPageModel, taskId: string, undoEvent: () => Promise<void>) {
  const task = m.state.tasks.find((each) => each.id === taskId);
  if (!task) return;
  const da = m.lang === "da";
  await m.removeTask(taskId, { undo: false });
  let undone = false;
  // The message's button and the key (Cmd+Z) are the same Undo: it runs once.
  const undo = () => {
    if (undone) return;
    undone = true;
    toast.dismiss(TODO_TO_EVENT_TOAST);
    void m.recreateTask(task).then(m.refresh);
    void undoEvent().catch((err) =>
      toast.error(err instanceof Error ? err.message : da ? "Kunne ikke slette begivenheden." : "Could not delete the event.")
    );
  };
  m.lastUndoRef.current = undo;
  toast(da ? "Opgaven er nu en begivenhed" : "To-do converted to an event", {
    id: TODO_TO_EVENT_TOAST,
    duration: 8000,
    action: { label: da ? "Fortryd" : "Undo", onClick: undo },
  });
}

/**
 * The tasks of a day, while the pointer rests on one of them in the week:
 * each as its card, the same card a click on the task opens, so it is
 * changed in the same way. See CalendarDayPopover.
 */
function renderCalendarDay(m: TodoPageModel) {
  return m.calendarDay ? <CalendarDayPopover m={m} /> : null;
}

/**
 * The add-task box over the Calendar, beside the day that was
 * double-clicked (or whose "+ Add a task" was pressed). It makes a new task,
 * or puts an existing one on the day: see CalendarNewTask.
 */
export function renderCalendarNewTask(m: TodoPageModel, request: CalendarTaskRequest) {
  return (
    <CalendarNewTask
      key={`${request.dateKey}-${request.startMinutes ?? "day"}`}
      m={m}
      request={request}
    />
  );
}

/**
 * Give a task on the Calendar the hours of the place it was put, if any:
 * its time is that start. When the reader dragged out the hours and the
 * task has no Duration (`hasDuration` false), the length dragged is its
 * Duration too; a task with a Duration keeps it.
 */
function giveCalendarHours(
  id: string,
  request: { startMinutes: number | null; endMinutes?: number | null },
  fallbackMinutes: number,
  hasDuration: boolean
) {
  if (request.startMinutes == null) return;
  const dragged = request.endMinutes != null && request.endMinutes > request.startMinutes;
  const end = dragged
    ? (request.endMinutes as number)
    : request.startMinutes + fallbackMinutes;
  window.PlanModule?.setTaskTime(
    id,
    request.startMinutes,
    Math.min(end, 23 * 60),
    dragged && !hasDuration
  );
}

/**
 * A calendar event made into a to-do: a task on no list, for the people
 * the calendar shows, on the event's day and at its hours. The id of the
 * new task, or null when it was not made.
 */
export async function makeTodoOfCalendarEvent(m: TodoPageModel, todo: TodoOfEvent): Promise<string | null> {
  const timed = todo.startMinutes != null && todo.endMinutes != null;
  const id = await m.addTask("week", {
    ...EMPTY_TASK_DRAFT,
    text: todo.text,
    dueOn: todo.dueOn,
    notes: todo.notesHtml,
    duration: timed ? String((todo.endMinutes as number) - (todo.startMinutes as number)) : "",
    assigneeIds: calendarPeople(m),
    // Not marked "Show in Months view": the week shows every to-do of a
    // day, and a change made in the week does not put it in the months.
    showOnCalendar: false,
  });
  if (!id) return null;
  if (timed) {
    window.PlanModule?.setTaskTime(id, todo.startMinutes as number, Math.min(todo.endMinutes as number, 23 * 60), false);
  }
  return id;
}

export type CalendarTodoCreateRequest = {
  dateKey: string;
  startMinutes: number | null;
  endMinutes?: number | null;
  anchor: CalendarTaskRequest["anchor"];
  /** What the box starts with: the words typed in the event form. */
  name?: string;
  notesHtml?: string;
  /** Told the name as it is typed. */
  onNameChange?: (name: string) => void;
};

/**
 * The To-Do tab inside the unified Calendar create dialog: lets the user
 * either create a new to-do or place an existing to-do on the chosen day/slot.
 */
export function CalendarTodoCreator({
  m,
  request,
  onDone,
}: {
  m: TodoPageModel;
  request: CalendarTodoCreateRequest;
  onDone: () => void;
}) {
  const { state, setCalendarCard, t, listsSorted: lists, mutateTask } = m;
  const [mode, setMode] = React.useState<"new" | "existing">("new");
  useNoTaskDraftUnless(mode === "new");
  const showCard = (id: string) => {
    onDone();
    setCalendarCard({ taskId: id, anchor: request.anchor });
  };
  const pickExisting = (task: TodoTask) => {
    void (async () => {
      await mutateTask(task.id, {
        dueOn: request.dateKey,
        showOnCalendar: true,
        // Its new hours are the calendar's own, so an old zone goes.
        ...(task.dueZone && request.startMinutes != null ? { dueZone: null } : null),
      });
      giveCalendarHours(
        task.id,
        request,
        task.expectedDurationMinutes || 30,
        Boolean(task.expectedDurationMinutes)
      );
      showCard(task.id);
    })();
  };
  return (
    <div className="cal-ev-todo-body">
      <div className="calendar-task-mode" role="tablist">
        {(["new", "existing"] as const).map((each) => (
          <button
            key={each}
            type="button"
            role="tab"
            aria-selected={mode === each}
            className={`calendar-task-mode-btn${mode === each ? " active" : ""}`}
            onClick={() => setMode(each)}
          >
            {t(each === "new" ? "calendarNewTask" : "calendarExistingTask")}
          </button>
        ))}
      </div>
      {mode === "new" ? (
        renderNewTaskComposer(m, request, onDone)
      ) : (
        <div className="calendar-task-pick">
          <TaskSwitchPicker
            tasks={state.tasks}
            lists={lists}
            preferredListId={null}
            placeholder={t("calendarPickTaskPlaceholder")}
            t={t}
            onPick={pickExisting}
            onEscape={onDone}
          />
        </div>
      )}
    </div>
  );
}

/**
 * Two ways in, side by side at the top. "New task" is the add-task box of
 * a list, with the due day set. "Existing task" is the focus window's task
 * switcher: the task picked gets the day as its due date. Either way the
 * task is ticked for the Calendar, gets its hours when the click was in the
 * hours of the week view, and then its card takes the place of the box, as
 * after a click on a task.
 */
function CalendarNewTask({ m, request }: { m: TodoPageModel; request: CalendarTaskRequest }) {
  // Every list, not the tab group the list view has open: the Calendar is
  // the whole board's.
  const { state, setCalendarCard, setCalendarNew, t, listsSorted: lists, mutateTask, calendarPopoverPlace } = m;
  const planStorage = React.useContext(TodoPlanStorageContext);
  const canCreateEvent = Boolean(planStorage?.initOptions?.().onCreateCalendarEvent);
  const [mode, setMode] = React.useState<"new" | "existing">("new");
  // Kept while "Existing task" is looked at, and for the "Event" form.
  const [name, setName] = React.useState("");
  useNoTaskDraftUnless(mode === "new");
  const showCard = (id: string) => {
    setCalendarNew(null);
    setCalendarCard({ taskId: id, anchor: request.anchor });
  };
  const pickExisting = (task: TodoTask) => {
    void (async () => {
      await mutateTask(task.id, {
        dueOn: request.dateKey,
        showOnCalendar: true,
        // Its new hours are the calendar's own, so an old zone goes.
        ...(task.dueZone && request.startMinutes != null ? { dueZone: null } : null),
      });
      giveCalendarHours(
        task.id,
        request,
        task.expectedDurationMinutes || 30,
        Boolean(task.expectedDurationMinutes)
      );
      showCard(task.id);
    })();
  };
  const openNewEvent = () => {
    setCalendarNew(null);
    window.dispatchEvent(new CustomEvent("dh-calendar-open-new-event", { detail: { ...request, title: name } }));
  };
  return (
    <div
      className="calendar-task-popover calendar-task-popover--new"
      role="dialog"
      aria-label={t("addTask")}
      style={calendarPopoverPlace(request.anchor)}
    >
      <div className="calendar-task-mode" role="tablist">
        {(["new", "existing"] as const).map((each) => (
          <button
            key={each}
            type="button"
            role="tab"
            aria-selected={mode === each}
            className={`calendar-task-mode-btn${mode === each ? " active" : ""}`}
            onClick={() => setMode(each)}
          >
            {t(each === "new" ? "calendarNewTask" : "calendarExistingTask")}
          </button>
        ))}
        {canCreateEvent ? (
          <button
            type="button"
            role="tab"
            aria-selected={false}
            className="calendar-task-mode-btn"
            onClick={openNewEvent}
          >
            Event
          </button>
        ) : null}
      </div>
      {mode === "new" ? (
        renderNewTaskComposer(m, { ...request, name, onNameChange: setName }, () => setCalendarNew(null))
      ) : (
        <div className="calendar-task-pick">
          <TaskSwitchPicker
            tasks={state.tasks}
            lists={lists}
            preferredListId={null}
            placeholder={t("calendarPickTaskPlaceholder")}
            t={t}
            onPick={pickExisting}
            onEscape={() => setCalendarNew(null)}
          />
        </div>
      )}
    </div>
  );
}

/** The task drawn on the Calendar as it is written: gone when the box is
    put away or "Existing task" is picked. */
function useNoTaskDraftUnless(writing: boolean) {
  React.useEffect(() => {
    if (writing) return;
    window.PlanModule?.setTaskDraft?.(null);
  }, [writing]);
  React.useEffect(() => () => window.PlanModule?.setTaskDraft?.(null), []);
}

/** The people the Calendar shows the tasks of ("My tasks", or the faces
    picked): a task made there goes to them, so it shows where it was made.
    With everyone shown, it goes to the reader, as in the lists. */
function calendarPeople(m: TodoPageModel): string[] {
  const picked = window.PlanModule?.pickedTaskPeople?.() ?? null;
  if (!picked) return newTaskAssigneeIds(m);
  const known = new Set(m.state.people.map((person) => person.id));
  return picked.filter((id) => known.has(id));
}

/**
 * Add the task written in a Calendar add-task box: ticked for the
 * Calendar, first of its day's tasks, and given the hours of the place it
 * was put, if any. The id of the new task, or null when it was not made.
 */
export async function addCalendarTask(
  m: TodoPageModel,
  request: Pick<CalendarTodoCreateRequest, "dateKey" | "startMinutes" | "endMinutes">,
  draft: TaskDraft
): Promise<string | null> {
  const { state, mutateTask, addTask } = m;
  window.PlanModule?.setTaskDraft?.(null);
  // First of its day's tasks, where it was drawn as it was typed:
  // a new task goes last, and a full Due row in the week hid it. First at
  // once, not only when the server answers.
  const dayPositions = state.tasks
    .filter((task) => task.dueOn === draft.dueOn && !task.completed)
    .map((task) => task.position);
  const first = dayPositions.length ? Math.min(...dayPositions) - 1 : undefined;
  const id = await addTask("week", draft, first);
  if (!id) return null;
  await mutateTask(id, {
    showOnCalendar: true,
    ...(first != null ? { position: first } : null),
  });
  if (draft.dueOn === request.dateKey) {
    giveCalendarHours(
      id,
      { startMinutes: request.startMinutes, endMinutes: request.endMinutes },
      calendarLengthMinutes(draft.duration),
      draft.duration.trim() !== ""
    );
  }
  return id;
}

/**
 * The add-task box with what the Calendar gives it: the day as the due
 * day, and the people the Calendar shows. `drawDraft`: the task is drawn
 * on the Calendar as it is written.
 */
export function CalendarTaskComposer({
  m,
  dateKey,
  autoFocus,
  drawDraft,
  words,
  onNameChange,
  onAdd,
}: {
  m: TodoPageModel;
  dateKey: string;
  autoFocus?: boolean;
  drawDraft?: boolean;
  /** The name and note the box starts with. */
  words?: { name?: string; notesHtml?: string };
  onNameChange?: (name: string) => void;
  onAdd: (draft: TaskDraft) => void;
}) {
  // Every list, and No list to start: what the list view has open is not
  // the Calendar's.
  const { state, assignEnabled, setPeopleEditorOpen, lang, t, listsSorted: lists, uploaderForList } = m;
  // The words are for one task: once it is added, the box starts empty.
  const addedRef = React.useRef(false);
  return (
    <AddTaskComposer
      placeholder={t("addTaskPlaceholder")}
      addLabel={t("addTask")}
      minutesLabel={t("minutes")}
      // Asked again after each add: the people picked may have changed.
      initialDraft={() => ({
        dueOn: dateKey,
        assigneeIds: calendarPeople(m),
        ...(addedRef.current ? null : { text: words?.name ?? "", notes: words?.notesHtml ?? "" }),
      })}
      autoFocus={autoFocus}
      onDraftChanged={(draft) => {
        if (drawDraft) {
          // Once a task is added, the empty box that starts again is not a
          // task: drawn, it was a "New task" beside the one just added.
          const emptyAgain = addedRef.current && !draft.text.trim();
          window.PlanModule?.setTaskDraft?.(
            draft.dueOn && !emptyAgain ? { dateKey: draft.dueOn, name: draft.text } : null
          );
        }
        onNameChange?.(draft.text);
      }}
      onSubmit={(draft) => {
        addedRef.current = true;
        onAdd(draft);
      }}
      uploadImageForList={uploaderForList}
      resolveImageSrc={resolveBasecampImage}
      people={state.people}
      assignEnabled={assignEnabled}
      onEditPeople={() => setPeopleEditorOpen(true)}
      lists={lists}
      defaultList={null}
      lang={lang}
      t={t}
    />
  );
}

function renderNewTaskComposer(
  m: TodoPageModel,
  request: CalendarTodoCreateRequest,
  close: () => void
) {
  return (
    <CalendarTaskComposer
      m={m}
      dateKey={request.dateKey}
      autoFocus
      drawDraft
      words={request}
      onNameChange={request.onNameChange}
      onAdd={(draft) => {
        // The box goes at once: left open for the server's answer, it was
        // empty and hid the new task. The task's card comes with the answer.
        close();
        void addCalendarTask(m, request, draft).then((id) => {
          if (id) m.setCalendarCard({ taskId: id, anchor: request.anchor });
        });
      }}
    />
  );
}
