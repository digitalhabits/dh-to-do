/**
 * What a sync writes to a task of the board.
 *
 * A sync reads the tasks, talks to the service for seconds, and then writes
 * what it settled. A task that somebody edited in those seconds was put
 * back to its old words. So each field is written only if it is still as
 * the sync read it. An edited field stays as it is, and because the base
 * goes down as settled, the next sync finds the edit and sends it.
 */
import { todoDb } from "./db-driver";

type Row = Record<string, unknown>;

/** The settled task. A field left out is not touched. */
export type SettledTask = {
  text: string;
  done: boolean;
  /** "" and null: none. */
  notesHtml?: string | null;
  due?: string | null;
  parentId?: string | null;
};

const words = (value: unknown) => (value as string | null | undefined) ?? "";

export async function writeSettledTask(
  /** The task as the sync read it. */
  read: Row,
  next: SettledTask,
  options: {
    /** The time of the change, when the service's side was taken. */
    stamp: string | null;
    /** Columns only the sync writes: the service's id and base. */
    own?: Record<string, unknown>;
  }
): Promise<void> {
  const params: unknown[] = [];
  const put = (value: unknown) => `$${params.push(value)}`;
  const sets: string[] = [];
  const asRead: string[] = [];

  const field = (column: string, value: string | null | undefined, empty: string | null) => {
    if (value === undefined) return;
    const same = `COALESCE(${column}, '') = ${put(words(read[column]))}`;
    asRead.push(same);
    sets.push(`${column} = CASE WHEN ${same} THEN ${put(value || empty)} ELSE ${column} END`);
  };
  field("text", next.text, "");
  field("notes_html", next.notesHtml, null);
  field("due_on", next.due, null);
  field("parent_task_id", next.parentId, null);

  const sameDone = `completed = ${put(Boolean(read.completed))}`;
  asRead.push(sameDone);
  const done = put(next.done);
  sets.push(
    `completed = CASE WHEN ${sameDone} THEN ${done} ELSE completed END`,
    `completed_at = CASE WHEN NOT (${sameDone}) THEN completed_at
                         WHEN ${done} AND NOT completed THEN NOW()
                         WHEN NOT ${done} THEN NULL
                         ELSE completed_at END`
  );
  // An edit made here since keeps its own time.
  if (options.stamp) {
    sets.push(`updated_at = CASE WHEN ${asRead.join(" AND ")} THEN ${put(options.stamp)} ELSE updated_at END`);
  }
  for (const [column, value] of Object.entries(options.own ?? {})) sets.push(`${column} = ${put(value)}`);
  await todoDb().query(`UPDATE todo_tasks SET ${sets.join(", ")} WHERE id = ${put(read.id)}`, params);
}
