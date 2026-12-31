/**
 * How the event card saves, as Apple's and Google's calendars do:
 *
 * - An opened event that is not changed has no Save button. Once it is
 *   changed, Save and Revert show.
 * - An event with guests: a question at the moment of saving (or of
 *   deleting), "notify" or "don't notify". There is no box to tick in the card.
 * - A click outside the card saves the changes (with guests: the question
 *   first). A new event with nothing written in it is not made. Escape closes the card and saves nothing.
 */

import * as React from "react";
import { ListChecks, Trash2 } from "lucide-react";

import type { SeriesAsk, SeriesScope } from "@/components/todo/calendar-event-repeat";

type Tx = (en: string, da: string) => string;

/** What the guests are asked about. */
export type GuestsAsk = "save" | "create" | "delete";

/**
 * Whether the form differs from what it opened with. The first render's
 * values are the event's own. For an event being made: always.
 */
export function useEventChanged(
  isCreate: boolean,
  fields: Record<string, string | boolean>,
  /** The reader picked another calendar for the event. */
  pickedCalendar: boolean
): boolean {
  const now = JSON.stringify(fields);
  const first = React.useRef(now);
  return isCreate || pickedCalendar || now !== first.current;
}

/**
 * The steps between a press of Save (or Delete, or a click outside) and
 * the write: the question about the guests, when there are guests.
 * `notifyRef` holds the answer for the write to read.
 */
export function useSaveFlow(options: {
  isCreate: boolean;
  /** A new event that a click outside the card makes, as in Apple's
      Calendar: the event form is shown and there is a calendar to put it in. */
  keepNewOnOutside?: boolean;
  canEdit: boolean;
  isOrganizer: boolean;
  /** The guests' names, the reader left out. */
  guestNames: string[];
  /** A guest typed in the box and not yet added. */
  pendingGuest: string;
  changed: boolean;
  /** The opened event is one of a repeating series. */
  repeats?: boolean;
  /** The reader picked another repeat rule: not for this event alone. */
  ruleChanged?: boolean;
  submit: () => void;
  remove: () => void;
  onClose: () => void;
}) {
  const latest = React.useRef(options);
  React.useInsertionEffect(() => {
    latest.current = options;
  });
  const notifyRef = React.useRef(false);
  const [ask, setAsk] = React.useState<GuestsAsk | null>(null);
  const askRef = React.useRef(ask);
  React.useInsertionEffect(() => {
    askRef.current = ask;
  });
  // A repeating event: this event, or all events? Asked before the guests.
  const scopeRef = React.useRef<SeriesScope>("one");
  const [seriesAsk, setSeriesAsk] = React.useState<SeriesAsk | null>(null);
  const seriesAskRef = React.useRef(seriesAsk);
  React.useInsertionEffect(() => {
    seriesAskRef.current = seriesAsk;
  });

  const saveAfterScope = React.useCallback(() => {
    const o = latest.current;
    if (o.guestNames.length > 0 || o.pendingGuest.trim()) {
      setAsk(o.isCreate ? "create" : "save");
      return;
    }
    notifyRef.current = false;
    o.submit();
  }, []);

  const deleteAfterScope = React.useCallback(() => {
    const o = latest.current;
    if (o.isOrganizer && o.guestNames.length > 0) {
      setAsk("delete");
      return;
    }
    notifyRef.current = false;
    o.remove();
  }, []);

  const requestSave = React.useCallback(() => {
    const o = latest.current;
    // Nothing to save: Enter in an event that is not changed.
    if (!o.isCreate && !o.changed) return o.onClose();
    scopeRef.current = "one";
    if (!o.isCreate && o.repeats) return setSeriesAsk(o.ruleChanged ? "rule" : "save");
    saveAfterScope();
  }, [saveAfterScope]);

  const requestDelete = React.useCallback(() => {
    scopeRef.current = "one";
    if (latest.current.repeats) return setSeriesAsk("delete");
    deleteAfterScope();
  }, [deleteAfterScope]);

  /** A scope: go on. null: back to the card. */
  const answerSeries = React.useCallback(
    (scope: SeriesScope | null) => {
      const kind = seriesAskRef.current;
      setSeriesAsk(null);
      if (scope === null || kind === null) return;
      scopeRef.current = scope;
      if (kind === "delete") deleteAfterScope();
      else saveAfterScope();
    },
    [deleteAfterScope, saveAfterScope]
  );

  /** true: send. false: do not send. null: back to the card. */
  const answer = React.useCallback((send: boolean | null) => {
    const kind = askRef.current;
    setAsk(null);
    if (send === null || kind === null) return;
    notifyRef.current = send;
    if (kind === "delete") latest.current.remove();
    else latest.current.submit();
  }, []);

  /** A click outside the card, as in Apple's Calendar: a new event is
      made, and the changes to an opened event are saved. */
  const dismiss = React.useCallback(() => {
    if (askRef.current || seriesAskRef.current) return;
    const o = latest.current;
    const save = o.isCreate ? Boolean(o.keepNewOnOutside) : o.canEdit && o.changed;
    if (save) requestSave();
    else o.onClose();
  }, [requestSave]);

  /** Escape, or another card opened: closed with nothing saved. */
  const closeUnsaved = React.useCallback(() => {
    if (askRef.current || seriesAskRef.current) return;
    latest.current.onClose();
  }, []);

  const askOnDelete = options.isOrganizer && options.guestNames.length > 0;
  return {
    ask,
    askOnDelete: askOnDelete || Boolean(options.repeats),
    notifyRef,
    scopeRef,
    seriesAsk,
    answerSeries,
    requestSave,
    requestDelete,
    answer,
    dismiss,
    closeUnsaved,
  };
}

/** "Ana", "Ana and Ben", "Ana, Ben and 3 others". */
function namesText(names: string[], tx: Tx): string {
  const and = tx("and", "og");
  if (names.length <= 2) return names.join(` ${and} `);
  const rest = names.length - 2;
  const others = rest === 1 ? tx("other", "anden") : tx("others", "andre");
  return `${names.slice(0, 2).join(", ")} ${and} ${rest} ${others}`;
}

/** The question about the guests. Same look as To-Do's other questions. */
export function GuestsQuestion(props: {
  ask: GuestsAsk | null;
  title: string;
  guests: string[];
  tx: Tx;
  onChoose: (send: boolean | null) => void;
}) {
  return props.ask ? <GuestsQuestionOpen {...props} ask={props.ask} /> : null;
}

function GuestsQuestionOpen({
  ask,
  title,
  guests,
  tx,
  onChoose,
}: {
  ask: GuestsAsk;
  title: string;
  /** The guests' names or addresses, the reader left out. */
  guests: string[];
  tx: Tx;
  onChoose: (send: boolean | null) => void;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onChoose(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onChoose]);

  const name = title.trim() ? `"${title.trim()}"` : tx("this event", "denne begivenhed");
  const heading =
    ask === "delete"
      ? tx(`Delete ${name}?`, `Slet ${name}?`)
      : ask === "create"
        ? tx("Invite the guests by email?", "Inviter gæsterne pr. e-mail?")
        : tx("Notify the guests of the change?", "Giv gæsterne besked om ændringen?");
  const who = guests.length > 0 ? namesText(guests, tx) : tx("The guests", "Gæsterne");
  const one = guests.length === 1;
  const body =
    ask === "delete"
      ? tx(
          `${who} ${one ? "is" : "are"} invited. Google can notify ${one ? "this person" : "them"} by email that the event is cancelled.`,
          `${who} er inviteret. Google kan give besked pr. e-mail om, at begivenheden er aflyst.`
        )
      : ask === "create"
        ? tx(
            `Google can send ${who} an email with the invitation.`,
            `Google kan sende ${who} en e-mail med invitationen.`
          )
        : tx(
            `${who} ${one ? "is" : "are"} invited. Google can notify ${one ? "this person" : "them"} by email about the change.`,
            `${who} er inviteret. Google kan give besked pr. e-mail om ændringen.`
          );
  const dont =
    ask === "delete"
      ? tx("Delete, don't notify", "Slet uden besked")
      : ask === "create"
        ? tx("Create, don't notify", "Opret uden besked")
        : tx("Save, don't notify", "Gem uden besked");
  const send =
    ask === "delete"
      ? tx("Delete and notify", "Slet og giv besked")
      : ask === "create"
        ? tx("Create and notify", "Opret og giv besked")
        : tx("Save and notify", "Gem og giv besked");

  return (
    <div
      className="modal-overlay calendar-move-confirm calendar-guests-question"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) onChoose(null);
      }}
    >
      <div className="modal-content" role="dialog" aria-modal="true">
        <h3>{heading}</h3>
        <p className="calendar-confirm-text">
          {body}
        </p>
        <div className="calendar-confirm-buttons">
          <button
            type="button"
            className="calendar-confirm-btn calendar-confirm-btn--primary"
            autoFocus
            onClick={() => onChoose(true)}
          >
            {send}
          </button>
          <button type="button" className="calendar-confirm-btn" onClick={() => onChoose(false)}>
            {dont}
          </button>
          <button type="button" className="calendar-confirm-btn calendar-confirm-btn--quiet" onClick={() => onChoose(null)}>
            {tx("Keep editing", "Rediger videre")}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The foot of the form. Delete at the left. At the right, for an event
 * being made: nothing, as in Apple's Calendar: a click outside the card or
 * Enter makes it. For an opened event: nothing until it is changed, then
 * Revert and Save.
 */
export function EventFormFooter({
  tx,
  isCreate,
  isOrganizer,
  canDelete,
  changed,
  deleting,
  confirmDelete,
  askOnDelete,
  onRevert,
  onConfirmDeleteChange,
  onDelete,
  onMakeTodo,
}: {
  /** Make a to-do of the event. Absent where that is not offered. */
  onMakeTodo?: () => void;
  tx: Tx;
  isCreate: boolean;
  isOrganizer: boolean;
  canDelete: boolean;
  changed: boolean;
  deleting: boolean;
  confirmDelete: boolean;
  /** Delete asks about the guests, so that question is the "are you sure". */
  askOnDelete: boolean;
  onRevert: () => void;
  onConfirmDeleteChange: (next: boolean) => void;
  onDelete: () => void;
}) {
  // The same word for the organizer and for a guest; the tip says what
  // a guest's delete does.
  const deleteLabel = tx("Delete", "Slet");
  const deletingLabel = tx("Deleting…", "Sletter…");
  const deleteTitle = isOrganizer
    ? tx("Delete event", "Slet begivenhed")
    : tx("Delete this event from your calendar only", "Slet denne begivenhed kun fra din kalender");
  return (
    <div className="cal-ev-foot">
      <div className="cal-ev-foot-left">
        {!isCreate && canDelete ? (
          confirmDelete ? (
            <div className="cal-ev-delete-confirm">
              <button type="button" className="cal-ev-danger-btn" disabled={deleting} onClick={onDelete}>
                {deleting ? deletingLabel : tx("Confirm", "Bekræft")}
              </button>
              <button type="button" className="cal-ev-ghost-btn" onClick={() => onConfirmDeleteChange(false)}>
                {tx("Cancel", "Annuller")}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="cal-ev-delete-btn"
              onClick={() => (askOnDelete ? onDelete() : onConfirmDeleteChange(true))}
              title={deleteTitle}
            >
              <Trash2 size={14} />
              <span>{deleteLabel}</span>
            </button>
          )
        ) : null}
        {/* Not while there are changes: they would be lost with the event. */}
        {!isCreate && onMakeTodo && !changed && !confirmDelete ? (
          <button
            type="button"
            className="cal-ev-delete-btn cal-ev-make-todo-btn"
            onClick={onMakeTodo}
            title={tx(
              "Make a to-do with this name, day and time, and delete this event",
              "Opret en opgave med dette navn, denne dag og tid, og slet begivenheden"
            )}
          >
            <ListChecks size={14} />
            <span>{tx("Convert to to-do", "Lav til opgave")}</span>
          </button>
        ) : null}
      </div>

      {changed && !isCreate ? (
        <div className="cal-ev-foot-right">
          <button type="button" className="cal-ev-ghost-btn" disabled={deleting} onClick={onRevert}>
            {tx("Revert", "Fortryd")}
          </button>
          <button type="submit" className="cal-ev-primary-btn" disabled={deleting}>
            {tx("Save", "Gem")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
