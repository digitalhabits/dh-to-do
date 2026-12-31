"use client";

import * as React from "react";
import { Users, X } from "lucide-react";

import type { CalendarEventAttendee, CalendarInvitee } from "@/lib/todo/calendar-events";
import type { TodoLang } from "@/lib/todo/i18n";

type Tx = (en: string, da: string) => string;

/** Finds people for the typed words. Null: the host suggests nobody. */
export type InviteeSuggest = (query: string) => Promise<CalendarInvitee[]>;

const MAX_SHOWN = 6;

export function rsvpBadge(status: string | undefined, tx: Tx): { symbol: string; title: string; className: string } {
  switch (status) {
    case "accepted":
      return { symbol: "✓", title: tx("Accepted", "Accepteret"), className: "is-accepted" };
    case "declined":
      return { symbol: "×", title: tx("Declined", "Afvist"), className: "is-declined" };
    case "tentative":
      return { symbol: "?", title: tx("Maybe", "Måske"), className: "is-tentative" };
    default:
      return { symbol: "·", title: tx("Awaiting reply", "Venter på svar"), className: "is-pending" };
  }
}

/** The last name or address being typed: what is after the last comma. */
const typedWords = (input: string) => input.slice(input.lastIndexOf(",") + 1).trim();

/**
 * The people to suggest for what is typed, a moment after the last key.
 * Those already invited are left out. An answer that comes after a newer
 * key is dropped.
 */
function useInviteeSuggestions(
  input: string,
  suggest: InviteeSuggest | undefined,
  attendees: CalendarEventAttendee[]
): CalendarInvitee[] {
  const [found, setFound] = React.useState<{ query: string; people: CalendarInvitee[] }>({ query: "", people: [] });
  const query = typedWords(input);
  React.useEffect(() => {
    if (!suggest || query.length < 2) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      suggest(query).then(
        (people) => {
          if (!stale) setFound({ query, people });
        },
        () => {
          if (!stale) setFound({ query, people: [] });
        }
      );
    }, 120);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [query, suggest]);
  return React.useMemo(() => {
    // The answer for other words than the ones in the field is not shown.
    if (query.length < 2 || !found.query || !query.toLowerCase().startsWith(found.query.toLowerCase())) return [];
    const invited = new Set(attendees.map((a) => a.email.toLowerCase()));
    const q = query.toLowerCase();
    return found.people
      .filter((p) => !invited.has(p.email.toLowerCase()))
      .filter((p) => `${p.name ?? ""} ${p.email}`.toLowerCase().includes(q))
      .slice(0, MAX_SHOWN);
  }, [found, query, attendees]);
}

/**
 * The guests of the event: a field for a name or an address, the people it
 * suggests for what is typed (as Mail's address field does), and the
 * guests as chips. The arrows go through the suggestions and Enter takes
 * the marked one; with none marked, Enter takes the address as typed.
 */
export function AttendeesSection({
  attendees,
  input,
  error,
  lang,
  suggest,
  onInputChange,
  onCommit,
  onPick,
  onRemove,
}: {
  attendees: CalendarEventAttendee[];
  input: string;
  error: string | null;
  lang: TodoLang;
  suggest?: InviteeSuggest;
  onInputChange: (next: string) => void;
  onCommit: () => void;
  /** A suggested person is taken as a guest. */
  onPick: (person: CalendarInvitee) => void;
  onRemove: (email: string) => void;
}) {
  const tx: Tx = (en, da) => (lang === "da" ? da : en);
  const people = useInviteeSuggestions(input, suggest, attendees);
  const [marked, setMarked] = React.useState(0);
  const [closedFor, setClosedFor] = React.useState<string | null>(null);
  const open = people.length > 0 && closedFor !== input;
  const at = Math.min(marked, people.length - 1);

  const pick = (person: CalendarInvitee) => {
    setMarked(0);
    onPick(person);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setMarked((at + step + people.length) % people.length);
      return;
    }
    if (open && e.key === "Escape") {
      // Closes the suggestions only, not the event box.
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      setClosedFor(input);
      return;
    }
    if (e.key === "Enter" || e.key === "," || (open && e.key === "Tab")) {
      e.preventDefault();
      if (open && e.key !== ",") pick(people[at]);
      else onCommit();
    }
  };

  return (
    <div className="cal-ev-section">
      <div className="cal-ev-row cal-ev-row--guests">
        <span className="cal-ev-icon" title={tx("Invitees", "Gæster")}>
          <Users size={14} />
        </span>
        <input
          type="text"
          className="cal-ev-input"
          placeholder={
            suggest
              ? tx("Add invitees (name or email)", "Tilføj gæster (navn eller e-mail)")
              : tx("Add invitees (email, Enter)", "Tilføj gæster (e-mail, Enter)")
          }
          value={input}
          role="combobox"
          aria-expanded={open}
          aria-controls="cal-ev-guest-suggestions"
          aria-autocomplete="list"
          autoComplete="off"
          onChange={(e) => {
            setMarked(0);
            onInputChange(e.target.value);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => {
            // A name with no address is not a guest: it stays in the field.
            if (input.includes("@")) onCommit();
          }}
        />
        {open ? (
          <div className="cal-ev-guest-menu" id="cal-ev-guest-suggestions" role="listbox">
            {people.map((person, i) => (
              <button
                type="button"
                role="option"
                aria-selected={i === at}
                key={person.email}
                className={`cal-ev-guest-option${i === at ? " is-marked" : ""}`}
                // The field keeps the keys: a press here does not take them.
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setMarked(i)}
                onClick={() => pick(person)}
              >
                {person.name ? <span className="cal-ev-guest-option-name">{person.name}</span> : null}
                <span className="cal-ev-guest-option-email">{person.email}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {error ? <div className="cal-ev-field-err">{error}</div> : null}
      {attendees.length > 0 ? (
        <div className="cal-ev-guest-list">
          {attendees.map((guest) => {
            const badge = rsvpBadge(guest.responseStatus, tx);
            return (
              <span key={guest.email} className="cal-ev-guest-chip" title={guest.email}>
                {guest.responseStatus ? (
                  <span className={`cal-ev-rsvp ${badge.className}`} title={badge.title}>
                    {badge.symbol}
                  </span>
                ) : null}
                <span>{guest.displayName || guest.email}</span>
                <button
                  type="button"
                  className="cal-ev-guest-rm"
                  onClick={() => onRemove(guest.email)}
                  aria-label={`${tx("Remove", "Fjern")} ${guest.email}`}
                >
                  <X size={11} />
                </button>
              </span>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Keeps the event box in the window. Its place is worked out before its
 * height is known, from a guess, and it grows as guests and lists are
 * added: when its foot would be under the window's, it moves up, and it
 * is never taller than the window (it scrolls then). `zoom`: the page's
 * zoom, since a place is in the page's pixels and the window in the
 * screen's.
 */
export function useKeepInWindow(ref: React.RefObject<HTMLElement | null>, zoom: number) {
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const pad = 12;
    const fit = () => {
      const room = window.innerHeight - pad * 2;
      el.style.maxHeight = `${Math.floor(room / zoom)}px`;
      const rect = el.getBoundingClientRect();
      const over = rect.bottom - (window.innerHeight - pad);
      if (over <= 0) return;
      const top = Math.max(pad, rect.top - over);
      el.style.top = `${Math.round(top / zoom)}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [ref, zoom]);
}
