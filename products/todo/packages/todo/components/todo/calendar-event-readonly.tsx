"use client";

import { LinkMiddle } from "@/components/todo/calendar-location-links";
import * as React from "react";
import { toast } from "sonner";
import { Calendar as CalendarIcon, ExternalLink, MapPin, Trash2, Users } from "lucide-react";

import { RepeatLine } from "@/components/todo/calendar-event-repeat";
import { toLocalOptimisticBoardEvent } from "@/components/todo/calendar-event-moves";
import {
  canModifyEventDetails,
  isEventOrganizer,
  minutesToTimeInput,
  organizerLabelOf,
  selfAttendeeOf,
  withAttendeeRsvp,
  type CalendarEventAttendee,
  type CalendarEventDraft,
  type CalendarOpenedEvent,
  type CalendarRsvpStatus,
  type UpdateCalendarEventInput,
} from "@/lib/todo/calendar-events";
import { clockText } from "@/lib/todo/calendar-prefs";
import type { CalendarBoardEvent } from "@/lib/todo/calendar-types";
import type { TodoLang } from "@/lib/todo/i18n";

type Tx = (en: string, da: string) => string;

function makeTx(lang: TodoLang): Tx {
  return (en, da) => (lang === "da" ? da : en);
}

export function isOpenedCalendarWritable(
  opened: CalendarOpenedEvent,
  loadingAccounts: boolean,
  writableChoices: { accountEmail: string; calendarId: string }[]
): boolean {
  if (
    opened.calendarKind !== "google" ||
    !opened.accountEmail ||
    !opened.providerCalendarId ||
    !opened.eventId ||
    opened.eventId.startsWith("temp-")
  ) {
    return false;
  }
  if (loadingAccounts && writableChoices.length === 0) return true;
  return writableChoices.some(
    (c) =>
      c.accountEmail.toLowerCase() === opened.accountEmail!.toLowerCase() &&
      c.calendarId === opened.providerCalendarId
  );
}

export function resolvePopoverPermissions({
  isCreate,
  opened,
  loadingAccounts,
  writableChoices,
  attendees,
  hasCreate,
  hasUpdate,
}: {
  isCreate: boolean;
  opened: CalendarOpenedEvent | null;
  loadingAccounts: boolean;
  writableChoices: { accountEmail: string; calendarId: string }[];
  attendees: CalendarEventAttendee[];
  hasCreate: boolean;
  hasUpdate: boolean;
}) {
  const calendarWritable = opened
    ? isOpenedCalendarWritable(opened, loadingAccounts, writableChoices)
    : false;
  const isOrganizer = opened ? isEventOrganizer(opened) : true;
  const canEdit = isCreate
    ? hasCreate
    : Boolean(opened && hasUpdate && calendarWritable && canModifyEventDetails(opened));
  const selfAttendee = opened ? selfAttendeeOf({ attendees, accountEmail: opened.accountEmail }) : null;
  const canRsvp = Boolean(opened && calendarWritable && hasUpdate && !isOrganizer && selfAttendee);
  return { calendarWritable, isOrganizer, canEdit, selfAttendee, canRsvp };
}

export function ConnectGoogleCalendarBox({
  connecting,
  lang,
  onConnect,
}: {
  connecting: boolean;
  lang: TodoLang;
  onConnect?: () => void;
}) {
  const tx = makeTx(lang);
  return (
    <div className="cal-ev-connect-box">
      <p>
        {tx(
          "Connect a Google Calendar account to create events and send invites.",
          "Forbind en Google Kalender-konto for at oprette begivenheder og sende invitationer."
        )}
      </p>
      {onConnect ? (
        <button
          type="button"
          className="cal-ev-primary-btn"
          disabled={connecting}
          onClick={onConnect}
        >
          {connecting ? tx("Opening Google…", "Åbner Google…") : tx("Connect Google Calendar", "Forbind Google Kalender")}
        </button>
      ) : (
        <p className="cal-ev-hint">
          {tx("Connect a Google account in Settings first.", "Forbind først en Google-konto i Indstillinger.")}
        </p>
      )}
    </div>
  );
}

export function formatReadableDate(dateKey: string, endDateKey?: string, lang: TodoLang = "en"): string {
  const parse = (k: string) => {
    const [y, m, d] = k.split("-").map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  };
  const fmt = (d: Date, opts: Intl.DateTimeFormatOptions) =>
    d.toLocaleDateString(lang === "da" ? "da-DK" : "en-GB", opts);
  if (!endDateKey || endDateKey === dateKey) {
    return fmt(parse(dateKey), { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  }
  return `${fmt(parse(dateKey), { day: "numeric", month: "short" })} – ${fmt(parse(endDateKey), {
    day: "numeric",
    month: "short",
    year: "numeric",
  })}`;
}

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

export function RsvpRow({
  status,
  saving,
  lang,
  onRespond,
}: {
  status: string | undefined;
  saving: CalendarRsvpStatus | null;
  lang: TodoLang;
  onRespond: (next: CalendarRsvpStatus) => void;
}) {
  const tx = makeTx(lang);
  const options: { value: CalendarRsvpStatus; label: string; tone: string }[] = [
    { value: "accepted", label: tx("Yes", "Ja"), tone: "is-accepted" },
    { value: "tentative", label: tx("Maybe", "Måske"), tone: "is-tentative" },
    { value: "declined", label: tx("No", "Nej"), tone: "is-declined" },
  ];
  return (
    <div className="cal-ev-rsvp-row" role="group" aria-label={tx("Going?", "Deltager?")}>
      <span className="cal-ev-rsvp-label">{tx("Going?", "Deltager?")}</span>
      <div className="cal-ev-rsvp-group">
        {options.map((opt) => {
          const active = status === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              className={`cal-ev-rsvp-btn ${opt.tone}${active ? " is-active" : ""}`}
              aria-pressed={active}
              disabled={saving !== null}
              onClick={() => onRespond(opt.value)}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Optimistically apply and save an attendee's RSVP response on Google Calendar. */
export function submitEventRsvp({
  opened,
  target,
  attendees,
  selfEmail,
  nextStatus,
  startTime,
  endTime,
  timeZone,
  lang,
  onUpdate,
  onOptimisticUpsert,
  onBackgroundSync,
  setAttendees,
  setRsvpSaving,
}: {
  opened: CalendarOpenedEvent;
  target: { accountEmail: string; calendarId: string };
  attendees: CalendarEventAttendee[];
  selfEmail: string;
  nextStatus: CalendarRsvpStatus;
  startTime: string;
  endTime: string;
  timeZone: string;
  lang: TodoLang;
  onUpdate: (input: UpdateCalendarEventInput) => Promise<CalendarBoardEvent>;
  onOptimisticUpsert: (payload: {
    accountEmail: string;
    providerCalendarId: string;
    event: CalendarBoardEvent;
  }) => boolean;
  onBackgroundSync: () => void;
  setAttendees: React.Dispatch<React.SetStateAction<CalendarEventAttendee[]>>;
  setRsvpSaving: React.Dispatch<React.SetStateAction<CalendarRsvpStatus | null>>;
}): void {
  const tx = makeTx(lang);
  const prevAttendees = attendees;
  const nextAttendees = withAttendeeRsvp(attendees, selfEmail, nextStatus);
  setAttendees(nextAttendees);
  setRsvpSaving(nextStatus);

  const draft: CalendarEventDraft = {
    title: opened.title,
    isAllDay: opened.isAllDay,
    startDate: opened.startDate,
    endDate: opened.endDate,
    startTime,
    endTime,
    timeZone,
    location: opened.location,
    description: opened.rawDescription,
    attendees: nextAttendees.map((a) => a.email),
    sendUpdates: "all",
    rsvpOnly: true,
    rsvpAttendees: nextAttendees,
  };

  const optimistic = toLocalOptimisticBoardEvent(
    opened.eventId,
    draft,
    opened.htmlLink,
    opened.recurringEventId,
    {
      organizer: opened.organizer,
      guestsCanModify: opened.guestsCanModify,
      attendeeRecords: nextAttendees,
    }
  );
  if (opened.rawStart) optimistic.start = opened.rawStart;
  if (opened.rawEnd) optimistic.end = opened.rawEnd;

  onOptimisticUpsert({
    accountEmail: target.accountEmail,
    providerCalendarId: target.calendarId,
    event: optimistic,
  });

  void onUpdate({
    ...target,
    eventId: opened.eventId,
    ...draft,
  })
    .then((updated) => {
      if (updated.attendees) setAttendees(updated.attendees);
      onOptimisticUpsert({
        accountEmail: target.accountEmail,
        providerCalendarId: target.calendarId,
        event: updated,
      });
    })
    .catch((err) => {
      setAttendees(prevAttendees);
      onBackgroundSync();
      toast.error(
        err instanceof Error
          ? err.message
          : tx("Could not save response.", "Kunne ikke gemme svaret.")
      );
    })
    .finally(() => {
      setRsvpSaving(null);
    });
}

export function ReadOnlyEventBody({
  opened,
  attendees,
  lang,
  calendarWritable,
  canRsvp,
  selfStatus,
  rsvpSaving,
  onRespond,
  canRemove,
  deleting,
  confirmDelete,
  onConfirmDeleteChange,
  onRemove,
  videoLink,
  repeatWords = "",
  monthsMark,
}: {
  opened: CalendarOpenedEvent;
  attendees: CalendarEventAttendee[];
  lang: TodoLang;
  calendarWritable: boolean;
  canRsvp: boolean;
  selfStatus: string | undefined;
  rsvpSaving: CalendarRsvpStatus | null;
  onRespond: (next: CalendarRsvpStatus) => void;
  canRemove: boolean;
  deleting: boolean;
  confirmDelete: boolean;
  onConfirmDeleteChange: (next: boolean) => void;
  onRemove: () => void;
  /** The event's video call, when it has one. */
  videoLink: { url: string; label: string } | null;
  /** The repeat rule in words; empty for an event that does not repeat. */
  repeatWords?: string;
  /**
   * "Show in Months view" for an invitation: the reader's own private mark,
   * changed at once. Locked when the organizer's words carry the older mark.
   */
  monthsMark?: { checked: boolean; locked: boolean; onChange: (next: boolean) => void };
}) {
  const tx = makeTx(lang);
  const timeSuffix = opened.isAllDay
    ? ` · ${tx("All day", "Hele dagen")}`
    : opened.startMinutes != null
      ? ` · ${clockText(minutesToTimeInput(opened.startMinutes))}${
          opened.endMinutes != null ? ` – ${clockText(minutesToTimeInput(opened.endMinutes))}` : ""
        }`
      : "";
  const organizerLabel = organizerLabelOf(opened);
  const organizerEmail = opened.organizer?.email?.toLowerCase() ?? null;
  const locationTrimmed = opened.location.trim();
  const locationIsUrl = /^https?:\/\/\S+$/i.test(locationTrimmed);
  // The place is only the call's name ("Zoom", "Microsoft Teams Meeting")
  // and the link itself is in the notes: the line shows the link, as the
  // card of the reader's own events does.
  const placeIsCallName =
    videoLink != null &&
    !locationIsUrl &&
    (!locationTrimmed || locationTrimmed.toLowerCase().includes(videoLink.label.toLowerCase()));
  const placeLink = locationIsUrl ? locationTrimmed : placeIsCallName ? videoLink.url : null;

  return (
    <div className="cal-ev-readonly">
      {/* The same order as the card of an event the reader can change:
          the place (with "Join" beside it), then the day and time. */}
      {locationTrimmed || videoLink ? (
        <div className="cal-ev-meta-line cal-ev-meta-line--place">
          <MapPin size={13} />
          {placeLink ? (
            <a
              href={placeLink}
              target="_blank"
              rel="noopener noreferrer"
              className="cal-ev-wrap cal-ev-location-link cal-ev-location-link--one-line"
              title={placeLink}
            >
              <LinkMiddle url={placeLink} />
            </a>
          ) : (
            <span className="cal-ev-wrap">{opened.location}</span>
          )}
          {videoLink ? (
            <a
              href={videoLink.url}
              target="_blank"
              rel="noopener noreferrer"
              className="cal-ev-join-btn cal-ev-join-btn--inline"
              title={`${tx("Join", "Deltag i")} ${videoLink.label}`}
            >
              {tx("Join", "Deltag")}
              <ExternalLink size={11} />
            </a>
          ) : null}
        </div>
      ) : null}
      <div className="cal-ev-meta-line">
        <CalendarIcon size={13} />
        <span>
          {formatReadableDate(opened.startDate, opened.endDate, lang)}
          {timeSuffix}
        </span>
      </div>
      <RepeatLine words={repeatWords} />
      {monthsMark ? (
        <label className="cal-ev-check-inline cal-ev-readonly-months">
          <input
            type="checkbox"
            checked={monthsMark.checked}
            disabled={monthsMark.locked}
            onChange={(e) => monthsMark.onChange(e.target.checked)}
          />
          <span>{tx("Show in Months view", "Vis i månedsvisningen")}</span>
        </label>
      ) : null}
      {attendees.length > 0 ? (
        <div className="cal-ev-readonly-guests">
          <div className="cal-ev-meta-line">
            <Users size={13} />
            <span>
              {attendees.length} {tx("guests", "gæster")}
            </span>
          </div>
          <div className="cal-ev-guest-list">
            {attendees.map((a) => {
              const badge = rsvpBadge(a.responseStatus, tx);
              const isOrg =
                Boolean(a.organizer) || (organizerEmail != null && a.email.toLowerCase() === organizerEmail);
              return (
                <span key={a.email} className="cal-ev-guest-chip is-static">
                  <span className={`cal-ev-rsvp ${badge.className}`} title={badge.title}>
                    {badge.symbol}
                  </span>
                  <span>{a.displayName || a.email}</span>
                  {isOrg ? (
                    <span className="cal-ev-organizer-tag">{tx("organizer", "arrangør")}</span>
                  ) : null}
                </span>
              );
            })}
          </div>
        </div>
      ) : null}
      {opened.description ? <div className="cal-ev-desc-static">{opened.description}</div> : null}
      {/* Whose calendar it is in and who sent the invitation: the last
          thing read before the answer to "Going?". */}
      {opened.calendarName || (calendarWritable && organizerLabel) ? (
        <div className="cal-ev-meta-sub">
          {!calendarWritable ? (
            <>
              {opened.calendarName} ({tx("read-only", "kun læse")})
            </>
          ) : organizerLabel ? (
            <>
              {opened.calendarName ? `${opened.calendarName} · ` : ""}
              {tx("Invited by", "Inviteret af")} {organizerLabel}
            </>
          ) : (
            opened.calendarName
          )}
        </div>
      ) : null}
      {canRsvp ? (
        <RsvpRow status={selfStatus} saving={rsvpSaving} lang={lang} onRespond={onRespond} />
      ) : null}
      {canRemove ? (
        <div className="cal-ev-foot">
          {canRemove ? (
            <div className="cal-ev-foot-left">
              {confirmDelete ? (
                <div className="cal-ev-delete-confirm">
                  <button
                    type="button"
                    className="cal-ev-danger-btn"
                    disabled={deleting}
                    onClick={onRemove}
                  >
                    {deleting ? tx("Deleting…", "Sletter…") : tx("Confirm", "Bekræft")}
                  </button>
                  <button
                    type="button"
                    className="cal-ev-ghost-btn"
                    onClick={() => onConfirmDeleteChange(false)}
                  >
                    {tx("Cancel", "Annuller")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="cal-ev-delete-btn"
                  onClick={() => onConfirmDeleteChange(true)}
                  title={tx("Delete this event from your calendar only", "Slet denne begivenhed kun fra din kalender")}
                >
                  <Trash2 size={14} />
                  <span>{tx("Delete", "Slet")}</span>
                </button>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
