"use client";

import * as React from "react";

import { allTimeZones, suggestedTimeZones, zoneOffsetLabel } from "@/lib/todo/calendar-events";
import type { TodoLang } from "@/lib/todo/i18n";

/** "GMT", "CET", or "GMT+9" where a zone has no short name: as the hub shows it. */
function zoneShortName(zone: string, lang: TodoLang): string {
  try {
    const part = new Intl.DateTimeFormat(lang === "da" ? "da-DK" : "en-GB", {
      timeZone: zone,
      timeZoneName: "short",
    })
      .formatToParts(new Date())
      .find((p) => p.type === "timeZoneName");
    return part?.value || zoneOffsetLabel(zone);
  } catch {
    return zoneOffsetLabel(zone);
  }
}

const zoneName = (zone: string) => zone.replace(/_/g, " ");

/**
 * The event's time zone: a quiet line under its times. The times above are
 * clock times in this zone. It starts as the zone the calendar is read in.
 * A press opens a list to search, as the hub's workshop form has it: the
 * zone's name, and its short name at the right. The zones picked before
 * come first, then all of them, and the picked one is in view.
 */
export function TimeZoneSelect({
  value,
  onChange,
  lang,
  onOpenChange,
}: {
  value: string;
  onChange: (next: string) => void;
  /** The list was opened or closed, for a box that has to be placed again. */
  onOpenChange?: (open: boolean) => void;
  lang: TodoLang;
}) {
  const tx = (en: string, da: string) => (lang === "da" ? da : en);
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const first = React.useMemo(() => suggestedTimeZones(value), [value]);
  const all = React.useMemo(() => {
    const rest = allTimeZones().filter((z) => !first.includes(z));
    return [...first, ...rest].map((zone) => ({ zone, short: zoneShortName(zone, lang) }));
  }, [first, lang]);
  const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const q = fold(query.trim());
  const shown = q
    ? all.filter(({ zone, short }) => fold(`${zoneName(zone)} ${short} ${zoneOffsetLabel(zone)}`).includes(q))
    : all;

  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    // The picked zone in the middle of the list, as the hub has it.
    const timer = window.setTimeout(() => {
      listRef.current?.querySelector(".is-on")?.scrollIntoView({ block: "center" });
    }, 0);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.clearTimeout(timer);
    };
  }, [open]);

  React.useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  const pick = (zone: string) => {
    onChange(zone);
    setOpen(false);
    setQuery("");
  };

  return (
    <div className="cal-ev-zone-wrap" ref={wrapRef}>
      <button
        type="button"
        className="cal-ev-zone"
        aria-haspopup="listbox"
        aria-expanded={open}
        title={tx("Time zone of the times above", "Tidszone for tiderne ovenfor")}
        onClick={() => setOpen((was) => !was)}
      >
        {zoneName(value)} · {zoneShortName(value, lang)}
      </button>
      {open ? (
        <div
          className="cal-ev-zone-menu"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              setOpen(false);
            }
          }}
        >
          <input
            className="cal-ev-zone-search"
            autoFocus
            value={query}
            placeholder={tx("Search time zones", "Søg i tidszoner")}
            aria-label={tx("Search time zones", "Søg i tidszoner")}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (shown[0]) pick(shown[0].zone);
              }
            }}
          />
          <div className="cal-ev-zone-list" role="listbox" ref={listRef}>
            {shown.length === 0 ? (
              <div className="cal-ev-zone-none">{tx("No time zones match", "Ingen tidszoner passer")}</div>
            ) : (
              shown.map(({ zone, short }, i) => (
                <React.Fragment key={zone}>
                  {!q && i === first.length && first.length > 0 ? <div className="cal-ev-zone-line" /> : null}
                  <button
                    type="button"
                    role="option"
                    aria-selected={zone === value}
                    className={`cal-ev-zone-item${zone === value ? " is-on" : ""}`}
                    onClick={() => pick(zone)}
                  >
                    <span>{zoneName(zone)}</span>
                    <span className="cal-ev-zone-short">{short}</span>
                  </button>
                </React.Fragment>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
