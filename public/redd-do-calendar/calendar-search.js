/*
 * The list under the calendar's search box: the events of all years that
 * have the words, those that are coming first.
 *
 * What the board has shows at once. The host (onSearchCalendarEvents) then
 * asks the calendars themselves, which have the years the board has not
 * read, and its answers join the list.
 *
 * Loaded before plan.js, which reads it as window.PlanCalendarSearch. The
 * rules (`listFound`) have no DOM in them, so a test can require them.
 */
(function (root) {
    /** How many events a part of the list shows. */
    const MOST = 60;

    /** A moment as text, in the order of time: "2027-01-07 0780". */
    const momentOf = (dateKey, minutes) => `${dateKey} ${String(minutes ?? 0).padStart(4, '0')}`;
    const startOf = (item) => momentOf(item.dateKey, item.startMinutes);
    const endOf = (item) => momentOf(item.endDateKey || item.dateKey, item.isAllDay ? 1440 : item.endMinutes ?? item.startMinutes);

    /**
     * The events in two parts: what is coming, the next first; and what was
     * earlier, the last first. An event found twice is there once. Of a
     * series, each part has the one event nearest to now, with how many
     * more there are.
     */
    function listFound(items, now) {
        const byId = new Map();
        items.forEach((item) => { if (item && item.uid && item.dateKey && !byId.has(item.uid)) byId.set(item.uid, item); });
        const at = momentOf(now.dateKey, now.minutes);
        const coming = [];
        const earlier = [];
        byId.forEach((item) => (endOf(item) >= at ? coming : earlier).push(item));
        coming.sort((a, b) => startOf(a).localeCompare(startOf(b)));
        earlier.sort((a, b) => startOf(b).localeCompare(startOf(a)));
        const oneOfEach = (part) => {
            const series = new Map();
            return part.filter((item) => {
                if (!item.seriesId) return true;
                const first = series.get(item.seriesId);
                if (first) {
                    first.more += 1;
                    return false;
                }
                series.set(item.seriesId, item);
                item.more = 0;
                return true;
            });
        };
        const count = byId.size;
        return { count, coming: oneOfEach(coming), earlier: oneOfEach(earlier) };
    }

    /**
     * The list itself, on `page`, over the calendar and its headers. `place`
     * puts it under the search box each time it opens.
     */
    function createList({ page, place, tx, whenOf, dayOf, onPick }) {
        let el = null;
        let rows = [];
        let active = -1;

        const make = (tag, className, text) => {
            const node = document.createElement(tag);
            if (className) node.className = className;
            if (text != null) node.textContent = text;
            return node;
        };

        function setActive(index) {
            active = rows.length ? Math.max(0, Math.min(index, rows.length - 1)) : -1;
            rows.forEach(({ row }, i) => {
                row.classList.toggle('is-active', i === active);
                row.setAttribute('aria-selected', String(i === active));
            });
            rows[active]?.row.scrollIntoView({ block: 'nearest' });
        }

        function addPart(list, title, items) {
            if (!items.length) return;
            list.appendChild(make('div', 'plan-search-part', title));
            items.slice(0, MOST).forEach((item) => {
                const row = make('button', 'plan-search-row');
                row.type = 'button';
                row.setAttribute('role', 'option');
                row.style.setProperty('--cal', item.color || 'currentColor');
                row.appendChild(make('span', 'plan-search-day', dayOf(item)));
                const words = make('span', 'plan-search-words');
                words.appendChild(make('span', 'plan-search-title', item.title || tx('(No title)', '(Uden titel)')));
                const more = item.more ? tx(`, and ${item.more} more`, ` og ${item.more} mere`) : '';
                const place = item.location ? `, ${item.location}` : '';
                words.appendChild(make('span', 'plan-search-when', `${whenOf(item)}${place}${more}`));
                row.appendChild(words);
                const index = rows.length;
                row.addEventListener('pointermove', () => { if (active !== index) setActive(index); });
                row.addEventListener('click', () => onPick(item));
                rows.push({ row, item });
                list.appendChild(row);
            });
            if (items.length > MOST) {
                const left = items.length - MOST;
                list.appendChild(make('div', 'plan-search-note', tx(`${left} more. Type more words to find them.`, `${left} mere. Skriv flere ord for at finde dem.`)));
            }
        }

        /** `state`: "asking" the calendars, "done", or "failed". */
        function show(found, state) {
            const kept = rows[active]?.item.uid;
            const top = el ? el.scrollTop : 0;
            if (!el) {
                el = make('div', 'plan-search-list');
                el.setAttribute('role', 'listbox');
                el.setAttribute('aria-label', tx('Events found', 'Fundne begivenheder'));
                ['pointerdown', 'mousedown', 'dblclick', 'click'].forEach((type) => el.addEventListener(type, (e) => {
                    // The caret stays in the box.
                    if (type !== 'click') e.preventDefault();
                    e.stopPropagation();
                }));
                page.appendChild(el);
                place(el);
            }
            el.textContent = '';
            rows = [];
            addPart(el, tx('Coming up', 'Kommende'), found.coming);
            addPart(el, tx('Earlier', 'Tidligere'), found.earlier);
            const note = state === 'asking'
                ? tx('Searching all years…', 'Søger i alle år…')
                : state === 'failed'
                    ? tx('Could not search all years. This is what the calendar has here.', 'Kunne ikke søge i alle år. Her er, hvad kalenderen har her.')
                    : rows.length ? '' : tx('No events found', 'Ingen begivenheder fundet');
            const line = make('div', 'plan-search-note', note);
            line.setAttribute('aria-live', 'polite');
            line.hidden = !note;
            el.appendChild(line);
            const again = rows.findIndex(({ item }) => item.uid === kept);
            setActive(again >= 0 ? again : 0);
            el.scrollTop = top;
        }

        function hide() {
            el?.remove();
            el = null;
            rows = [];
            active = -1;
        }

        return {
            show,
            hide,
            isOpen: () => Boolean(el),
            move: (by) => setActive(active + by),
            pickActive: () => { if (rows[active]) onPick(rows[active].item); },
        };
    }

    const api = { listFound, createList };
    root.PlanCalendarSearch = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
