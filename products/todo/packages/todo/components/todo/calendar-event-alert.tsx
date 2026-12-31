/** "Alert" in the event form: when the reader is told that the event is near. */

import * as React from "react";
import { Bell } from "lucide-react";

import { RowSelect } from "@/components/todo/calendar-row-select";
import { alertChoices, alertWords } from "@/lib/todo/calendar-alerts";
import { readNewEventAlerts } from "@/lib/todo/calendar-prefs";

type Tx = (en: string, da: string) => string;

const keyOf = (alerts: readonly number[]) => (alerts.length ? alerts.join() : "none");

/**
 * `opened`: null for a new event, which gets the alert in the settings. So
 * does an event that goes from whole days to times, or back: its old alert
 * is for the other kind.
 */
export function useEventAlert(opened: { alerts?: number[]; isAllDay: boolean } | null, isAllDay: boolean) {
  const [picked, setPicked] = React.useState<{ alerts: number[]; isAllDay: boolean } | null>(null);
  const held = opened?.isAllDay === isAllDay ? opened.alerts : readNewEventAlerts(isAllDay);
  const mine = picked?.isAllDay === isAllDay ? picked.alerts : undefined;
  const alerts = mine ?? held;
  const changed = !opened || opened.isAllDay !== isAllDay || (mine !== undefined && keyOf(mine) !== keyOf(held ?? [-1]));
  return {
    alerts,
    isAllDay,
    pick: (next: number[]) => setPicked({ alerts: next, isAllDay }),
    /** The value for "did the reader change the event?": only a pick counts. */
    picked: mine === undefined ? "" : keyOf(mine),
    /** What to send. `asNew`: the event is made, so it has nothing yet. */
    change: (asNew: boolean): { alerts?: number[] } => ((changed || asNew) && alerts ? { alerts } : {}),
    reset: () => setPicked(null),
  };
}

export function AlertField({ alert, lang, tx }: { alert: ReturnType<typeof useEventAlert>; lang: string; tx: Tx }) {
  const { alerts, isAllDay } = alert;
  const listed = [[], ...alertChoices(isAllDay).map((minutes) => [minutes])];
  // One from Google that is not in the list, or more than one.
  const own = alerts && !listed.some((choice) => keyOf(choice) === keyOf(alerts)) ? [alerts] : [];
  const words = (choice: readonly number[]) =>
    choice.length ? choice.map((minutes) => alertWords(minutes, isAllDay, lang)).join(" + ") : tx("None", "Ingen");
  return (
    <div className="cal-ev-repeat">
      <label className="cal-ev-repeat-row">
        <Bell size={13} aria-hidden="true" />
        <span className="cal-ev-repeat-label">{tx("Alert", "Påmindelse")}</span>
        <RowSelect
          className="cal-ev-alert-select"
          value={alerts ? keyOf(alerts) : "calendar"}
          onChange={(value) => alert.pick([...own, ...listed].find((choice) => keyOf(choice) === value) ?? [])}
          choices={[
            ...(alerts ? [] : [{ value: "calendar", label: tx("As the calendar", "Som kalenderen") }]),
            ...[...own, ...listed].map((choice) => ({ value: keyOf(choice), label: words(choice) })),
          ]}
        />
      </label>
    </div>
  );
}
