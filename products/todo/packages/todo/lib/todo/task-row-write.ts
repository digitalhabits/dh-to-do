/**
 * The write of one task's row, apart from the store (store.ts) so that file
 * stays under its size limit. The store builds the `SET` parts; this runs
 * them, and knows what to do on a database that has no `due_time` or
 * `due_zone` yet.
 */

import { todoDb } from "./db-driver";

type Row = Record<string, unknown>;

/**
 * The write answers with the row it wrote.
 *
 * This used to write, and then read the task back to return it — three
 * round trips for a flag nobody was waiting to see again, over a pool
 * that holds one connection. `RETURNING` is the same row for the price of
 * the write.
 *
 * The assignees are the one part not in that row. When they were just
 * written we already know them, because setting them answers with them;
 * only an edit that leaves them alone has to ask.
 */
export async function writeTaskRow(
  id: string,
  sets: string[],
  values: unknown[]
): Promise<Row | undefined> {
  let row: Row | undefined;
  if (sets.length) {
    const write = (parts: string[], params: unknown[]) =>
      todoDb().query(
        `UPDATE todo_tasks SET ${parts.join(", ")}, updated_at = NOW()
         WHERE id = $${params.length + 1}
         RETURNING *`,
        [...params, id]
      );
    let parts = { sets, values };
    for (;;) {
      try {
        row = parts.sets.length
          ? (await write(parts.sets, parts.values)).rows[0]
          : (await todoDb().query("SELECT * FROM todo_tasks WHERE id = $1", [id])).rows[0];
        break;
      } catch (err) {
        // Before migration 127 or 129: the rest of the write must not be
        // lost with the time or its zone. With nothing else in it, the task
        // is read as it is.
        const missing = [DUE_ZONE_COLUMN, DUE_TIME_COLUMN].find((c) => isMissingColumn(err, c));
        const without = missing ? withoutColumn(parts.sets, parts.values, missing) : null;
        if (!without) throw err;
        parts = without;
      }
    }
  } else {
    const { rows } = await todoDb().query(
      "SELECT * FROM todo_tasks WHERE id = $1",
      [id]
    );
    row = rows[0];
  }
  return row;
}

/** The column of a task's time (migration 127; db.rs v22). */
export const DUE_TIME_COLUMN = "due_time";

/** The column of that time's zone (migration 129; db.rs v23). */
export const DUE_ZONE_COLUMN = "due_zone";

/** A database before the migration that adds the column. */
function isMissingColumn(err: unknown, column: string): boolean {
  const e = err as { code?: string; message?: string } | null;
  const message = e?.message ?? String(err ?? "");
  // Postgres names the code; SQLite says "no such column: due_time".
  return message.includes(column) && (e?.code === "42703" || /column/i.test(message));
}

/**
 * The same write with one column left out, its `$n` numbered again. Null
 * when the write did not name the column.
 */
export function withoutColumn(
  sets: string[],
  values: unknown[],
  column: string
): { sets: string[]; values: unknown[] } | null {
  const at = sets.findIndex((part) => part.startsWith(`${column} = $`));
  if (at < 0) return null;
  // Each value has one `$n`; a part with no `$` (completed_at) has none.
  const keptValues: unknown[] = [];
  const keptSets: string[] = [];
  sets.forEach((part, i) => {
    if (i === at) return;
    const m = part.match(/^(.*= )\$(\d+)$/);
    if (!m) {
      keptSets.push(part);
      return;
    }
    keptValues.push(values[Number(m[2]) - 1]);
    keptSets.push(`${m[1]}$${keptValues.length}`);
  });
  return { sets: keptSets, values: keptValues };
}
