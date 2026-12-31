import { TodoFocusPanel } from "@/components/todo/TodoFocusPanel";
import { todoHostApi } from "@/lib/todo/standalone-api";

/**
 * One bundle, two windows, in the To-Do and Calendar apps. The main window
 * mounts the board. The focus window (Rust opens it at
 * `index.html?focus=1&…`, see apps/todo/src-tauri/src/focus.rs) mounts only
 * the focus bar. The task's id, title, duration and elapsed time travel in
 * the URL, so the bar paints at once. The panel reads and writes tasks the
 * same way as the app's board.
 */
export function FocusWindow({ params }: { params: URLSearchParams }) {
  const taskId = params.get("taskId");
  if (!taskId) return null;
  const elapsed = Number(params.get("elapsed"));
  const duration = Number(params.get("duration"));
  return (
    <TodoFocusPanel
      initialTaskId={taskId}
      initialTitle={params.get("title")?.trim() || undefined}
      initialDurationMinutes={
        Number.isFinite(duration) && duration > 0 ? duration : null
      }
      initialFullscreen={params.get("fullscreen") === "1"}
      initialElapsedMs={Number.isFinite(elapsed) && elapsed > 0 ? elapsed : 0}
      // Two focus windows can be up at once. The second wears another colour.
      slot={params.get("slot") === "2" ? 2 : 1}
      api={todoHostApi}
    />
  );
}
