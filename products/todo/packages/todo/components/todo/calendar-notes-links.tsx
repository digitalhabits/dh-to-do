/**
 * The links in the notes of an event that the reader can change. The notes
 * are a text box there, and a text box has no links to press, so they are
 * listed under it. A link behind words ("agenda") is found in the notes as
 * Google has them.
 */

import * as React from "react";
import { ExternalLink } from "lucide-react";

import { LinkMiddle } from "@/components/todo/calendar-location-links";

type Tx = (en: string, da: string) => string;
type NotesLink = { url: string; words: string | null };

const URL_IN_TEXT = /https?:\/\/[^\s<>"]+/gi;
const LINKS_SHOWN = 3;

/** Without the full stop or the bracket that the sentence put after it. */
function trimUrl(url: string): string {
  let out = url.replace(/[.,;:!?'”’]+$/, "");
  while (out.endsWith(")") && !out.includes("(")) out = out.slice(0, -1);
  return out;
}

const sameUrl = (url: string) => url.replace(/\/+$/, "").toLowerCase();

function linksInNotes(notes: string, rawNotes: string | undefined, except: (string | undefined)[]): NotesLink[] {
  const found = new Map<string, NotesLink>();
  const skip = new Set(except.filter(Boolean).map((url) => sameUrl(url as string)));
  const add = (url: string, words: string | null) => {
    if (!/^https?:\/\//i.test(url) || skip.has(sameUrl(url)) || found.has(sameUrl(url))) return;
    found.set(sameUrl(url), { url, words });
  };
  // A link behind words, while those words are still in the notes.
  if (rawNotes && /<a\s/i.test(rawNotes)) {
    const page = new DOMParser().parseFromString(rawNotes, "text/html");
    page.querySelectorAll("a[href]").forEach((a) => {
      const words = (a.textContent ?? "").trim();
      if (words && notes.includes(words)) add(a.getAttribute("href") ?? "", /^https?:/i.test(words) ? null : words);
    });
  }
  for (const url of notes.match(URL_IN_TEXT) ?? []) add(trimUrl(url), null);
  return [...found.values()];
}

export function NotesLinks({
  notes,
  rawNotes,
  except,
  tx,
}: {
  notes: string;
  rawNotes?: string;
  /** Links the card has elsewhere: the call, the place. */
  except: (string | undefined)[];
  tx: Tx;
}) {
  const [all, setAll] = React.useState(false);
  const links = linksInNotes(notes, rawNotes, except);
  if (links.length === 0) return null;
  const shown = all ? links : links.slice(0, LINKS_SHOWN);
  const more = links.length - shown.length;
  return (
    <div className="cal-ev-notes-links" role="group" aria-label={tx("Links in the notes", "Links i noterne")}>
      {shown.map(({ url, words }) => (
        <a key={url} href={url} target="_blank" rel="noopener noreferrer" title={url}>
          <ExternalLink size={12} aria-hidden="true" />
          {words ? <span className="cal-ev-notes-link-words">{words}</span> : <LinkMiddle url={url} />}
        </a>
      ))}
      {more > 0 ? (
        <button type="button" onClick={() => setAll(true)}>
          {tx(`${more} more`, `${more} mere`)}
        </button>
      ) : null}
    </div>
  );
}
