"use client";

import * as React from "react";

import { clockInUse, clockText } from "@/lib/todo/calendar-prefs";

/*
 * The event form's time box: the one Mail's Send later, Snooze and hours
 * use (products/mail/.../date-time-pick.tsx, TimeField), in To-Do's own
 * styles. The To-Do package is copied out on its own, so it cannot take
 * Mail's file; keep the two working the same.
 */

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * "0930", "9.30", "9:30 am", "1pm" → "09:30", "13:00"; null for what is not a
 * time. On the 12-hour clock "1:30" alone is in the half of the day that
 * `near` ("HH:MM") is in.
 */
export function readClock(text: string, near?: string): string | null {
  const match = /^(\d{1,2})(?:[:.]?(\d{2}))?\s*(?:([ap])\.?\s?m?\.?)?$/i.exec(text.trim());
  if (!match || (match[2] === undefined && !match[3])) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  const half = match[3]?.toLowerCase();
  if (half) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (half === "p" ? 12 : 0);
  } else if (near && hours >= 1 && hours <= 12) {
    hours = (hours % 12) + (Number(near.slice(0, 2)) >= 12 ? 12 : 0);
  }
  if (hours > 23 || minutes > 59) return null;
  return `${pad2(hours)}:${pad2(minutes)}`;
}

/** An hour alone ("9", "14") is a time once the box is left. */
function readWhenLeft(text: string, near?: string): string | null {
  return readClock(text, near) ?? (/^\d{1,2}$/.test(text.trim()) ? readClock(`${text.trim()}:00`, near) : null);
}

const QUARTERS = [0, 15, 30, 45];

/**
 * A time box. It takes typing ("0930" is 09:30), and a click opens the time
 * as two columns, hours and minutes in quarters, the chosen ones filled.
 *
 * The columns are drawn inside the form, not in a portal: the form closes
 * on a press outside itself. They are placed with `position: fixed`, so the
 * form's scrolling does not cut them.
 */
export function CalendarTimeField({
  value,
  onChange,
  label,
}: {
  /** "HH:MM". */
  value: string;
  onChange: (hm: string) => void;
  label: string;
}) {
  const clock = clockInUse();
  const near = clock === "12" ? value : undefined;
  const [text, setText] = React.useState(clockText(value, clock));
  const [open, setOpen] = React.useState(false);
  const boxRef = React.useRef<HTMLInputElement | null>(null);
  const listId = React.useId();
  // A new value from outside replaces what is in the box.
  const [shown, setShown] = React.useState(value);
  if (shown !== value) {
    setShown(value);
    setText(clockText(value, clock));
  }
  // An hour picked in the columns changes the box before the minute is:
  // one change for both, not two.
  const [hh, mm] = (readClock(text, near) ?? value).split(":").map(Number);
  const take = (hm: string) => {
    setText(clockText(hm, clock));
    if (hm !== value) onChange(hm);
  };
  const close = () => {
    setOpen(false);
    const hm = readWhenLeft(text, near);
    if (hm) take(hm);
    else setText(clockText(value, clock));
  };
  const minutes =
    QUARTERS.includes(mm) || Number.isNaN(mm) ? QUARTERS : [...QUARTERS, mm].sort((x, y) => x - y);

  return (
    <>
      <input
        ref={boxRef}
        type="text"
        role="combobox"
        inputMode="numeric"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const hm = readClock(e.target.value, near);
          if (hm && hm !== value) {
            // Marked as seen, so it does not come back from outside and
            // replace the words being typed.
            setShown(hm);
            onChange(hm);
          }
        }}
        onClick={() => setOpen(true)}
        onBlur={close}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) {
            e.stopPropagation();
            close();
            return;
          }
          if (e.key === "ArrowDown") setOpen(true);
          if (e.key !== "Enter") return;
          e.preventDefault();
          close();
        }}
        className={`cal-ev-input cal-ev-time cal-ev-time-box${clock === "12" ? " cal-ev-time-box--12" : ""}`}
      />
      {open ? (
        <TimeColumns
          id={listId}
          anchor={boxRef}
          hour={Number.isNaN(hh) ? null : hh}
          minute={Number.isNaN(mm) ? null : mm}
          minutes={minutes}
          clock={clock}
          onHour={(h) => setText(clockText(`${pad2(h)}:${pad2(Number.isNaN(mm) ? 0 : mm)}`, clock))}
          onMinute={(m) => {
            take(`${pad2(Number.isNaN(hh) ? 0 : hh)}:${pad2(m)}`);
            setOpen(false);
          }}
          onClose={close}
        />
      ) : null}
    </>
  );
}

function TimeColumns({
  id,
  anchor,
  hour,
  minute,
  minutes,
  clock,
  onHour,
  onMinute,
  onClose,
}: {
  clock: "12" | "24";
  id: string;
  anchor: React.RefObject<HTMLInputElement | null>;
  hour: number | null;
  minute: number | null;
  minutes: number[];
  onHour: (h: number) => void;
  onMinute: (m: number) => void;
  onClose: () => void;
}) {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const hoursRef = React.useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = React.useState<{ left: number; top: number } | null>(null);

  // Fixed is from the page, or from a moved ancestor, and the Calendar tab
  // can be zoomed (a CSS zoom): measure where 0,0 lands and how big a pixel
  // is, and place the columns under the box — or over it, when the window
  // ends first.
  React.useLayoutEffect(() => {
    const box = anchor.current?.getBoundingClientRect();
    const self = ref.current;
    if (!box || !self) return;
    const origin = self.getBoundingClientRect();
    const zoom = self.offsetWidth ? origin.width / self.offsetWidth || 1 : 1;
    const height = origin.height;
    const below = box.bottom + 4 + height <= window.innerHeight;
    const top = below ? box.bottom + 4 : box.top - 4 - height;
    setPlace({ left: (box.left - origin.left) / zoom, top: (top - origin.top) / zoom });
  }, [anchor]);

  const closeRef = React.useRef(onClose);
  React.useEffect(() => {
    closeRef.current = onClose;
  });
  React.useEffect(() => {
    const chosen = hoursRef.current?.querySelector<HTMLElement>("[aria-selected='true']");
    if (chosen && hoursRef.current) hoursRef.current.scrollTop = chosen.offsetTop - 4;
    // The form scrolled under the columns: they would float off the box.
    const onScroll = (event: Event) => {
      if (ref.current?.contains(event.target as Node)) return;
      closeRef.current();
    };
    window.addEventListener("scroll", onScroll, true);
    return () => window.removeEventListener("scroll", onScroll, true);
  }, []);

  const cell = (on: boolean) => `cal-ev-time-cell${on ? " is-on" : ""}`;
  return (
    <div
      ref={ref}
      id={id}
      role="listbox"
      // Pressing a time keeps the focus in the box, so typing still works.
      onMouseDown={(e) => e.preventDefault()}
      className="cal-ev-time-columns"
      style={{
        left: place?.left ?? 0,
        top: place?.top ?? 0,
        visibility: place ? "visible" : "hidden",
      }}
    >
      <div ref={hoursRef} className="cal-ev-time-col cal-ev-time-col--hours">
        {Array.from({ length: 24 }, (_, h) => (
          <button
            key={h}
            type="button"
            role="option"
            aria-selected={h === hour}
            className={cell(h === hour)}
            onClick={() => onHour(h)}
          >
            {clock === "12" ? clockText(`${pad2(h)}:00`, clock).replace(/[:.]00/, "") : pad2(h)}
          </button>
        ))}
      </div>
      <div className="cal-ev-time-col cal-ev-time-col--minutes">
        {minutes.map((m) => (
          <button
            key={m}
            type="button"
            role="option"
            aria-selected={m === minute}
            className={cell(m === minute)}
            onClick={() => onMinute(m)}
          >
            {pad2(m)}
          </button>
        ))}
      </div>
    </div>
  );
}
