//! Local SQLite board for standalone Digital Habits: To-Do.

use parking_lot::Mutex;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};
use thiserror::Error;

const SCHEMA_VERSION: i32 = 23;

/// How long one app waits while the other one writes.
const BUSY_WAIT: Duration = Duration::from_secs(5);

#[derive(Debug, Error)]
pub enum DbError {
  #[error("{0}")]
  Message(String),
  #[error(transparent)]
  Sqlite(#[from] rusqlite::Error),
}

pub type DbResult<T> = Result<T, DbError>;

#[derive(Clone)]
pub struct TodoDb {
  conn: Arc<Mutex<Connection>>,
}

impl TodoDb {
  pub fn open(path: &Path) -> DbResult<Self> {
    if let Some(parent) = path.parent() {
      std::fs::create_dir_all(parent).map_err(|e| {
        DbError::Message(format!("Could not create data directory: {e}"))
      })?;
    }
    Self::open_at(path, SCHEMA_VERSION)
  }

  /// Open the board at version `last`: the newest, but for a test that makes
  /// an older board.
  fn open_at(path: &Path, last: i32) -> DbResult<Self> {
    let mut conn = Connection::open(path)?;
    // To-Do and the Calendar can open one board. The second one waits.
    conn.busy_timeout(BUSY_WAIT)?;
    use_wal(&conn)?;
    migrate(&mut conn, last)?;
    Ok(Self {
      conn: Arc::new(Mutex::new(conn)),
    })
  }

  pub fn default_path(app_data_dir: PathBuf) -> PathBuf {
    app_data_dir.join("todo.sqlite3")
  }
}

/// Two programs can read and write a WAL file at the same time. The change to
/// WAL is made once for a file, and SQLite does not wait for it: when the
/// other app has the file just then, it is tried again.
fn use_wal(conn: &Connection) -> DbResult<()> {
  let start = Instant::now();
  loop {
    match conn.execute_batch("PRAGMA journal_mode = WAL;") {
      Err(err) if is_busy(&err) && start.elapsed() < BUSY_WAIT => {
        std::thread::sleep(Duration::from_millis(20));
      }
      done => return Ok(done?),
    }
  }
}

fn is_busy(err: &rusqlite::Error) -> bool {
  matches!(
    err.sqlite_error_code(),
    Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)
  )
}

fn version_of(conn: &Connection) -> DbResult<i32> {
  let has_table: bool = conn.query_row(
    "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_version')",
    [],
    |row| row.get(0),
  )?;
  if !has_table {
    return Ok(0);
  }
  Ok(
    conn
      .query_row("SELECT version FROM schema_version LIMIT 1", [], |row| row.get(0))
      .optional()?
      .unwrap_or(0),
  )
}

/// Bring the board up to version `last`, all of it or nothing.
///
/// The steps are in one transaction. An app that is stopped halfway leaves
/// the board as it was, and the next start does the steps again. Without it,
/// a step was half done for good, and the board never opened again.
fn migrate(conn: &mut Connection, last: i32) -> DbResult<()> {
  // Foreign keys are off for the steps: step 11 makes a table again. SQLite
  // takes no notice of the setting inside a transaction, so it is set here.
  conn.execute_batch("PRAGMA foreign_keys = OFF;")?;
  let done = if version_of(conn)? < last { run_steps(conn, last) } else { Ok(()) };
  conn.execute_batch("PRAGMA foreign_keys = ON;")?;
  done
}

fn run_steps(conn: &mut Connection, last: i32) -> DbResult<()> {
  // The write lock first, then the version: the other app can have done the
  // steps while this one waited.
  let conn = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
  // In this form, as each step: the page's tests read the schema from here
  // (tests/fake-board.mjs).
  conn.execute_batch(
    r#"
    CREATE TABLE IF NOT EXISTS schema_version (
      version INTEGER NOT NULL
    );
    "#,
  )?;
  let version = version_of(&conn)?;

  if version < 1 && 1 <= last {
    conn.execute_batch(
      r#"
      CREATE TABLE IF NOT EXISTS todo_groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        colour TEXT,
        position REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS todo_lists (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        group_id TEXT REFERENCES todo_groups (id) ON DELETE SET NULL,
        colour TEXT,
        emoji TEXT,
        position REAL NOT NULL DEFAULT 0,
        basecamp_project_id TEXT,
        basecamp_list_id TEXT,
        reminders_list_id TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS todo_lists_group_idx
        ON todo_lists (group_id, position);

      CREATE TABLE IF NOT EXISTS todo_people (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        colour TEXT,
        photo_url TEXT,
        source_kind TEXT,
        source_id TEXT,
        position REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS todo_tasks (
        id TEXT PRIMARY KEY,
        list_id TEXT NOT NULL REFERENCES todo_lists (id) ON DELETE CASCADE,
        text TEXT NOT NULL DEFAULT '',
        notes_html TEXT,
        completed INTEGER NOT NULL DEFAULT 0,
        completed_at TEXT,
        is_favourite INTEGER NOT NULL DEFAULT 0,
        favourite_position REAL,
        is_backlog INTEGER NOT NULL DEFAULT 0,
        is_today INTEGER NOT NULL DEFAULT 0,
        colour TEXT,
        expected_duration_minutes INTEGER,
        time_spent_seconds INTEGER NOT NULL DEFAULT 0,
        position REAL NOT NULL DEFAULT 0,
        basecamp_id TEXT,
        reminders_id TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS todo_tasks_list_idx
        ON todo_tasks (list_id, completed, position);

      CREATE TABLE IF NOT EXISTS todo_task_assignees (
        task_id TEXT NOT NULL REFERENCES todo_tasks (id) ON DELETE CASCADE,
        person_id TEXT NOT NULL REFERENCES todo_people (id) ON DELETE CASCADE,
        position REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (task_id, person_id)
      );

      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (1);
      "#,
    )?;
  }

  let version: i32 = conn
    .query_row(
      "SELECT version FROM schema_version LIMIT 1",
      [],
      |row| row.get(0),
    )
    .optional()?
    .unwrap_or(0);

  if version < 2 && 2 <= last {
    conn.execute_batch(
      r#"
      CREATE TABLE IF NOT EXISTS todo_basecamp_connection (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        account_id TEXT NOT NULL,
        access_token TEXT NOT NULL,
        refresh_token TEXT,
        email TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (2);
      "#,
    )?;
  }

  let version: i32 = conn
    .query_row(
      "SELECT version FROM schema_version LIMIT 1",
      [],
      |row| row.get(0),
    )
    .optional()?
    .unwrap_or(0);

  if version < 3 && 3 <= last {
    // Basecamp assignee sync. `basecamp_person_id` says who a person is in
    // Basecamp; `source_kind` / `source_id` keep saying where the row came
    // from. `assignees_updated_at` stamps assignment changes on their own,
    // so an unrelated edit cannot overwrite a reassignment made in Basecamp.
    conn.execute_batch(
      r#"
      ALTER TABLE todo_people ADD COLUMN email TEXT;
      ALTER TABLE todo_people ADD COLUMN basecamp_person_id TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS todo_people_basecamp_person_idx
        ON todo_people (basecamp_person_id)
        WHERE basecamp_person_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS todo_people_email_idx
        ON todo_people (lower(email))
        WHERE email IS NOT NULL;
      ALTER TABLE todo_tasks ADD COLUMN assignees_updated_at TEXT;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (3);
      "#,
    )?;
  }

  let version: i32 = conn
    .query_row(
      "SELECT version FROM schema_version LIMIT 1",
      [],
      |row| row.get(0),
    )
    .optional()?
    .unwrap_or(0);

  if version < 4 && 4 <= last {
    // One Basecamp to-do maps to one local task. The pull half of the sync
    // decides that a remote to-do is new from a task snapshot that it reads
    // before it calls the Basecamp API. Two syncs that overlap both read the
    // snapshot before either one inserts, so both insert the same to-do.
    // The index rejects the second insert. One app instance makes the race
    // rare here, but the planner shares this sync design over Postgres and
    // hit it, so the guarantee belongs in both stores.
    conn.execute_batch(
      r#"
      DELETE FROM todo_tasks
       WHERE basecamp_id IS NOT NULL
         AND rowid NOT IN (
           SELECT MIN(rowid) FROM todo_tasks
            WHERE basecamp_id IS NOT NULL
            GROUP BY list_id, basecamp_id
         );
      CREATE UNIQUE INDEX IF NOT EXISTS todo_tasks_basecamp_id_idx
        ON todo_tasks (list_id, basecamp_id)
        WHERE basecamp_id IS NOT NULL;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (4);
      "#,
    )?;
  }

  if version < 5 && 5 <= last {
    // What each task last agreed with Basecamp.
    //
    // The sync compared the two live copies and let the newer clock win.
    // That cannot tell "somebody edited this" from "the other side
    // reformatted it", and Basecamp reformats every push — it keeps its
    // own subset of HTML and rewrites the rest. So an untouched note read
    // as an edit, and the newer clock overwrote a real edit with it.
    //
    // These three hold the last state both sides are known to have held.
    // Null means no exchange has been recorded, so nothing needs
    // backfilling: the sync falls back to the old comparison once and
    // writes a base as it goes.
    conn.execute_batch(
      r#"
      ALTER TABLE todo_tasks ADD COLUMN basecamp_base_text TEXT;
      ALTER TABLE todo_tasks ADD COLUMN basecamp_base_notes TEXT;
      ALTER TABLE todo_tasks ADD COLUMN basecamp_base_completed INTEGER;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (5);
      "#,
    )?;
  }

  let version: i32 = conn
    .query_row(
      "SELECT version FROM schema_version LIMIT 1",
      [],
      |row| row.get(0),
    )
    .optional()?
    .unwrap_or(0);

  if version < 6 && 6 <= last {
    // Someday column: work that is not in the real backlog.
    conn.execute_batch(
      r#"
      ALTER TABLE todo_tasks ADD COLUMN is_someday INTEGER NOT NULL DEFAULT 0;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (6);
      "#,
    )?;
  }

  if version < 7 && 7 <= last {
    // Subtasks — Basecamp's "steps", one row per step. The base columns
    // serve the same three-copy sync the tasks use.
    conn.execute_batch(
      r#"
      CREATE TABLE IF NOT EXISTS todo_subtasks (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES todo_tasks (id) ON DELETE CASCADE,
        text TEXT NOT NULL DEFAULT '',
        completed INTEGER NOT NULL DEFAULT 0,
        position REAL NOT NULL DEFAULT 0,
        basecamp_id TEXT,
        basecamp_base_text TEXT,
        basecamp_base_completed INTEGER,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS todo_subtasks_task_idx
        ON todo_subtasks (task_id, position);
      CREATE UNIQUE INDEX IF NOT EXISTS todo_subtasks_basecamp_idx
        ON todo_subtasks (task_id, basecamp_id)
        WHERE basecamp_id IS NOT NULL;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (7);
      "#,
    )?;
  }

  if version < 8 && 8 <= last {
    // A subtask is a task with a parent — see Postgres migration 066.
    // The rows move over, ids and Basecamp links intact, and the thin
    // table goes.
    conn.execute_batch(
      r#"
      ALTER TABLE todo_tasks ADD COLUMN parent_task_id TEXT
        REFERENCES todo_tasks (id) ON DELETE CASCADE;
      CREATE INDEX IF NOT EXISTS todo_tasks_parent_idx
        ON todo_tasks (parent_task_id)
        WHERE parent_task_id IS NOT NULL;
      INSERT OR IGNORE INTO todo_tasks
        (id, list_id, parent_task_id, text, completed, completed_at, position,
         basecamp_id, basecamp_base_text, basecamp_base_completed,
         created_at, updated_at)
      SELECT s.id, t.list_id, s.task_id, s.text, s.completed,
             CASE WHEN s.completed THEN s.updated_at ELSE NULL END,
             s.position, s.basecamp_id, s.basecamp_base_text,
             s.basecamp_base_completed, s.created_at, s.updated_at
        FROM todo_subtasks s
        JOIN todo_tasks t ON t.id = s.task_id;
      DROP TABLE todo_subtasks;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (8);
      "#,
    )?;
  }

  if version < 9 && 9 <= last {
    // A due date, in Basecamp's shape: YYYY-MM-DD as text — see Postgres
    // migration 074. The base column serves the three-copy sync.
    conn.execute_batch(
      r#"
      ALTER TABLE todo_tasks ADD COLUMN due_on TEXT;
      ALTER TABLE todo_tasks ADD COLUMN basecamp_base_due_on TEXT;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (9);
      "#,
    )?;
  }

  if version < 10 && 10 <= last {
    // The due date a task was last put in Today for — see Postgres
    // migration 075.
    conn.execute_batch(
      r#"
      ALTER TABLE todo_tasks ADD COLUMN due_promoted_on TEXT;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (10);
      "#,
    )?;
  }

  if version < 11 && 11 <= last {
    // A task may have no list — see Postgres migration 077. SQLite cannot
    // drop NOT NULL in place, so the table is made again without it and
    // the rows move over, ids intact. Foreign keys are off here (see
    // migrate): on, dropping the old table would take the assignees with
    // it. The rename points the assignees' reference at the new table.
    conn.execute_batch(
      r#"
      CREATE TABLE todo_tasks_v11 (
        id TEXT PRIMARY KEY,
        list_id TEXT REFERENCES todo_lists (id) ON DELETE CASCADE,
        text TEXT NOT NULL DEFAULT '',
        notes_html TEXT,
        completed INTEGER NOT NULL DEFAULT 0,
        completed_at TEXT,
        is_favourite INTEGER NOT NULL DEFAULT 0,
        favourite_position REAL,
        is_backlog INTEGER NOT NULL DEFAULT 0,
        is_today INTEGER NOT NULL DEFAULT 0,
        colour TEXT,
        expected_duration_minutes INTEGER,
        time_spent_seconds INTEGER NOT NULL DEFAULT 0,
        position REAL NOT NULL DEFAULT 0,
        basecamp_id TEXT,
        reminders_id TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        assignees_updated_at TEXT,
        basecamp_base_text TEXT,
        basecamp_base_notes TEXT,
        basecamp_base_completed INTEGER,
        is_someday INTEGER NOT NULL DEFAULT 0,
        parent_task_id TEXT REFERENCES todo_tasks_v11 (id) ON DELETE CASCADE,
        due_on TEXT,
        basecamp_base_due_on TEXT,
        due_promoted_on TEXT
      );
      INSERT INTO todo_tasks_v11
        (id, list_id, text, notes_html, completed, completed_at,
         is_favourite, favourite_position, is_backlog, is_today, colour,
         expected_duration_minutes, time_spent_seconds, position,
         basecamp_id, reminders_id, created_by, created_at, updated_at,
         assignees_updated_at, basecamp_base_text, basecamp_base_notes,
         basecamp_base_completed, is_someday, parent_task_id, due_on,
         basecamp_base_due_on, due_promoted_on)
      SELECT
         id, list_id, text, notes_html, completed, completed_at,
         is_favourite, favourite_position, is_backlog, is_today, colour,
         expected_duration_minutes, time_spent_seconds, position,
         basecamp_id, reminders_id, created_by, created_at, updated_at,
         assignees_updated_at, basecamp_base_text, basecamp_base_notes,
         basecamp_base_completed, is_someday, parent_task_id, due_on,
         basecamp_base_due_on, due_promoted_on
        FROM todo_tasks;
      DROP TABLE todo_tasks;
      ALTER TABLE todo_tasks_v11 RENAME TO todo_tasks;
      CREATE INDEX IF NOT EXISTS todo_tasks_list_idx
        ON todo_tasks (list_id, completed, position);
      CREATE UNIQUE INDEX IF NOT EXISTS todo_tasks_basecamp_id_idx
        ON todo_tasks (list_id, basecamp_id)
        WHERE basecamp_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS todo_tasks_parent_idx
        ON todo_tasks (parent_task_id)
        WHERE parent_task_id IS NOT NULL;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (11);
      "#,
    )?;
  }

  if version < 12 && 12 <= last {
    // Pictures in notes that Basecamp does not hold — a task on no list,
    // or on a list Basecamp does not know. The note names one by id on
    // its tag (see media-store.ts); the web view reads it on the
    // `todo-media` scheme. The planner keeps the same in its private
    // bucket.
    conn.execute_batch(
      r#"
      CREATE TABLE IF NOT EXISTS todo_media (
        id TEXT PRIMARY KEY,
        content_type TEXT NOT NULL,
        filename TEXT NOT NULL DEFAULT '',
        filesize INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        bytes BLOB NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (12);
      "#,
    )?;
  }

  if version < 13 && 13 <= last {
    // A task with a due date can be shown on the Calendar view, on its
    // due day. Off until the reader asks for it. See Postgres migration
    // 083.
    conn.execute_batch(
      r#"
      ALTER TABLE todo_tasks ADD COLUMN show_on_calendar INTEGER NOT NULL DEFAULT 0;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (13);
      "#,
    )?;
  }

  if version < 14 && 14 <= last {
    // A deleted list is kept, with its tasks, and can be brought back.
    // See Postgres migration 094.
    conn.execute_batch(
      r#"
      ALTER TABLE todo_lists ADD COLUMN deleted_at TEXT;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (14);
      "#,
    )?;
  }

  if version < 15 && 15 <= last {
    // Somebody on a task only because of one of its subtasks comes off
    // the task when they have no open subtask left. See Postgres
    // migration 097, which marks the older assignments the same way.
    conn.execute_batch(
      r#"
      ALTER TABLE todo_task_assignees ADD COLUMN from_step INTEGER NOT NULL DEFAULT 0;
      UPDATE todo_task_assignees
         SET from_step = 1
       WHERE EXISTS (
         SELECT 1
           FROM todo_tasks c
           JOIN todo_task_assignees ca ON ca.task_id = c.id
          WHERE c.parent_task_id = todo_task_assignees.task_id
            AND ca.person_id = todo_task_assignees.person_id
            AND ca.created_at <= datetime(todo_task_assignees.created_at, '+5 seconds')
       );
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (15);
      "#,
    )?;
  }

  if version < 16 && 16 <= last {
    // A list can be linked to a GitHub repository, and a task to one of
    // its issues. See Postgres migration 099.
    conn.execute_batch(
      r#"
      ALTER TABLE todo_lists ADD COLUMN github_repo TEXT;
      ALTER TABLE todo_lists ADD COLUMN github_cursor TEXT;
      ALTER TABLE todo_lists ADD COLUMN github_etag TEXT;
      ALTER TABLE todo_tasks ADD COLUMN github_public INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE todo_tasks ADD COLUMN github_repo TEXT;
      ALTER TABLE todo_tasks ADD COLUMN github_number INTEGER;
      ALTER TABLE todo_tasks ADD COLUMN github_base TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS todo_tasks_github_issue_idx
        ON todo_tasks (github_repo, github_number)
        WHERE github_number IS NOT NULL;
      ALTER TABLE todo_people ADD COLUMN github_login TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS todo_people_github_login_idx
        ON todo_people (github_login)
        WHERE github_login IS NOT NULL;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (16);
      "#,
    )?;
  }

  if version < 17 && 17 <= last {
    // The person's GitHub sign-in, from the device flow
    // (lib/todo/github-device.ts). The planner signs in as a GitHub App
    // on its server and has no such table.
    conn.execute_batch(
      r#"
      CREATE TABLE IF NOT EXISTS todo_github_connection (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        access_token TEXT NOT NULL,
        login TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (17);
      "#,
    )?;
  }

  if version < 18 && 18 <= last {
    // Review requests as tasks: what a task's GitHub number names, and
    // the list's poll of open pull requests. See Postgres migration 101.
    conn.execute_batch(
      r#"
      ALTER TABLE todo_lists ADD COLUMN github_pulls_etag TEXT;
      ALTER TABLE todo_tasks ADD COLUMN github_kind TEXT;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (18);
      "#,
    )?;
  }

  if version < 19 && 19 <= last {
    // A list can be linked to a Google Tasks list, and a task to one of
    // its tasks (lib/todo/google-link.ts, google-sync.ts). In tables of
    // their own, not columns: only the desktop app syncs Google Tasks,
    // so the shared store and Postgres know nothing of it. A row of
    // todo_google_tasks whose task is gone is a task deleted here: the
    // next sync deletes it in Google. No foreign key, for that reason.
    // The sign-in itself is not in this database (google.rs keeps it in
    // the system's credential store).
    conn.execute_batch(
      r#"
      CREATE TABLE IF NOT EXISTS todo_google_lists (
        list_id TEXT PRIMARY KEY,
        account TEXT NOT NULL,
        google_list_id TEXT NOT NULL,
        cursor TEXT
      );
      CREATE TABLE IF NOT EXISTS todo_google_tasks (
        task_id TEXT PRIMARY KEY,
        list_id TEXT NOT NULL,
        google_id TEXT NOT NULL UNIQUE,
        base TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS todo_google_tasks_list_idx
        ON todo_google_tasks (list_id);
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (19);
      "#,
    )?;
  }

  if version < 20 && 20 <= last {
    // The same for Microsoft To Do (lib/todo/microsoft-link.ts,
    // microsoft-sync.ts): a list linked to a Microsoft list, a task to
    // one of its tasks, in tables of their own. A row of
    // todo_microsoft_tasks whose task is gone is a task deleted here.
    // `cursor` holds Microsoft's delta link, the place the next read of
    // changes starts. The sign-in is in the system's credential store
    // (microsoft.rs).
    conn.execute_batch(
      r#"
      CREATE TABLE IF NOT EXISTS todo_microsoft_lists (
        list_id TEXT PRIMARY KEY,
        account TEXT NOT NULL,
        microsoft_list_id TEXT NOT NULL,
        cursor TEXT
      );
      CREATE TABLE IF NOT EXISTS todo_microsoft_tasks (
        task_id TEXT PRIMARY KEY,
        list_id TEXT NOT NULL,
        microsoft_id TEXT NOT NULL UNIQUE,
        base TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS todo_microsoft_tasks_list_idx
        ON todo_microsoft_tasks (list_id);
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (20);
      "#,
    )?;
  }

  if version < 21 && 21 <= last {
    // A subtask's place among the cards of the board's Today column.
    // NULL: not placed yet, so it shows above Today's tasks. See
    // Postgres migration 123.
    conn.execute_batch(
      r#"
      ALTER TABLE todo_tasks ADD COLUMN today_position REAL;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (21);
      "#,
    )?;
  }

  if version < 22 && 22 <= last {
    // A task can have a time on its due day: "HH:MM", no zone. NULL for
    // every task until the reader gives one a time, and a task with NULL
    // is as it was before. See Postgres migration 127.
    conn.execute_batch(
      r#"
      ALTER TABLE todo_tasks ADD COLUMN due_time TEXT;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (22);
      "#,
    )?;
  }

  if version < 23 && 23 <= last {
    // A task's time can have a time zone. NULL for a time that is the
    // same wherever the reader is, as every time was before. See Postgres
    // migration 129.
    conn.execute_batch(
      r#"
      ALTER TABLE todo_tasks ADD COLUMN due_zone TEXT;
      DELETE FROM schema_version;
      INSERT INTO schema_version (version) VALUES (23);
      "#,
    )?;
  }

  conn.commit()?;
  Ok(())
}

/// One statement from the TypeScript store: portable SQL plus its parameters.
#[derive(serde::Deserialize)]
pub struct SqlStatement {
  pub sql: String,
  #[serde(default)]
  pub params: Vec<Value>,
}

/// What one statement produced: the rows it returned, and how many rows it
/// changed. The TypeScript driver reads both, because the store checks
/// `rowCount` on updates and reads `RETURNING` rows on inserts.
fn run_statement(
  conn: &Connection,
  statement: &SqlStatement,
) -> DbResult<Value> {
  let mut prepared = conn.prepare(&statement.sql)?;
  let column_names: Vec<String> =
    prepared.column_names().iter().map(|s| s.to_string()).collect();
  let bound = rusqlite::params_from_iter(
    statement.params.iter().map(json_to_sql),
  );
  let mut rows_out: Vec<Value> = Vec::new();
  let mut rows = prepared.query(bound)?;
  while let Some(row) = rows.next()? {
    let mut object = Map::new();
    for (index, name) in column_names.iter().enumerate() {
      object.insert(name.clone(), sql_to_json(row.get_ref(index)?));
    }
    rows_out.push(Value::Object(object));
  }
  drop(rows);
  drop(prepared);
  Ok(json!({ "rows": rows_out, "rowCount": conn.changes() }))
}

fn json_to_sql(value: &Value) -> rusqlite::types::Value {
  use rusqlite::types::Value as Sql;
  match value {
    Value::Null => Sql::Null,
    // SQLite has no boolean type. The schema stores 0 and 1.
    Value::Bool(b) => Sql::Integer(if *b { 1 } else { 0 }),
    Value::Number(n) => {
      if let Some(i) = n.as_i64() {
        Sql::Integer(i)
      } else {
        Sql::Real(n.as_f64().unwrap_or(0.0))
      }
    }
    Value::String(s) => Sql::Text(s.clone()),
    // Arrays and objects have no SQLite shape. Store their JSON.
    other => Sql::Text(other.to_string()),
  }
}

fn sql_to_json(value: rusqlite::types::ValueRef<'_>) -> Value {
  use rusqlite::types::ValueRef;
  match value {
    ValueRef::Null => Value::Null,
    ValueRef::Integer(i) => json!(i),
    ValueRef::Real(f) => json!(f),
    ValueRef::Text(t) => json!(String::from_utf8_lossy(t)),
    ValueRef::Blob(_) => Value::Null,
  }
}

impl TodoDb {
  /// Run one statement for the TypeScript store.
  pub fn sql_query(&self, statement: &SqlStatement) -> DbResult<Value> {
    let conn = self.conn.lock();
    run_statement(&conn, statement)
  }

  /// Run statements inside one transaction, so a failure changes nothing.
  /// The portable form of what a Postgres data-modifying CTE does in one
  /// statement — see setTaskAssignees in people-store.ts.
  pub fn sql_batch(&self, statements: &[SqlStatement]) -> DbResult<()> {
    let mut conn = self.conn.lock();
    let tx = conn.transaction()?;
    for statement in statements {
      run_statement(&tx, statement)?;
    }
    tx.commit()?;
    Ok(())
  }
}

impl TodoDb {
  /// Keep a note picture. Answers with what the note's tag needs.
  pub fn media_write(
    &self,
    bytes: &[u8],
    content_type: &str,
    filename: &str,
    width: Option<i64>,
    height: Option<i64>,
  ) -> DbResult<Value> {
    let id = uuid::Uuid::new_v4().to_string();
    let conn = self.conn.lock();
    conn.execute(
      "INSERT INTO todo_media (id, content_type, filename, filesize, width, height, bytes)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
      rusqlite::params![id, content_type, filename, bytes.len() as i64, width, height, bytes],
    )?;
    Ok(json!({
      "id": id,
      "contentType": content_type,
      "filename": filename,
      "filesize": bytes.len(),
      "width": width,
      "height": height,
    }))
  }

  /// A note picture: its bytes, content type and file name.
  pub fn media_read(&self, id: &str) -> DbResult<Option<(Vec<u8>, String, String)>> {
    let conn = self.conn.lock();
    let found = conn
      .query_row(
        "SELECT bytes, content_type, filename FROM todo_media WHERE id = ?1",
        [id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
      )
      .optional()?;
    Ok(found)
  }
}

#[cfg(test)]
mod media_tests {
  use super::*;
  use uuid::Uuid;

  #[test]
  fn a_note_picture_comes_back_as_it_went_in() {
    let path = std::env::temp_dir()
      .join(format!("todo-media-test-{}.sqlite3", Uuid::new_v4()));
    let db = TodoDb::open(&path).expect("open");
    let bytes: Vec<u8> = (0..=255u8).collect();
    let stored = db
      .media_write(&bytes, "image/png", "shot.png", Some(640), Some(480))
      .expect("write");
    let id = stored["id"].as_str().expect("id").to_string();
    assert_eq!(stored["filesize"], json!(256));
    let (back, content_type, filename) =
      db.media_read(&id).expect("read").expect("found");
    assert_eq!(back, bytes);
    assert_eq!(content_type, "image/png");
    assert_eq!(filename, "shot.png");
    assert!(db.media_read("nothing").expect("read").is_none());
    // The generic bridge never leaks the bytes: a blob reads as null there.
    let row = db
      .sql_query(&SqlStatement {
        sql: "SELECT bytes, filesize FROM todo_media WHERE id = ?1".into(),
        params: vec![json!(id)],
      })
      .expect("query");
    assert!(row["rows"][0]["bytes"].is_null());
    assert_eq!(row["rows"][0]["filesize"], json!(256));
  }
}

#[cfg(test)]
mod bridge_tests {
  use super::*;
  use uuid::Uuid;

  /// The statements here are the exact output of toSqlite() in
  /// sqlite-driver.ts over the store's SQL — generated, not hand-written.
  /// The test proves the translated dialect runs against the real schema:
  /// placeholders, datetime('now'), CASE on 0/1, ON CONFLICT, RETURNING.
  #[test]
  fn translated_store_sql_runs() {
    let path = std::env::temp_dir()
      .join(format!("todo-bridge-test-{}.sqlite3", Uuid::new_v4()));
    let db = TodoDb::open(&path).expect("open");

    let q = |sql: &str, params: Vec<Value>| {
      db.sql_query(&SqlStatement { sql: sql.into(), params })
        .expect("query")
    };

    q(
      "INSERT INTO todo_lists (id, name, position) VALUES (?1, ?2, 1)",
      vec![json!("list-1"), json!("List")],
    );

    // create_task, translated: CASE WHEN ?8 THEN datetime('now'), position
    // subselect, ON CONFLICT DO NOTHING, RETURNING *.
    let create = "INSERT INTO todo_tasks\n       (id, list_id, text, expected_duration_minutes, is_favourite, is_backlog,\n        is_today, is_someday, completed, completed_at, reminders_id, position, created_by)\n     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9,\n             CASE WHEN ?9 THEN datetime('now') ELSE NULL END,\n             ?10,\n             (SELECT COALESCE(MAX(position), 0) + 1 FROM todo_tasks\n               WHERE list_id = ?2 AND NOT completed),\n             ?11)\n     ON CONFLICT (id) DO NOTHING\n     RETURNING *";
    let params = vec![
      json!("task-1"), json!("list-1"), json!("hello"), json!(null),
      json!(0), json!(0), json!(1), json!(0), json!(0), json!(null), json!("mcp:test"),
    ];
    let made = q(create, params.clone());
    assert_eq!(made["rows"].as_array().unwrap().len(), 1);
    assert!(made["rows"][0]["completed_at"].is_null());
    assert_eq!(made["rows"][0]["is_today"], json!(1));

    // Replaying the same create returns no rows: the store reads that as
    // "already exists" and loads the row instead.
    let replay = q(create, params);
    assert_eq!(replay["rows"].as_array().unwrap().len(), 0);

    // setTaskAssignees, translated: the batch that replaced the Postgres CTE.
    q(
      "INSERT INTO todo_people (id, name, position) VALUES (?1, ?2, 1)",
      vec![json!("person-1"), json!("Someone")],
    );
    db.sql_batch(&[
      SqlStatement {
        sql: "DELETE FROM todo_task_assignees\n                WHERE task_id = ?1\n                  AND person_id NOT IN (?2)".into(),
        params: vec![json!("task-1"), json!("person-1")],
      },
      SqlStatement {
        sql: "UPDATE todo_tasks SET assignees_updated_at = ?2 WHERE id = ?1".into(),
        params: vec![json!("task-1"), json!("2026-08-13T12:00:00.000Z")],
      },
      SqlStatement {
        sql: "INSERT INTO todo_task_assignees (task_id, person_id, position)\n            VALUES (?1, ?2, ?3)\n            ON CONFLICT (task_id, person_id)\n            DO UPDATE SET position = EXCLUDED.position".into(),
        params: vec![json!("task-1"), json!("person-1"), json!(0)],
      },
    ])
    .expect("batch");
    let linked = q(
      "SELECT person_id FROM todo_task_assignees WHERE task_id = ?1",
      vec![json!("task-1")],
    );
    assert_eq!(linked["rows"][0]["person_id"], json!("person-1"));

    // update_task, translated: rowCount reports the change.
    let updated = q(
      "UPDATE todo_tasks SET text = ?1, completed = ?2, completed_at = datetime('now'), updated_at = datetime('now')\n       WHERE id = ?3",
      vec![json!("done"), json!(1), json!("task-1")],
    );
    assert_eq!(updated["rowCount"], json!(1));

    // The sync's pull insert, translated: conflict target on the partial
    // unique index. Two inserts of one Basecamp id leave one row.
    let pull = "INSERT INTO todo_tasks\n         (id, list_id, text, notes_html, completed, completed_at, position, basecamp_id)\n       VALUES (?1, ?2, ?3, ?4, ?5, CASE WHEN ?5 THEN datetime('now') ELSE NULL END,\n               (SELECT COALESCE(MAX(position), 0) + 1 FROM todo_tasks WHERE list_id = ?2),\n               ?6)\n       ON CONFLICT (list_id, basecamp_id) WHERE basecamp_id IS NOT NULL\n         DO NOTHING\n       RETURNING id";
    let first = q(pull, vec![json!("pull-1"), json!("list-1"), json!("from bc"), json!(null), json!(0), json!("bc-9")]);
    assert_eq!(first["rows"].as_array().unwrap().len(), 1);
    let second = q(pull, vec![json!("pull-2"), json!("list-1"), json!("from bc"), json!(null), json!(0), json!("bc-9")]);
    assert_eq!(second["rows"].as_array().unwrap().len(), 0);

    // create_subtask, translated: a child task, positioned among its
    // siblings, on the v8 schema.
    let sub = q(
      "INSERT INTO todo_tasks (id, list_id, parent_task_id, text, position)\n     VALUES (?1, ?2, ?3,\n       (SELECT COALESCE(MAX(position), 0) + 1 FROM todo_tasks WHERE parent_task_id = ?3), ?4)\n     RETURNING *",
      vec![json!("sub-1"), json!("list-1"), json!("pull-1"), json!("a step")],
    );
    assert_eq!(sub["rows"][0]["parent_task_id"], json!("pull-1"));

    // The step sync's pull insert: same conflict target as the task pull —
    // steps and to-dos share one id space, so one index covers both.
    let step_pull = "INSERT INTO todo_tasks\n         (id, list_id, parent_task_id, text, completed, position, basecamp_id,\n          basecamp_base_text, basecamp_base_completed)\n       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?4, ?5)\n       ON CONFLICT (list_id, basecamp_id) WHERE basecamp_id IS NOT NULL\n         DO NOTHING";
    q(step_pull, vec![json!("sub-2"), json!("list-1"), json!("pull-1"), json!("remote step"), json!(0), json!(2.0), json!("step-7")]);
    q(step_pull, vec![json!("sub-3"), json!("list-1"), json!("pull-1"), json!("remote step"), json!(0), json!(2.0), json!("step-7")]);
    let steps = q(
      "SELECT count(*) AS n FROM todo_tasks WHERE parent_task_id = ?1",
      vec![json!("pull-1")],
    );
    assert_eq!(steps["rows"][0]["n"], json!(2));

    // Deleting the task takes its children with it.
    q("DELETE FROM todo_tasks WHERE id = ?1", vec![json!("pull-1")]);
    let orphans = q(
      "SELECT count(*) AS n FROM todo_tasks WHERE parent_task_id = ?1",
      vec![json!("pull-1")],
    );
    assert_eq!(orphans["rows"][0]["n"], json!(0));

    // delete_task, translated: RETURNING hands back the sync keys.
    let deleted = q(
      "DELETE FROM todo_tasks WHERE id = ?1 RETURNING list_id, basecamp_id",
      vec![json!("task-1")],
    );
    assert_eq!(deleted["rows"][0]["list_id"], json!("list-1"));

    let _ = std::fs::remove_file(&path);
  }
}

#[cfg(test)]
mod upgrade_tests {
  use super::*;
  use rusqlite::params;
  use std::sync::Barrier;
  use uuid::Uuid;

  /// A file for one test, gone when the test is over.
  struct TestFile(PathBuf);

  impl TestFile {
    fn new() -> Self {
      Self(std::env::temp_dir().join(format!("todo-upgrade-test-{}.sqlite3", Uuid::new_v4())))
    }
  }

  impl Drop for TestFile {
    fn drop(&mut self) {
      for end in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{end}", self.0.display()));
      }
    }
  }

  /// A board as version `at` had it: a list, a task with a step, and a
  /// person on each.
  fn board_at(at: i32) -> TestFile {
    let file = TestFile::new();
    let db = TodoDb::open_at(&file.0, at).expect("make an old board");
    let conn = db.conn.lock();
    conn
      .execute_batch(
        "INSERT INTO todo_lists (id, name, position) VALUES ('shed', 'Shed', 1);
         INSERT INTO todo_people (id, name, position) VALUES ('sam', 'Sam', 1);
         INSERT INTO todo_tasks (id, list_id, text, notes_html, time_spent_seconds, position)
           VALUES ('fence', 'shed', 'Mend the fence æøå', '<b>Two</b> planks', 754, 1.5);
         INSERT INTO todo_task_assignees (task_id, person_id) VALUES ('fence', 'sam');",
      )
      .expect("fill the old board");
    drop(conn);
    file
  }

  fn count(conn: &Connection, sql: &str) -> i64 {
    conn.query_row(sql, [], |row| row.get(0)).expect(sql)
  }

  fn check_board(db: &TodoDb, from: i32) {
    let conn = db.conn.lock();
    let task: (String, String, i64, f64) = conn
      .query_row(
        "SELECT text, notes_html, time_spent_seconds, position FROM todo_tasks WHERE id = 'fence'",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
      )
      .expect("the task");
    assert_eq!(task, ("Mend the fence æøå".into(), "<b>Two</b> planks".into(), 754, 1.5), "from {from}");
    assert_eq!(count(&conn, "SELECT count(*) FROM todo_task_assignees WHERE person_id = 'sam'"), 1, "assignee, from {from}");
    assert_eq!(version_of(&conn).unwrap(), SCHEMA_VERSION, "from {from}");
    assert_eq!(count(&conn, "SELECT count(*) FROM pragma_foreign_key_check"), 0, "from {from}");
    assert_eq!(count(&conn, "PRAGMA foreign_keys"), 1, "foreign keys are on again, from {from}");
  }

  #[test]
  fn a_board_of_each_older_version_keeps_what_it_has() {
    for from in 1..=SCHEMA_VERSION {
      let file = board_at(from);
      check_board(&TodoDb::open(&file.0).unwrap_or_else(|err| panic!("from {from}: {err}")), from);
      check_board(&TodoDb::open(&file.0).expect("open again"), from);
    }
  }

  #[test]
  fn a_step_that_fails_leaves_the_board_as_it_was() {
    let file = board_at(21);
    // Step 23 cannot add this column again, after step 22 has done its part.
    let conn = Connection::open(&file.0).unwrap();
    conn.execute_batch("ALTER TABLE todo_tasks ADD COLUMN due_zone TEXT").unwrap();
    assert!(TodoDb::open(&file.0).is_err());
    assert_eq!(version_of(&conn).unwrap(), 21);
    let has = "SELECT count(*) FROM pragma_table_info('todo_tasks') WHERE name = 'due_time'";
    assert_eq!(count(&conn, has), 0, "step 22 is taken back too");
    // With the cause gone, it opens.
    conn.execute_batch("ALTER TABLE todo_tasks DROP COLUMN due_zone").unwrap();
    check_board(&TodoDb::open(&file.0).expect("open"), 21);
  }

  #[test]
  fn two_apps_can_open_an_old_board_at_the_same_moment() {
    for _ in 0..40 {
      let file = board_at(21);
      // As the stores have it: 3.4.1 did not use WAL.
      Connection::open(&file.0).unwrap().execute_batch("PRAGMA journal_mode = DELETE").unwrap();
      let start = Barrier::new(2);
      std::thread::scope(|scope| {
        for _ in 0..2 {
          scope.spawn(|| {
            start.wait();
            check_board(&TodoDb::open(&file.0).expect("open beside the other app"), 21);
          });
        }
      });
    }
  }

  #[test]
  fn a_board_that_is_up_to_date_opens_while_the_other_app_writes() {
    let file = board_at(SCHEMA_VERSION);
    let mut other = Connection::open(&file.0).unwrap();
    let writing = other.transaction_with_behavior(TransactionBehavior::Immediate).unwrap();
    writing.execute("UPDATE todo_tasks SET position = ?1", params![2.5]).unwrap();
    let start = Instant::now();
    check_board(&TodoDb::open(&file.0).expect("open"), SCHEMA_VERSION);
    assert!(start.elapsed() < Duration::from_secs(2), "it does not wait for the write");
  }
}
