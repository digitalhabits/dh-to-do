/**
 * "Show as: Busy or Free" and "Private" in the event form. Busy or free is
 * what a colleague or a booking page sees of the reader's time. Private
 * hides what the event is from people who only read the calendar.
 */

import * as React from "react";
import { CalendarClock, Info } from "lucide-react";

import { RowSelect } from "@/components/todo/calendar-row-select";
import type { BusyAndPrivate } from "@/lib/todo/calendar-busy";

type Tx = (en: string, da: string) => string;

/** `startsPrivate`: what the calendar's settings say of a new event on it. */
export function useEventBusy(opened: BusyAndPrivate | null, startsPrivate: boolean) {
  const wasFree = opened?.isFree === true;
  const wasPrivate = opened?.isPrivate === true;
  const [isFree, setIsFree] = React.useState(wasFree);
  // Until the reader ticks the box, a new event follows the calendar it is on.
  const [picked, setIsPrivate] = React.useState<boolean | null>(null);
  const isPrivate = picked ?? (opened ? wasPrivate : startsPrivate);
  return {
    isFree,
    isPrivate,
    setIsFree,
    setIsPrivate,
    reset: () => {
      setIsFree(wasFree);
      setIsPrivate(null);
    },
    /**
     * What to send: only what the reader changed, so that an event keeps
     * what else Google has ("public"). `asNew`: a new event, or the same
     * one made again in another account, which has nothing yet.
     */
    change: (asNew: boolean): BusyAndPrivate => ({
      ...(isFree !== (asNew ? false : wasFree) ? { isFree } : null),
      ...(isPrivate !== (asNew ? false : wasPrivate) ? { isPrivate } : null),
    }),
  };
}

type EventBusy = ReturnType<typeof useEventBusy>;

export function BusyField({ busy, tx }: { busy: EventBusy; tx: Tx }) {
  return (
    <div className="cal-ev-repeat">
      <label className="cal-ev-repeat-row">
        <CalendarClock size={13} aria-hidden="true" />
        <span className="cal-ev-repeat-label">{tx("Show as", "Vis som")}</span>
        <RowSelect
          className="cal-ev-busy-select"
          value={busy.isFree ? "free" : "busy"}
          onChange={(value) => busy.setIsFree(value === "free")}
          choices={[
            { value: "busy", label: tx("Busy", "Optaget") },
            { value: "free", label: tx("Free", "Ledig") },
          ]}
        />
      </label>
    </div>
  );
}

export function PrivateCheck({ busy, tx }: { busy: EventBusy; tx: Tx }) {
  const infoId = React.useId();
  return (
    <span className="cal-ev-private">
      <label className="cal-ev-check-inline cal-ev-private-check">
        <input type="checkbox" checked={busy.isPrivate} onChange={(e) => busy.setIsPrivate(e.target.checked)} />
        <span>{tx("Private", "Privat")}</span>
      </label>
      {/* Beside the label, not in it: a press on it does not tick the box. */}
      <span className="settings-info-hover-wrap">
        <button
          type="button"
          className="settings-info-btn cal-ev-info-btn"
          aria-label={tx("What is private?", "Hvad er privat?")}
          aria-describedby={infoId}
        >
          <Info size={14} aria-hidden="true" />
        </button>
        <span id={infoId} role="tooltip" className="settings-info-tooltip cal-ev-info-text">
          {tx(
            "People you share this calendar with see only that you are busy, not the name or the details. Guests, and people who can change the calendar, still see everything.",
            "Personer, du deler kalenderen med, ser kun, at du er optaget, ikke navnet eller detaljerne. Gæster, og personer der kan ændre kalenderen, ser stadig det hele."
          )}
        </span>
      </span>
    </span>
  );
}
