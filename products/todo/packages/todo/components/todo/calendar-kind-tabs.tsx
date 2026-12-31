/** At the top of the form of a new item: an event, or a to-do. */
export function CreateKindTabs({
  kind,
  onChange,
  tx,
}: {
  tx: (en: string, da: string) => string;
  kind: "event" | "todo";
  onChange: (next: "event" | "todo") => void;
}) {
  return (
    <div className="cal-ev-kind-row">
      <div className="cal-ev-kind-tabs" role="tablist" aria-label={tx("Item type", "Type")}>
        <button
          type="button"
          role="tab"
          aria-selected={kind === "event"}
          className={`cal-ev-kind-tab${kind === "event" ? " is-active" : ""}`}
          onClick={() => onChange("event")}
        >
          {tx("Event", "Begivenhed")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={kind === "todo"}
          className={`cal-ev-kind-tab${kind === "todo" ? " is-active" : ""}`}
          onClick={() => onChange("todo")}
        >
          To-Do
        </button>
      </div>
    </div>
  );
}
