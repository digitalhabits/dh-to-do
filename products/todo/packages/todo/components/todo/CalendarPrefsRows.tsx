/** The calendar's own rows in the settings: the clock, and a new event's length and alert. */

import * as React from "react";

import { alertChoices, alertWords } from "@/lib/todo/calendar-alerts";
import {
  clockInUse,
  EVENT_MINUTES_CHOICES,
  readEventMinutes,
  readNewEventAlerts,
  writeClock,
  writeEventMinutes,
  writeNewEventAlerts,
  type Clock,
} from "@/lib/todo/calendar-prefs";
import { TodoPlanStorageContext } from "@/lib/todo/plan-storage";

type T = (key: string) => string;

function PrefRow({
  id,
  label,
  value,
  onChange,
  choices,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  choices: { value: string; label: string }[];
}) {
  return (
    <div className="settings-row">
      <label className="settings-row-label" htmlFor={id}>
        {label}
      </label>
      <div className="settings-row-control">
        <select id={id} className="settings-select" value={value} onChange={(e) => onChange(e.target.value)}>
          {choices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

function AlertRow({ t, lang, isAllDay }: { t: T; lang: string; isAllDay: boolean }) {
  const [alerts, setAlerts] = React.useState(() => readNewEventAlerts(isAllDay));
  return (
    <PrefRow
      id={isAllDay ? "all-day-alert-select" : "alert-select"}
      label={t(isAllDay ? "newAllDayAlert" : "newEventAlert")}
      value={alerts.length ? String(alerts[0]) : "none"}
      onChange={(value) => {
        const next = value === "none" ? [] : [Number(value)];
        setAlerts(next);
        writeNewEventAlerts(isAllDay, next);
      }}
      choices={[
        { value: "none", label: t("alertNone") },
        ...alertChoices(isAllDay).map((minutes) => ({ value: String(minutes), label: alertWords(minutes, isAllDay, lang) })),
      ]}
    />
  );
}

export function CalendarPrefsRows({ t, lang }: { t: T; lang: string }) {
  const [clock, setClock] = React.useState<Clock>(clockInUse);
  const [minutes, setMinutes] = React.useState(readEventMinutes);
  // With no way to make events, what a new event gets is not a question.
  const makesEvents = Boolean(React.useContext(TodoPlanStorageContext)?.initOptions?.().onCreateCalendarEvent);
  return (
    <>
      <PrefRow
        id="clock-select"
        label={t("clock")}
        value={clock}
        onChange={(value) => {
          const next: Clock = value === "12" ? "12" : "24";
          setClock(next);
          writeClock(next);
        }}
        choices={[
          { value: "24", label: t("clock24") },
          { value: "12", label: t("clock12") },
        ]}
      />
      {makesEvents ? (
        <>
          <PrefRow
            id="event-minutes-select"
            label={t("eventMinutes")}
            value={String(minutes)}
            onChange={(value) => {
              setMinutes(Number(value));
              writeEventMinutes(Number(value));
            }}
            choices={EVENT_MINUTES_CHOICES.map((choice) => ({
              value: String(choice),
              label: choice === 60 ? t("eventMinutesHour") : t("eventMinutesCount").replace("{n}", String(choice)),
            }))}
          />
          <AlertRow t={t} lang={lang} isAllDay={false} />
          <AlertRow t={t} lang={lang} isAllDay />
        </>
      ) : null}
    </>
  );
}
