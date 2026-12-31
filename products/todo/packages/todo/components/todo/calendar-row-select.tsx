/**
 * The menu at the right of a row in the event form (Repeat, Alert, Show as).
 *
 * The system draws a menu as wide as its longest choice, with the words at
 * its left: a short one ("None") stood away from the edge. So the words are
 * drawn here, as wide as they are, and the system's menu lies over them,
 * not seen. A press, the keys and a screen reader all get the real menu.
 */

import { ChevronsUpDown } from "lucide-react";

export function RowSelect({
  value,
  onChange,
  choices,
  disabled,
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  choices: { value: string; label: string }[];
  disabled?: boolean;
  className?: string;
}) {
  return (
    <span className="cal-ev-row-select">
      <span className="cal-ev-row-select-words" aria-hidden="true">
        {choices.find((choice) => choice.value === value)?.label ?? ""}
      </span>
      <ChevronsUpDown size={12} aria-hidden="true" />
      <select
        className={`cal-ev-repeat-select ${className}`}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
    </span>
  );
}
