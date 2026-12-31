/**
 * The place of an event in the card's form: the box for a place or a link,
 * "Join" when the link is a call, and at the far right one button for the
 * reader's saved links.
 *
 * The button has two parts. Its name is the default link: a press puts
 * that link in the box (a second press takes it out). The arrow opens the
 * list of all saved links: a press on one puts it in the box, and the
 * list is also where a link is added, made the default, or deleted.
 */

import * as React from "react";
import { Check, ChevronDown, ExternalLink, MapPin, Plus, Video, X } from "lucide-react";

import { suggestPresetLabel, type CalendarLocationPreset } from "@/lib/todo/calendar-events";

type Tx = (en: string, da: string) => string;

/** The letters of a link's end that always stay in view. */
const LINK_END_LETTERS = 10;

export function isLink(text: string): boolean {
  return /^https?:\/\/\S+$/i.test(text);
}

/**
 * A link on one line, cut in its middle when it is too long: its start
 * says where it goes (the host), its end says which meeting or page it
 * is, and the middle says the least. "https://" is not shown. The cut is
 * the style's work (the start part gives way, the end part does not), so
 * it follows the room there is.
 */
export function LinkMiddle({ url, className }: { url: string; className?: string }) {
  const text = url.replace(/^https?:\/\/(www\.)?/i, "");
  const endLetters = Math.min(LINK_END_LETTERS, Math.floor(text.length / 2));
  return (
    <span className={`cal-ev-link-mid${className ? ` ${className}` : ""}`}>
      <span className="cal-ev-link-mid-start">{text.slice(0, text.length - endLetters)}</span>
      <span className="cal-ev-link-mid-end">{text.slice(text.length - endLetters)}</span>
    </span>
  );
}

export function LocationLinksSection({
  tx,
  location,
  onLocationChange,
  presets,
  onSavePresets,
  videoLink,
}: {
  tx: Tx;
  location: string;
  onLocationChange: (next: string) => void;
  presets: CalendarLocationPreset[];
  onSavePresets: (next: CalendarLocationPreset[]) => void;
  /** The call the event's link leads to: "Join" opens it, beside the link. */
  videoLink: { url: string; label: string } | null;
}) {
  const [open, setOpen] = React.useState(false);
  const [newLabel, setNewLabel] = React.useState("");
  const [newUrl, setNewUrl] = React.useState("");

  const current = location.trim();

  // While the reader is not in the box, a link shows cut in its middle
  // (LinkMiddle). In the box, the whole link is there to change.
  const [inBox, setInBox] = React.useState(false);
  const shortShown = !inBox && isLink(current);
  const main = presets.find((p) => p.isDefault) ?? presets[0] ?? null;

  const addPreset = () => {
    const url = newUrl.trim();
    if (!url) return;
    const label = newLabel.trim() || suggestPresetLabel(url);
    onSavePresets([...presets, { id: `preset-${Date.now()}`, label, url, isDefault: presets.length === 0 }]);
    onLocationChange(url);
    setNewUrl("");
    setNewLabel("");
    setOpen(false);
  };

  const removePreset = (id: string) => {
    const left = presets.filter((p) => p.id !== id);
    // The default was deleted: the first one left is the default.
    const hasDefault = left.some((p) => p.isDefault);
    onSavePresets(left.map((p, i) => (hasDefault || i > 0 ? p : { ...p, isDefault: true })));
  };

  const makeDefault = (id: string) => {
    onSavePresets(presets.map((p) => ({ ...p, isDefault: p.id === id })));
  };

  const use = (url: string) => {
    onLocationChange(url);
    setOpen(false);
  };

  return (
    <div className="cal-ev-section">
      <div className="cal-ev-row">
        <span className="cal-ev-icon" title={tx("Location", "Sted")}>
          <MapPin size={14} />
        </span>
        <span className={`cal-ev-place-box${shortShown ? " is-short" : ""}`}>
          <input
            type="text"
            className="cal-ev-input"
            placeholder={tx("Location or video link", "Sted eller videolink")}
            value={location}
            title={shortShown ? current : undefined}
            onChange={(e) => onLocationChange(e.target.value)}
            onFocus={() => setInBox(true)}
            onBlur={() => setInBox(false)}
          />
          {shortShown ? <LinkMiddle url={current} className="cal-ev-place-short" /> : null}
        </span>
        {videoLink ? (
          <a
            href={videoLink.url}
            target="_blank"
            rel="noopener noreferrer"
            className="cal-ev-join-btn cal-ev-join-btn--inline"
            title={`${tx("Join", "Deltag i")} ${videoLink.label}`}
          >
            <span>{tx("Join", "Deltag")}</span>
            <ExternalLink size={11} />
          </a>
        ) : null}
        <span className={`cal-ev-links-btn${main && current === main.url ? " is-active" : ""}`}>
          {main ? (
            <button
              type="button"
              className="cal-ev-links-main"
              title={
                current === main.url
                  ? tx("Take the link out", "Fjern linket")
                  : `${tx("Use", "Brug")} ${main.url}`
              }
              onClick={() => onLocationChange(current === main.url ? "" : main.url)}
            >
              <Video size={12} />
              <span>{main.label}</span>
            </button>
          ) : (
            <button
              type="button"
              className="cal-ev-links-main"
              title={tx("Save a meeting link", "Gem et mødelink")}
              onClick={() => setOpen((was) => !was)}
            >
              <Plus size={12} />
              <span>{tx("Link", "Link")}</span>
            </button>
          )}
          {main ? (
            <button
              type="button"
              className="cal-ev-links-more"
              aria-expanded={open}
              aria-label={tx("Saved links", "Gemte links")}
              title={tx("Saved links", "Gemte links")}
              onClick={() => setOpen((was) => !was)}
            >
              <ChevronDown size={12} />
            </button>
          ) : null}
        </span>
      </div>

      {open ? (
        <div className="cal-ev-preset-editor cal-ev-links-list">
          {presets.map((preset) => (
            <div key={preset.id} className="cal-ev-preset-row">
              <button
                type="button"
                className="cal-ev-links-use"
                title={`${tx("Use", "Brug")} ${preset.url}`}
                onClick={() => use(preset.url)}
              >
                <span className="cal-ev-links-tick">{current === preset.url ? <Check size={12} /> : null}</span>
                <span className="cal-ev-preset-row-label">{preset.label}</span>
                <span className="cal-ev-preset-row-url">{preset.url}</span>
              </button>
              {preset.id === main?.id ? (
                <span className="cal-ev-links-default">{tx("Default", "Standard")}</span>
              ) : (
                <button type="button" className="cal-ev-links-set" onClick={() => makeDefault(preset.id)}>
                  {tx("Make default", "Gør til standard")}
                </button>
              )}
              <button
                type="button"
                className="cal-ev-preset-del"
                onClick={() => removePreset(preset.id)}
                aria-label={`${tx("Delete", "Slet")} ${preset.label}`}
                title={`${tx("Delete", "Slet")} ${preset.label}`}
              >
                <X size={12} />
              </button>
            </div>
          ))}
          <div className="cal-ev-preset-add">
            <input
              type="text"
              className="cal-ev-input cal-ev-preset-label-in"
              placeholder={tx("Name", "Navn")}
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
            />
            <input
              type="url"
              className="cal-ev-input cal-ev-preset-url-in"
              placeholder="https://zoom.us/j/..."
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  addPreset();
                }
              }}
            />
            <button type="button" className="cal-ev-preset-save" onClick={addPreset} disabled={!newUrl.trim()}>
              {tx("Add", "Tilføj")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
