/**
 * How the web view draws the Calendar's box: its zoom, and how many of the
 * window's pixels one pixel of a measured place is.
 *
 * The Calendar stands in a box with a CSS zoom: the To-Do app's zoom, or the
 * planner's. Web views give the place of an element in one of two ways:
 *
 * - in the window's pixels (Chromium, and WebKit in macOS 26). Then the drawn
 *   width over the styled width is the zoom, whoever set it.
 * - in unzoomed pixels (an older WebKit). Then that ratio is always 1, and
 *   the zoom is the one that the To-Do shell says in `--todo-zoom`.
 *
 * plan.js reads the same two (zoomInfo), and gives its anchors in the
 * window's pixels in both.
 */
function calendarScale(el: HTMLElement): { zoom: number; toWindow: number } {
  const measured = el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : 1;
  if (Number.isFinite(measured) && measured > 0.2 && Math.abs(measured - 1) > 0.01) {
    return { zoom: measured, toWindow: 1 };
  }
  const shell = el.closest(".todo-shell");
  const said = shell ? parseFloat(getComputedStyle(shell).getPropertyValue("--todo-zoom")) : 1;
  if (Number.isFinite(said) && said > 0.2) return { zoom: said, toWindow: said };
  return { zoom: 1, toWindow: 1 };
}

/**
 * The left and right edges of the Calendar on the screen, in the window's
 * pixels. A card that opens over the Calendar stays between them.
 *
 * The Calendar is not always as wide as the window: beside other tiles it
 * has a part of it, and its box cuts off what goes past its edge. A card
 * placed by the window's width then ran out under the next tile.
 */
export function calendarBoxEdges(): { left: number; right: number } {
  if (typeof window === "undefined") return { left: 0, right: 1200 };
  const el = document.getElementById("plan-mode");
  const box = el?.getBoundingClientRect();
  if (!el || !box || box.width <= 0) return { left: 0, right: window.innerWidth };
  const { toWindow } = calendarScale(el);
  return {
    left: Math.max(0, box.left * toWindow),
    right: Math.min(window.innerWidth, box.right * toWindow),
  };
}

/** The zoom the Calendar is drawn at. See calendarScale. */
export function calendarZoom(): number {
  if (typeof document === "undefined") return 1;
  const el = document.getElementById("plan-mode");
  return el ? calendarScale(el).zoom : 1;
}
