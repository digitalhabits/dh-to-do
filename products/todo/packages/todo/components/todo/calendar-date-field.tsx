import * as React from "react";

import { DuePopover } from "@/components/todo/DuePopover";
import { makeT, type TodoLang } from "@/lib/todo/i18n";
import { dueOnToDate } from "@/lib/todo/task-draft";

/** The year is said only when it is not this one: the row is narrow. */
function showsYear(dateKey: string): boolean {
  return dateKey.slice(0, 4) !== String(new Date().getFullYear());
}

/**
 * A day of the event: a button with the day in words, which opens To-Do's
 * month picker (DuePopover), the same one a task's due date uses. The
 * browser's own date box drew the system's picker, which did not fit.
 */
export function CalendarDateField({
  lang,
  value,
  min,
  onChange,
  label,
}: {
  lang: TodoLang;
  /** "YYYY-MM-DD". */
  value: string;
  /** No day before this one: an earlier pick becomes this day. */
  min?: string;
  onChange: (next: string) => void;
  label: string;
}) {
  const t = React.useMemo(() => makeT(lang), [lang]);
  const [open, setOpen] = React.useState(false);
  const buttonRef = React.useRef<HTMLButtonElement | null>(null);
  const date = dueOnToDate(value);
  const words = (year: boolean) =>
    date
      ? date.toLocaleDateString(lang === "da" ? "da-DK" : "en-GB", {
          weekday: "short",
          day: "numeric",
          month: "short",
          ...(year ? { year: "numeric" } : null),
        })
      : value;
  const shown = words(showsYear(value));
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`cal-ev-input cal-ev-date cal-ev-date-button${open ? " is-open" : ""}`}
        aria-label={`${label}: ${words(true)}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        {shown}
      </button>
      <DuePopover
        open={open}
        anchorEl={buttonRef.current}
        value={value || null}
        onPick={(picked) => {
          setOpen(false);
          if (!picked) return;
          onChange(min && picked < min ? min : picked);
          buttonRef.current?.focus();
        }}
        onClose={() => setOpen(false)}
        label={label}
        removable={false}
        lang={lang}
        t={t}
      />
    </>
  );
}
