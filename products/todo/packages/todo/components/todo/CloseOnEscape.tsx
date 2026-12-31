"use client";

import { useEffect, useRef } from "react";

/**
 * Put this in a dialog: Escape closes the dialog, wherever the focus is.
 * Before, only a box in the dialog had Escape, and the Mac app's web view
 * does not focus a button when you click it.
 *
 * A picker that is open in a dialog (it shows aria-expanded="true") closes
 * first, with its own Escape. A second Escape then closes the dialog.
 *
 * It listens before the page's other Escape listeners (capture) and marks
 * the key as used, so that a layer under the dialog, such as Settings,
 * does not close too.
 */
export function CloseOnEscape({ onEscape }: { onEscape: () => void }) {
  const latest = useRef(onEscape);
  useEffect(() => {
    latest.current = onEscape;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('.modal-overlay [aria-expanded="true"]')) return;
      e.preventDefault();
      latest.current();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);
  return null;
}
