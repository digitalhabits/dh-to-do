/**
 * The Today session's queue: the ids it works through, in its own order.
 *
 * The page holds it, and null when no session runs. Each change below
 * leaves a null as it is: a late answer to a session that has closed does
 * not open it again. The task in hand is the first of the queue that is
 * not done.
 *
 * No React in here, so a test can read it.
 */

import type { TodoTask } from "./types";

export type SessionQueue = string[] | null;

/**
 * A new session's queue: the open cards of the Today column, as it stands.
 * The steps due today are cards there too (todayStepCards), in its order.
 */
export function sessionQueueOf(today: Pick<TodoTask, "id" | "completed">[]): string[] {
  return today.filter((task) => !task.completed).map((task) => task.id);
}

/**
 * Take a finished task back up in the session.
 *
 * The task in hand is nothing more than the first of the queue that is not
 * done, so bringing one back is two things and not one: clear the tick, and
 * move it to the front. Clearing the tick alone would leave the task where
 * it happened to sit, which for one finished early is behind everything
 * still to do — and the session would look unchanged.
 */
export function queueWithFirst(ids: SessionQueue, id: string): SessionQueue {
  return ids ? [id, ...ids.filter((other) => other !== id)] : ids;
}

/** Skip: the task goes to the end of the queue, and the next one runs. */
export function queueWithLast(ids: SessionQueue, id: string): SessionQueue {
  return ids ? [...ids.filter((other) => other !== id), id] : ids;
}

/** A task added inside the session joins the end of its queue. */
export function queueWithAdded(ids: SessionQueue, id: string): SessionQueue {
  return ids ? [...ids, id] : ids;
}

/** The order the session's list was dragged into, and the rest after it. */
export function queueReordered(ids: SessionQueue, order: string[]): SessionQueue {
  return ids ? [...order, ...ids.filter((id) => !order.includes(id))] : ids;
}

/**
 * The session's tasks, from the board: the open ones are the Today column's,
 * in the board's order, and the finished ones are the ones of this session's
 * queue that are done. So a task whose date moves off today leaves the
 * session, a task added to Today joins it, and an order changed on either
 * side is the one order both show. The steps due today are cards of the
 * column (todayStepCards), so they are in the session at their place there.
 */
export function sessionTasksFromBoard<T extends Pick<TodoTask, "id" | "completed">>(
  ids: string[],
  todayColumn: T[],
  tasks: T[]
): T[] {
  const open = todayColumn.filter((task) => !task.completed);
  const done = ids
    .map((id) => tasks.find((task) => task.id === id))
    .filter((task): task is T => Boolean(task?.completed));
  return [...open, ...done];
}

/**
 * The task a focus window goes on to when its task is ticked in the
 * session: the first open one after it, else the first open one before
 * it. Null when the session has nothing left, or when that task has a
 * window of its own already (two windows would show one task).
 */
export function nextSessionTaskAfter<T extends Pick<TodoTask, "id" | "completed">>(
  sessionTasks: T[],
  doneId: string,
  focusedIds: ReadonlySet<string>
): T | null {
  const at = sessionTasks.findIndex((task) => task.id === doneId);
  if (at < 0) return null;
  const order = [...sessionTasks.slice(at + 1), ...sessionTasks.slice(0, at)];
  const next = order.find((task) => !task.completed && task.id !== doneId);
  if (!next || focusedIds.has(next.id)) return null;
  return next;
}

/** nextSessionTaskAfter, from the session's ids and the board as it is. */
export function nextFocusInSession<T extends Pick<TodoTask, "id" | "completed">>(
  ids: string[] | null,
  todayColumn: T[],
  tasks: T[],
  doneId: string,
  focusedIds: ReadonlySet<string>
): T | null {
  if (!ids) return null;
  return nextSessionTaskAfter(sessionTasksFromBoard(ids, todayColumn, tasks), doneId, focusedIds);
}
