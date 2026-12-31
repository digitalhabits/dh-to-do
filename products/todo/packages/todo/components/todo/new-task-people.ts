import type { TodoPageModel } from "@/components/todo/use-todo-page";
import { seededAssignees } from "@/lib/todo/optimistic-task";

/**
 * Who a new task is for to start with. With people's faces picked on the
 * board, those people, as the add has always done (seededAssignees), so
 * the task shows where it was made. Otherwise the reader, when assigning
 * is on and the reader is on the roster; else nobody. The add-task box
 * shows it on its Assign chip, where it can be changed before the add.
 */
export function newTaskAssigneeIds(
  m: Pick<TodoPageModel, "assignEnabled" | "mePersonIds" | "assigneeFilterIds" | "assigneeFilterPeople">
): string[] {
  if (!m.assignEnabled) return [];
  const picked = seededAssignees([], m.assigneeFilterIds, m.assigneeFilterPeople);
  if (picked.length) return picked;
  const me = m.mePersonIds[0];
  return me ? [me] : [];
}
