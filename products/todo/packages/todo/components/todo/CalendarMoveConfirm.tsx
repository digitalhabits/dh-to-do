/**
 * Before an event with guests moves to another time: Google can email them
 * about it. The reader chooses to tell them, to move it without telling
 * them, or to leave it where it was. Same look as To-Do's other questions
 * (renderConfirmDialog).
 */

import * as React from "react";

import type { SeriesScope } from "@/components/todo/calendar-event-repeat";
import type { CalendarOpenedEvent } from "@/lib/todo/calendar-events";
import type { CalendarEventMoveTarget } from "@/lib/todo/calendar-event-move";
import { clockText } from "@/lib/todo/calendar-prefs";
import { otherGuests } from "@/lib/todo/calendar-event-move";

export type CalendarMoveRequest = {
  event: CalendarOpenedEvent;
  to: CalendarEventMoveTarget;
  /** A repeating event: which events of its series move. */
  scope?: SeriesScope;
};

function clock(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  return clockText(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
}

function newTimeText(to: CalendarEventMoveTarget): string {
  const dayOf = (key: string) =>
    new Date(`${key}T12:00:00`).toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
  const day = dayOf(to.dateKey);
  if (to.isAllDay && to.endDateKey && to.endDateKey > to.dateKey) {
    return `${day} – ${dayOf(to.endDateKey)}, all day`;
  }
  if (to.isAllDay) return `${day}, all day`;
  return `${day}, ${clock(to.startMinutes)}–${clock(to.endMinutes)}`;
}

/** "Ana", "Ana and Ben", "Ana, Ben and 3 others". */
function guestNames(event: CalendarOpenedEvent): string {
  const names = otherGuests(event).map((a) => a.displayName?.trim() || a.email);
  if (names.length <= 2) return names.join(" and ");
  const rest = names.length - 2;
  return `${names.slice(0, 2).join(", ")} and ${rest} ${rest === 1 ? "other" : "others"}`;
}

export function CalendarMoveConfirm({
  request,
  onChoose,
}: {
  request: CalendarMoveRequest;
  /** "all": move and tell the guests. "none": move only. null: do not move. */
  onChoose: (sendUpdates: "all" | "none" | null) => void;
}) {
  const { event, to } = request;
  const count = otherGuests(event).length;

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onChoose(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onChoose]);

  return (
    <div
      className="modal-overlay calendar-move-confirm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onChoose(null);
      }}
    >
      <div className="modal-content" role="dialog" aria-modal="true">
        <h3>{event.title ? `Move "${event.title}"?` : "Move this event?"}</h3>
        <p className="calendar-confirm-text">
          New time: {newTimeText(to)}
        </p>
        <p className="calendar-confirm-text">
          {guestNames(event)} {count === 1 ? "is" : "are"} invited. Google can notify{" "}
          {count === 1 ? "this person" : "them"} by email about the new time.
        </p>
        <div className="calendar-confirm-buttons">
          <button className="calendar-confirm-btn calendar-confirm-btn--primary" autoFocus onClick={() => onChoose("all")}>
            Move and notify
          </button>
          <button className="calendar-confirm-btn" onClick={() => onChoose("none")}>
            Move, don&apos;t notify
          </button>
          <button className="calendar-confirm-btn calendar-confirm-btn--quiet" onClick={() => onChoose(null)}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
