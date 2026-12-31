// Plan Module - Wraps redd-plan functionality for use in redd-do
// This module can be initialized/destroyed and uses namespaced storage

const PlanModule = (function () {
    'use strict';

    let isInitialized = false;
    let container = null;

    // Storage prefix to avoid conflicts with main redd-do storage.
    // The default serves the planner's Calendar tab. A host can pass its
    // own prefix to init() so two surfaces on one origin keep separate
    // state (the To-Do tab's Planner View does this).
    const DEFAULT_STORAGE_PREFIX = 'redd-do-plan-';
    let STORAGE_PREFIX = DEFAULT_STORAGE_PREFIX;

    // State variables (same as redd-plan but scoped to module)
    let currentYear = new Date().getFullYear();
    // Start month and year for the leftmost visible column
    let startMonth = new Date().getMonth(); // 0-11
    let startYear = currentYear;
    const MONTHS_BEFORE = 6; // Buffer of past months so leftward scroll works immediately
    const MONTHS_TO_RENDER = 18; // 6 before current month + current month + 11 ahead
    // How many are drawn now: a scroll to either end adds more. A draw keeps
    // them all, or the reader is thrown back from a month that is far ahead.
    let monthsDrawn = MONTHS_TO_RENDER;
    const COLUMN_WIDTH = 240; // Month column width (gap: 0)
    let lastMonthScrollLeft = 0;
    let VIEW_MODE_KEY;
    let WEEK_FOLDED_KEY; // This device only: the Week view's rows folded away
    let WEEK_DONE_OPEN_KEY; // This device only: the done tasks of the Due row are shown
    let WEEK_DUE_HEIGHT_KEY; // This device only: the Due row's height, dragged by the reader
    let WEEK_ALLDAY_ORDER_KEY; // This device only: the order the reader gave the all-day events
    let WEEK_GOALS_KEY;
    let TASK_TIMES_KEY;
    // The whole day, from midnight to midnight, as in Apple Calendar. The
    // week opens at the working day (WEEK_VIEW_OPEN_HOUR); the earlier
    // hours are a scroll up.
    const WEEK_VIEW_START_HOUR = 0;
    const WEEK_VIEW_END_HOUR = 23;
    const WEEK_VIEW_OPEN_HOUR = 7;
    const WEEK_VIEW_HOUR_HEIGHT = 44;
    let calendarViewMode = 'months'; // 'months' | 'week'
    let weekStartDate = weekStartOf(new Date());
    let weekGoalsByWeek = {};
    let editingGoalId = null;
    let weekGoalDropHighlightEl = null;
    let isWeekGoalDragInProgress = false;
    let currentLanguage = 'en';
    /** The English or the Danish words, by the reader's language. */
    const tx = (en, da) => (currentLanguage === 'da' ? da : en);
    let freeformNotes = [];
    let freeformLines = [];
    let groups = [];
    let activeGroup = 'personal';
    let selectedElements = [];  // Array for multi-select support
    let lastDeletedItem = null;
    let undoStack = [];
    let redoStack = [];
    const MAX_HISTORY = 50;

    // DOM references (will be set on init)
    let calendarContainer = null;
    let canvasLayer = null;
    let resizeObserver = null;
    let resizeTimer = null;
    let onWindowResize = null;
    // Closes and opens the Calendars sidebar; set once its listeners are.
    let closeCalendarDrawer = () => {};
    let toggleCalendarSidebar = null;
    const CALENDAR_SIDEBAR_KEY = 'redd-plan-calendar-sidebar';
    // Keeps the week's hour labels in line (see watchWeekHourGutter); here
    // so that destroy can stop it.
    let weekHourGutterObserver = null;
    // Writes the name of the period a moment after a scroll stops. It is
    // here, and not beside the scroll, so that destroy can stop it.
    let scrollTimeout = null;

    // Flag to prevent re-rendering during drag operations
    let isDragInProgress = false;

    // Constants
    const MONTHS_DA = ['Januar', 'Februar', 'Marts', 'April', 'Maj', 'Juni',
        'Juli', 'August', 'September', 'Oktober', 'November', 'December'];
    const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'];
    const WEEKDAYS_DA = ['Ma', 'Ti', 'On', 'To', 'Fr', 'Lø', 'Sø'];
    const WEEKDAYS_EN = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
    // Three letters, for the head of a day in the week view: a full name went
    // onto two lines in a narrow day, and that day then stood lower than the rest.
    const WEEKDAYS_THREE_DA = ['Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør', 'Søn'];
    const WEEKDAYS_THREE_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const WEEKDAYS_FULL_DA = ['Mandag', 'Tirsdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lørdag', 'Søndag'];
    const WEEKDAYS_FULL_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    // Who a week goal can be for. The host gives the list and it is the To-Do
    // people list, the same one a task is assigned from. So a person added
    // here can be given a task, and a person added on the board shows here.
    // This file holds no names of its own.
    let goalPeople = [];        // [{ id, name, colour, photoUrl, initials, shortName }]
    let addGoalPerson = null;   // (name) => Promise<{ id, name, colour } | null>
    // The host's own menu for "who is it for": the one a task is assigned
    // from, so a goal and a task show the same people in the same way. Called
    // with { anchorEl, assigneeIds, assigneeId, onPick(ids), onLeave() } to
    // open it, and with null to put it away. A goal can be for several
    // people, so the menu stays open and each name goes on or off.
    // `assigneeId` is the first of them, for a host that knows one person
    // only, and such a host may answer onPick with one id or null.
    // With no host menu, the card draws a plain list.
    let pickGoalPerson = null;
    let goalPeopleKey = '';

    // A person as the host gives one. The photo, the letters and the short
    // name are the host's, so they are the same as on a task.
    function toGoalPerson(p) {
        return {
            id: String(p.id),
            name: String(p.name),
            colour: typeof p.colour === 'string' ? p.colour : null,
            photoUrl: typeof p.photoUrl === 'string' && p.photoUrl ? p.photoUrl : null,
            initials: typeof p.initials === 'string' && p.initials ? p.initials : null,
            shortName: typeof p.shortName === 'string' && p.shortName ? p.shortName : null,
            // Whose calendar a calendar is (calendarShownForPeople).
            email: typeof p.email === 'string' && p.email ? p.email.trim().toLowerCase() : null,
        };
    }
    const GOAL_ADD_PERSON_VALUE = '__add-person__';

    function firstNameOf(name) {
        return String(name || '').trim().split(/\s+/)[0] || '';
    }

    // "Vera" when one Vera is on the list, "Vera H." when there are two.
    function shortGoalPersonName(person) {
        if (person.shortName) return person.shortName;
        const first = firstNameOf(person.name);
        const sameFirst = goalPeople.filter(
            (p) => firstNameOf(p.name).toLowerCase() === first.toLowerCase()
        );
        if (sameFirst.length < 2) return first;
        const parts = String(person.name).trim().split(/\s+/);
        const last = parts.length > 1 ? parts[parts.length - 1] : '';
        return last ? `${first} ${last[0].toUpperCase()}.` : first;
    }

    // A goal keeps the id of a person. A goal made before the people list was
    // shared kept a first name in lower case. Such a goal is matched by first
    // name, and only when exactly one person has that name. The stored value is
    // left as it is until the goal is next saved.
    function findGoalPerson(key) {
        if (!key) return null;
        const byId = goalPeople.find((p) => p.id === key);
        if (byId) return byId;
        const wanted = String(key).toLowerCase();
        const byName = goalPeople.filter(
            (p) => firstNameOf(p.name).toLowerCase() === wanted
        );
        return byName.length === 1 ? byName[0] : null;
    }

    function setPeople(people) {
        const next = (Array.isArray(people) ? people : [])
            .filter((p) => p && p.id && p.name)
            .map(toGoalPerson);
        // The same people as before: nothing to draw again. See setTasks.
        const key = JSON.stringify(next);
        if (key === goalPeopleKey && isInitialized) return;
        goalPeopleKey = key;
        goalPeople = next;
        if (!container) return;
        const select = container.querySelector('.plan-week-goal-assignee-select');
        fillGoalAssigneeSelect(select ? select.value : '');
        // A task in the week shows who it is for, with these people. Only
        // while the calendar is up: after destroy() its page is empty.
        if (isInitialized && calendarViewMode === 'week' && calendarTasks.some((t) => t.assigneeIds.length)) {
            // Drawn again in the same frame: the events too, so nothing blinks.
            renderCalendar();
            renderFreeformElements();
        } else if (isInitialized && pickedTaskPeople() !== null) {
            // Whose calendar a calendar is comes from these people.
            renderFreeformElements();
        }
        renderWeekGoals();
    }

    function fillGoalAssigneeSelect(selected) {
        const select = container?.querySelector('.plan-week-goal-assignee-select');
        if (!select) return;
        select.textContent = '';
        const option = (value, label) => {
            const el = document.createElement('option');
            el.value = value;
            el.textContent = label;
            select.appendChild(el);
        };
        option('', tx('No one', 'Ingen'));
        for (const person of goalPeople) option(person.id, person.name);
        if (addGoalPerson) option(GOAL_ADD_PERSON_VALUE, tx('Add a person…', 'Tilføj en person…'));
        const person = findGoalPerson(selected);
        select.value = person ? person.id : '';
        // With nobody to pick and no way to add one, the menu says nothing.
        select.classList.toggle('hidden', goalPeople.length === 0 && !addGoalPerson);
    }

    function hideGoalPersonInput() {
        const input = container?.querySelector('.plan-week-goal-person-input');
        if (!input) return;
        input.value = '';
        input.classList.add('hidden');
    }

    async function addGoalPersonFromInput() {
        const input = container?.querySelector('.plan-week-goal-person-input');
        const name = input?.value.trim();
        if (!name || !addGoalPerson) return;
        input.disabled = true;
        try {
            const person = await addGoalPerson(name);
            if (person && person.id) {
                if (!goalPeople.some((p) => p.id === person.id)) {
                    goalPeople = [...goalPeople, toGoalPerson({ ...person, name: person.name || name })];
                }
                fillGoalAssigneeSelect(String(person.id));
                renderWeekGoals();
            }
        } catch (err) {
            console.error('[plan] could not add the person', err);
        } finally {
            input.disabled = false;
            hideGoalPersonInput();
            container?.querySelector('.plan-week-goal-text-input')?.focus();
        }
    }
    const GOAL_DRAG_THRESHOLD_PX = 6;

    function getMondayOfWeek(date) {
        const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
        const weekday = d.getDay() === 0 ? 6 : d.getDay() - 1;
        d.setDate(d.getDate() - weekday);
        return d;
    }

    /*
     * The first day of the week: 1 Monday (the default), 0 Sunday or 6
     * Saturday. The settings sheet writes it (calendar-week-start.ts) and
     * sends WEEK_START_EVENT. The week view starts on this day and the
     * Months view puts the week number on it. A week's goals stay under its
     * Monday (weekKeyForDate), so a change does not move them.
     */
    const WEEK_START_KEY = 'redd-plan-week-start';
    const WEEK_START_EVENT = 'redd-plan-week-start';
    function weekStartDay() {
        try {
            const v = localStorage.getItem(WEEK_START_KEY);
            if (v === '0') return 0;
            if (v === '6') return 6;
        } catch {
            /* private mode */
        }
        return 1;
    }
    /** How long a new event is: a choice in the settings (calendar-prefs.ts). */
    function newEventMinutes() {
        try {
            const minutes = Number(localStorage.getItem('redd-plan-event-minutes'));
            if (minutes >= 15 && minutes <= 120) return minutes;
        } catch {
            /* private mode */
        }
        return 60;
    }
    function weekStartOf(date) {
        const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
        d.setDate(d.getDate() - ((d.getDay() - weekStartDay() + 7) % 7));
        return d;
    }

    /*
     * A phone's week. Seven days in a phone's width left each day about
     * 40px: the tasks were icons and the events thin lines. There three
     * days show, the first of them today, and a finger slides the days
     * (onWeekTouch). The arrows go three days at a time.
     */
    const PHONE_WEEK_QUERY = '(max-width: 767px)';
    function phoneWeek() {
        return typeof window !== 'undefined' && !!window.matchMedia &&
            window.matchMedia(PHONE_WEEK_QUERY).matches;
    }
    function weekVisibleDays() {
        return phoneWeek() ? 3 : 7;
    }
    /** Where the week view opens for `date`: the first day of its week, or on a phone the day itself. */
    function weekStartFor(date) {
        return phoneWeek()
            ? new Date(date.getFullYear(), date.getMonth(), date.getDate())
            : weekStartOf(date);
    }

    function formatDateKey(date) {
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }

    // ------------------------------------------------------------------
    // One space for the pointer and for the places of elements.
    //
    // The desktop app zooms its page with the CSS `zoom` of the shell (Cmd +
    // and Cmd -). Under a zoom, the pointer of an event is in the pixels of
    // the screen. The place of an element comes back from the web view in one
    // of two ways: in unzoomed pixels (the Mac app's web view), or in the
    // pixels of the screen (a newer Chromium, as on Windows). A style such as
    // `left` always counts in unzoomed pixels. This file mixed the three, so
    // at 120% a click, a drag and a drop all went off to the bottom right.
    //
    // Everything here now counts in unzoomed pixels: `pointerX(e)` and
    // `pointerY(e)` for an event, `rectOf(el)` for an element. The raw
    // `clientX` is for the browser only (elementsFromPoint, the caret), and
    // `toScreen` turns a place back for the host and for a thing on the body.
    // ------------------------------------------------------------------
    let zoomRead = { at: 0, zoom: 1, rectScale: 1 };

    function zoomInfo() {
        const now = Date.now();
        if (now - zoomRead.at < 200) return zoomRead;
        let zoom = 1;
        let rectScale = 1;
        if (container) {
            const declared = parseFloat(getComputedStyle(container).getPropertyValue('--todo-zoom'));
            if (Number.isFinite(declared) && declared > 0) zoom = declared;
            // How the web view gives the place of an element: as wide as it is
            // drawn (then it is zoomed already), or as wide as its style says.
            const drawn = container.getBoundingClientRect().width;
            const styled = container.offsetWidth;
            const measured = styled > 0 ? drawn / styled : 1;
            /*
             * A shell that zooms the page without saying so.
             *
             * The planner's own Cmd-+ puts a CSS zoom on the column this
             * calendar sits in and sets no variable, so there was nothing to
             * read and every measured place stayed in the zoomed pixels
             * while `left`, `top` and the scroll counted in unzoomed ones.
             * A line then landed weeks away from its own dates.
             *
             * The width it is drawn at against the width its style gives is
             * the zoom itself. Far enough from 1 to not be a rounding, and
             * within reason, or it is something else and is left alone.
             */
            if (zoom === 1 && measured > 0.25 && measured < 4 && Math.abs(measured - 1) > 0.01) {
                zoom = measured;
            }
            if (zoom !== 1 && styled > 0 && Math.abs(measured - zoom) < 0.03) rectScale = zoom;
        }
        zoomRead = { at: now, zoom, rectScale };
        return zoomRead;
    }

    /**
     * Read the zoom again at the next ask.
     *
     * The reading is kept for a moment, because it is wanted many times in
     * one drag. A zoom changes the size of the window, and the re-draw that
     * follows is sooner than that moment is over, so it would measure the
     * new layout with the old zoom.
     */
    function forgetZoom() {
        zoomRead = { at: 0, zoom: zoomRead.zoom, rectScale: zoomRead.rectScale };
    }

    function pointerX(event) { return event.clientX / zoomInfo().zoom; }
    function pointerY(event) { return event.clientY / zoomInfo().zoom; }

    /**
     * A card or list put by what it belongs to: under it, or over it near
     * the foot of the window, and inside the window.
     *
     * Measured in the screen's own pixels, and set by where the card truly
     * landed, not by what the zoom is thought to be. A fixed card is placed
     * from the nearest box with a transform, not always from the window:
     * in the full-screen Roadmap that box was not at the window's top, and
     * the card, put by sums, landed off the top of the screen.
     * `fromX` is a screen x to start at instead of the anchor's left edge.
     */
    function placeCard(card, anchorEl, gap, fromX) {
        const at = anchorEl.getBoundingClientRect();
        card.style.left = '0px';
        card.style.top = '0px';
        const origin = card.getBoundingClientRect();
        // Screen pixels to the card's own: the zoom, as the card has it.
        const scale = card.offsetWidth > 0 ? origin.width / card.offsetWidth : 1;
        const room = 8 * scale;
        const below = at.bottom + gap * scale + origin.height <= window.innerHeight - room;
        const x = Math.max(room, Math.min(Number.isFinite(fromX) ? fromX : at.left, window.innerWidth - origin.width - room));
        const y = below ? at.bottom + gap * scale : Math.max(room, at.top - origin.height - gap * scale);
        card.style.left = `${(x - origin.left) / scale}px`;
        card.style.top = `${(y - origin.top) / scale}px`;
    }

    function rectOf(el) {
        const r = el.getBoundingClientRect();
        const k = zoomInfo().rectScale;
        if (k === 1) return r;
        return {
            left: r.left / k, top: r.top / k, right: r.right / k, bottom: r.bottom / k,
            width: r.width / k, height: r.height / k, x: r.x / k, y: r.y / k,
        };
    }

    // Unzoomed pixels to the pixels of the screen: for the host, and for a
    // thing that is put on the body, outside the zoomed shell.
    function toScreen(value) { return value * zoomInfo().zoom; }

    // "2026-09-21" as a date at local midnight.
    function parseDateKey(dateKey) {
        const [y, m, d] = String(dateKey).split('-').map(Number);
        return new Date(y, (m || 1) - 1, d || 1);
    }

    function addDays(date, days) {
        const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
        next.setDate(next.getDate() + days);
        return next;
    }

    /*
     * The 12-hour or the 24-hour clock: the reader's pick in the settings
     * (calendar-prefs.ts), which sends PREFS_EVENT; else the system's.
     */
    const PREFS_EVENT = 'redd-plan-prefs';
    function clockOptions() {
        try {
            const picked = localStorage.getItem('redd-plan-clock');
            if (picked === '12') return { hour12: true };
            if (picked === '24') return { hourCycle: 'h23' };
        } catch {
            /* private mode */
        }
        return {};
    }

    /** Always with its minutes: "08:45", or "8:45 am". */
    function formatClock(minutes) {
        const options = { hour: 'numeric', minute: '2-digit', ...clockOptions() };
        if (new Intl.DateTimeFormat([], options).resolvedOptions().hour12) {
            return new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60).toLocaleTimeString([], options);
        }
        return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    }

    function formatMinutesAsTime(minutes) {
        const hours = Math.floor(minutes / 60);
        const mins = minutes % 60;
        const date = new Date(2000, 0, 1, hours, mins);
        return date.toLocaleTimeString([], {
            hour: 'numeric',
            minute: mins ? '2-digit' : undefined,
            ...clockOptions(),
        });
    }

    // The week view scrolls sideways by the day. It draws one more day at each
    // side of the seven, out of sight, so a day can slide in. At every width:
    // a narrow window used to scroll a wide week in the old way, and since
    // the week fits any width (plan.css), that left it with no sideways
    // scroll at all.
    /*
      Which events of a calendar a view shows: only those marked for the
      board, or all of them. Months and the week each have their own say,
      because a week has room for a whole diary and fourteen months do not.
      The week follows the months until it is set (cal.showAllWeek).
    */
    function calendarShowsAll(cal, view) {
        if (view === 'week' && typeof cal.showAllWeek === 'boolean') return cal.showAllWeek;
        return cal.showAll === true;
    }

    /** A picked calendar, as the host is asked about it. */
    function sourceOf(cal) {
        return {
            id: cal.id,
            kind: 'google',
            name: cal.name,
            accountEmail: cal.accountEmail,
            calendarId: cal.calendarId,
            // The host leaves out what is not marked unless the calendar shows all.
            showAll: calendarReadsAll(cal),
            // Kept to this device: the host reads it itself and never sends it to a server.
            ...(cal.private === true ? { private: true } : null),
        };
    }

    /** Whether a sync must read every event: one of the views shows all. */
    function calendarReadsAll(cal) {
        return calendarShowsAll(cal, 'months') || calendarShowsAll(cal, 'week');
    }

    function weekCarouselOn() {
        return true;
    }

    /**
     * Days drawn out of sight at each side of the week, for the sideways
     * scroll. Three, so a scroll of a few days only moves what is drawn and
     * the week is drawn again once, when it stops: drawn again each time a
     * day went by (one at each side), the scroll stuttered. Seven: a flick
     * of a whole week stays on the days drawn, and the week is drawn again
     * only when it is still.
     */
    const WEEK_SIDE_DAYS = 7;

    function weekRenderedRange() {
        const buffer = weekCarouselOn() ? WEEK_SIDE_DAYS : 0;
        return { first: -buffer, last: 6 + buffer };
    }

    function isDateInVisibleWeek(dateKey) {
        const { first, last } = weekRenderedRange();
        const weekStartKey = formatDateKey(addDays(weekStartDate, first));
        const weekEndKey = formatDateKey(addDays(weekStartDate, last));
        return dateKey >= weekStartKey && dateKey <= weekEndKey;
    }

    function noteDisplayText(note) {
        if (note.html) {
            const tmp = document.createElement('div');
            tmp.innerHTML = note.html;
            return tmp.textContent || 'Note';
        }
        return note.text || 'Note';
    }

    /*
     * The holidays on the days: the set picked in Settings (else the one of
     * the language), the days of it left on, and the reader's own days
     * (calendar-holidays.js, window.PlanCalendarHolidays). Kept per year
     * and language until Settings sends HOLIDAYS_EVENT.
     */
    let holidayCache = {};
    function getHolidays(year) {
        const rules = window.PlanCalendarHolidays;
        if (!rules) return {};
        const cacheKey = `${year}-${currentLanguage}`;
        if (holidayCache[cacheKey]) return holidayCache[cacheKey];
        const holidays = rules.forYear(year, rules.readPrefs(), currentLanguage);
        holidayCache[cacheKey] = holidays;
        return holidays;
    }

    /*
     * The search of the bar: what is typed narrows what the calendar shows
     * to the things whose words hold it — tasks (their name and list),
     * notes and events, deadlines and courses. Holidays, the Roadmap and
     * the goals stay. Not kept: it starts empty each time.
     */
    let barSearch = '';

    function foldWords(text) {
        return String(text || '').replace(/<[^>]*>/g, ' ')
            .normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    }

    function matchesSearch(...texts) {
        const q = foldWords(barSearch).trim();
        if (!q) return true;
        return texts.some(text => foldWords(text).includes(q));
    }

    /** An event of the board, as the search list has it. */
    function foundItemOf(item) {
        const isLine = item.startDate != null;
        return {
            uid: item.calendarEventUid,
            seriesId: item.recurringEventId || null,
            title: item.text || item.label || '',
            location: item.location || '',
            dateKey: isLine ? item.startDate : item.dateKey,
            endDateKey: isLine ? item.endDate || item.startDate : item.endDateKey || item.dateKey,
            isAllDay: isLine || item.isAllDay || item.startMinutes == null,
            startMinutes: isLine ? null : item.startMinutes ?? null,
            endMinutes: isLine ? null : item.endMinutes ?? null,
            color: item.fontColor || item.color,
            calendarId: item.calendarId,
        };
    }

    /**
     * The list under the search box. `typed` with new words: what the board
     * has at once, then what the calendars have of all years.
     */
    function setupSearchList(anchor, onPicked) {
        const search = window.PlanCalendarSearch;
        if (!search) return null;
        let asked = 0;
        let askTimer = null;
        let shown = null;
        /** The events themselves, by id: the picked one is put on the board. */
        let events = new Map();

        const locale = () => (currentLanguage === 'da' ? 'da-DK' : 'en-GB');
        const list = search.createList({
            page: container,
            place: (el) => {
                const box = rectOf(anchor);
                const width = window.innerWidth / zoomInfo().zoom;
                el.style.top = `${box.bottom + 6}px`;
                el.style.right = `${Math.max(8, width - box.right)}px`;
            },
            tx,
            dayOf: ({ dateKey }) => {
                const date = parseDateKey(dateKey);
                const thisYear = date.getFullYear() === new Date().getFullYear();
                return date.toLocaleDateString(locale(), {
                    ...(thisYear ? { weekday: 'short' } : { year: 'numeric' }),
                    day: 'numeric',
                    month: 'short',
                });
            },
            whenOf: (item) => (item.isAllDay
                ? tx('All day', 'Hele dagen')
                : formatWeekBlockHours(item.startMinutes, (item.endMinutes ?? item.startMinutes) % (24 * 60))),
            onPick: (item) => {
                const found = events.get(item.uid);
                const cal = found && calendars.find((c) => c.id === found.calendarId);
                if (cal) keepFoundEvent(cal, found.event);
                list.hide();
                onPicked();
                goToFoundEvent(item);
            },
        });

        const shownCalendars = () => calendars.filter((c) => c.visible !== false && calendarShownForPeople(c));

        function typed(words) {
            clearTimeout(askTimer);
            asked += 1;
            const turn = asked;
            events = new Map();
            if (!foldWords(words).trim()) {
                list.hide();
                return;
            }
            const cals = shownCalendars();
            const ids = new Set(cals.map((c) => c.id));
            const here = [...calendarEventsCache.notes, ...calendarEventsCache.lines]
                .filter((item) => ids.has(item.calendarId) && item.calendarEventUid)
                .filter((item) => matchesSearch(item.text, item.label, item.location, item.details))
                .map(foundItemOf);
            const now = viewNow();
            const at = { dateKey: now.key, minutes: now.minutes };
            const google = cals.filter((c) => c.kind === 'google');
            const ask = Boolean(searchCalendarEvents && google.length);
            shown = search.listFound(here, at);
            list.show(shown, ask ? 'asking' : 'done');
            if (!ask) return;
            askTimer = setTimeout(() => {
                Promise.resolve(searchCalendarEvents(google.map(sourceOf), words.trim())).then((feeds) => {
                    if (turn !== asked || !isInitialized) return;
                    const there = (feeds || []).flatMap((feed) => {
                        const cal = google.find((c) => c.id === feed.id);
                        if (!cal) return [];
                        (feed.events || []).forEach((event) => events.set(event.uid, { calendarId: cal.id, event }));
                        const { notes, lines } = boardItemsOf(cal, feed.events || [], { markedOnly: false, anyDate: true });
                        return [...notes, ...lines].map(foundItemOf);
                    });
                    shown = search.listFound([...there, ...here], at);
                    list.show(shown, (feeds || []).some((feed) => feed.error) ? 'failed' : 'done');
                }).catch((err) => {
                    if (turn !== asked || !isInitialized) return;
                    console.warn('[Plan] Could not search the calendars:', err);
                    list.show(shown, 'failed');
                });
            }, 350);
        }

        return {
            typed,
            /** The list again, for the words still in the box. */
            again: () => { if (shown && !list.isOpen()) list.show(shown, 'done'); },
            hide: () => list.hide(),
            stop: () => {
                clearTimeout(askTimer);
                asked += 1;
                shown = null;
                list.hide();
            },
            isOpen: list.isOpen,
            move: list.move,
            pickActive: list.pickActive,
        };
    }

    /** The events with alerts, on the calendars that show. */
    function alertEvents() {
        if (!isInitialized) return [];
        const shown = new Map(calendars.filter((c) => c.visible !== false).map((c) => [c.id, c]));
        return [...calendarEventsCache.notes, ...calendarEventsCache.lines]
            .filter((item) => shown.has(item.calendarId) && Array.isArray(item.alerts) && item.alerts.length)
            .map((item) => ({ ...buildOpenedEventPayload(item), private: shown.get(item.calendarId).private === true }));
    }

    /** Goes to an event of the calendar. False when it is not there (yet). */
    function showEvent(eventId) {
        if (!isInitialized) return false;
        const item = [...calendarEventsCache.notes, ...calendarEventsCache.lines]
            .find((one) => one.calendarEventUid === eventId);
        if (!item) return false;
        goToFoundEvent(foundItemOf(item));
        return true;
    }

    /** The week of an event the search found, at its hour, with the event picked. */
    function goToFoundEvent(item) {
        const goTo = () => {
            weekStartDate = weekStartFor(parseDateKey(item.dateKey));
            hideWeekGoalForm();
            putCalendarEventsOnScreen(calendarEventsCache.notes, calendarEventsCache.lines);
            renderCalendar();
            renderFreeformElements();
            updatePeriodDisplay();
            renderWeekGoals();
        };
        if (calendarViewMode !== 'week') setCalendarViewMode('week');
        goTo();
        // Drawn in the next frame, or by a timer in a covered window.
        setTimeout(() => {
            if (!isInitialized) return;
            const el = [...container.querySelectorAll('.plan-week-event[data-event-uid]')]
                .find((event) => event.dataset.eventUid === item.uid);
            if (!el) return;
            const box = rectOf(el);
            const view = rectOf(calendarContainer);
            const pinned = rectOf(container.querySelector('.plan-week-time-grid')).top + calendarContainer.scrollTop - view.top;
            calendarContainer.scrollTop += box.top - view.top - Math.min(pinned, view.height / 2) - 60;
            const note = freeformNotes.find((n) => n.calendarEventUid === item.uid);
            if (note) selectCalendarEvent(note, el);
        }, 200);
    }

    // Open application deadlines, when the Applications tab has them on.
    // CalendarView puts them on window before a render. Like holidays, they
    // are drawn fresh each time and never saved into the notes.
    function createDeadlineEl(dateKey, className) {
        const all = window.PlanApplicationDeadlines;
        if (!Array.isArray(all)) return null;
        const deadlines = all.filter(d => d && d.dateKey === dateKey && matchesSearch(d.name, d.funder));
        if (!deadlines.length) return null;
        const el = document.createElement('span');
        el.className = className + ' application-deadline';
        el.appendChild(createDeadlineIcon());
        el.appendChild(document.createTextNode(deadlines.map(d => d.name).join(' · ')));
        setupDeadlineOpen(el, deadlines);
        return el;
    }

    // A small flag in place of the word "Deadline". Its size is set on the
    // SVG itself, so it stays small wherever it lands.
    function createDeadlineIcon() {
        const label = currentLanguage === 'da' ? 'Frist' : 'Deadline';
        const wrap = document.createElement('span');
        wrap.innerHTML = `<svg class="application-deadline-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${label}"><title>${label}</title><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/></svg>`;
        return wrap.firstChild;
    }

    // Upcoming facilitator courses, when the host shows them: one item for
    // each day of a course, as window.PlanFacilitatorCourses
    //   [{ dateKey, name, title, courseKey, kind }]
    // Like deadlines, drawn fresh each time and never saved into the notes.
    function facilitatorCourseDays(dateKey) {
        const all = window.PlanFacilitatorCourses;
        if (!Array.isArray(all)) return [];
        return all.filter(d => d && d.dateKey === dateKey && matchesSearch(d.name, d.title));
    }

    function createCoursesEl(dateKey, className) {
        const days = facilitatorCourseDays(dateKey);
        if (!days.length) return null;
        const el = document.createElement('span');
        el.className = className + ' facilitator-course';
        el.title = days.map(d => d.title).join('\n');
        el.appendChild(createCourseIcon());
        el.appendChild(document.createTextNode(days.map(d => d.name).join(' · ')));
        setupCourseOpen(el, days);
        return el;
    }

    // One course day, as one item of a month day (see renderMonthDays).
    function createCourseItemEl(day) {
        const el = document.createElement('span');
        el.className = 'plan-note-text facilitator-course';
        el.title = day.title;
        el.appendChild(createCourseIcon());
        el.appendChild(document.createTextNode(day.name));
        setupCourseOpen(el, [day]);
        return el;
    }

    // A graduation cap, sized on the SVG as the deadline's flag is.
    function createCourseIcon() {
        const label = currentLanguage === 'da' ? 'Kursus' : 'Course';
        const wrap = document.createElement('span');
        wrap.innerHTML = `<svg class="facilitator-course-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${label}"><title>${label}</title><path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/></svg>`;
        return wrap.firstChild;
    }

    // Tasks from the To-Do board that the reader asked to see here: a task
    // with a due date, on its due day. The host gives the list with
    // setTasks, as it gives the people. Like deadlines and holidays, they
    // are drawn fresh each time and never saved into the notes, so a task
    // that is done, or that loses its date, is gone at the next draw.
    // The week shows every task the host gives. The months show only those
    // marked `shown`: the reader ticked "Show on the Calendar" for them.
    let calendarTasks = [];   // [{ id, dateKey, name, minutes, shown, listName, initials, icon }]

    // The hours a task has in the week view.
    //
    // A task's time is the task's own: the host gives it with the task
    // (`startMinutes`) and writes it (onTaskTimeChange), so it is the same on
    // every device, and the block is as long as the task's Duration.
    //
    // Before that, the hours were kept here alone, on this device:
    // { [taskId]: { startMinutes, endMinutes } }, with the task's due day as
    // the day. They are still read and still written, because three things
    // need them: a host with no onTaskTimeChange; a task the host cannot keep
    // a time for; and a host whose store cannot keep one yet. A task shows
    // its own time when it has one, and the hours kept here when it has
    // none. Once the host has given a time for a task that has hours here,
    // those hours are marked `moved` and are not read again: a time taken
    // away on another device must not come back from this one. Nothing is
    // deleted from here for that, so an older version of the app still
    // finds what it wrote.
    //
    // The host can let a task go to another day (onTaskDueChange); with no
    // host for that, a task moves up and down in its own day.
    let taskTimes = {};
    let changeTaskDue = null;
    // The host writes a task's time: (taskId, { startMinutes, dateKey?,
    // minutes?, quiet? }). `startMinutes` null takes the time away, `dateKey`
    // is a new due day, `minutes` a new Duration, and `quiet` says the reader
    // did not do it by hand just now (no undo for it).
    let changeTaskTime = null;
    // Tasks with a write on its way: { id: how many }. What the host gives
    // for them meanwhile is this script's own guess, not yet the store's word.
    const taskTimeWrites = new Map();
    // Tasks whose old hours were sent to the host since the page opened.
    const carriedTaskTimes = new Set();
    let carryTaskTimesChain = Promise.resolve();
    let calendarTasksById = new Map();
    // Tasks ticked a moment ago: they stay among the open tasks of their day
    // for a short time, so the tick does not seem to lose them, as in To-Do.
    const justDoneTasks = new Set();
    const JUST_DONE_MS = 2500;
    // The host writes a new order of a day's tasks: (dateKey, taskIds), the
    // ids in their new order. With none, a task keeps its place in its day.
    let reorderDayTasks = null;
    // The host saves a Roadmap band moved or made longer here: (id, start, end),
    // ISO dates. With none, the bands stay where they are.
    let changeRoadmapItem = null;
    let editRoadmapItem = null;     // (id, { title, category, start, end }) from the entry's card
    let deleteRoadmapItem = null;   // (id)
    // The host opens a task for editing (a double click on it here), beside
    // the place it is given.
    let openTask = null;
    let completeTask = null;    // (taskId, completed): a tick in the list of a day
    // The host makes a new task for a day (a double click on the day here).
    // It gets the day, the time when the click was in the hours of the week
    // view, and the place on the screen to put its box beside.
    let createTask = null;
    // The host shows a day's tasks as its own task cards, in place of the
    // list drawn here: ({ dateKey, title, taskIds, anchor }), and () to put
    // them away. Without it, the list here is the list of the day.
    let openDayTasks = null;
    let closeDayTasks = null;
    /*
     * Calendars the reader picks from a signed-in account, rather than by
     * pasting a secret address.
     *
     * A token cannot travel to the browser, so the host reads those
     * calendars and gives the events. A host that offers neither of these
     * keeps the address box, which is how the To-Do app works: it ships to
     * people on Outlook and iCloud, and it has no server to read for them.
     *
     *   listCalendarChoices — () => Promise<[{ email, calendars: [{ id, name,
     *                         primary }], error, label?, private? }]>; what the
     *                         picker offers. `label` names the account in the
     *                         picker instead of its address. A calendar picked
     *                         from a `private` account is kept with
     *                         `private: true`, and the host does not share it.
     *   readCalendarEvents  — (sources, { full }) => Promise<[{ id, events, error }]>;
     *                         the events of the calendars given, in one
     *                         answer, because the board draws them together.
     *                         The board says which, rather than the host
     *                         looking them up: a calendar picked a moment ago
     *                         is on the board before it is anywhere else.
     */
    let listCalendarChoices = null;
    let readCalendarEvents = null;
    /** Set by the host: the events of all years with the words (the search list). */
    let searchCalendarEvents = null;
    // Host-rendered calendar event popover and create trigger.
    let openEvent = null;
    let createEvent = null;
    // The host asks for whose tasks show to be in the Lists menu, not a row
    // of faces in the bar (the Calendar app: the faces took up the bar).
    let peopleInListsMenu = false;
    let deleteEvent = null;
    // Sets or clears the reader's own Months mark (host onEventMark).
    let markEvent = null;
    // A calendar event dragged to another time in the Week view: the host
    // asks (when people are invited) and writes it. Answers once it is done.
    let moveEvent = null;
    /** Set by the host: makes a copy of an event, on a day or at its own time. */
    let copyEvent = null;
    /** The event that Copy took, for Paste. */
    let copiedEvent = null;
    /** Where the pointer was last, for Cmd+V. */
    let lastPointer = null;
    // The host makes a to-do of an event dropped on a day's Due row.
    let eventToTask = null;
    // The host makes an event of a task dropped on a day's All-day band,
    // for the tasks it says can be one.
    let taskToEvent = null;
    let canTaskBeEvent = null;
    // Currently selected calendar event (single-click selects, double-click opens, Backspace/Delete removes).
    let selectedCalendarEvent = null;
    // Live draft preview while the new-event popover is open.
    let activeEventDraft = null;
    // Optional incremental Google Calendar OAuth trigger (standalone To-Do).
    let connectGoogleCalendar = null;
    // The words on the button under the picked accounts.
    let connectGoogleCalendarLabel = null;
    let reconnectGoogleAccount = null;
    // The host's settings (the Calendar app): a gear at the right of the bar.
    let openSettings = null;
    /*
     * What the board draws besides calendars, and whether each is on.
     *
     * The application deadlines are one of these: they come from another
     * tab, not from a calendar, so they cannot be removed here — only shown
     * or hidden. The host says what they are called and keeps the setting,
     * because it is the host that knows where such a setting lives.
     *
     *   boardSources        — [{ id, name, detail, colour, shown }]
     *   toggleBoardSource   — (id, shown) => Promise<void> | void
     */
    let boardSources = [];
    let toggleBoardSource = null;
    // Why a calendar showed nothing, by its id: a token that needs
    // reconnecting says so on the calendar's own row, instead of the board
    // going quietly empty.
    let calendarErrors = {};
    // What the last read of the picked calendars gave, by calendar id, and
    // when. A draw that comes too soon after one uses these again.
    let lastCalendarFeeds = {};
    let lastCalendarFeedsAt = 0;
    // Every task of the board, for a goal to be linked to: [{ id, name,
    // listName, completed }]. The host gives them, as it gives the people.
    let linkableTasks = [];
    // The person who is the reader, when the host knows: a new goal is theirs.
    let mePersonId = null;

    // The host sends its tasks again at each change of the board: a tick
    // elsewhere, the time that a focus window saves every 30 seconds. When the
    // tasks that matter here are the same as before, nothing is drawn again.
    let linkableTasksKey = '';
    let calendarTasksKey = '';
    // The order of a day's tasks as it was set here by a drag, by the day,
    // kept until the host has it too. See holdDayOrder.
    const heldDayOrders = new Map();
    let lastTasksGiven = null;
    const HELD_DAY_ORDER_MS = 4000;

    // What two lists of tasks are compared by. Only the order inside a day
    // is drawn, so the days are put together first: a host that sorts the
    // whole list in another way gives the same key.
    function tasksKey(list) {
        return JSON.stringify(list.slice().sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0)));
    }

    // The tasks with these ids in the order of `ids`, in the places they
    // have in the list; the other tasks stay where they are.
    function withDayOrder(list, ids) {
        const rank = new Map(ids.map((id, i) => [id, i]));
        const inDay = list.filter((t) => rank.has(t.id)).sort((a, b) => rank.get(a.id) - rank.get(b.id));
        let n = 0;
        return list.map((t) => (rank.has(t.id) ? inDay[n++] : t));
    }

    /*
     * The host writes a new order one task at a time, and gives the tasks
     * again after each write. Each of those lists has an order that is
     * neither the old one nor the new one, and each was a new draw of the
     * whole week: the page flashed. While the order of a day is held, the
     * tasks of that day are read in the order set here. The hold ends when
     * the host has the same order, or after a few seconds: then the host's
     * order is drawn, whatever it is.
     */
    function holdDayOrder(dateKey, ids) {
        const held = heldDayOrders.get(dateKey);
        if (held) clearTimeout(held.timer);
        const timer = setTimeout(() => {
            heldDayOrders.delete(dateKey);
            if (lastTasksGiven) setTasks(lastTasksGiven);
        }, HELD_DAY_ORDER_MS);
        heldDayOrders.set(dateKey, { ids, timer });
    }

    function withHeldDayOrders(list) {
        let next = list;
        heldDayOrders.forEach((held, dateKey) => {
            const given = next.filter((t) => held.ids.includes(t.id)).map((t) => t.id);
            if (given.join() === held.ids.filter((id) => given.includes(id)).join()) {
                // The host has this order now.
                clearTimeout(held.timer);
                heldDayOrders.delete(dateKey);
                return;
            }
            next = withDayOrder(next, held.ids);
        });
        return next;
    }

    function setLinkableTasks(tasks) {
        const next = (Array.isArray(tasks) ? tasks : [])
            .filter((t) => t && t.id && t.name)
            .map((t) => ({ id: String(t.id), name: String(t.name), listName: t.listName ? String(t.listName) : '', completed: Boolean(t.completed) }));
        const key = JSON.stringify(next);
        if (key === linkableTasksKey) return;
        linkableTasksKey = key;
        linkableTasks = next;
        // Only the counts on the goals change with this. An open goal card stays as it is.
        if (container && isInitialized && calendarViewMode === 'week' && !goalEditorEl) renderWeekGoals();
    }

    function setMe(personId) {
        mePersonId = personId ? String(personId) : null;
    }

    function loadTaskTimes() {
        try {
            const stored = JSON.parse(localStorage.getItem(TASK_TIMES_KEY) || '{}');
            taskTimes = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
        } catch {
            taskTimes = {};
        }
    }

    function saveTaskTimes() {
        try {
            localStorage.setItem(TASK_TIMES_KEY, JSON.stringify(taskTimes));
        } catch {
            /* private mode */
        }
    }

    // For the host: a task that it made for a time of the day gets its hours.
    // The pointer is on the host's list of a day (openDayTasks): it stays.
    // Off it: it goes after the same short wait as the list drawn here.
    // The host can say "held" before the task's own leave comes (WebKit sends
    // React's enter first), so a held list does not start the wait at all.
    function holdDayTasks(held) {
        dayListHeld = Boolean(held) && dayListHosted;
        clearTimeout(dayListCloseTimer);
        if (!held && dayListHosted) dayListCloseTimer = setTimeout(closeWeekDayList, DAY_LIST_CLOSE_MS);
    }

    // The host put its list of a day away itself (a press, Escape).
    function dayTasksClosed() {
        if (!dayListHosted) return;
        dayListHosted = false;
        closeWeekDayList();
    }

    // `sized`: the reader chose how long (dragged out the hours), so the
    // length is the task's Duration too.
    function setTaskTime(taskId, startMinutes, endMinutes, sized) {
        if (!taskId || !Number.isFinite(startMinutes) || !Number.isFinite(endMinutes)) return;
        const id = String(taskId);
        keepOldTaskTime(id, startMinutes, endMinutes);
        const minutes = sized && endMinutes > startMinutes ? endMinutes - startMinutes : null;
        const task = calendarTasksById.get(id);
        if (task) putTaskTime(task, null, startMinutes, minutes, true);
        // A task made a moment ago may not have come from the host yet.
        else if (changeTaskTime) writeTaskTime(id, minutes ? { startMinutes, minutes, quiet: true } : { startMinutes, quiet: true });
        if (container && isInitialized && calendarViewMode === 'week') rerenderWeek();
    }

    // The hours kept on this device for a task, from before the task had a
    // time of its own.
    function oldTaskTimeOf(taskId) {
        const time = taskTimes[taskId];
        return time && Number.isFinite(time.startMinutes) && Number.isFinite(time.endMinutes) ? time : null;
    }

    function taskTimeOf(taskId) {
        const task = changeTaskTime ? calendarTasksById.get(taskId) : null;
        if (task && task.startMinutes != null) {
            const length = Math.max(task.minutes || WEEK_TASK_DEFAULT_MINUTES, WEEK_BLOCK_SHORTEST_MINUTES);
            return { startMinutes: task.startMinutes, endMinutes: Math.min(task.startMinutes + length, 24 * 60) };
        }
        const old = oldTaskTimeOf(taskId);
        return old && !(changeTaskTime && old.moved) ? old : null;
    }

    // The hours on this device, kept up as before, unless the task's own
    // time has taken their place.
    function keepOldTaskTime(taskId, startMinutes, endMinutes) {
        const old = taskTimes[taskId];
        if (changeTaskTime && old && old.moved) return;
        taskTimes[taskId] = { startMinutes, endMinutes };
        saveTaskTimes();
    }

    function dropOldTaskTime(taskId) {
        const old = taskTimes[taskId];
        if (!old || (changeTaskTime && old.moved)) return;
        delete taskTimes[taskId];
        saveTaskTimes();
    }

    function writeTaskTime(taskId, change) {
        if (!changeTaskTime) return Promise.resolve();
        // Sent now, so not to be sent again as old hours.
        if (change.startMinutes != null) carriedTaskTimes.add(taskId);
        taskTimeWrites.set(taskId, (taskTimeWrites.get(taskId) || 0) + 1);
        const settle = () => {
            const left = (taskTimeWrites.get(taskId) || 1) - 1;
            if (left > 0) taskTimeWrites.set(taskId, left);
            else taskTimeWrites.delete(taskId);
        };
        return Promise.resolve()
            .then(() => changeTaskTime(taskId, change))
            .catch((err) => {
                console.error('[Plan] Could not write the time of the task:', err);
            })
            .then(settle);
    }

    // A task's day and hours, written by the host in one go, so one undo
    // takes a drag back. Here at once too. `startMinutes` null takes the
    // hours away; `minutes`, when given, is the new Duration. With no host
    // for the time, only the day is the host's.
    function putTaskTime(task, dateKey, startMinutes, minutes, quiet) {
        const day = dateKey && changeTaskDue ? dateKey : task.dateKey;
        if (!changeTaskTime) {
            moveTaskToDay(task, day);
            return;
        }
        const change = { startMinutes };
        if (day !== task.dateKey) {
            change.dateKey = day;
            task.dateKey = day;
        }
        if (minutes != null) {
            change.minutes = minutes;
            task.minutes = minutes;
        }
        if (quiet) change.quiet = true;
        task.startMinutes = startMinutes;
        // What the host gives next is compared with the tasks as they are now.
        calendarTasksKey = tasksKey(calendarTasks);
        writeTaskTime(task.id, change);
    }

    // Old hours are sent for tasks due from this day on. Older ones stay as
    // they are, on this device: a long past is not worth a write each.
    const CARRY_TASK_TIMES_DAYS = 30;

    // What the host says of the tasks' times, taken in.
    //
    // A task with hours kept here and a time from the host: the host's is
    // the one from now on (`moved`). Not while a write for it is on its way:
    // then the time is this script's guess, and a store that cannot keep a
    // time would lose the hours with it.
    //
    // A task with hours kept here and no time from the host: the hours are
    // sent to the host, once since the page opened, one task after another.
    // A block the reader sized by hand gives a task with no Duration that
    // length as its Duration, so the block stays as long as it was.
    function settleTaskTimes() {
        if (!changeTaskTime) return;
        let moved = false;
        const cutoff = new Date();
        cutoff.setDate(cutoff.getDate() - CARRY_TASK_TIMES_DAYS);
        const cutoffKey = formatDateKey(cutoff);
        calendarTasks.forEach((task) => {
            const old = oldTaskTimeOf(task.id);
            if (!old || old.moved || taskTimeWrites.has(task.id)) return;
            if (task.startMinutes != null) {
                old.moved = true;
                moved = true;
                return;
            }
            if (carriedTaskTimes.has(task.id) || task.dateKey < cutoffKey) return;
            carriedTaskTimes.add(task.id);
            const length = old.endMinutes - old.startMinutes;
            const change = { startMinutes: old.startMinutes, quiet: true };
            if (!task.minutes && length >= WEEK_BLOCK_SHORTEST_MINUTES && length !== WEEK_TASK_DEFAULT_MINUTES) {
                change.minutes = length;
            }
            // Counted as on its way from now, not from its turn in the line.
            taskTimeWrites.set(task.id, (taskTimeWrites.get(task.id) || 0) + 1);
            carryTaskTimesChain = carryTaskTimesChain.then(() => {
                const left = (taskTimeWrites.get(task.id) || 1) - 1;
                if (left > 0) taskTimeWrites.set(task.id, left);
                else taskTimeWrites.delete(task.id);
                return writeTaskTime(task.id, change);
            });
        });
        if (moved) saveTaskTimes();
    }

    // The shapes an icon can have. The host gives an icon as shape data, and
    // only these tags are made from it.
    const TASK_ICON_TAGS = ['path', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'rect'];

    function setTasks(tasks) {
        lastTasksGiven = tasks;
        const given = (Array.isArray(tasks) ? tasks : [])
            .filter((t) => t && t.id && t.name && /^\d{4}-\d{2}-\d{2}$/.test(String(t.dateKey)))
            .map((t) => ({
                id: String(t.id),
                dateKey: String(t.dateKey),
                name: String(t.name),
                minutes: Number.isFinite(Number(t.minutes)) && Number(t.minutes) > 0 ? Number(t.minutes) : null,
                // The task's own time, in minutes from midnight; null for a
                // task with a day and no time, which is most of them.
                startMinutes: t.startMinutes != null && Number.isFinite(Number(t.startMinutes))
                    && Number(t.startMinutes) >= 0 && Number(t.startMinutes) < 24 * 60
                    ? Math.round(Number(t.startMinutes))
                    : null,
                // A host that does not say gives only the tasks it wants shown.
                shown: t.shown !== false,
                assigneeIds: Array.isArray(t.assigneeIds) ? t.assigneeIds.map(String) : [],
                // Nobody is on it and the reader made it (taskIsFor).
                mine: t.mine === true,
                // Ticked: the week strikes it through, the months leave it out.
                completed: t.completed === true,
                listId: t.listId ? String(t.listId) : '',
                listName: t.listName ? String(t.listName) : '',
                initials: t.initials ? String(t.initials).slice(0, 2) : '',
                picture: typeof t.picture === 'string' && /^data:image\//.test(t.picture) ? t.picture : '',
                icon: Array.isArray(t.icon)
                    ? t.icon.filter((shape) => Array.isArray(shape) && TASK_ICON_TAGS.includes(shape[0]))
                    : [],
            }));
        const next = withHeldDayOrders(given);
        const key = tasksKey(next);
        if (key === calendarTasksKey && isInitialized) {
            // The same tasks as were guessed here, now from the store.
            settleTaskTimes();
            return;
        }
        calendarTasksKey = key;
        holdJustDone(next);
        calendarTasks = next;
        calendarTasksById = new Map(next.map((t) => [t.id, t]));
        settleTaskTimes();
        if (!container || !isInitialized) return;
        rerenderWeek();
        if (tasksToPutFirst.size) putWaitingTasksFirst();
    }

    /** Tasks that were open and are now done: held among the open ones a moment. */
    function holdJustDone(next) {
        if (!isInitialized) return;
        const ticked = next.filter((t) => {
            const before = calendarTasksById.get(t.id);
            return t.completed && before && !before.completed;
        });
        for (const t of next) if (!t.completed) justDoneTasks.delete(t.id);
        if (!ticked.length) return;
        ticked.forEach((t) => justDoneTasks.add(t.id));
        setTimeout(() => {
            ticked.forEach((t) => justDoneTasks.delete(t.id));
            // Not in the middle of a drag: the next drawing folds them.
            if (container && isInitialized && !isDragInProgress && !isWeekGoalDragInProgress) rerenderWeek();
        }, JUST_DONE_MS);
    }

    function weekDoneOpen() {
        try {
            return localStorage.getItem(WEEK_DONE_OPEN_KEY) === '1';
        } catch {
            return false;
        }
    }

    /**
     * A day's done tasks, folded into one line under its open ones: "2 done".
     * A press shows them on every day of the week, and "Hide done" folds them
     * again. One setting for the week, kept on this device.
     */
    function createWeekDoneToggle(count) {
        const da = currentLanguage === 'da';
        const open = weekDoneOpen();
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'plan-week-hidden-tasks plan-week-done-toggle';
        toggle.setAttribute('aria-expanded', String(open));
        toggle.textContent = open
            ? (da ? 'Skjul færdige' : 'Hide done')
            : (da ? `✓ ${count} færdig${count === 1 ? '' : 'e'}` : `✓ ${count} done`);
        toggle.title = open
            ? (da ? 'Fold de færdige opgaver væk i hele ugen.' : 'Fold the done tasks away on every day of the week.')
            : (da ? 'Vis de færdige opgaver i hele ugen.' : 'Show the done tasks on every day of the week.');
        ['pointerdown', 'mousedown', 'dblclick'].forEach(type =>
            toggle.addEventListener(type, e => e.stopPropagation()));
        toggle.addEventListener('click', e => {
            e.stopPropagation();
            try {
                localStorage.setItem(WEEK_DONE_OPEN_KEY, open ? '0' : '1');
            } catch { /* kept for this view only */ }
            rerenderWeek();
        });
        return toggle;
    }

    // The mark of the task's list, as the board shows that list: its icon, or
    // its two letters when it has no icon. A task on no list gets a small
    // open circle, so it reads as a task and not as a note: open, as the box
    // of a task not yet done, not ticked.
    function createTaskIcon(task) {
        const SVG = 'http://www.w3.org/2000/svg';
        // A tool's logo (calendar-tasks.ts gives it as an image address).
        if (task.picture && /^data:image\//.test(task.picture)) {
            const img = document.createElement('img');
            img.className = 'calendar-task-icon calendar-task-picture';
            img.src = task.picture;
            img.alt = '';
            img.width = 12;
            img.height = 12;
            return img;
        }
        if (!task.icon.length && task.initials) {
            const letters = document.createElement('span');
            letters.className = 'calendar-task-initials';
            letters.textContent = task.initials;
            return letters;
        }
        const svg = document.createElementNS(SVG, 'svg');
        svg.setAttribute('class', 'calendar-task-icon');
        svg.setAttribute('width', '12');
        svg.setAttribute('height', '12');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', task.icon.length ? '2.2' : '2.4');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        const shapes = task.icon.length
            ? task.icon
            : [['circle', { cx: '12', cy: '12', r: '9' }]];
        shapes.forEach(([tag, attrs]) => {
            const shape = document.createElementNS(SVG, tag);
            Object.entries(attrs || {}).forEach(([name, value]) => {
                // "key" is the icon library's own label, not an SVG attribute.
                if (name !== 'key' && /^[a-z][a-z0-9-]*$/i.test(name) && !/^on/i.test(name)) {
                    shape.setAttribute(name, String(value));
                }
            });
            svg.appendChild(shape);
        });
        return svg;
    }

    /**
     * In the week: the mark of the task's list, with the first letter of the
     * person it is for in a small circle on its corner. Everyone it is for is
     * in the circle's tooltip.
     */
    function createWeekTaskMark(task) {
        const mark = document.createElement('span');
        mark.className = 'calendar-task-mark';
        mark.appendChild(createTaskIcon(task));
        const people = task.assigneeIds
            .map((id) => goalPeople.find((person) => person.id === id))
            .filter(Boolean);
        const badge = taskPeopleBadge(people);
        if (badge) {
            badge.classList.add('calendar-task-person');
            mark.appendChild(badge);
        }
        return mark;
    }

    /*
     * The tasks of a day, in a list that shows when the pointer rests on one
     * of them in the week. Each has its whole name, its list and who it is
     * for, and a box at the left to tick it done. A click on a task opens it.
     * The list stays while the pointer is on the task or on the list.
     */
    const DAY_LIST_OPEN_MS = 350;
    const DAY_LIST_CLOSE_MS = 220;
    let dayListEl = null;
    let dayListHosted = false;  // the host shows it (openDayTasks)
    let dayListFor = null;      // the date key it shows
    let dayListOpenTimer = null;
    let dayListCloseTimer = null;
    let dayListHeld = false;    // the pointer is on the host's list

    function closeWeekDayList() {
        clearTimeout(dayListOpenTimer);
        clearTimeout(dayListCloseTimer);
        dayListEl?.remove();
        dayListEl = null;
        dayListHeld = false;
        if (dayListHosted) {
            dayListHosted = false;
            closeDayTasks?.();
        }
        dayListFor = null;
        document.removeEventListener('keydown', onDayListKey, true);
        calendarContainer?.removeEventListener('scroll', closeWeekDayList);
        calendarContainer?.removeEventListener('scroll', onHostedDayListScroll);
    }

    /**
     * The week scrolled under the host's list. With the pointer on the list,
     * the reader did not scroll it: a task ticked in the list makes the Due
     * row shorter, and the week, drawn again, moves its hours. The list
     * stays, for the next tick.
     */
    function onHostedDayListScroll() {
        if (!dayListHeld) closeWeekDayList();
    }

    function onDayListKey(event) {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        closeWeekDayList();
    }

    function setupWeekDayListHover(el, dateKey) {
        el.addEventListener('pointerenter', (event) => {
            if (event.pointerType === 'touch') return;
            clearTimeout(dayListCloseTimer);
            if (dayListFor === dateKey && (dayListEl || dayListHosted)) return;
            clearTimeout(dayListOpenTimer);
            dayListOpenTimer = setTimeout(() => {
                // Not while something is dragged, or another card is open.
                if (isWeekGoalDragInProgress || isDragInProgress || roadmapCardEl || !el.isConnected) return;
                // Nor on the row's lower edge, which sets its height.
                if (calendarContainer?.matches('.plan-week-due-edge-hover, .plan-week-due-edge-dragging')) return;
                openWeekDayList(dateKey, el);
            }, DAY_LIST_OPEN_MS);
        });
        el.addEventListener('pointerleave', () => {
            clearTimeout(dayListOpenTimer);
            if (dayListHeld) return;
            if (dayListEl || dayListHosted) dayListCloseTimer = setTimeout(closeWeekDayList, DAY_LIST_CLOSE_MS);
        });
        // A press starts a drag or opens the task: the list goes.
        el.addEventListener('pointerdown', closeWeekDayList);
    }

    function openWeekDayList(dateKey, anchorEl) {
        closeWeekDayList();
        const tasks = calendarTasks.filter((task) => task.dateKey === dateKey && taskShown(task));
        if (!tasks.length) return;
        const da = currentLanguage === 'da';
        const date = parseDateKey(dateKey);
        const weekday = (da ? WEEKDAYS_FULL_DA : WEEKDAYS_FULL_EN)[(date.getDay() + 6) % 7];
        const title = da
            ? `Frist ${weekday.toLowerCase()} ${date.getDate()}`
            : `Due ${weekday} ${date.getDate()}`;

        if (openDayTasks) {
            // The host's own task cards, the same as a click on a task opens.
            closeRoadmapCard();
            closeDeadlineCard();
            dayListHosted = true;
            dayListFor = dateKey;
            openDayTasks({ dateKey, title, taskIds: tasks.map((task) => task.id), anchor: taskAnchorOf(anchorEl) });
            calendarContainer?.addEventListener('scroll', onHostedDayListScroll);
            return;
        }

        const list = document.createElement('div');
        list.className = 'plan-day-list';
        list.setAttribute('role', 'dialog');
        const head = document.createElement('div');
        head.className = 'plan-day-list-head';
        head.textContent = title;
        list.setAttribute('aria-label', head.textContent);
        list.appendChild(head);
        tasks.forEach((task) => list.appendChild(weekDayListRow(task, da)));
        if (createTask) {
            const add = document.createElement('button');
            add.type = 'button';
            add.className = 'plan-day-list-add';
            add.textContent = da ? '+ Tilføj en opgave' : '+ Add a task';
            add.addEventListener('click', () => {
                const at = rectOf(add);
                closeWeekDayList();
                createTask({
                    dateKey,
                    startMinutes: null,
                    anchor: { left: toScreen(at.left), right: toScreen(at.right), top: toScreen(at.top), bottom: toScreen(at.bottom) },
                });
            });
            list.appendChild(add);
        }
        list.addEventListener('pointerenter', () => clearTimeout(dayListCloseTimer));
        list.addEventListener('pointerleave', () => {
            dayListCloseTimer = setTimeout(closeWeekDayList, DAY_LIST_CLOSE_MS);
        });
        // The calendar's own handlers must not take a press in the list.
        ['pointerdown', 'mousedown', 'click', 'dblclick'].forEach((type) =>
            list.addEventListener(type, (event) => event.stopPropagation()));
        container.appendChild(list);
        dayListEl = list;
        dayListFor = dateKey;

        // Under the task, at the left of its day; inside the window.
        placeCard(list, anchorEl, 6, anchorEl.getBoundingClientRect().left - 8 * zoomInfo().zoom);
        document.addEventListener('keydown', onDayListKey, true);
        // Scrolled, it would stand away from its day.
        calendarContainer.addEventListener('scroll', closeWeekDayList);
    }

    /**
     * Who a task is for, in one small circle: the first person's picture, or
     * their letters on their colour, as on a goal; everyone in its tooltip.
     * No one: nothing, so the task shows its list's mark alone.
     */
    function taskPeopleBadge(people) {
        if (!people.length) return null;
        const dot = goalPersonDot(people[0]);
        dot.title = people.map((person) => person.name).join(', ');
        return dot;
    }

    /** A task's chip in the week's rows, if it has one there. */
    function weekTaskChipOf(taskId) {
        return Array.from(container.querySelectorAll('.plan-week-allday-item.calendar-task'))
            .find((chip) => chip.dataset.taskId === taskId) || null;
    }

    function weekDayListRow(task, da) {
        const row = document.createElement('div');
        row.className = 'plan-day-list-row';

        const tick = document.createElement('button');
        tick.type = 'button';
        tick.className = 'plan-day-list-tick';
        tick.setAttribute('role', 'checkbox');
        tick.setAttribute('aria-checked', 'false');
        tick.setAttribute('aria-label', da ? `Marker "${task.name}" som færdig` : `Mark "${task.name}" as done`);
        let done = false;
        const show = () => {
            row.classList.toggle('is-done', done);
            tick.setAttribute('aria-checked', String(done));
        };
        tick.addEventListener('click', (event) => {
            event.stopPropagation();
            if (!completeTask) return;
            done = !done;
            show();
            Promise.resolve()
                .then(() => completeTask(task.id, done))
                .catch((err) => {
                    console.warn('[Plan] Could not tick the task:', err);
                    done = !done;
                    show();
                });
        });
        if (!completeTask) tick.disabled = true;

        const words = document.createElement('button');
        words.type = 'button';
        words.className = 'plan-day-list-words';
        const name = document.createElement('span');
        name.className = 'plan-day-list-name';
        name.textContent = task.name;
        const detail = document.createElement('span');
        detail.className = 'plan-day-list-detail';
        if (task.listName) {
            detail.appendChild(createTaskIcon(task));
            detail.appendChild(document.createTextNode(task.listName));
        }
        // Who it is for, as their pictures (or letters); no one, as an
        // empty dashed circle. The names are in the tooltips.
        const people = task.assigneeIds
            .map((id) => goalPeople.find((person) => person.id === id))
            .filter(Boolean);
        if (people.length) {
            detail.appendChild(goalPersonDots(people));
        } else {
            const nobody = taskPeopleBadge(people);
            if (nobody) detail.appendChild(nobody);
        }
        words.append(name, detail);
        words.addEventListener('click', () => {
            const anchor = taskAnchorOf(row);
            closeWeekDayList();
            if (openTask) openTaskCard(task.id, anchor);
        });
        // Taken by its words, a task goes to another day, or to a time, as
        // its task in the week does. The list goes once it moves.
        if (changeTaskDue) {
            words.classList.add('is-draggable');
            setupWeekBlockDrag(words, { kind: 'task', id: task.id }, {
                liftFrom: () => weekTaskChipOf(task.id),
                onDragStart: closeWeekDayList,
            });
        }

        row.append(tick, words);
        return row;
    }

    // Where the task is on the screen, so the host can put its card beside it.
    function taskAnchorOf(el) {
        const r = rectOf(el);
        // The host counts in the pixels of the screen.
        return { left: toScreen(r.left), top: toScreen(r.top), right: toScreen(r.right), bottom: toScreen(r.bottom) };
    }

    // The host's card for a task. The calendar's own cards go first: one card at a time.
    function openTaskCard(taskId, anchor) {
        closeRoadmapCard();
        closeDeadlineCard();
        openTask(taskId, anchor);
    }

    // A click on a task opens it for editing, when the host can do that. In
    // the week view a task can also be dragged, and there the drag code says
    // when a press was a click (see setupWeekBlockDrag), so `byDrag` is set.
    function setupTaskOpen(el, task, byDrag) {
        if (!openTask) return;
        el.classList.add('calendar-task--opens');
        if (!byDrag) {
            el.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                openTaskCard(task.id, taskAnchorOf(el));
            });
        }
        // A press on a task must not start a note or a highlight under it.
        el.addEventListener('mousedown', (event) => event.stopPropagation());
    }

    function createTaskItemEl(task, className) {
        const el = document.createElement('span');
        el.className = (className || 'plan-note-text') + ' calendar-task' + (task.completed ? ' is-done' : '');
        const name = task.listName ? `${task.listName}: ${task.name}` : task.name;
        el.title = openTask ? `${name} — click to open` : name;
        el.appendChild(className ? createWeekTaskMark(task) : createTaskIcon(task));
        // In a span, so the week can cut a long name short with "…".
        const words = document.createElement('span');
        words.className = 'calendar-task-name';
        words.textContent = task.name;
        el.appendChild(words);
        // With a class name it is the week's all-day row, where it can be dragged too.
        setupTaskOpen(el, task, Boolean(className));
        if (!className && changeTaskDue) makeMonthTaskMovable(el, task);
        return el;
    }

    /*
     * A task in a month day can be dragged to another day, which gives it that
     * due date (the host writes it; see moveTaskToDay). A press that does not
     * move is still a click, and opens the task. A copy of the task follows
     * the pointer, on the body, and the day it would go to is marked.
     */
    const TASK_DRAG_THRESHOLD = 5;

    function makeMonthTaskMovable(el, task) {
        el.classList.add('calendar-task--moves');
        el.addEventListener('mousedown', (event) => event.stopPropagation());
        el.addEventListener('pointerdown', (event) => {
            if (event.button !== 0 || isDragInProgress) return;
            event.stopPropagation();
            const startX = event.clientX;
            const startY = event.clientY;
            let ghost = null;
            let overRow = null;

            const markRow = (row) => {
                if (row === overRow) return;
                if (overRow) overRow.classList.remove('is-task-drop-target');
                if (row) row.classList.add('is-task-drop-target');
                overRow = row;
            };
            const onMove = (ev) => {
                if (!ghost) {
                    if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < TASK_DRAG_THRESHOLD) return;
                    isDragInProgress = true;
                    ghost = taskDragGhost(el);
                    document.body.appendChild(ghost);
                    el.classList.add('is-being-moved');
                    if (container) container.classList.add('is-dragging-task');
                }
                ev.preventDefault();
                ghost.style.left = `${ev.clientX + 10}px`;
                ghost.style.top = `${ev.clientY - 12}px`;
                const key = roadmapDayAtPoint(ev.clientX, ev.clientY);
                markRow(key && container
                    ? container.querySelector(`.plan-day-row[data-date-key="${key}"]`)
                    : null);
            };
            const onUp = () => {
                document.removeEventListener('pointermove', onMove, true);
                document.removeEventListener('pointerup', onUp, true);
                document.removeEventListener('pointercancel', onUp, true);
                if (!ghost) return;
                ghost.remove();
                el.classList.remove('is-being-moved');
                if (container) container.classList.remove('is-dragging-task');
                const key = overRow ? overRow.dataset.dateKey : null;
                markRow(null);
                isDragInProgress = false;
                // The click that ends a drag is not a click to open the task.
                const swallow = (ce) => {
                    ce.preventDefault();
                    ce.stopPropagation();
                };
                el.addEventListener('click', swallow, { capture: true, once: true });
                setTimeout(() => el.removeEventListener('click', swallow, { capture: true }), 0);
                if (key && key !== task.dateKey) {
                    pushMoveHistory({ kind: 'task', id: task.id, dateKey: task.dateKey });
                    moveTaskToDay(task, key);
                    renderFreeformElements();
                }
            };
            document.addEventListener('pointermove', onMove, true);
            document.addEventListener('pointerup', onUp, true);
            document.addEventListener('pointercancel', onUp, true);
        });
    }

    /** The copy that follows the pointer. It lives on the body, outside the
     *  calendar's styles, so it carries its look with it. */
    function taskDragGhost(el) {
        const look = getComputedStyle(el);
        const ghost = el.cloneNode(true);
        ghost.className = 'plan-task-drag-ghost';
        Object.assign(ghost.style, {
            position: 'fixed',
            zIndex: '100000',
            pointerEvents: 'none',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            padding: '3px 8px',
            borderRadius: '6px',
            background: '#fff',
            boxShadow: '0 4px 14px rgba(30, 45, 62, 0.18)',
            color: look.color,
            font: look.font,
            whiteSpace: 'nowrap',
            maxWidth: '260px',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
        });
        return ghost;
    }

    // One application deadline, as one item of a month day (see renderMonthDays).
    function createDeadlineItemEl(deadline) {
        const el = document.createElement('span');
        el.className = 'plan-note-text application-deadline';
        el.appendChild(createDeadlineIcon());
        el.appendChild(document.createTextNode(deadline.name));
        setupDeadlineOpen(el, [deadline]);
        return el;
    }

    // ------------------------------------------------------------------
    // The card of an application deadline: a click on one opens it, with
    // what the host gave about it (window.PlanApplicationDeadlines: name,
    // dueOn, status, funder, amount, href). A press outside puts it away and
    // does nothing else, so it does not also start a note.
    // ------------------------------------------------------------------
    let deadlineCardEl = null;
    let deadlineCardFor = null;     // the item it opened from
    let deadlineCardClosed = null;  // { el, at }: put away by a press on its own item

    // The mousedown after a press that only put a card away goes nowhere:
    // a note or a line starts on mousedown. The click still comes.
    function swallowNextPress() {
        const swallow = (event) => {
            event.stopPropagation();
            event.preventDefault();
        };
        window.addEventListener('mousedown', swallow, { capture: true, once: true });
        // A touch can come with no mousedown; the trap must not wait for the next press.
        setTimeout(() => window.removeEventListener('mousedown', swallow, true), 150);
    }

    function closeDeadlineCard() {
        deadlineCardEl?.remove();
        deadlineCardEl = null;
        deadlineCardFor = null;
        document.removeEventListener('pointerdown', onDeadlineCardOutside, true);
        document.removeEventListener('keydown', onDeadlineCardKey, true);
        calendarContainer?.removeEventListener('scroll', closeDeadlineCard);
    }

    function onDeadlineCardOutside(event) {
        if (!deadlineCardEl || deadlineCardEl.contains(event.target)) return;
        const from = deadlineCardFor;
        closeDeadlineCard();
        // A press on the deadline it came from closes it; its click must not open it again.
        if (from && from.contains(event.target)) deadlineCardClosed = { el: from, at: Date.now() };
        swallowNextPress();
    }

    function onDeadlineCardKey(event) {
        if (event.key === 'Escape') {
            event.stopPropagation();
            closeDeadlineCard();
        }
    }

    function setupDeadlineOpen(el, deadlines) {
        setupInfoCardOpen(el, 'application-deadline--opens', () =>
            openDeadlineCard(deadlines.map(deadlineCardSection), el));
    }

    // A course opens its card as a deadline does: what the Facilitators tab
    // knows about it, and the way there.
    function setupCourseOpen(el, days) {
        setupInfoCardOpen(el, 'facilitator-course--opens', () =>
            openDeadlineCard(days.map(courseCardSection), el, 'plan-course-card'));
    }

    function setupInfoCardOpen(el, className, openCard) {
        el.classList.add(className);
        el.setAttribute('role', 'button');
        el.tabIndex = 0;
        // A press on a deadline must not start a note or a line under it.
        el.addEventListener('mousedown', (event) => event.stopPropagation());
        const open = (event) => {
            event.preventDefault();
            event.stopPropagation();
            const closed = deadlineCardClosed;
            if (closed && closed.el === el && Date.now() - closed.at < 500) return;
            openCard();
        };
        el.addEventListener('click', open);
        el.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') open(event);
        });
    }

    function formatDeadlineDay(dateKey) {
        const date = parseDateKey(dateKey);
        return date.toLocaleDateString(currentLanguage === 'da' ? 'da-DK' : 'en-GB', {
            weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
        });
    }

    function deadlineCardSection(deadline) {
        const da = currentLanguage === 'da';
        const section = document.createElement('div');
        section.className = 'plan-deadline-card-item';
        const title = document.createElement('div');
        title.className = 'plan-deadline-card-name';
        title.appendChild(createDeadlineIcon());
        title.appendChild(document.createTextNode(deadline.name));
        section.appendChild(title);
        if (deadline.funder) {
            const funder = document.createElement('div');
            funder.className = 'plan-deadline-card-funder';
            funder.textContent = deadline.funder;
            section.appendChild(funder);
        }
        const rows = [
            [da ? 'Frist' : 'Due', deadline.dueOn || formatDeadlineDay(deadline.dateKey)],
            [da ? 'Status' : 'Status', deadline.status],
            [da ? 'Beløb' : 'Amount', deadline.amount],
        ];
        const list = document.createElement('dl');
        list.className = 'plan-deadline-card-rows';
        rows.forEach(([label, value]) => {
            if (!value) return;
            const dt = document.createElement('dt');
            dt.textContent = label;
            const dd = document.createElement('dd');
            dd.textContent = value;
            list.append(dt, dd);
        });
        section.appendChild(list);
        if (deadline.href) {
            const link = document.createElement('a');
            link.className = 'plan-deadline-card-link';
            link.href = deadline.href;
            link.textContent = da ? 'Åbn i Ansøgninger' : 'Open in Applications';
            section.appendChild(link);
        }
        return section;
    }

    // A course's part of its card: the title, its days and hours, where, and
    // the places taken, with the way to the course in the Facilitators tab.
    function courseCardSection(day) {
        const da = currentLanguage === 'da';
        const section = document.createElement('div');
        section.className = 'plan-deadline-card-item';
        const title = document.createElement('div');
        title.className = 'plan-deadline-card-name';
        title.appendChild(createCourseIcon());
        title.appendChild(document.createTextNode(day.title || day.name));
        section.appendChild(title);
        const tbc = da ? ' (kan flytte sig)' : ' (TBC)';
        const rows = [
            [da ? 'Datoer' : 'Dates', (day.dates || formatDeadlineDay(day.dateKey)) + (day.datesTbc ? tbc : '')],
            [da ? 'Tid' : 'Time', day.time],
            [da ? 'Form' : 'Format', day.format],
            [da ? 'Sted' : 'Where', day.where],
            [da ? 'Pladser' : 'Places', day.places],
        ];
        const list = document.createElement('dl');
        list.className = 'plan-deadline-card-rows';
        rows.forEach(([label, value]) => {
            if (!value) return;
            const dt = document.createElement('dt');
            dt.textContent = label;
            const dd = document.createElement('dd');
            dd.textContent = value;
            list.append(dt, dd);
        });
        section.appendChild(list);
        if (day.href) {
            const link = document.createElement('a');
            link.className = 'plan-deadline-card-link';
            link.href = day.href;
            link.textContent = da ? 'Åbn i Facilitatorer' : 'Open in Facilitators';
            section.appendChild(link);
        }
        return section;
    }

    // The card of a deadline or a course: the sections given, under the item.
    function openDeadlineCard(sections, anchorEl, extraClass) {
        closeDeadlineCard();
        closeDayMenu();
        const card = document.createElement('div');
        card.className = extraClass ? `plan-deadline-card ${extraClass}` : 'plan-deadline-card';
        card.setAttribute('role', 'dialog');
        // Built as elements, not as text: the words come from the records.
        sections.forEach(section => card.appendChild(section));
        ['mousedown', 'dblclick', 'click'].forEach((type) => {
            card.addEventListener(type, (event) => {
                if (type !== 'click' || !event.target.closest('a')) event.stopPropagation();
            });
        });
        container.appendChild(card);
        deadlineCardEl = card;
        deadlineCardFor = anchorEl;
        // Under the deadline, or over it near the bottom; inside the window.
        placeCard(card, anchorEl, 8);
        document.addEventListener('pointerdown', onDeadlineCardOutside, true);
        document.addEventListener('keydown', onDeadlineCardKey, true);
        calendarContainer.addEventListener('scroll', closeDeadlineCard);
    }

    const UI_TEXT = {
        da: {
            settings: 'Indstillinger', theme: 'Tema', language: 'Sprog',
            newItems: 'Nye elementer:', addGroup: 'Tilføj gruppe', personal: 'Personligt',
            work: 'Arbejde', data: 'Data', exportData: 'Eksporter', importData: 'Importer'
        },
        en: {
            settings: 'Settings', theme: 'Theme', language: 'Language',
            newItems: 'New items:', addGroup: 'Add Group', personal: 'Personal',
            work: 'Work', data: 'Data', exportData: 'Export', importData: 'Import'
        }
    };

    const DEFAULT_GROUPS = [
        { id: 'personal', translationKey: 'personal', color: '#2a9d8f', visible: true },
        { id: 'work', translationKey: 'work', color: '#d4605a', visible: true }
    ];

    // Storage keys — derived from the prefix, so a host-supplied prefix
    // renames all of them together. Set below and again in init().
    let NOTES_KEY;
    let LINES_KEY;
    let GROUPS_KEY;
    let ACTIVE_GROUP_KEY;
    let CALENDARS_KEY; // Array of {id, name, url, fontFamily, fontColor, lineColor}
    let CALENDAR_LAST_SYNC_KEY;
    let CALENDAR_CUSTOM_KEY; // Shared: where the reader moved or relabelled calendar events
    let CALENDAR_EVENTS_KEY; // This device only: the events as last fetched, for the first paint (IndexedDB)

    function applyStoragePrefix(prefix) {
        STORAGE_PREFIX = prefix;
        VIEW_MODE_KEY = STORAGE_PREFIX + 'calendar-view-mode';
        WEEK_FOLDED_KEY = STORAGE_PREFIX + 'week-folded-rows';
        WEEK_DONE_OPEN_KEY = STORAGE_PREFIX + 'week-done-open';
        WEEK_DUE_HEIGHT_KEY = STORAGE_PREFIX + 'week-due-height';
        WEEK_ALLDAY_ORDER_KEY = STORAGE_PREFIX + 'week-allday-order';
        WEEK_GOALS_KEY = STORAGE_PREFIX + 'week-goals';
        TASK_TIMES_KEY = STORAGE_PREFIX + 'task-times';
        NOTES_KEY = STORAGE_PREFIX + 'freeform-notes';
        LINES_KEY = STORAGE_PREFIX + 'freeform-lines';
        GROUPS_KEY = STORAGE_PREFIX + 'groups';
        ACTIVE_GROUP_KEY = STORAGE_PREFIX + 'active-group';
        CALENDARS_KEY = STORAGE_PREFIX + 'calendars';
        CALENDAR_LAST_SYNC_KEY = STORAGE_PREFIX + 'calendar-last-sync';
        CALENDAR_CUSTOM_KEY = STORAGE_PREFIX + 'calendar-customisations';
        CALENDAR_EVENTS_KEY = STORAGE_PREFIX + 'calendar-events';
    }
    applyStoragePrefix(DEFAULT_STORAGE_PREFIX);
    // Use shared keys for theme and language (no prefix) so they sync with main app
    const SHARED_LANGUAGE_KEY = 'language';

    // Calendar sync state - supports multiple calendars with per-calendar styling
    let calendars = []; // [{id, name, url, fontFamily, fontColor, lineColor}, ...]
    let calendarLastSync = null;
    // The events as fetched, and what the reader changed on them: see loadCalendarItems.
    let calendarEventsCache = { notes: [], lines: [] };
    // Set when a sync has put fresh events on screen, so the copy read
    // from IndexedDB, which can answer after it, does not go over them.
    let calendarEventsFresh = false;
    // Counts the inits, so an answer for a calendar since closed is dropped.
    let calendarEventsGeneration = 0;
    // The read of the kept copy, while it is under way. A sync waits for it:
    // a calendar the sync cannot read keeps what is on screen, and before
    // the copy is in, that is nothing, which the sync would then keep.
    let calendarEventsLoading = Promise.resolve();
    let calendarCustomisations = { notes: {}, lines: {} };
    // Syncing on its own: see startCalendarAutoSync.
    let syncCalendarsNow = null;
    // Adds a calendar from its address (addCalendarFeed); set in init.
    let addCalendarFeedNow = null;
    let calendarSyncInFlight = null;
    let lastCalendarSyncStartedAt = 0;
    let calendarAutoSyncTimer = null;
    let onCalendarReturn = null;
    // The month day opened in place to show all its items: see renderMonthDays.
    let expandedDateKey = null;

    // Fresh in-memory state for init. Without this a destroy/init cycle
    // under a different storage prefix would keep the previous surface's
    // notes and calendars in memory (loadData only overwrites keys that
    // exist in storage).
    function resetState() {
        // A calendar that starts again takes the host's tasks as new.
        linkableTasksKey = '';
        calendarTasksKey = '';
        goalPeopleKey = '';
        currentYear = new Date().getFullYear();
        resetMonthsRangeToToday();
        lastMonthScrollLeft = 0;
        calendarViewMode = 'months';
        weekStartDate = weekStartOf(new Date());
        weekGoalsByWeek = {};
        editingGoalId = null;
        freeformNotes = [];
        freeformLines = [];
        groups = JSON.parse(JSON.stringify(DEFAULT_GROUPS));
        activeGroup = 'personal';
        selectedElements = [];
        lastDeletedItem = null;
        undoStack = [];
        redoStack = [];
        hostUndoAt = 0;
        calendars = [];
        calendarLastSync = null;
        calendarEventsCache = { notes: [], lines: [] };
        calendarEventsFresh = false;
        calendarEventsGeneration += 1;
        calendarEventsLoading = Promise.resolve();
        calendarCustomisations = { notes: {}, lines: {} };
        calendarErrors = {};
        lastCalendarFeeds = {};
        lastCalendarFeedsAt = 0;
        expandedDateKey = null;
    }

    // options (all optional):
    //   storagePrefix — localStorage namespace; default 'redd-do-plan-'
    //   language     — 'en' | 'da'; default reads the shared 'language' key
    //   people       — [{ id, name, colour }], who a week goal can be for
    //   onAddPerson  — (name) => Promise<person>; adds to the host's people list
    //   onPickGoalPerson — the host's menu for who a goal is for; see pickGoalPerson
    //   tasks        — [{ id, dateKey, name }], tasks to show on their due day
    //   onListCalendarChoices — the accounts and calendars the picker offers;
    //                  left out, the reader pastes a calendar address instead
    //   onReadCalendarEvents — the events of the picked calendars; needed by
    //                  a host that offers the picker
    //   boardSources — what the board draws besides calendars, each with a
    //                  name and whether it is on; see boardSources above
    //   onBoardSourceToggle — the reader turned one of those on or off
    /*
     * Light or dark, from the nearest theme around the calendar: the
     * To-Do's own setting when it is in the To-Do, the planner's on its
     * Calendar tab. plan.css paints dark on `#plan-mode.plan-theme-dark`.
     * It read any dark ancestor before, so in the planner the page's dark
     * won over a To-Do set to light, and the calendar was half of each.
     */
    let planThemeObserver = null;
    function applyPlanTheme() {
        if (!container) return;
        const host = container.parentElement && container.parentElement.closest('[data-theme]');
        container.classList.toggle('plan-theme-dark', Boolean(host) && host.getAttribute('data-theme') === 'dark');
    }

    function watchPlanTheme() {
        planThemeObserver?.disconnect();
        applyPlanTheme();
        if (typeof MutationObserver === 'undefined') return;
        planThemeObserver = new MutationObserver(applyPlanTheme);
        planThemeObserver.observe(document.documentElement, {
            attributes: true,
            subtree: true,
            attributeFilter: ['data-theme'],
        });
    }

    function init(containerElement, options) {
        if (isInitialized) return;
        container = containerElement;
        watchPlanTheme();
        const opts = options || {};
        applyStoragePrefix(opts.storagePrefix || DEFAULT_STORAGE_PREFIX);
        resetState();

        addGoalPerson = typeof opts.onAddPerson === 'function' ? opts.onAddPerson : null;
        pickGoalPerson = typeof opts.onPickGoalPerson === 'function' ? opts.onPickGoalPerson : null;
        changeTaskDue = typeof opts.onTaskDueChange === 'function' ? opts.onTaskDueChange : null;
        changeTaskTime = typeof opts.onTaskTimeChange === 'function' ? opts.onTaskTimeChange : null;
        reorderDayTasks = typeof opts.onTaskReorder === 'function' ? opts.onTaskReorder : null;
        changeRoadmapItem = typeof opts.onRoadmapItemChange === 'function' ? opts.onRoadmapItemChange : null;
        editRoadmapItem = typeof opts.onRoadmapItemEdit === 'function' ? opts.onRoadmapItemEdit : null;
        deleteRoadmapItem = typeof opts.onRoadmapItemDelete === 'function' ? opts.onRoadmapItemDelete : null;
        openTask = typeof opts.onTaskOpen === 'function' ? opts.onTaskOpen : null;
        completeTask = typeof opts.onTaskComplete === 'function' ? opts.onTaskComplete : null;
        createTask = typeof opts.onTaskCreate === 'function' ? opts.onTaskCreate : null;
        openDayTasks = typeof opts.onDayTasksOpen === 'function' ? opts.onDayTasksOpen : null;
        closeDayTasks = typeof opts.onDayTasksClose === 'function' ? opts.onDayTasksClose : null;
        listCalendarChoices =
            typeof opts.onListCalendarChoices === 'function' ? opts.onListCalendarChoices : null;
        searchCalendarEvents =
            typeof opts.onSearchCalendarEvents === 'function' ? opts.onSearchCalendarEvents : null;
        readCalendarEvents =
            typeof opts.onReadCalendarEvents === 'function' ? opts.onReadCalendarEvents : null;
        openEvent = typeof opts.onEventOpen === 'function' ? opts.onEventOpen : null;
        // An event made in Months gets the board's mark, so Months, which
        // shows marked events only, shows it.
        // An event made in Months is for the whole day unless it says
        // otherwise: Months has no hours to give it, and a time of 09:00
        // chosen for the reader showed as "09" on the day.
        createEvent = typeof opts.onEventCreate === 'function'
            ? (request) => opts.onEventCreate({
                ...request,
                isAllDay: request.isAllDay ?? (calendarViewMode !== 'week' && request.startMinutes == null),
                marked: calendarViewMode !== 'week',
            })
            : null;
        peopleInListsMenu = opts.peopleInListsMenu === true;
        deleteEvent = typeof opts.onEventDelete === 'function' ? opts.onEventDelete : null;
        markEvent = typeof opts.onEventMark === 'function' ? opts.onEventMark : null;
        moveEvent = typeof opts.onEventMove === 'function' ? opts.onEventMove : null;
        copyEvent = typeof opts.onEventCopy === 'function' ? opts.onEventCopy : null;
        eventToTask = typeof opts.onEventToTask === 'function' ? opts.onEventToTask : null;
        taskToEvent = typeof opts.onTaskToEvent === 'function' ? opts.onTaskToEvent : null;
        canTaskBeEvent = typeof opts.canTaskBeEvent === 'function' ? opts.canTaskBeEvent : null;
        connectGoogleCalendar =
            typeof opts.onConnectGoogleCalendar === 'function' ? opts.onConnectGoogleCalendar : null;
        // A string, or { en, da } when the host has words of its own.
        connectGoogleCalendarLabel = opts.connectGoogleCalendarLabel || null;
        reconnectGoogleAccount =
            typeof opts.onReconnectGoogleAccount === 'function' ? opts.onReconnectGoogleAccount : null;
        openSettings = typeof opts.onOpenSettings === 'function' ? opts.onOpenSettings : null;
        boardSources = Array.isArray(opts.boardSources) ? opts.boardSources : [];
        toggleBoardSource =
            typeof opts.onBoardSourceToggle === 'function' ? opts.onBoardSourceToggle : null;
        setLinkableTasks(opts.linkableTasks);
        mePersonId = opts.mePersonId ? String(opts.mePersonId) : null;
        loadTaskTimes();
        setTasks(opts.tasks);
        setTaskLists(opts.taskLists);

        // Create DOM structure
        container.innerHTML = getPlanHTML();
        setPeople(opts.people);

        // Get DOM references
        calendarContainer = container.querySelector('.plan-calendar-container');
        canvasLayer = container.querySelector('.plan-canvas-layer');

        // Initialize
        loadData();
        if (opts.language === 'en' || opts.language === 'da') {
            currentLanguage = opts.language;
        } else {
            loadLanguage();
        }
        translateStaticText();
        setupEventListeners();
        setupCanvasInteraction();
        setupWeekDueResize();
        renderCalendar();
        if (calendarViewMode === 'months') {
            const now = new Date();
            scrollMonthsTo(now.getMonth(), now.getFullYear(), 'auto', true);
        }
        updatePeriodDisplay();
        updateViewModeButtons();

        // Delay initial render of freeform elements to ensure DOM is fully laid out
        setTimeout(() => {
            if (calendarViewMode === 'months') {
                const now = new Date();
                scrollMonthsTo(now.getMonth(), now.getFullYear(), 'auto', true);
            }
            renderFreeformElements();
            if (calendarViewMode === 'week') scrollWeekViewToTop();
        }, 100);
        setupToolbarListeners();
        setupResizeObserver();
        startCalendarAutoSync();
        onWindowResize = () => scheduleLayoutRefresh();
        window.addEventListener('resize', onWindowResize);

        isInitialized = true;
    }

    function setupResizeObserver() {
        const observeTarget = calendarContainer || container;
        if (!observeTarget || typeof ResizeObserver === 'undefined') return;

        resizeObserver = new ResizeObserver((entries) => {
            const width = entries[0]?.contentRect.width ?? 0;
            if (width <= 0) return;

            // The Months view is not drawn again: it has MONTHS_TO_RENDER
            // months of a fixed width, whatever the width. A draw made the
            // whole page flash when a sidebar or Settings opened or closed.
            // The week's days are as wide as the calendar, in pixels: again
            // now, in the same frame. A panel beside the calendar (a task
            // opened) changes its width and not the window's, and the days
            // kept the old width: seven days filled half the width, or two
            // weeks showed when the panel closed.
            if (calendarViewMode === 'week' && container) {
                const grid = container.querySelector('.plan-calendar-grid.plan-week-grid--carousel');
                if (grid) {
                    setWeekDayStep(grid);
                    applyWeekShift();
                }
            }
            scheduleLayoutRefresh();
        });
        resizeObserver.observe(observeTarget);
    }

    function scheduleLayoutRefresh() {
        if (!isInitialized || isDragInProgress) return;
        // The window changed size, and a zoom is one of the reasons why.
        forgetZoom();
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            forgetZoom();
            renderFreeformElements();
        }, 50);
    }

    function destroy() {
        clearTimeout(weekNowTimer);
        if (!isInitialized) return;
        toggleCalendarSidebar = null;
        openNewItem = null;
        copyEvent = null;
        copiedEvent = null;
        foundEvent = null;
        document.removeEventListener('pointermove', noteLastPointer, true);
        lastPointer = null;
        if (titleAlignObserver) {
            titleAlignObserver.disconnect();
            titleAlignObserver = null;
        }
        cancelFreeformRender();
        if (onCalendarKeyDown) {
            document.removeEventListener('keydown', onCalendarKeyDown);
            onCalendarKeyDown = null;
        }
        if (onWeekStartChange) {
            window.removeEventListener(WEEK_START_EVENT, onWeekStartChange);
            onWeekStartChange = null;
        }
        if (onPrefsChange) {
            window.removeEventListener(PREFS_EVENT, onPrefsChange);
            onPrefsChange = null;
        }
        if (onHolidaysChange && window.PlanCalendarHolidays) {
            window.removeEventListener(window.PlanCalendarHolidays.HOLIDAYS_EVENT, onHolidaysChange);
        }
        onHolidaysChange = null;
        // Its listeners are on the document, which outlives the calendar.
        activeEventDraft = null;
        selectedCalendarEvent = null;
        closeRoadmapCard();
        closeEventCard();
        closeWeekDayList();
        clearTimeout(redrawAfterWritingTimer);
        clearTimeout(scrollTimeout);
        scrollTimeout = null;
        stopWeekScroll();
        planThemeObserver?.disconnect();
        planThemeObserver = null;
        container?.classList.remove('plan-theme-dark');
        resizeObserver?.disconnect();
        resizeObserver = null;
        if (onWindowResize) {
            window.removeEventListener('resize', onWindowResize);
            onWindowResize = null;
        }
        // Its Escape listener is on the document.
        closeCalendarDrawer();
        closeCalendarDrawer = () => {};
        weekHourGutterObserver?.disconnect();
        weekHourGutterObserver = null;
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = null;
        stopCalendarAutoSync();
        container.innerHTML = '';
        isInitialized = false;
    }

    function getPlanHTML() {
        return `
            <div class="plan-app-container">
                <div class="plan-title-bar" data-tauri-drag-region="deep">
                    <!-- The dates at the left; ‹ Today › in the middle, Week |
                         Months just left of it; the buttons at the right,
                         Settings first and + (a new event) last. -->
                    <div class="plan-bar-start">
                        <span class="plan-period-display">Jan – Jun 2026</span>
                        <div class="plan-view-switcher" role="group" aria-label="Calendar view">
                            <button type="button" class="plan-view-mode-btn" data-view="week">Week</button>
                            <button type="button" class="plan-view-mode-btn active" data-view="months">Months</button>
                        </div>
                    </div>

                    <div class="plan-period-nav">
                        <button class="plan-nav-btn plan-prev-period-btn" title="Previous Period">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"></polyline></svg>
                        </button>
                        <button type="button" class="plan-nav-btn plan-today-btn" title="Go to today">Today</button>
                        <button class="plan-nav-btn plan-next-period-btn" title="Next Period">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"></polyline></svg>
                        </button>
                    </div>

                    <div class="plan-calendar-sync-nav">
                        <button type="button" class="plan-nav-btn plan-settings-btn hidden" title="Settings" aria-label="Settings">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>
                        </button>
                        <div class="plan-bar-search">
                            <button type="button" class="plan-nav-btn plan-bar-search-btn" title="Search" aria-label="Search">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
                            </button>
                            <input type="text" class="plan-bar-search-input hidden" placeholder="Search..." aria-label="Search the calendar" autocomplete="off" spellcheck="false">
                        </div>
                        <button class="plan-nav-btn plan-calendar-add-btn" title="Add Calendar" aria-label="Add Calendar">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 19h6"/><path d="M16 2v4"/><path d="M19 16v6"/><path d="M21 12.598V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8.5"/><path d="M3 10h18"/><path d="M8 2v4"/></svg>
                        </button>
                        <div class="plan-calendar-toggles"></div>
                        <button type="button" class="plan-nav-btn plan-calendar-sync-btn hidden" aria-label="Sync now">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>
                        </button>
                        <button type="button" class="plan-nav-btn plan-event-add-btn hidden" title="New event" aria-label="New event">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg>
                            <span>Event</span>
                        </button>
                    </div>
                </div>
                <div class="plan-week-goals hidden">
                    <div class="plan-week-goals-row">
                        <span class="plan-week-goals-label">Goals:</span>
                        <button type="button" class="plan-week-goal-add-btn" title="Add goal" aria-label="Add goal">+</button>
                        <div class="plan-week-goals-list"></div>
                    </div>
                    <div class="plan-week-goal-form hidden">
                        <input type="text" class="plan-week-goal-text-input" placeholder="Goal..." maxlength="120">
                        <select class="plan-week-goal-assignee-select" aria-label="Assign to"></select>
                        <input type="text" class="plan-week-goal-person-input hidden" placeholder="Name of the person..." maxlength="200" aria-label="Name of the person">
                        <button type="button" class="plan-week-goal-save-btn">Add</button>
                        <button type="button" class="plan-week-goal-cancel-btn">Cancel</button>
                    </div>
                </div>
                <div class="plan-calendar-container">
                    <div class="plan-calendar-grid"></div>
                    <div class="plan-canvas-layer"></div>
                </div>
            </div>
            <!-- Note Toolbar -->
            <div class="plan-note-toolbar plan-inline-toolbar hidden">
                <button class="plan-toolbar-btn" data-command="bold" title="Bold">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M15.6 10.79c.97-.67 1.65-1.77 1.65-2.79 0-2.26-1.75-4-4-4H7v14h7.04c2.09 0 3.71-1.7 3.71-3.79 0-1.52-.86-2.82-2.15-3.42zM10 6.5h3c.83 0 1.5.67 1.5 1.5s-.67 1.5-1.5 1.5h-3v-3zm3.5 9H10v-3h3.5c.83 0 1.5.67 1.5 1.5s-.67 1.5-1.5 1.5z"/></svg>
                </button>
                <button class="plan-toolbar-btn" data-command="italic" title="Italic">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M10 4v3h2.21l-3.42 8H6v3h8v-3h-2.21l3.42-8H18V4z"/></svg>
                </button>
                <button class="plan-toolbar-btn" data-command="underline" title="Underline">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 17c3.31 0 6-2.69 6-6V3h-2.5v8c0 1.93-1.57 3.5-3.5 3.5S8.5 12.93 8.5 11V3H6v8c0 3.31 2.69 6 6 6zm-7 2v2h14v-2H5z"/></svg>
                </button>
                <div class="plan-toolbar-divider"></div>
                <label class="plan-toolbar-color" title="Font Color">
                    <span class="plan-font-color-indicator" style="background: #333;"></span>
                    <input type="color" class="plan-font-color-picker" value="#333333">
                </label>
                <div class="plan-toolbar-color-group" title="Background Color">
                    <label class="plan-toolbar-color">
                        <span class="plan-bg-color-indicator"></span>
                        <input type="color" class="plan-bg-color-picker" value="#ffff00">
                    </label>
                    <button class="plan-toolbar-btn small plan-clear-bg-btn" title="Clear Background">×</button>
                </div>
                <div class="plan-toolbar-divider"></div>
                <label class="plan-toolbar-snap" title="Snap to date row">
                    <input type="checkbox" class="plan-note-snap-toggle" checked>
                    <span>Snap</span>
                </label>
                <button class="plan-toolbar-btn plan-delete-btn plan-note-delete-btn" title="Delete note">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
                </button>
            </div>
            <!-- Line Toolbar -->
            <div class="plan-line-toolbar plan-inline-toolbar hidden">
                <input type="text" class="plan-line-label-field" placeholder="Label..." title="Line label">
                <div class="plan-toolbar-divider"></div>
                <select class="plan-line-width-select" title="Line Width">
                    <option value="4">Thin</option>
                    <option value="8" selected>Medium</option>
                    <option value="14">Thick</option>
                </select>
                <label class="plan-toolbar-color" title="Line Color">
                    <span class="plan-line-color-indicator" style="background: #333;"></span>
                    <input type="color" class="plan-line-color-picker" value="#333333">
                </label>
                <button class="plan-toolbar-btn plan-delete-btn plan-line-delete-btn" title="Delete line">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
                </button>
            </div>
            <!-- Calendars: a sidebar at the right, beside the calendar -->
            <div class="plan-calendar-scrim hidden"></div>
            <div class="plan-calendar-popover hidden" role="complementary" aria-label="Calendars">
                <div class="plan-calendar-popover-header">
                    <div class="plan-calendar-drawer-heading">
                        <span class="plan-calendar-popover-title">Calendars</span>
                        <span class="plan-calendar-status"></span>
                    </div>
                    <span class="plan-calendar-help-icon">?</span>
                </div>
                <div class="plan-calendar-help-content hidden">
                    <p>A calendar has a private address. Copy it from your calendar, and paste it below.</p>
                    <p><strong>Google Calendar</strong></p>
                    <ol>
                        <li>On calendar.google.com, point at the calendar in the list on the left, and click ⋮</li>
                        <li>Click "Settings and sharing"</li>
                        <li>Go down to "Integrate calendar"</li>
                        <li>Copy "Secret address in iCal format"</li>
                    </ol>
                    <p><strong>iCloud Calendar</strong></p>
                    <ol>
                        <li>In the Calendar app on a Mac, right-click the calendar, and click "Share Calendar…"</li>
                        <li>Tick "Public Calendar", and copy the link</li>
                    </ol>
                    <p><strong>Outlook</strong></p>
                    <ol>
                        <li>On outlook.com, open Settings, then Calendar, then "Shared calendars"</li>
                        <li>Under "Publish a calendar", choose the calendar, and click Publish</li>
                        <li>Copy the ICS link</li>
                    </ol>
                    <p>Keep the address to yourself. A person who has it can read the calendar.</p>
                </div>
                <div class="plan-calendar-popover-body">
                    <div class="plan-calendar-roadmap-section hidden"></div>
                    <div class="plan-calendar-section-head">
                        <span class="plan-calendar-added-title">Calendars</span>
                        <span class="plan-calendar-count"></span>
                    </div>
                    <div class="plan-calendar-list"></div>
                    <div class="plan-calendar-picker hidden">
                        <button type="button" class="plan-calendar-select">
                            <span class="plan-calendar-select-label">Add a calendar…</span>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/></svg>
                        </button>
                        <div class="plan-calendar-menu hidden">
                            <label class="plan-calendar-search-row">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
                                <input type="text" class="plan-calendar-search" placeholder="Search calendars...">
                            </label>
                            <div class="plan-calendar-menu-list"></div>
                        </div>
                    </div>
                    <div class="plan-calendar-add-form">
                        <input type="text" class="plan-calendar-name-input" placeholder="Calendar name">
                        <input type="text" class="plan-calendar-url-input" placeholder="Calendar address (https:// or webcal://)">
                        <button type="button" class="plan-calendar-help-link">Where do I find the address?</button>
                        <button class="plan-calendar-add-save-btn">Add Calendar</button>
                    </div>
                    <div class="plan-calendar-sources hidden">
                        <div class="plan-calendar-section-head">
                            <span class="plan-calendar-added-title">From the planner</span>
                        </div>
                        <div class="plan-calendar-source-list"></div>
                    </div>
                </div>
                <div class="plan-calendar-drawer-foot">
                    <button type="button" class="plan-calendar-drawer-done">Done</button>
                </div>
            </div>
        `;
    }

    function cleanupPhantomLines() {
        const before = freeformLines.length;
        freeformLines = freeformLines.filter((line) => {
            if (line.source === 'calendar') return true;
            if (line.label?.trim()) return true;
            // Unlabeled date-keyed lines were accidental canvas artifacts (e.g. goal drags).
            if (line.startDate && line.endDate) return false;
            return true;
        });
        if (freeformLines.length !== before) {
            saveData();
        }
    }

    // Data functions
    function loadData() {
        try {
            const storedNotes = localStorage.getItem(NOTES_KEY);
            if (storedNotes) freeformNotes = JSON.parse(storedNotes);
            const storedLines = localStorage.getItem(LINES_KEY);
            if (storedLines) freeformLines = JSON.parse(storedLines);
            loadCalendarItems();
            cleanupPhantomLines();
            const storedGroups = localStorage.getItem(GROUPS_KEY);
            if (storedGroups) groups = JSON.parse(storedGroups);
            else groups = JSON.parse(JSON.stringify(DEFAULT_GROUPS));
            const storedActiveGroup = localStorage.getItem(ACTIVE_GROUP_KEY);
            if (storedActiveGroup) activeGroup = storedActiveGroup;

            console.log('[Plan] Loaded data:', {
                notes: freeformNotes.length,
                lines: freeformLines.map(l => ({ id: l.id, x1: Math.round(l.x1), x2: Math.round(l.x2), label: l.label }))
            });

            // Load calendar metadata (multiple calendars with per-calendar styling)
            const storedCalendars = localStorage.getItem(CALENDARS_KEY);
            if (storedCalendars) calendars = JSON.parse(storedCalendars);
            const storedLastSync = localStorage.getItem(CALENDAR_LAST_SYNC_KEY);
            if (storedLastSync) calendarLastSync = storedLastSync;

            const storedViewMode = localStorage.getItem(VIEW_MODE_KEY);
            if (storedViewMode === 'week' || storedViewMode === 'months') {
                calendarViewMode = storedViewMode;
            }
            if (calendarViewMode === 'week') {
                weekStartDate = weekStartFor(new Date());
            }

            loadWeekGoals();
            loadWeekFolded();
            const calendarEventNotes = freeformNotes.filter(n => n.source === 'calendar').length;
            const calendarEventLines = freeformLines.filter(l => l.source === 'calendar').length;
            console.log('[Plan] Loaded data:', {
                calendars: calendars.length,
                totalNotes: freeformNotes.length,
                totalLines: freeformLines.length,
                calendarEventNotes,
                calendarEventLines
            });
        } catch (e) {
            console.error('Failed to load plan data:', e);
            freeformNotes = []; freeformLines = [];
            groups = JSON.parse(JSON.stringify(DEFAULT_GROUPS));
        }
    }

    function saveData() {
        try {
            const events = window.PlanCalendarEvents;
            rememberCalendarCustomisations();
            // The reader's own notes and lines only. Calendar events are
            // fetched, never saved into the shared notes: see loadCalendarItems.
            localStorage.setItem(NOTES_KEY, JSON.stringify(freeformNotes.filter(n => !events.isCalendarItem(n))));
            localStorage.setItem(LINES_KEY, JSON.stringify(freeformLines.filter(l => !events.isCalendarItem(l))));
            const customisations = JSON.stringify(calendarCustomisations);
            if (customisations !== localStorage.getItem(CALENDAR_CUSTOM_KEY)) {
                localStorage.setItem(CALENDAR_CUSTOM_KEY, customisations);
            }
            localStorage.setItem(GROUPS_KEY, JSON.stringify(groups));
            localStorage.setItem(ACTIVE_GROUP_KEY, activeGroup);

            console.log('[Plan] Saved data:', {
                notes: freeformNotes.length,
                lines: freeformLines.map(l => ({ id: l.id, x1: Math.round(l.x1), x2: Math.round(l.x2), label: l.label }))
            });
        } catch (e) { console.error('Failed to save plan data:', e); }
    }

    /*
     * Calendar events.
     *
     * Events from the reader's calendars are not the reader's notes. They
     * used to be saved into the shared notes, and every open calendar sends
     * its whole copy of those when it saves: a calendar opened before a sync
     * wrote the old events back over the new ones, and a reopen brought the
     * old ones back from the server. So the events live in memory and in a
     * copy on this device, and are fetched again on opening and every so
     * often. Only what the reader did to an event (moved it, relabelled it)
     * is saved and shared. The rules are in calendar-events.js.
     */
    const CALENDAR_AUTO_SYNC_MS = 15 * 60 * 1000;
    const CALENDAR_RETURN_SYNC_GAP_MS = 60 * 1000;
    /**
     * The least time between two reads of the picked calendars.
     *
     * The same guard an address has in calendar-sync.js, and for the same
     * reason: a draw is not a change, and every read asks Google once per
     * calendar. What the last read gave is kept and used again.
     */
    const CALENDAR_FEED_FLOOR_MS = 5 * 60 * 1000;

    /*
      The events as last fetched, kept in IndexedDB.

      They were in localStorage, which holds about 5 MB for the whole page.
      Fourteen months of a busy calendar shown whole ("All events") filled
      it: every sync's save failed, the copy stayed at an old state, and the
      board opened on events that had since been deleted, until a sync
      came. IndexedDB holds far more. The copy is this device's only, and a
      calendar that cannot open it simply starts empty until the first sync.
    */
    const CALENDAR_EVENTS_DB = 'dh-plan-calendar-events';
    const CALENDAR_EVENTS_STORE = 'events';
    let calendarEventsDb = null;

    function openCalendarEventsDb() {
        if (calendarEventsDb) return calendarEventsDb;
        calendarEventsDb = new Promise((resolve, reject) => {
            if (typeof indexedDB === 'undefined') {
                reject(new Error('no IndexedDB'));
                return;
            }
            const req = indexedDB.open(CALENDAR_EVENTS_DB, 1);
            req.onupgradeneeded = () => req.result.createObjectStore(CALENDAR_EVENTS_STORE);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        // A failed open is tried again next time, not remembered.
        calendarEventsDb.catch(() => { calendarEventsDb = null; });
        return calendarEventsDb;
    }

    function calendarEventsRequest(mode, act) {
        return openCalendarEventsDb().then(db => new Promise((resolve, reject) => {
            const tx = db.transaction(CALENDAR_EVENTS_STORE, mode);
            const req = act(tx.objectStore(CALENDAR_EVENTS_STORE));
            tx.oncomplete = () => resolve(req.result);
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        }));
    }

    function keepCalendarEvents(key, value) {
        return calendarEventsRequest('readwrite', store => store.put(value, key));
    }

    function readKeptCalendarEvents(key) {
        return calendarEventsRequest('readonly', store => store.get(key));
    }

    function isEventsCopy(value) {
        return Boolean(value) && Array.isArray(value.notes) && Array.isArray(value.lines);
    }

    // The events on screen: the reader's own items stay, the events are
    // these, with the reader's changes to them put back on.
    function putCalendarEventsOnScreen(notes, lines) {
        const events = window.PlanCalendarEvents;
        if (foundEvent) {
            const others = (item) => item.calendarEventUid !== foundEvent.uid;
            notes = notes.filter(others).concat(foundEvent.notes);
            lines = lines.filter(others).concat(foundEvent.lines);
        }
        // For the Calendar app, which gives the alerts of events to the Mac.
        window.dispatchEvent(new Event('plan-calendar-items'));
        freeformNotes = events.splitCalendarItems(freeformNotes).own
            .concat(events.applyCustomisations(notes, calendarCustomisations.notes));
        freeformLines = events.splitCalendarItems(freeformLines).own
            .concat(events.applyCustomisations(lines, calendarCustomisations.lines));
    }

    /*
      The kept copy, once the page has drawn. Not over events a sync has
      brought in the meantime, and not into a calendar opened since.
    */
    function loadKeptCalendarEvents() {
        const key = CALENDAR_EVENTS_KEY;
        const generation = calendarEventsGeneration;
        calendarEventsLoading = readKeptCalendarEvents(key).then(kept => {
            if (!isEventsCopy(kept)) return;
            if (generation !== calendarEventsGeneration || calendarEventsFresh || !isInitialized) return;
            calendarEventsCache = { notes: kept.notes, lines: kept.lines };
            putCalendarEventsOnScreen(kept.notes, kept.lines);
            renderFreeformElements();
        }).catch(e => {
            console.warn('[Plan] Could not read the calendar events kept on this device:', e);
        });
    }

    function readStoredJson(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch {
            return fallback;
        }
    }

    // After the notes and lines are read: the reader's own items stay, and the
    // events come from this device's copy with the reader's changes on them.
    function loadCalendarItems() {
        const events = window.PlanCalendarEvents;
        const notes = events.splitCalendarItems(freeformNotes);
        const lines = events.splitCalendarItems(freeformLines);
        const stored = events.normaliseCustomisations(readStoredJson(CALENDAR_CUSTOM_KEY, null));
        // Events an older version saved into the shared notes. Where the reader
        // moved them is kept; they leave the notes at the next save.
        calendarCustomisations = {
            notes: { ...events.legacyCustomisations(notes.calendar, 'note'), ...stored.notes },
            lines: { ...events.legacyCustomisations(lines.calendar, 'line'), ...stored.lines },
        };
        // A copy an older version kept in localStorage: shown at once, moved
        // to IndexedDB, and taken out of localStorage to give the room back.
        // Otherwise IndexedDB's copy follows once read (loadKeptCalendarEvents).
        const cached = readStoredJson(CALENDAR_EVENTS_KEY, null);
        if (cached !== null) {
            const key = CALENDAR_EVENTS_KEY;
            const move = isEventsCopy(cached) ? keepCalendarEvents(key, cached) : Promise.resolve();
            move.then(() => {
                try { localStorage.removeItem(key); } catch { /* nothing kept */ }
            }).catch(e => {
                console.warn('[Plan] Could not move the calendar events to IndexedDB:', e);
            });
        }
        // A refresh (the server's state came in) re-reads the notes but not
        // the events: the ones in hand are as new as there are.
        const inHand = cached === null &&
            (calendarEventsFresh || calendarEventsCache.notes.length > 0 || calendarEventsCache.lines.length > 0);
        if (cached === null && !inHand) loadKeptCalendarEvents();
        calendarEventsCache = isEventsCopy(cached)
            ? { notes: cached.notes, lines: cached.lines }
            : inHand
            ? calendarEventsCache
            : {
                // Nothing fetched on this device yet: show what the notes held
                // until the first sync, which starts as the calendar opens.
                notes: events.legacyAsFetched(notes.calendar, 'note'),
                lines: events.legacyAsFetched(lines.calendar, 'line'),
            };
        freeformNotes = notes.own.concat(events.applyCustomisations(calendarEventsCache.notes, calendarCustomisations.notes));
        freeformLines = lines.own.concat(events.applyCustomisations(calendarEventsCache.lines, calendarCustomisations.lines));
    }

    // What the reader has changed on the calendar items on screen.
    function rememberCalendarCustomisations() {
        const events = window.PlanCalendarEvents;
        calendarCustomisations = {
            notes: events.collectCustomisations(freeformNotes, calendarEventsCache.notes, 'note', calendarCustomisations.notes),
            lines: events.collectCustomisations(freeformLines, calendarEventsCache.lines, 'line', calendarCustomisations.lines),
        };
    }

    // Freshly fetched events on screen, and kept on this device. Not saved to
    // the shared notes, so a sync never writes over anybody's notes.
    function showCalendarItems(notes, lines) {
        if (isDragInProgress) {
            // A drag holds the item it moves; replacing it now would lose the drop.
            setTimeout(() => { if (isInitialized) showCalendarItems(notes, lines); }, 1000);
            return;
        }
        rememberCalendarCustomisations();
        calendarEventsCache = { notes, lines };
        calendarEventsFresh = true;
        keepCalendarEvents(CALENDAR_EVENTS_KEY, calendarEventsCache).catch(e => {
            console.warn('[Plan] Could not keep calendar events on this device:', e);
        });
        putCalendarEventsOnScreen(notes, lines);
        renderFreeformElements();
    }

    // Sync as the calendar opens, every quarter of an hour while it is open,
    // and when the reader comes back to it (at most once a minute).
    function startCalendarAutoSync() {
        stopCalendarAutoSync();
        if (!syncCalendarsNow) return;
        syncCalendarsNow();
        calendarAutoSyncTimer = setInterval(() => {
            if (syncCalendarsNow) syncCalendarsNow();
        }, CALENDAR_AUTO_SYNC_MS);
        onCalendarReturn = () => {
            if (document.visibilityState === 'hidden' || !syncCalendarsNow) return;
            repaintMonths();
            if (Date.now() - lastCalendarSyncStartedAt < CALENDAR_RETURN_SYNC_GAP_MS) return;
            syncCalendarsNow();
        };
        window.addEventListener('focus', onCalendarReturn);
        document.addEventListener('visibilitychange', onCalendarReturn);
    }

    /** The Mac's web view can leave the months unpainted when they were drawn
        in a covered window, until a scroll. This is that scroll, by one pixel. */
    function repaintMonths() {
        if (!calendarContainer || calendarViewMode !== 'months') return;
        const at = calendarContainer.scrollLeft;
        calendarContainer.scrollLeft = at > 0 ? at - 1 : at + 1;
        requestAnimationFrame(() => {
            if (calendarContainer && calendarViewMode === 'months') calendarContainer.scrollLeft = at;
        });
    }

    function stopCalendarAutoSync() {
        if (calendarAutoSyncTimer) clearInterval(calendarAutoSyncTimer);
        calendarAutoSyncTimer = null;
        if (onCalendarReturn) {
            window.removeEventListener('focus', onCalendarReturn);
            document.removeEventListener('visibilitychange', onCalendarReturn);
            onCalendarReturn = null;
        }
    }

    /*
     * The HTML of the board is written in English. In Danish, its words are
     * put in here, once, before anything reads them. Each entry: a selector,
     * then the Danish words for its text, title, aria-label and placeholder.
     */
    const STATIC_TEXT_DA = [
        ['.plan-prev-period-btn', { title: 'Forrige periode' }],
        ['.plan-today-btn', { text: 'I dag', title: 'Gå til i dag' }],
        ['.plan-next-period-btn', { title: 'Næste periode' }],
        ['.plan-view-switcher', { aria: 'Kalendervisning' }],
        ['.plan-view-mode-btn[data-view="months"]', { text: 'Måneder' }],
        ['.plan-view-mode-btn[data-view="week"]', { text: 'Uge' }],
        ['.plan-event-add-btn', { title: 'Ny begivenhed', aria: 'Ny begivenhed' }],
        ['.plan-event-add-btn > span', { text: 'Begivenhed' }],
        ['.plan-bar-search-btn', { title: 'Søg', aria: 'Søg' }],
        ['.plan-bar-search-input', { placeholder: 'Søg...', aria: 'Søg i kalenderen' }],
        ['.plan-calendar-add-btn', { title: 'Tilføj kalender', aria: 'Tilføj kalender' }],
        ['.plan-settings-btn', { title: 'Indstillinger', aria: 'Indstillinger' }],
        ['.plan-week-goals-label', { text: 'Mål:' }],
        ['.plan-week-goal-add-btn', { title: 'Tilføj mål', aria: 'Tilføj mål' }],
        ['.plan-week-goal-text-input', { placeholder: 'Mål...' }],
        ['.plan-week-goal-assignee-select', { aria: 'Tildel til' }],
        ['.plan-week-goal-person-input', { placeholder: 'Personens navn...', aria: 'Personens navn' }],
        ['.plan-week-goal-save-btn', { text: 'Tilføj' }],
        ['.plan-week-goal-cancel-btn', { text: 'Annuller' }],
        ['.plan-toolbar-btn[data-command="bold"]', { title: 'Fed' }],
        ['.plan-toolbar-btn[data-command="italic"]', { title: 'Kursiv' }],
        ['.plan-toolbar-btn[data-command="underline"]', { title: 'Understreget' }],
        ['.plan-note-toolbar .plan-toolbar-color', { title: 'Tekstfarve' }],
        ['.plan-toolbar-color-group', { title: 'Baggrundsfarve' }],
        ['.plan-clear-bg-btn', { title: 'Fjern baggrund' }],
        ['.plan-toolbar-snap', { title: 'Fastgør til datolinjen' }],
        ['.plan-toolbar-snap > span', { text: 'Fastgør' }],
        ['.plan-note-delete-btn', { title: 'Slet note' }],
        ['.plan-line-label-field', { placeholder: 'Etiket...', title: 'Linjens etiket' }],
        ['.plan-line-width-select', { title: 'Linjebredde' }],
        ['.plan-line-width-select option[value="4"]', { text: 'Tynd' }],
        ['.plan-line-width-select option[value="8"]', { text: 'Mellem' }],
        ['.plan-line-width-select option[value="14"]', { text: 'Tyk' }],
        ['.plan-line-toolbar .plan-toolbar-color', { title: 'Linjefarve' }],
        ['.plan-line-delete-btn', { title: 'Slet linje' }],
        ['.plan-calendar-popover', { aria: 'Administrer kalendere' }],
        ['.plan-calendar-popover-title', { text: 'Administrer kalendere' }],
        ['.plan-calendar-popover-body > .plan-calendar-section-head .plan-calendar-added-title', { text: 'Forbundne kalendere' }],
        ['.plan-calendar-select-label', { text: 'Tilføj en kalender…' }],
        ['.plan-calendar-search', { placeholder: 'Søg i kalendere...' }],
        ['.plan-calendar-name-input', { placeholder: 'Kalenderens navn' }],
        ['.plan-calendar-url-input', { placeholder: 'Kalenderens adresse (https:// eller webcal://)' }],
        ['.plan-calendar-help-link', { text: 'Hvor finder jeg adressen?' }],
        ['.plan-calendar-add-save-btn', { text: 'Tilføj kalender' }],
        ['.plan-calendar-sources .plan-calendar-added-title', { text: 'Fra planlæggeren' }],
        ['.plan-calendar-drawer-done', { text: 'Færdig' }],
    ];

    // The help for a pasted calendar address, in Danish. Our own words, no
    // data: set as HTML.
    const CALENDAR_HELP_DA = `
        <p>En kalender har en privat adresse. Kopier den fra din kalender, og indsæt den nedenfor.</p>
        <p><strong>Google Kalender</strong></p>
        <ol>
            <li>På calendar.google.com: peg på kalenderen i listen til venstre, og klik på ⋮</li>
            <li>Klik på "Indstillinger og deling"</li>
            <li>Gå ned til "Integrer kalender"</li>
            <li>Kopier "Hemmelig adresse i iCal-format"</li>
        </ol>
        <p><strong>iCloud-kalender</strong></p>
        <ol>
            <li>I appen Kalender på en Mac: højreklik på kalenderen, og klik på "Del kalender…"</li>
            <li>Sæt flueben ved "Offentlig kalender", og kopier linket</li>
        </ol>
        <p><strong>Outlook</strong></p>
        <ol>
            <li>På outlook.com: åbn Indstillinger, derefter Kalender, derefter "Delte kalendere"</li>
            <li>Under "Udgiv en kalender": vælg kalenderen, og klik på Udgiv</li>
            <li>Kopier ICS-linket</li>
        </ol>
        <p>Hold adressen for dig selv. En person, der har den, kan læse kalenderen.</p>`;

    function translateStaticText() {
        if (!container || currentLanguage !== 'da') return;
        for (const [selector, words] of STATIC_TEXT_DA) {
            const el = container.querySelector(selector);
            if (!el) continue;
            if (words.text != null) el.textContent = words.text;
            if (words.title != null) el.title = words.title;
            if (words.aria != null) el.setAttribute('aria-label', words.aria);
            if (words.placeholder != null) el.placeholder = words.placeholder;
        }
        const help = container.querySelector('.plan-calendar-help-content');
        if (help) help.innerHTML = CALENDAR_HELP_DA;
    }

    function loadLanguage() {
        // Read language from shared key (set by main app)
        const saved = localStorage.getItem(SHARED_LANGUAGE_KEY);
        if (saved) currentLanguage = saved;
    }

    function ownHistorySnapshot() {
        const events = window.PlanCalendarEvents;
        const ownNotes = events ? events.splitCalendarItems(freeformNotes).own : freeformNotes;
        const ownLines = events ? events.splitCalendarItems(freeformLines).own : freeformLines;
        return {
            notes: JSON.parse(JSON.stringify(ownNotes)),
            lines: JSON.parse(JSON.stringify(ownLines)),
        };
    }

    // When the host last had a change of its own for Cmd+Z to take back (an
    // event deleted or moved); 0 when it has none. See noteHostUndo.
    let hostUndoAt = 0;

    /** The host has such a change (true), or it was taken back (false). */
    function noteHostUndo(waiting) {
        hostUndoAt = waiting ? Date.now() : 0;
    }

    /** Whether the host's change is newer than the last step in this history. */
    function hostUndoIsNewest() {
        const last = undoStack[undoStack.length - 1];
        return hostUndoAt > 0 && (!last || (last.at || 0) <= hostUndoAt);
    }

    /** The key is typed in a text box, which has an undo of its own. A note on
        the board is not one: the history here is its undo. */
    function keyIsForTextBox(event) {
        const box = event.target && event.target.closest &&
            event.target.closest('input, textarea, trix-editor, [contenteditable="true"]');
        if (!box) return false;
        if (box.tagName === 'INPUT') return !/^(checkbox|radio|range|color|button|submit)$/i.test(box.type);
        if (box.tagName === 'TEXTAREA') return true;
        return !(container && container.contains(box));
    }

    function pushHistory() {
        undoStack.push({ ...ownHistorySnapshot(), at: Date.now() });
        if (undoStack.length > MAX_HISTORY) undoStack.shift();
        redoStack = [];
        updateUndoRedoButtons();
    }

    /*
     * Besides the notes and lines, two things can be moved here that belong
     * to the host: a Roadmap band (its dates) and a task (its due day). Each
     * move is one step of the same history, holding where the thing was, so
     * Cmd+Z and the undo button take it back as they do a note.
     */
    function pushMoveHistory(step) {
        undoStack.push({ ...step, at: Date.now() });
        if (undoStack.length > MAX_HISTORY) undoStack.shift();
        redoStack = [];
        updateUndoRedoButtons();
    }

    /** The step that puts back what is there now, for the other stack. */
    function stepForNow(step) {
        if (step.kind === 'roadmap') {
            const data = roadmapData();
            const item = data && data.items.find(i => i.id === step.id);
            return item ? { kind: 'roadmap', id: step.id, start: item.start, end: item.end } : null;
        }
        if (step.kind === 'task') {
            const task = calendarTasks.find(t => t.id === step.id);
            return task ? { kind: 'task', id: step.id, dateKey: task.dateKey } : null;
        }
        return ownHistorySnapshot();
    }

    function applyStep(step) {
        if (step.kind === 'roadmap') {
            const data = roadmapData();
            const item = data && data.items.find(i => i.id === step.id);
            if (!item) return;
            item.start = step.start;
            item.end = step.end;
            redrawRoadmap();
            if (changeRoadmapItem) {
                Promise.resolve()
                    .then(() => changeRoadmapItem(item.id, item.start, item.end))
                    .catch(err => console.warn('[Plan] Could not save the roadmap entry:', err));
            }
            return;
        }
        if (step.kind === 'task') {
            const task = calendarTasks.find(t => t.id === step.id);
            if (!task) return;
            moveTaskToDay(task, step.dateKey);
            renderFreeformElements();
            return;
        }
        const events = window.PlanCalendarEvents;
        if (events) {
            // Restore only the reader's own notes and lines; keep live calendar events intact.
            const ownNotes = events.splitCalendarItems(step.notes).own;
            const ownLines = events.splitCalendarItems(step.lines).own;
            freeformNotes = ownNotes.concat(events.applyCustomisations(calendarEventsCache.notes, calendarCustomisations.notes));
            freeformLines = ownLines.concat(events.applyCustomisations(calendarEventsCache.lines, calendarCustomisations.lines));
        } else {
            freeformNotes = step.notes;
            freeformLines = step.lines;
        }
        saveData();
        renderFreeformElements();
    }

    /** Undo or redo one step. False when there was none. */
    function stepHistory(direction) {
        const from = direction === 'undo' ? undoStack : redoStack;
        const to = direction === 'undo' ? redoStack : undoStack;
        // A band or task gone since (deleted on its own tab) is passed over.
        while (from.length) {
            const step = from.pop();
            const back = stepForNow(step);
            if (!back) continue;
            to.push({ ...back, at: Date.now() });
            applyStep(step);
            updateUndoRedoButtons();
            return true;
        }
        updateUndoRedoButtons();
        return false;
    }

    function updateUndoRedoButtons() {
        const undoBtn = container.querySelector('.plan-undo-btn');
        const redoBtn = container.querySelector('.plan-redo-btn');
        if (undoBtn) undoBtn.disabled = undoStack.length === 0;
        if (redoBtn) redoBtn.disabled = redoStack.length === 0;
    }

    function loadWeekGoals() {
        try {
            const stored = localStorage.getItem(WEEK_GOALS_KEY);
            weekGoalsByWeek = stored ? JSON.parse(stored) : {};
        } catch {
            weekGoalsByWeek = {};
        }
        // A goal is on a day now: there is no bar over the week any more. A
        // goal that was in the bar, with no day, goes to the Monday of its week.
        Object.keys(weekGoalsByWeek).forEach((weekKey) => {
            if (!Array.isArray(weekGoalsByWeek[weekKey]) || !/^\d{4}-\d{2}-\d{2}$/.test(weekKey)) return;
            weekGoalsByWeek[weekKey].forEach((goal) => {
                if (goal && !goal.dateKey) goal.dateKey = weekKey;
            });
        });
    }

    function saveWeekGoals() {
        try {
            localStorage.setItem(WEEK_GOALS_KEY, JSON.stringify(weekGoalsByWeek));
        } catch {
            /* private mode */
        }
    }

    // A week's goals are kept under the Monday of that week. The week view can
    // start on any day (it scrolls day by day), so the seven days on screen can
    // be parts of two weeks. The goals bar shows the week that fills most of
    // the view, and a goal on a day is drawn with its day, whichever week.
    function weekKeyForDate(date) {
        return formatDateKey(getMondayOfWeek(date));
    }

    function getCurrentWeekKey() {
        return weekKeyForDate(addDays(weekStartDate, 3));
    }

    function goalsOfWeek(key) {
        if (!Array.isArray(weekGoalsByWeek[key])) {
            weekGoalsByWeek[key] = [];
        }
        return weekGoalsByWeek[key];
    }

    // The goals of the week in the goals bar.
    function getGoalsForCurrentWeek() {
        return goalsOfWeek(getCurrentWeekKey());
    }

    // The goals of every week that has a day on screen, the hidden day at each side too.
    function getVisibleGoals() {
        const keys = new Set();
        const { first, last } = weekRenderedRange();
        for (let i = first; i <= last; i++) keys.add(weekKeyForDate(addDays(weekStartDate, i)));
        return [...keys].flatMap((key) => goalsOfWeek(key));
    }

    function findVisibleGoal(goalId) {
        return getVisibleGoals().find((goal) => goal.id === goalId) || null;
    }

    // Keep a goal in the list of the week of its day. A goal with no day goes
    // to the week in the goals bar.
    function rehomeGoal(goal) {
        const key = goal.dateKey ? weekKeyForDate(parseDateKey(goal.dateKey)) : getCurrentWeekKey();
        Object.keys(weekGoalsByWeek).forEach((other) => {
            if (other === key || !Array.isArray(weekGoalsByWeek[other])) return;
            weekGoalsByWeek[other] = weekGoalsByWeek[other].filter((item) => item.id !== goal.id);
        });
        const home = goalsOfWeek(key);
        if (!home.some((item) => item.id === goal.id)) home.push(goal);
    }

    // ------------------------------------------------------------------
    // A goal over more than one day.
    //
    // A goal keeps the day it starts on and a count of days from there:
    // `spanDays` of 3 covers its day and the two after it. A goal with no
    // count covers its day alone, so every goal written before this reads
    // as it did. The count is not written down when it is 1.
    //
    // A goal belongs to one week, so it stops at the Sunday of that week.
    // A goal with hours is a block in the time grid and covers one day.
    // ------------------------------------------------------------------
    function daysBetween(fromKey, toKey) {
        const from = parseDateKey(fromKey);
        const to = parseDateKey(toKey);
        return Math.round((to - from) / 86400000);
    }

    // How many days are left in the week of this day, the day itself too.
    function goalMaxSpan(dateKey) {
        if (!dateKey) return 1;
        const day = parseDateKey(dateKey);
        return 7 - (day.getDay() === 0 ? 6 : day.getDay() - 1);
    }

    function goalSpanDays(goal) {
        if (!goal || !goal.dateKey || goalHasTime(goal)) return 1;
        const raw = Number(goal.spanDays);
        if (!Number.isFinite(raw) || raw < 2) return 1;
        return Math.min(Math.round(raw), goalMaxSpan(goal.dateKey));
    }

    // The days a goal covers, from the first to the last.
    function goalDayKeys(goal) {
        if (!goal || !goal.dateKey) return [];
        const start = parseDateKey(goal.dateKey);
        const keys = [];
        for (let i = 0; i < goalSpanDays(goal); i++) {
            keys.push(formatDateKey(addDays(start, i)));
        }
        return keys;
    }

    // Write a new count of days on a goal. It answers whether it changed one.
    function setGoalSpan(goal, span) {
        const next = Math.min(Math.max(Math.round(span), 1), goalMaxSpan(goal.dateKey));
        if (next === goalSpanDays(goal)) return false;
        if (next > 1) goal.spanDays = next;
        else delete goal.spanDays;
        renderWeekGoals();
        return true;
    }

    // The right edge went to this day: the goal ends there.
    function stretchGoalEnd(goal, dayKey) {
        if (!goal.dateKey || !dayKey) return false;
        return setGoalSpan(goal, daysBetween(goal.dateKey, dayKey) + 1);
    }

    // The left edge went to this day: the goal starts there and keeps its
    // last day. It cannot start before the Monday of its own week.
    function stretchGoalStart(goal, dayKey) {
        const days = goalDayKeys(goal);
        const lastKey = days[days.length - 1];
        if (!lastKey || !dayKey) return false;
        const weekKey = formatDateKey(getMondayOfWeek(parseDateKey(goal.dateKey)));
        let nextKey = dayKey;
        if (nextKey < weekKey) nextKey = weekKey;
        if (nextKey > lastKey) nextKey = lastKey;
        if (nextKey === goal.dateKey) return false;
        goal.dateKey = nextKey;
        const span = daysBetween(nextKey, lastKey) + 1;
        if (span > 1) goal.spanDays = span;
        else delete goal.spanDays;
        renderWeekGoals();
        return true;
    }

    // The day of the column under this pointer, or the nearest one.
    function weekDayKeyAtX(clientX) {
        let best = null;
        let bestDistance = Infinity;
        container.querySelectorAll('.plan-week-day-column').forEach((col) => {
            const rect = rectOf(col);
            const distance = clientX < rect.left
                ? rect.left - clientX
                : (clientX > rect.right ? clientX - rect.right : 0);
            if (distance < bestDistance) {
                bestDistance = distance;
                best = col;
            }
        });
        return best ? best.dataset.dateKey : null;
    }

    function createGoalId() {
        return `goal-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }

    function hideWeekGoalForm() {
        closeGoalEditor(true);
        editingGoalId = null;
        const form = container.querySelector('.plan-week-goal-form');
        const input = container.querySelector('.plan-week-goal-text-input');
        const assigneeSelect = container.querySelector('.plan-week-goal-assignee-select');
        if (form) form.classList.add('hidden');
        if (input) input.value = '';
        if (assigneeSelect) assigneeSelect.value = '';
        hideGoalPersonInput();
        updateGoalFormUI();
        renderWeekGoals();
    }

    function updateGoalFormUI() {
        const saveBtn = container.querySelector('.plan-week-goal-save-btn');
        if (saveBtn) {
            saveBtn.textContent = editingGoalId ? 'Save' : 'Add';
        }
    }

    function showWeekGoalForm(goal = null) {
        const form = container.querySelector('.plan-week-goal-form');
        const input = container.querySelector('.plan-week-goal-text-input');
        const assigneeSelect = container.querySelector('.plan-week-goal-assignee-select');
        if (!form || !input || !assigneeSelect) return;

        editingGoalId = goal?.id ?? null;
        input.value = goal?.text || '';
        fillGoalAssigneeSelect(goal?.assignee || '');
        hideGoalPersonInput();
        updateGoalFormUI();
        form.classList.remove('hidden');
        input.focus();
        if (goal) {
            input.select();
        }
        renderWeekGoals();
    }

    function startEditingWeekGoal(goalId) {
        const goal = findVisibleGoal(goalId);
        if (!goal) return;
        const anchor = container.querySelector(`.plan-week-block--goal[data-goal-id="${goalId}"], .plan-week-goal-pill[data-goal-id="${goalId}"]`);
        if (anchor) openGoalEditor({ goal, dateKey: goal.dateKey, anchorEl: anchor });
    }

    function saveWeekGoalFromForm() {
        const input = container.querySelector('.plan-week-goal-text-input');
        const assigneeSelect = container.querySelector('.plan-week-goal-assignee-select');
        const text = input?.value || '';
        const picked = assigneeSelect?.value || '';
        const assignee = picked === GOAL_ADD_PERSON_VALUE ? '' : picked;

        if (editingGoalId) {
            updateWeekGoal(editingGoalId, text, assignee);
            return;
        }

        addWeekGoal(text, assignee);
    }

    function addWeekGoal(text, assignee) {
        const trimmed = text.trim();
        if (!trimmed) return;

        const person = findGoalPerson(assignee);
        getGoalsForCurrentWeek().push({
            id: createGoalId(),
            text: trimmed,
            assignee: person ? person.id : null,
            dateKey: null,
        });
        saveWeekGoals();
        hideWeekGoalForm();
        renderWeekGoals();
    }

    function updateWeekGoal(goalId, text, assignee) {
        const trimmed = text.trim();
        if (!trimmed) return;

        const goal = findVisibleGoal(goalId);
        if (!goal) return;

        goal.text = trimmed;
        // The form shows who the goal is for now, so what it says is the answer:
        // a person, or no one.
        const person = findGoalPerson(assignee);
        setGoalAssignees(goal, person ? [person.id] : []);
        saveWeekGoals();
        hideWeekGoalForm();
    }

    function removeWeekGoal(goalId) {
        Object.keys(weekGoalsByWeek).forEach((key) => {
            if (!Array.isArray(weekGoalsByWeek[key])) return;
            weekGoalsByWeek[key] = weekGoalsByWeek[key].filter((goal) => goal.id !== goalId);
        });
        saveWeekGoals();
        if (editingGoalId === goalId) {
            editingGoalId = null;
            const form = container.querySelector('.plan-week-goal-form');
            const input = container.querySelector('.plan-week-goal-text-input');
            const assigneeSelect = container.querySelector('.plan-week-goal-assignee-select');
            form?.classList.add('hidden');
            if (input) input.value = '';
            if (assigneeSelect) assigneeSelect.value = '';
            hideGoalPersonInput();
            updateGoalFormUI();
        }
        renderWeekGoals();
    }

    function moveWeekGoal(goalId, dateKey) {
        const goal = findVisibleGoal(goalId);
        if (!goal) return;

        const nextDateKey = dateKey || null;
        if (goal.dateKey === nextDateKey && !goalHasTime(goal)) return;

        goal.dateKey = nextDateKey;
        // The days it covers go with it, as far as its new week allows.
        if (goal.spanDays) {
            const span = nextDateKey
                ? Math.min(Number(goal.spanDays), goalMaxSpan(nextDateKey))
                : 1;
            if (span > 1) goal.spanDays = span;
            else delete goal.spanDays;
        }
        // The day row and the goals bar hold goals with no hours.
        delete goal.startMinutes;
        delete goal.endMinutes;
        rehomeGoal(goal);
        saveWeekGoals();
        renderWeekGoals();
    }

    function findWeekGoalDropTarget(clientX, clientY) {
        const goalsBar = container.querySelector('.plan-week-goals');
        if (goalsBar) {
            const barRect = rectOf(goalsBar);
            if (
                clientX >= barRect.left &&
                clientX <= barRect.right &&
                clientY >= barRect.top &&
                clientY <= barRect.bottom
            ) {
                return { dateKey: null, element: goalsBar.querySelector('.plan-week-goals-list') };
            }
        }

        const columns = container.querySelectorAll('.plan-week-day-column');
        let bestMatch = null;
        let bestDistance = Infinity;

        columns.forEach((col) => {
            const header = col.querySelector('.plan-week-day-header');
            const goalsRow = col.querySelector('.plan-week-day-goals');
            if (!header || !goalsRow) return;

            const colRect = rectOf(col);
            const headerRect = rectOf(header);
            const snapLineY = headerRect.bottom;
            const zoneTop = headerRect.top;
            const zoneBottom = snapLineY + 56;

            if (
                clientX < colRect.left ||
                clientX > colRect.right ||
                clientY < zoneTop ||
                clientY > zoneBottom
            ) {
                return;
            }

            const distance = Math.abs(clientY - snapLineY);
            if (distance < bestDistance) {
                bestDistance = distance;
                bestMatch = {
                    dateKey: col.dataset.dateKey,
                    element: goalsRow,
                };
            }
        });

        return bestMatch;
    }

    function setWeekGoalDropHighlight(element) {
        if (weekGoalDropHighlightEl === element) return;
        weekGoalDropHighlightEl?.classList.remove('plan-week-goal-drop-highlight');
        weekGoalDropHighlightEl = element || null;
        weekGoalDropHighlightEl?.classList.add('plan-week-goal-drop-highlight');
    }

    function weekHasPlacedGoals() {
        // A goal with hours is a block in the hours, not in the row.
        return getVisibleGoals().some((goal) => goal.dateKey && !goalHasTime(goal));
    }

    // The all-day rows of a week are one height: the height of the tallest.
    // A day with a task, a holiday or an all-day event made its own row
    // taller, and the hour lines of that day then stood lower than the lines
    // of the other days and the hours in the gutter.
    // The Due rows' height last set, so a week drawn again starts at it:
    // a redraw after a scroll changes nothing that shows, and a new height
    // then eases in.
    let weekAllDayHeight = 0;

    // The least height of the Due row: its name (11px of room and a line
    // of 13px) and the zones' names under it (17px), with 2px between and
    // 2px under.
    const WEEK_DUE_ROW_LEAST = 46;

    function syncWeekAllDayRows() {
        const grid = container.querySelector('.plan-calendar-grid.plan-week-grid');
        const rows = container.querySelectorAll('.plan-week-allday-row');
        const spacer = container.querySelector('.plan-week-allday-spacer');
        // The row of each day is always drawn, empty or not: it is where a
        // note for the day is written, where a line is drawn across the days,
        // and where a thing is dropped to take its hours away.
        rows.forEach((row) => row.classList.add('plan-week-allday-row--synced'));
        // Folded: a thin band (plan.css). Measured again when it opens.
        if (weekFolded.due) {
            if (spacer) spacer.style.display = 'block';
            // The row's name was measured while it was hidden: measure again.
            updateWeekHeadCover();
            return;
        }

        // Only the seven days in view say how tall the rows are. A day that
        // waits at the side, out of view, for the sideways scroll is drawn
        // too, and a long task on it made the rows of the whole week tall
        // with nothing to show for it. Such a day is cut to the height of the
        // others until it comes into view: the rows are then measured again.
        const firstKey = formatDateKey(weekStartDate);
        const lastKey = formatDateKey(addDays(weekStartDate, 6));
        const inView = (row) => row.dataset.dateKey >= firstKey && row.dataset.dateKey <= lastKey;

        // What each row would need, read from where its things end, so the
        // rows keep their height while they are measured: let go of it and
        // read again, and an eased change (plan.css) started from the
        // let-go height.
        const remPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
        const needed = (row) => {
            const style = getComputedStyle(row);
            const padTop = parseFloat(style.paddingTop) || 0;
            const padBottom = parseFloat(style.paddingBottom) || 0;
            const borders = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
            let end = 0;
            for (const child of row.children) {
                if (child.offsetParent !== row) continue;
                end = Math.max(end, child.offsetTop + child.offsetHeight);
            }
            // Room for the row's name and, under it, the zones' names
            // (plan.css, .plan-week-zone-names).
            const floor = Math.max(remPx * 2, WEEK_DUE_ROW_LEAST);
            const least = style.boxSizing === 'border-box'
                ? floor
                : floor + padTop + padBottom + borders;
            return Math.max(least, end ? end + padBottom + borders : 0);
        };
        let tallest = 0;
        rows.forEach((row) => { if (inView(row)) tallest = Math.max(tallest, needed(row)); });
        if (tallest <= 0 && !weekDueHeight) return;

        // No taller than four tasks and half a fifth: a day with more
        // scrolls in its own row, and the half shows there is more. A day
        // of thirty tasks pushed the hours of the whole week off the screen.
        // Measured on the tallest task: a task with a face is 2px taller
        // than one without, and measuring whichever came first made the cap
        // change from week to week.
        // A height the reader set (setupWeekDueResize) is used as it is:
        // more tasks than fit scroll in the row.
        const samples = Array.from(container.querySelectorAll('.plan-week-allday-row .plan-week-allday-item.calendar-task'));
        if (weekDueHeight) {
            tallest = Math.max(weekDueHeight, Math.max(remPx * 2, WEEK_DUE_ROW_LEAST));
        } else if (samples.length) {
            const style = getComputedStyle(samples[0].parentElement);
            const gap = parseFloat(style.rowGap) || 0;
            const taskHeight = Math.max(...samples.map(sample => sample.offsetHeight));
            const cap = Math.round(
                (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0) +
                taskHeight * 4.5 + gap * 4
            );
            tallest = Math.min(tallest, cap);
        }
        tallest = Math.round(tallest);

        // Every row is this tall and no taller, not only the ones that are
        // full now: the day's events are put in after this (renderFreeform-
        // Elements), and a row under the cap grew with them, so its hours
        // stood lower than the other days' until the rows were measured
        // again. Now they scroll in the row until then.
        rows.forEach((row) => {
            row.style.minHeight = `${tallest}px`;
            row.style.maxHeight = `${tallest}px`;
            if (!inView(row)) row.style.overflow = 'hidden';
            else {
                row.style.overflow = '';
                row.style.overflowY = 'auto';
            }
        });
        if (spacer) {
            spacer.style.display = 'block';
            spacer.style.minHeight = `${tallest}px`;
        }
        weekAllDayHeight = tallest;
        // From now on a change of height eases (plan.css). Not on the first
        // drawing of the week: it would grow from nothing.
        if (grid) requestAnimationFrame(() => grid.classList.add('plan-week-grid--eased'));
    }

    /*
      The reader can drag the lower edge of the Due row to make it taller or
      shorter. The height is kept on this device (as a folded row is). A
      double-click on the edge gives the row its own height again: the
      height its tasks need, up to four tasks and a half. A folded row is
      dragged out the same way: past the least height of an open row, it
      opens and follows the pointer.
    */
    let weekDueHeight = 0;
    const WEEK_DUE_EDGE = 4; // px above and below the edge that take a press

    // x and y in the calendar's unzoomed pixels (pointerX, pointerY).
    function weekDueEdge(clientX, clientY) {
        if (calendarViewMode !== 'week' || !container) return null;
        const grid = container.querySelector('.plan-calendar-grid.plan-week-grid');
        if (!grid) return null;
        const g = rectOf(grid);
        // Over the days only: the zones' names in the gutter end at the
        // same line, and a press on them is for them.
        const gutter = container.querySelector('.plan-week-time-gutter');
        const left = gutter ? rectOf(gutter).right : g.left;
        if (clientX < left || clientX > g.right) return null;
        // The edge is the foot of the days' rows, not of the gutter's
        // spacer: the rows have padding the spacer has not. The rows are all
        // one height, so the first one in view says where it is.
        for (const row of container.querySelectorAll('.plan-week-allday-row')) {
            const r = rectOf(row);
            if (r.height <= 0 || r.right <= g.left || r.left >= g.right) continue;
            return Math.abs(clientY - r.bottom) > WEEK_DUE_EDGE ? null : { bottom: r.bottom, height: r.height };
        }
        return null;
    }

    function saveWeekDueHeight() {
        try {
            if (weekDueHeight) localStorage.setItem(WEEK_DUE_HEIGHT_KEY, String(weekDueHeight));
            else localStorage.removeItem(WEEK_DUE_HEIGHT_KEY);
        } catch {
            /* private mode */
        }
    }

    function setupWeekDueResize() {
        const host = calendarContainer;
        if (!host) return;
        const HOVER = 'plan-week-due-edge-hover';
        let dragging = false;

        // Read once a frame, however often the pointer moves.
        let hoverAt = null;
        let hoverFrame = 0;
        host.addEventListener('pointermove', (e) => {
            if (dragging || e.buttons) return;
            hoverAt = [pointerX(e), pointerY(e)];
            if (hoverFrame) return;
            hoverFrame = requestAnimationFrame(() => {
                hoverFrame = 0;
                if (dragging || !hoverAt) return;
                host.classList.toggle(HOVER, Boolean(weekDueEdge(hoverAt[0], hoverAt[1])));
            });
        });
        host.addEventListener('pointerleave', () => {
            hoverAt = null;
            if (!dragging) host.classList.remove(HOVER);
        });

        // While the edge is dragged, only the heights change, once a frame:
        // the rows are not measured again until the drag ends.
        const setHeights = (height) => {
            const px = `${height}px`;
            container.querySelectorAll('.plan-week-allday-row').forEach((row) => {
                row.style.minHeight = px;
                row.style.maxHeight = px;
            });
            const spacer = container.querySelector('.plan-week-allday-spacer');
            if (spacer) spacer.style.minHeight = px;
        };

        host.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            const edge = weekDueEdge(pointerX(e), pointerY(e));
            if (!edge) return;
            e.preventDefault();
            e.stopPropagation();
            dragging = true;
            const grid = container.querySelector('.plan-calendar-grid.plan-week-grid');
            // The height follows the pointer, with no easing.
            grid?.classList.remove('plan-week-grid--eased');
            const startY = pointerY(e);
            let startHeight = weekDueHeight || weekAllDayHeight || WEEK_DUE_ROW_LEAST;
            let folded = weekFolded.due;
            let opened = false;
            const most = Math.max(WEEK_DUE_ROW_LEAST, Math.round(host.clientHeight * 0.7));
            let moved = false;
            let frame = 0;
            const onMove = (ev) => {
                const dy = pointerY(ev) - startY;
                if (!moved && Math.abs(dy) < 2) return;
                moved = true;
                if (folded) {
                    // The band is the row's name and padding-free; an open
                    // row has padding. Open it once there is room for the
                    // least open row, so it does not jump.
                    const sample = container.querySelector('.plan-week-allday-row');
                    grid?.classList.remove('plan-week-grid--due-folded');
                    const style = sample ? getComputedStyle(sample) : null;
                    const pad = style ? (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0) : 0;
                    if (edge.height + dy - pad < WEEK_DUE_ROW_LEAST) {
                        grid?.classList.add('plan-week-grid--due-folded');
                        return;
                    }
                    folded = false;
                    opened = true;
                    weekFolded.due = false;
                    try {
                        localStorage.setItem(WEEK_FOLDED_KEY, JSON.stringify(weekFolded));
                    } catch {
                        /* private mode */
                    }
                    const spacer = container.querySelector('.plan-week-allday-spacer');
                    if (spacer) spacer.style.display = 'block';
                    startHeight = Math.round(edge.height - pad);
                }
                const next = Math.round(Math.min(most, Math.max(WEEK_DUE_ROW_LEAST, startHeight + dy)));
                if (next === weekDueHeight) return;
                weekDueHeight = next;
                if (frame) return;
                frame = requestAnimationFrame(() => {
                    frame = 0;
                    setHeights(weekDueHeight);
                });
            };
            const onUp = () => {
                cancelAnimationFrame(frame);
                frame = 0;
                if (opened) {
                    // The row's name says "Hide Due" again, and the rest
                    // that a fold changes: drawn again, as a press on it does.
                    renderCalendar();
                } else if (moved && !folded) {
                    syncWeekAllDayRows();
                }
                document.removeEventListener('pointermove', onMove, true);
                document.removeEventListener('pointerup', onUp, true);
                document.removeEventListener('pointercancel', onUp, true);
                dragging = false;
                host.classList.remove('plan-week-due-edge-dragging');
                // The pointer is still on the edge.
                host.classList.add(HOVER);
                if (!moved) return;
                saveWeekDueHeight();
                if (grid) requestAnimationFrame(() => grid.classList.add('plan-week-grid--eased'));
                renderFreeformElements();
                // The click that ends the drag is not a click on what is under it.
                const swallow = (ce) => { ce.stopPropagation(); ce.preventDefault(); };
                document.addEventListener('click', swallow, { capture: true, once: true });
                setTimeout(() => document.removeEventListener('click', swallow, true), 0);
            };
            host.classList.add('plan-week-due-edge-dragging');
            document.addEventListener('pointermove', onMove, true);
            document.addEventListener('pointerup', onUp, true);
            document.addEventListener('pointercancel', onUp, true);
        }, true);

        host.addEventListener('dblclick', (e) => {
            if (!weekDueEdge(pointerX(e), pointerY(e))) return;
            e.preventDefault();
            e.stopPropagation();
            if (!weekDueHeight) return;
            weekDueHeight = 0;
            saveWeekDueHeight();
            syncWeekAllDayRows();
            renderFreeformElements();
        }, true);
    }

    function syncWeekGoalGutterSpacer() {
        syncWeekGoalRowHeights();
        drawWeekGoalBridges();
        alignWeekHourGutter();
    }

    // The hours in the gutter start where the days' hours start. The gutter
    // copies the rows above the hours (header, goals, all-day) with spacers,
    // and a spacer that missed a row by a few pixels put every hour label
    // that far from its line: 19px, in the To-Do app. So the hours are moved
    // by what is measured, whatever the spacers say.
    //
    // Measured again whenever the first day or the gutter changes height:
    // the rows above the hours grow after the first draw (tasks arrive, and
    // a CSS :has() rule shows the all-day spacer), with no event of their own.
    function watchWeekHourGutter() {
        weekHourGutterObserver?.disconnect();
        const gutter = container.querySelector('.plan-week-time-gutter');
        const day = container.querySelector('.plan-week-day-column');
        if (!gutter || !day || typeof ResizeObserver === 'undefined') return;
        weekHourGutterObserver = new ResizeObserver(() => {
            const grid = container.querySelector('.plan-calendar-grid.plan-week-grid');
            if (grid) setWeekDayStep(grid);
            alignWeekHourGutter();
            if (grid) setWeekStickyTops(grid);
        });
        weekHourGutterObserver.observe(day);
        weekHourGutterObserver.observe(gutter);
        // The rows that stay in view: a new height moves the ones under it.
        day.querySelectorAll('.plan-week-day-header, .plan-week-roadmap-space, .plan-week-events-space, .plan-week-day-goals, .plan-week-allday-row')
            .forEach(el => weekHourGutterObserver.observe(el));
    }

    // One day and the gap after it, worked out from the grid's width, the
    // way the grid's columns are. The days at the sides are moved by this
    // (plan.css). It was "-100% - 12px" of the day itself, and WebKit (the
    // Mac app) takes 100% of a transform as the day's width rounded to a
    // whole pixel: the week stood 3px to the right, and the last day's edge
    // was cut off. Measured from the cards (drawWeekGoalBridges), it would
    // come one frame late.
    //
    // The columns get the same width in pixels, from the same number. With
    // "calc(100% …)" for the columns, the grid used its exact width and the
    // step its width rounded to a pixel: the days stood a part of a pixel
    // off where a scroll left them, and at rest they jumped back.
    let weekColumnCount = 0;
    function setWeekDayStep(grid) {
        if (!grid.classList.contains('plan-week-grid--carousel')) return;
        const width = grid.clientWidth;
        if (!width) return;
        const shown = weekVisibleDays();
        const day = (width - WEEK_GUTTER - shown * WEEK_DAY_GAP) / shown;
        const columns = `${WEEK_GUTTER}px repeat(${weekColumnCount}, ${day}px)`;
        if (grid.style.gridTemplateColumns !== columns) grid.style.gridTemplateColumns = columns;
        grid.style.setProperty('--week-day-step', `${day + WEEK_DAY_GAP}px`);
        weekStepCache = day + WEEK_DAY_GAP;
    }

    function alignWeekHourGutter() {
        // The gutter's head is as tall as a day's, so the names of the rows
        // (Roadmap, Due) stand level with their rows.
        const head = container.querySelector('.plan-week-day-column .plan-week-day-header');
        const headSpacer = container.querySelector('.plan-week-time-gutter-header');
        if (head && headSpacer) headSpacer.style.minHeight = `${head.offsetHeight}px`;
        const hours = container.querySelector('.plan-week-time-hours');
        const grid = container.querySelector('.plan-week-time-grid');
        if (!hours || !grid) return;
        hours.style.marginTop = '';
        const shift = rectOf(grid).top - rectOf(hours).top;
        if (Math.abs(shift) >= 0.5) hours.style.marginTop = `${shift}px`;
    }

    function syncWeekGoalRowHeights() {
        syncWeekAllDayRows();
        const dayGoalRows = container.querySelectorAll('.plan-week-day-goals');
        const spacer = container.querySelector('.plan-week-day-goals-spacer');
        if (!spacer) return;

        dayGoalRows.forEach((row) => {
            row.style.minHeight = '';
            row.classList.remove('plan-week-day-goals--synced');
        });

        if (!weekHasPlacedGoals()) {
            spacer.style.display = 'none';
            spacer.style.minHeight = '';
            return;
        }

        let maxHeight = 0;
        dayGoalRows.forEach((row) => {
            if (row.querySelector('.plan-week-goal-pill')) {
                maxHeight = Math.max(maxHeight, row.offsetHeight);
            }
        });

        if (maxHeight <= 0) return;

        spacer.style.display = 'block';
        spacer.style.minHeight = `${maxHeight}px`;

        dayGoalRows.forEach((row) => {
            row.classList.add('plan-week-day-goals--synced');
            row.style.minHeight = `${maxHeight}px`;
        });
    }

    function clearWeekGoalDropHighlight() {
        setWeekGoalDropHighlight(null);
    }

    // ------------------------------------------------------------------
    // Goals and tasks at a time of the day, in the week view.
    //
    // A goal or a task that is dropped in the time grid becomes a block. The
    // block can be moved, to another time and another day, and its top and
    // bottom edges set the start and the end. A task starts with its own
    // duration. A block is never shorter than its words. A drop on the day
    // row or on the goals bar takes the hours away again.
    // ------------------------------------------------------------------
    const WEEK_BLOCK_SNAP_MINUTES = 15;
    const WEEK_BLOCK_SHORTEST_MINUTES = 15;
    const WEEK_GOAL_DEFAULT_MINUTES = 60;
    const WEEK_TASK_DEFAULT_MINUTES = 30;
    let weekBlockGhostEl = null;

    // Which notes the reader has on (their group, their calendars). Set by
    // renderFreeformElements, and read again when only the blocks are drawn.
    let weekNotesVisible = () => true;
    const WEEK_NOTE_DEFAULT_MINUTES = 60;

    // A note that the reader wrote, and not an event of a linked calendar.
    function isOwnNote(note) {
        return Boolean(note) && note.source !== 'calendar' && !note.isCalendarEvent;
    }

    function findOwnNote(noteId) {
        return freeformNotes.find((note) => note.id === noteId && isOwnNote(note)) || null;
    }

    function noteHasTime(note) {
        return !note.isAllDay && Number.isFinite(note.startMinutes) && Number.isFinite(note.endMinutes);
    }

    function goalHasTime(goal) {
        return Number.isFinite(goal.startMinutes) && Number.isFinite(goal.endMinutes);
    }

    function goalDurationMinutes(goal) {
        return goalHasTime(goal) ? goal.endMinutes - goal.startMinutes : WEEK_GOAL_DEFAULT_MINUTES;
    }

    function weekGridRange() {
        return { start: WEEK_VIEW_START_HOUR * 60, end: (WEEK_VIEW_END_HOUR + 1) * 60 };
    }

    function snapWeekMinutes(minutes) {
        return Math.round(minutes / WEEK_BLOCK_SNAP_MINUTES) * WEEK_BLOCK_SNAP_MINUTES;
    }

    // "08:45 – 09:00": both ends with their minutes, so a block reads the same at each size.
    function formatWeekBlockHours(startMinutes, endMinutes) {
        return `${formatClock(startMinutes)} – ${formatClock(endMinutes)}`;
    }

    function weekMinutesToTop(minutes) {
        return ((minutes - weekGridRange().start) / 60) * WEEK_VIEW_HOUR_HEIGHT;
    }

    /*
      The bottom of the rows over the hours in a day's column (its name, the
      Roadmap, All-day, the goals, Due). They stay in view while the hours
      scroll under them (see weekStickyTops), so a point above this line is
      on those rows, even where the scrolled hours are behind them.
    */
    function weekRowsBottom(col) {
        let bottom = -Infinity;
        col.querySelectorAll(
            '.plan-week-day-header, .plan-week-roadmap-space, .plan-week-events-space, ' +
            '.plan-week-day-goals, .plan-week-allday-row'
        ).forEach((el) => {
            const r = rectOf(el);
            if (r.height > 0) bottom = Math.max(bottom, r.bottom);
        });
        return bottom;
    }

    // The day and the time under the pointer, or null when it is not over a
    // time grid, or is over the rows that cover the grid's top.
    function findWeekTimeDropTarget(clientX, clientY) {
        const range = weekGridRange();
        for (const grid of container.querySelectorAll('.plan-week-time-grid')) {
            const rect = rectOf(grid);
            if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) continue;
            const col = grid.closest('.plan-week-day-column');
            if (col && clientY < weekRowsBottom(col)) return null;
            const raw = range.start + ((clientY - rect.top) / WEEK_VIEW_HOUR_HEIGHT) * 60;
            const minutes = Math.min(Math.max(snapWeekMinutes(raw), range.start), range.end - WEEK_BLOCK_SHORTEST_MINUTES);
            return { dateKey: grid.dataset.dateKey, minutes, grid };
        }
        return null;
    }

    // A pale block where the dragged thing will land. `like` is the dragged
    // event's block: the pale block takes that event's colours, so it is
    // clear which calendar's event moves. Goals and tasks keep the green.
    function showWeekBlockGhost(target, durationMinutes, grabOffsetMinutes = 0, like = null) {
        if (!target) {
            weekBlockGhostEl?.remove();
            weekBlockGhostEl = null;
            return;
        }
        if (!weekBlockGhostEl) {
            weekBlockGhostEl = document.createElement('div');
            weekBlockGhostEl.className = 'plan-week-block plan-week-block--ghost';
        }
        const range = weekGridRange();
        const start = Math.min(Math.max(target.minutes - grabOffsetMinutes, range.start), range.end - WEEK_BLOCK_SHORTEST_MINUTES);
        const end = Math.min(start + durationMinutes, range.end);
        weekBlockGhostEl.style.top = `${weekMinutesToTop(start)}px`;
        weekBlockGhostEl.style.height = `${Math.max(weekMinutesToTop(end) - weekMinutesToTop(start), 12)}px`;
        weekBlockGhostEl.textContent = formatWeekBlockHours(start, (start + durationMinutes) % (24 * 60));
        // `like` is an element, or colours read from one earlier.
        const look = like ? (like instanceof Element ? getComputedStyle(like) : like) : null;
        weekBlockGhostEl.style.borderColor = look ? look.borderTopColor : '';
        weekBlockGhostEl.style.background = look ? `color-mix(in srgb, ${look.backgroundColor} 45%, transparent)` : '';
        weekBlockGhostEl.style.color = look ? look.color : '';
        if (weekBlockGhostEl.parentElement !== target.grid) target.grid.appendChild(weekBlockGhostEl);
    }

    function weekItemDuration(item) {
        if (item.kind === 'note') {
            const note = findOwnNote(item.id);
            return note && noteHasTime(note) ? note.endMinutes - note.startMinutes : WEEK_NOTE_DEFAULT_MINUTES;
        }
        if (item.kind === 'goal') {
            const goal = findVisibleGoal(item.id);
            return goal ? goalDurationMinutes(goal) : WEEK_GOAL_DEFAULT_MINUTES;
        }
        const time = taskTimeOf(item.id);
        if (time) return time.endMinutes - time.startMinutes;
        const task = calendarTasks.find((t) => t.id === item.id);
        return (task && task.minutes) || WEEK_TASK_DEFAULT_MINUTES;
    }

    // Drawn again in the same frame: renderCalendar empties the grid, and the
    // events and notes come back only with renderFreeformElements. Left to
    // scheduleLayoutRefresh, they were gone for 50 ms, and the calendar
    // flashed each time a task was added, ticked or deleted.
    function rerenderWeek() {
        renderCalendar();
        renderFreeformElements();
        renderWeekGoals();
        scheduleLayoutRefresh();
    }

    // Put a goal or a task at a time. `minutes` is where its top goes.
    function placeWeekItemAtTime(item, dateKey, minutes) {
        const range = weekGridRange();
        const duration = Math.max(weekItemDuration(item), WEEK_BLOCK_SHORTEST_MINUTES);
        const start = Math.min(Math.max(snapWeekMinutes(minutes), range.start), range.end - WEEK_BLOCK_SHORTEST_MINUTES);
        const end = Math.min(start + duration, range.end);

        if (item.kind === 'goal') {
            const goal = findVisibleGoal(item.id);
            if (!goal) return;
            goal.dateKey = dateKey;
            goal.startMinutes = start;
            goal.endMinutes = end;
            // A goal at a time of the day is a block on that day alone.
            delete goal.spanDays;
            rehomeGoal(goal);
            saveWeekGoals();
            renderWeekGoals();
            return;
        }

        if (item.kind === 'note') {
            const note = findOwnNote(item.id);
            if (!note) return;
            pushHistory();
            note.dateKey = dateKey;
            note.startMinutes = start;
            note.endMinutes = end;
            note.isAllDay = false;
            saveData();
            renderFreeformElements();
            return;
        }

        const task = calendarTasks.find((t) => t.id === item.id);
        if (!task) return;
        keepOldTaskTime(task.id, start, end);
        putTaskTime(task, dateKey, start, null);
        rerenderWeek();
    }

    // A task shows on its due day. Another day means another due date, and
    // that is the host's to write. With no host for it, the task stays.
    function moveTaskToDay(task, dateKey) {
        if (!dateKey || task.dateKey === dateKey || !changeTaskDue) return;
        task.dateKey = dateKey;
        Promise.resolve(changeTaskDue(task.id, dateKey)).catch((err) => {
            console.error('[Plan] Could not change the due date of the task:', err);
        });
    }

    function takeWeekItemTimeAway(item, dateKey) {
        if (item.kind === 'goal') {
            moveWeekGoal(item.id, dateKey);
            return;
        }
        if (item.kind === 'note') {
            const note = findOwnNote(item.id);
            if (!note || !dateKey) return;
            pushHistory();
            note.dateKey = dateKey;
            note.startMinutes = null;
            note.endMinutes = null;
            saveData();
            renderFreeformElements();
            return;
        }
        const task = calendarTasks.find((t) => t.id === item.id);
        if (!task) return;
        const hadTime = Boolean(taskTimeOf(task.id));
        dropOldTaskTime(task.id);
        // A task with no time, put on another day: the day alone, as before.
        if (hadTime || task.startMinutes != null) putTaskTime(task, dateKey, null, null);
        else moveTaskToDay(task, dateKey);
        rerenderWeek();
    }

    // The day whose header, day row or all-day row is under the pointer.
    /** The All-day band of a day in the week: over the day's Due row. */
    function findWeekAllDayBandTarget(clientX, clientY) {
        const dateKey = weekDayKeyAtX(clientX);
        const column = dateKey && container.querySelector(`.plan-week-day-column[data-date-key="${dateKey}"]`);
        const due = column && column.querySelector('.plan-week-allday-row');
        if (!column || !due) return null;
        const top = rectOf(column).top;
        const bottom = rectOf(due).top;
        if (clientY < top - 4 || clientY >= bottom) return null;
        const col = rectOf(column);
        return { dateKey, anchor: { left: toScreen(col.left), right: toScreen(col.right), top: toScreen(top), bottom: toScreen(bottom) } };
    }

    function findWeekDayRowTarget(clientX, clientY) {
        for (const col of container.querySelectorAll('.plan-week-day-column')) {
            const grid = col.querySelector('.plan-week-time-grid');
            const colRect = rectOf(col);
            const gridTop = grid ? rectOf(grid).top : colRect.bottom;
            const rowsBottom = Math.max(gridTop, weekRowsBottom(col));
            if (clientX >= colRect.left && clientX <= colRect.right && clientY >= colRect.top && clientY < rowsBottom) {
                return { dateKey: col.dataset.dateKey, element: col.querySelector('.plan-week-allday-row') };
            }
        }
        return null;
    }

    // A note open for its words when a drag or a resize starts is closed
    // first. While it was open, every re-draw waited for the writing to end
    // (readerIsWriting), so the moved note stayed where it was until the
    // reader clicked somewhere else. Its words are kept as they are typed.
    function stopWritingIn(el) {
        el.querySelectorAll('[contenteditable="true"]').forEach((textEl) => {
            textEl.blur();
            textEl.setAttribute('contenteditable', 'false');
        });
    }

    /*
     * A task dragged in the row of a day takes a place among that day's
     * tasks: the place is where the pointer is, between two of them. A line
     * shows it. The ids come in the new order, with the task in them.
     */
    function weekRowTaskOrder(row, taskId, y) {
        const chips = [...row.querySelectorAll('.plan-week-allday-item.calendar-task[data-task-id]')]
            .filter((chip) => chip.dataset.taskId !== taskId);
        let at = chips.length;
        for (let i = 0; i < chips.length; i++) {
            const r = rectOf(chips[i]);
            if (y < r.top + r.height / 2) {
                at = i;
                break;
            }
        }
        const ids = chips.map((chip) => chip.dataset.taskId);
        ids.splice(at, 0, taskId);
        return { ids, before: chips[at] || null, last: chips[chips.length - 1] || null };
    }

    let weekTaskDropLineEl = null;
    function showWeekTaskDropLine(row, place) {
        if (!row || !place) {
            weekTaskDropLineEl?.remove();
            weekTaskDropLineEl = null;
            return;
        }
        if (!weekTaskDropLineEl) {
            weekTaskDropLineEl = document.createElement('div');
            weekTaskDropLineEl.className = 'plan-week-task-drop-line';
        }
        if (weekTaskDropLineEl.parentElement !== row) row.appendChild(weekTaskDropLineEl);
        // In the row's own pixels, so a zoom does not move it.
        const top = place.before
            ? place.before.offsetTop - 3
            : place.last
                ? place.last.offsetTop + place.last.offsetHeight + 2
                : 4;
        weekTaskDropLineEl.style.top = `${top}px`;
    }

    // The tasks in a day's row, put in the order given without a new draw.
    // Answers false when the row does not show each of them.
    function moveWeekRowTasks(dateKey, ids) {
        const row = container.querySelector(`.plan-week-allday-row[data-date-key="${dateKey}"]`);
        if (!row) return false;
        const chips = new Map(
            [...row.querySelectorAll('.plan-week-allday-item.calendar-task[data-task-id]')]
                .map((chip) => [chip.dataset.taskId, chip]),
        );
        if (chips.size !== ids.length || !ids.every((id) => chips.has(id))) return false;
        const place = document.createComment('');
        row.insertBefore(place, chips.values().next().value);
        ids.forEach((id) => row.insertBefore(chips.get(id), place));
        place.remove();
        return true;
    }

    // The tasks of the day in the order given, here at once; the host writes it.
    function reorderWeekDay(dateKey, ids) {
        if (!reorderDayTasks) return;
        calendarTasks = withDayOrder(calendarTasks, ids);
        // What the host gives next is compared with the tasks as they are now.
        calendarTasksKey = tasksKey(calendarTasks);
        holdDayOrder(dateKey, ids);
        // The tasks of the row alone are moved; the week is not drawn again.
        if (!moveWeekRowTasks(dateKey, ids)) rerenderWeek();
        Promise.resolve(reorderDayTasks(dateKey, ids)).catch((err) => {
            console.error('[Plan] Could not write the order of the tasks:', err);
        });
    }

    // For the host: a task it has just made from an event dropped on a day's
    // Due row. It goes first among the day's tasks, as a task taken out of
    // the hours does, so the reader sees that it landed there. The host
    // gives the task a moment later (setTasks); the wish waits for it, for
    // a few seconds at most.
    const tasksToPutFirst = new Map();
    const PUT_FIRST_WAIT_MS = 10000;

    function putTaskFirst(taskId, dateKey) {
        if (!taskId || !dateKey) return;
        const id = String(taskId);
        clearTimeout(tasksToPutFirst.get(id)?.timer);
        const timer = setTimeout(() => tasksToPutFirst.delete(id), PUT_FIRST_WAIT_MS);
        tasksToPutFirst.set(id, { dateKey: String(dateKey), timer });
        putWaitingTasksFirst();
    }

    function putWaitingTasksFirst() {
        if (!isInitialized || !reorderDayTasks) return;
        tasksToPutFirst.forEach((wish, id) => {
            const task = calendarTasksById.get(id);
            if (!task || task.dateKey !== wish.dateKey) return;
            clearTimeout(wish.timer);
            tasksToPutFirst.delete(id);
            // The day's row, as a drop in it reads it (startWeekBlockDrag).
            const ids = calendarTasks
                .filter((t) => t.dateKey === wish.dateKey && !taskTimeOf(t.id) && taskShown(t))
                .map((t) => t.id);
            if (!ids.includes(id) || ids[0] === id) return;
            reorderWeekDay(wish.dateKey, [id, ...ids.filter((each) => each !== id)]);
        });
    }

    // Drag for a task in the all-day row, and for a block in the time grid.
    // `liftFrom`: the element to draw under the pointer while it is dragged,
    // when that is not `el` itself (a task taken from the list of its day is
    // drawn as its task in the week). `onDragStart`: called once it moves.
    function setupWeekBlockDrag(el, item, options = {}) {
        el.addEventListener('pointerdown', (event) => {
            if (event.button !== 0) return;
            if (event.target.closest('.plan-week-block-handle, .plan-week-goal-remove')) return;
            // Words that are being changed: the press is for the caret.
            if (event.target.closest('[contenteditable="true"]')) { event.stopPropagation(); return; }
            event.preventDefault();
            event.stopPropagation();
            startWeekBlockDrag(el, item, options, event);
        });
        // The canvas must not start a highlight under a block.
        el.addEventListener('mousedown', (event) => event.stopPropagation());
    }

    // The drag of a block or a task in the week, from the press on. With
    // `carried`, the pointer is already moving it (a task taken out of the
    // host's list of a day): it is lifted at once, under the pointer.
    function startWeekBlockDrag(el, item, { onClick, liftFrom, onDragStart, carried } = {}, event) {
        {
            const startX = pointerX(event);
            const startY = pointerY(event);
            const isBlock = el.classList.contains('plan-week-block');
            // Where in the block the pointer took hold, so the block does not jump.
            const grabOffsetMinutes = isBlock
                ? snapWeekMinutes(((pointerY(event) - rectOf(el).top) / WEEK_VIEW_HOUR_HEIGHT) * 60)
                : 0;
            let dragging = false;
            let chip = null;
            const threshold = carried ? 0 : GOAL_DRAG_THRESHOLD_PX;
            // A task in the day's row is drawn under the pointer as itself,
            // held where it was taken, so it reads as this one task moving.
            const isTaskChip = !isBlock && el.classList.contains('calendar-task');
            // A task dropped in a day's row goes to the place it is dropped at.
            const taskOrdering = item.kind === 'task' && Boolean(reorderDayTasks);
            // A task taken out of the hours goes first in the row it is
            // dropped on, wherever the pointer is: the reader sees at the top
            // of the list that it landed there. The line shows it at the top.
            const rowOrderY = (y) => (isBlock && item.kind === 'task' ? -Infinity : y);
            let held = isTaskChip && !carried ? { x: startX - rectOf(el).left, y: startY - rectOf(el).top } : null;
            // A task that can be an event: over the All-day band it shows
            // as a bar there, and dropped there the host makes the event.
            const canBeEvent = item.kind === 'task' && Boolean(taskToEvent) && Boolean(canTaskBeEvent) && canTaskBeEvent(item.id);
            const bandOf = (x, y) => (canBeEvent ? findWeekAllDayBandTarget(x, y) : null);
            let bandKey = null;
            const markBand = (band) => {
                const key = band ? band.dateKey : null;
                if (key === bandKey) return;
                bandKey = key;
                const task = calendarTasks.find((t) => t.id === item.id);
                weekAllDayDrop = key ? { dateKey: key, title: task ? task.name : '', color: null } : null;
                drawWeekAllDay();
            };

            const cleanup = () => {
                isWeekGoalDragInProgress = false;
                document.removeEventListener('pointermove', onMove);
                document.removeEventListener('pointerup', onUp);
                document.removeEventListener('pointercancel', onUp);
                chip?.remove();
                el.classList.remove('plan-week-block--source-hidden');
                showWeekTaskDropLine(null);
                showWeekBlockGhost(null);
                clearWeekGoalDropHighlight();
                markBand(null);
            };

            const onMove = (moveEvent) => {
                if (!dragging) {
                    if (Math.hypot(pointerX(moveEvent) - startX, pointerY(moveEvent) - startY) < threshold) return;
                    dragging = true;
                    isWeekGoalDragInProgress = true;
                    stopWritingIn(el);
                    const lifted = liftFrom ? liftFrom() : (isTaskChip ? el : null);
                    if (lifted) {
                        chip = weekTaskDragCopy(lifted);
                        if (!held) {
                            // Held near its left end, as a task is taken.
                            const r = rectOf(lifted);
                            held = { x: Math.min(24, r.width / 2), y: r.height / 2 };
                        }
                        container.appendChild(chip);
                    } else {
                        chip = document.createElement('div');
                        chip.className = 'plan-week-drag-chip';
                        chip.textContent = el.dataset.dragLabel || el.textContent;
                        document.body.appendChild(chip);
                    }
                    el.classList.add('plan-week-block--source-hidden');
                    if (onDragStart) onDragStart();
                }
                moveEvent.preventDefault();
                if (held) {
                    // In the calendar, so in its own (unzoomed) pixels.
                    chip.style.left = `${pointerX(moveEvent) - held.x}px`;
                    chip.style.top = `${pointerY(moveEvent) - held.y}px`;
                } else {
                    // The label is on the body, outside the zoomed shell: screen pixels.
                    chip.style.left = `${moveEvent.clientX + 10}px`;
                    chip.style.top = `${moveEvent.clientY + 10}px`;
                }
                const band = bandOf(pointerX(moveEvent), pointerY(moveEvent));
                markBand(band);
                const timeTarget = band ? null : findWeekTimeDropTarget(pointerX(moveEvent), pointerY(moveEvent));
                showWeekBlockGhost(timeTarget, weekItemDuration(item), grabOffsetMinutes);
                const rowTarget = timeTarget || band ? null : findWeekDayRowTarget(pointerX(moveEvent), pointerY(moveEvent));
                setWeekGoalDropHighlight(rowTarget?.element || null);
                showWeekTaskDropLine(
                    taskOrdering && rowTarget?.element,
                    taskOrdering && rowTarget?.element && weekRowTaskOrder(rowTarget.element, item.id, rowOrderY(pointerY(moveEvent)))
                );
            };

            const onUp = (upEvent) => {
                if (dragging) {
                    upEvent.preventDefault();
                    const band = bandOf(pointerX(upEvent), pointerY(upEvent));
                    if (band) {
                        cleanup();
                        taskToEvent(item.id, band.dateKey, band.anchor);
                        return;
                    }
                    const timeTarget = findWeekTimeDropTarget(pointerX(upEvent), pointerY(upEvent));
                    const rowTarget = timeTarget ? null : findWeekDayRowTarget(pointerX(upEvent), pointerY(upEvent));
                    const barTarget = timeTarget || rowTarget || item.kind !== 'goal'
                        ? null
                        : findWeekGoalDropTarget(pointerX(upEvent), pointerY(upEvent));
                    const order = taskOrdering && rowTarget?.element
                        ? weekRowTaskOrder(rowTarget.element, item.id, rowOrderY(pointerY(upEvent))).ids
                        : null;
                    cleanup();
                    if (timeTarget) placeWeekItemAtTime(item, timeTarget.dateKey, timeTarget.minutes - grabOffsetMinutes);
                    else if (rowTarget) {
                        const task = item.kind === 'task' ? calendarTasks.find((t) => t.id === item.id) : null;
                        const before = task
                            ? calendarTasks.filter((t) => t.dateKey === rowTarget.dateKey && !taskTimeOf(t.id) && taskShown(t)).map((t) => t.id).join()
                            : '';
                        // A task of this row put at another place in it:
                        // only the order changes, and nothing else is drawn.
                        const stays = task && task.dateKey === rowTarget.dateKey
                            && task.startMinutes == null && !taskTimeOf(task.id);
                        if (!stays) takeWeekItemTimeAway(item, rowTarget.dateKey);
                        if (order && order.join() !== before) reorderWeekDay(rowTarget.dateKey, order);
                    }
                    else if (barTarget) takeWeekItemTimeAway(item, barTarget.dateKey);
                    return;
                }
                cleanup();
                if (onClick) onClick(upEvent);
            };

            document.addEventListener('pointermove', onMove);
            document.addEventListener('pointerup', onUp);
            document.addEventListener('pointercancel', onUp);
            if (carried) onMove(event);
        }
    }

    // A task the host's list of a day carried out of the list: the
    // Calendar takes the drag over from here, to another day or a time.
    // Answers whether it could (the task must be in the week on show).
    function carryTask(taskId, clientX, clientY) {
        const chip = weekTaskChipOf(taskId);
        if (!chip || !changeTaskDue) return false;
        const at = { clientX, clientY, preventDefault() {}, target: chip };
        startWeekBlockDrag(chip, { kind: 'task', id: taskId }, { liftFrom: () => chip, carried: true }, at);
        return true;
    }

    /**
     * A copy of a task in a day's row, to follow the pointer: the same chip,
     * lifted. In a row of its own, so the row's rules for a task apply to it.
     */
    function weekTaskDragCopy(el) {
        const row = document.createElement('div');
        row.className = 'plan-week-allday-row plan-week-drag-copy';
        row.style.width = `${rectOf(el).width}px`;
        const copy = el.cloneNode(true);
        copy.classList.remove('plan-week-block--source-hidden');
        copy.removeAttribute('title');
        row.appendChild(copy);
        return row;
    }

    // The top and the bottom edge of a block set its start and its end.
    function setupWeekBlockResize(handle, blockEl, item, edge) {
        handle.addEventListener('pointerdown', (event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            const grid = blockEl.parentElement;
            const range = weekGridRange();
            const time = currentWeekItemTime(item);
            if (!grid || !time) return;
            let { startMinutes, endMinutes } = time;
            const from = { startMinutes, endMinutes, y: pointerY(event) };
            isWeekGoalDragInProgress = true;
            stopWritingIn(blockEl);

            // By how far the pointer went, not by where it is: a short block is
            // drawn taller than its hours, so its bottom edge is not at its end.
            const onMove = (moveEvent) => {
                moveEvent.preventDefault();
                const moved = snapWeekMinutes(((pointerY(moveEvent) - from.y) / WEEK_VIEW_HOUR_HEIGHT) * 60);
                if (edge === 'top') {
                    startMinutes = Math.min(Math.max(from.startMinutes + moved, range.start), endMinutes - WEEK_BLOCK_SHORTEST_MINUTES);
                } else {
                    endMinutes = Math.max(Math.min(from.endMinutes + moved, range.end), startMinutes + WEEK_BLOCK_SHORTEST_MINUTES);
                }
                sizeWeekBlock(blockEl, startMinutes, endMinutes);
            };
            const onUp = () => {
                isWeekGoalDragInProgress = false;
                document.removeEventListener('pointermove', onMove);
                document.removeEventListener('pointerup', onUp);
                document.removeEventListener('pointercancel', onUp);
                setWeekItemTime(item, startMinutes, endMinutes);
            };
            document.addEventListener('pointermove', onMove);
            document.addEventListener('pointerup', onUp);
            document.addEventListener('pointercancel', onUp);
        });
        handle.addEventListener('mousedown', (event) => event.stopPropagation());
    }

    function currentWeekItemTime(item) {
        if (item.kind === 'note') {
            const note = findOwnNote(item.id);
            return note && noteHasTime(note) ? { startMinutes: note.startMinutes, endMinutes: note.endMinutes } : null;
        }
        if (item.kind === 'goal') {
            const goal = findVisibleGoal(item.id);
            return goal && goalHasTime(goal) ? { startMinutes: goal.startMinutes, endMinutes: goal.endMinutes } : null;
        }
        return taskTimeOf(item.id);
    }

    function setWeekItemTime(item, startMinutes, endMinutes) {
        if (item.kind === 'note') {
            const note = findOwnNote(item.id);
            if (!note) return;
            pushHistory();
            note.startMinutes = startMinutes;
            note.endMinutes = endMinutes;
            saveData();
            renderWeekBlocks();
            return;
        }
        if (item.kind === 'goal') {
            const goal = findVisibleGoal(item.id);
            if (!goal) return;
            goal.startMinutes = startMinutes;
            goal.endMinutes = endMinutes;
            saveWeekGoals();
        } else {
            // A new length is the task's new Duration; a new start alone is not.
            const was = taskTimeOf(item.id);
            const length = endMinutes - startMinutes;
            const sized = !was || was.endMinutes - was.startMinutes !== length;
            keepOldTaskTime(item.id, startMinutes, endMinutes);
            const task = calendarTasksById.get(item.id);
            if (task) putTaskTime(task, null, startMinutes, sized ? length : null);
        }
        renderWeekBlocks();
    }

    // The place, the height and the hours of a block. A goal and a task are as
    // tall as their time, as an event is: the name keeps to the lines there is
    // room for, and the hours show when a line is left. Made taller for its
    // words, a task of half an hour looked like one of a whole hour. The
    // reader's own note has no box to be too short, and grows with its words.
    function sizeWeekBlock(el, startMinutes, endMinutes) {
        el.style.top = `${weekMinutesToTop(startMinutes)}px`;
        el.style.height = `${weekMinutesToTop(endMinutes) - weekMinutesToTop(startMinutes)}px`;
        const timeEl = el.querySelector('.plan-week-block-time');
        if (timeEl) timeEl.textContent = formatWeekBlockHours(startMinutes, endMinutes);
        if (!el.classList.contains('plan-week-block--note')) {
            fitWeekBlockWords(el, timeEl);
            return;
        }
        if (el.isConnected && el.scrollHeight > el.clientHeight + 1) {
            el.style.height = `${el.scrollHeight + 2}px`;
        }
    }

    // The line height and the padding with the border of a block (plan.css).
    const WEEK_BLOCK_LINE = 14;
    const WEEK_BLOCK_CHROME = 11;
    const WEEK_BLOCK_CHROME_SHORT = 2;
    // One line of words: a quarter of an hour alone is too thin to read.
    const WEEK_BLOCK_LEAST = WEEK_BLOCK_LINE + WEEK_BLOCK_CHROME_SHORT;

    function fitWeekBlockWords(el, timeEl) {
        const titleEl = el.querySelector('.plan-week-block-title');
        if (!titleEl) return;
        const height = Math.max(parseFloat(el.style.height) || 0, WEEK_BLOCK_LEAST);
        el.style.height = `${height}px`;
        const short = height < WEEK_BLOCK_CHROME + WEEK_BLOCK_LINE;
        el.classList.toggle('plan-week-block--short', short);
        const room = height - (short ? WEEK_BLOCK_CHROME_SHORT : WEEK_BLOCK_CHROME);
        const lines = Math.max(1, Math.floor(room / WEEK_BLOCK_LINE));
        titleEl.style.webkitLineClamp = String(lines);
        titleEl.classList.toggle('plan-week-block-title--one-line', lines === 1);
        titleEl.style.marginTop = short ? `${Math.floor((room - WEEK_BLOCK_LINE) / 2)}px` : '';
        if (!timeEl) return;
        const used = el.isConnected ? Math.max(1, Math.round(titleEl.offsetHeight / WEEK_BLOCK_LINE)) : 1;
        timeEl.style.display = used >= lines ? 'none' : '';
    }

    function createWeekBlock(item, label, startMinutes, endMinutes, iconEl) {
        const el = document.createElement('div');
        el.className = `plan-week-block plan-week-block--${item.kind}`;
        el.dataset.dragLabel = label;
        if (item.kind === 'note') el.dataset.noteId = item.id;
        if (item.kind === 'goal') el.dataset.goalId = item.id;
        el.title = tx('Drag to move. Drag the top or the bottom edge to change the time.', 'Træk for at flytte. Træk i den øverste eller nederste kant for at ændre tiden.');

        const top = document.createElement('div');
        top.className = 'plan-week-block-handle plan-week-block-handle--top';
        const bottom = document.createElement('div');
        bottom.className = 'plan-week-block-handle plan-week-block-handle--bottom';

        const titleEl = document.createElement('div');
        titleEl.className = 'plan-week-block-title';
        if (iconEl) titleEl.appendChild(iconEl);
        titleEl.appendChild(document.createTextNode(label));
        const timeEl = document.createElement('div');
        timeEl.className = 'plan-week-block-time';

        el.appendChild(top);
        el.appendChild(titleEl);
        el.appendChild(timeEl);
        el.appendChild(bottom);
        setupWeekBlockResize(top, el, item, 'top');
        setupWeekBlockResize(bottom, el, item, 'bottom');
        return el;
    }

    function renderWeekBlocks() {
        if (!container || calendarViewMode !== 'week') return;
        // Not the box where the reader types: a re-draw of the blocks must not take the caret away.
        container.querySelectorAll('.plan-week-block:not(.plan-week-block--ghost):not(.plan-week-block--writing)').forEach((el) => el.remove());
        const range = weekGridRange();
        const draw = (item, dateKey, label, time, iconEl, onClick) => {
            const grid = container.querySelector(`.plan-week-time-grid[data-date-key="${dateKey}"]`);
            if (!grid) return null;
            const start = Math.min(Math.max(time.startMinutes, range.start), range.end - WEEK_BLOCK_SHORTEST_MINUTES);
            const end = Math.min(Math.max(time.endMinutes, start + WEEK_BLOCK_SHORTEST_MINUTES), range.end);
            const el = createWeekBlock(item, label, start, end, iconEl);
            grid.appendChild(el);
            sizeWeekBlock(el, start, end);
            setupWeekBlockDrag(el, item, { onClick });
            return el;
        };

        getVisibleGoals().forEach((goal) => {
            if (!goal.dateKey || !goalHasTime(goal)) return;
            draw({ kind: 'goal', id: goal.id }, goal.dateKey, goal.text, goal, null, () => startEditingWeekGoal(goal.id));
        });
        freeformNotes.filter(weekNotesVisible).forEach((note) => {
            if (!isOwnNote(note) || !note.dateKey || !noteHasTime(note)) return;
            const noteEl = draw({ kind: 'note', id: note.id }, note.dateKey, noteDisplayText(note), note, null,
                (event) => selectWeekNote(note, noteEl?.querySelector('.plan-week-block-title'), event));
            if (noteEl) dressWeekNoteText(noteEl.querySelector('.plan-week-block-title'), note);
        });
        calendarTasks.forEach((task) => {
            const time = taskTimeOf(task.id);
            if (!time || !taskShown(task)) return;
            let blockEl = null;
            blockEl = draw({ kind: 'task', id: task.id }, task.dateKey, task.name, time, createTaskIcon(task), () => {
                if (openTask && blockEl) openTaskCard(task.id, taskAnchorOf(blockEl));
            });
            blockEl?.classList.toggle('is-done', task.completed);
            if (blockEl && openTask) blockEl.title = `${blockEl.title} Click to open.`;
        });
        layoutWeekOverlaps();
    }

    /*
     * Things at the same time in a day stand side by side, as in Apple's
     * calendar: the events and blocks that overlap make a group, each takes
     * the first column free at its start, and the group's columns share the
     * day's width. A thing grows to the right over the columns that are
     * free for all of its time. Placed by what is drawn (top and height),
     * so a block made taller for its words counts as that tall.
     */
    function layoutWeekOverlaps() {
        if (!container) return;
        container.querySelectorAll('.plan-week-time-grid').forEach((grid) => {
            const items = Array.from(grid.children)
                .filter((el) => (el.classList.contains('plan-week-event') && !el.classList.contains('hidden')) ||
                    (el.classList.contains('plan-week-block') && !el.classList.contains('plan-week-block--ghost')))
                .map((el) => {
                    const top = parseFloat(el.style.top) || 0;
                    return { el, top, bottom: top + el.offsetHeight, column: 0 };
                })
                .sort((a, b) => a.top - b.top || b.bottom - a.bottom);

            const place = (group) => {
                const columns = [];   // per column, the things in it
                group.forEach((item) => {
                    let column = columns.findIndex((things) => things.every((other) => other.bottom <= item.top));
                    if (column === -1) column = columns.push([]) - 1;
                    columns[column].push(item);
                    item.column = column;
                });
                const count = columns.length;
                group.forEach((item) => {
                    const { el } = item;
                    if (count === 1) {
                        el.style.left = '';
                        el.style.right = '';
                        el.style.width = '';
                        return;
                    }
                    let span = 1;
                    while (item.column + span < count &&
                        columns[item.column + span].every((other) => other.bottom <= item.top || other.top >= item.bottom)) {
                        span += 1;
                    }
                    const lastColumn = item.column + span === count;
                    el.style.left = `calc(4px + (100% - 8px) * ${item.column / count})`;
                    el.style.width = `calc((100% - 8px) * ${span / count}${lastColumn ? '' : ' - 2px'})`;
                    el.style.right = 'auto';
                });
            };

            // A group ends where nothing in it reaches the next thing's start.
            let group = [];
            let groupEnd = -Infinity;
            items.forEach((item) => {
                if (group.length && item.top >= groupEnd) {
                    place(group);
                    group = [];
                    groupEnd = -Infinity;
                }
                group.push(item);
                groupEnd = Math.max(groupEnd, item.bottom);
            });
            if (group.length) place(group);
        });
    }

    function setupWeekGoalPointerDrag(pill, goal) {
        pill.addEventListener('pointerdown', (event) => {
            if (event.button !== 0) return;
            if (event.target.closest('.plan-week-goal-remove')) return;

            event.preventDefault();
            event.stopPropagation();

            const startX = pointerX(event);
            const startY = pointerY(event);
            let dragging = false;
            let dragClone = null;

            const cleanup = () => {
                isWeekGoalDragInProgress = false;
                showWeekBlockGhost(null);
                document.removeEventListener('pointermove', onPointerMove);
                document.removeEventListener('pointerup', onPointerUp);
                document.removeEventListener('pointercancel', onPointerUp);
                dragClone?.remove();
                pill.classList.remove('plan-week-goal-pill--source-hidden');
                container.querySelectorAll('.plan-week-day-goals').forEach((row) => {
                    row.classList.remove('plan-week-goal-drop-active');
                });
                clearWeekGoalDropHighlight();
            };

            const onPointerMove = (moveEvent) => {
                const deltaX = pointerX(moveEvent) - startX;
                const deltaY = pointerY(moveEvent) - startY;

                if (!dragging) {
                    if (Math.hypot(deltaX, deltaY) < GOAL_DRAG_THRESHOLD_PX) return;

                    dragging = true;
                    isWeekGoalDragInProgress = true;
                    moveEvent.preventDefault();
                    moveEvent.stopPropagation();
                    pill.setPointerCapture(event.pointerId);

                    dragClone = pill.cloneNode(true);
                    dragClone.classList.add('plan-week-goal-pill--dragging');
                    dragClone.style.width = `${toScreen(pill.offsetWidth)}px`;
                    document.body.appendChild(dragClone);
                    pill.classList.add('plan-week-goal-pill--source-hidden');
                    container.querySelectorAll('.plan-week-day-goals').forEach((row) => {
                        row.classList.add('plan-week-goal-drop-active');
                    });
                }

                // The copy is on the body, outside the zoomed shell: screen pixels.
                dragClone.style.left = `${moveEvent.clientX - dragClone.offsetWidth / 2}px`;
                dragClone.style.top = `${moveEvent.clientY - dragClone.offsetHeight / 2}px`;

                const timeTarget = findWeekTimeDropTarget(pointerX(moveEvent), pointerY(moveEvent));
                showWeekBlockGhost(timeTarget, goalDurationMinutes(goal));
                const dropTarget = timeTarget ? null : findWeekGoalDropTarget(pointerX(moveEvent), pointerY(moveEvent));
                setWeekGoalDropHighlight(dropTarget?.element || null);
            };

            const onPointerUp = (upEvent) => {
                if (dragging) {
                    upEvent.preventDefault();
                    if (pill.hasPointerCapture?.(event.pointerId)) {
                        pill.releasePointerCapture(event.pointerId);
                    }
                    const timeTarget = findWeekTimeDropTarget(pointerX(upEvent), pointerY(upEvent));
                    const dropTarget = timeTarget ? null : findWeekGoalDropTarget(pointerX(upEvent), pointerY(upEvent));
                    if (timeTarget) {
                        placeWeekItemAtTime({ kind: 'goal', id: goal.id }, timeTarget.dateKey, timeTarget.minutes);
                    } else if (dropTarget) {
                        moveWeekGoal(goal.id, dropTarget.dateKey);
                    } else {
                        renderWeekGoals();
                    }
                } else if (!event.target.closest('.plan-week-goal-remove')) {
                    startEditingWeekGoal(goal.id);
                }

                cleanup();
            };

            document.addEventListener('pointermove', onPointerMove);
            document.addEventListener('pointerup', onPointerUp);
            document.addEventListener('pointercancel', onPointerUp);
        });

        pill.addEventListener('mousedown', (event) => {
            event.stopPropagation();
        });
    }

    // How many of a goal's linked tasks are done: { done, total }, over the
    // tasks that the board still has.
    function goalProgress(goal) {
        const ids = Array.isArray(goal.taskIds) ? goal.taskIds : [];
        const found = ids.map((id) => linkableTasks.find((t) => t.id === id)).filter(Boolean);
        return { done: found.filter((t) => t.completed).length, total: found.length };
    }

    // ------------------------------------------------------------------
    // Who a goal is for.
    //
    // A goal was for one person, and `assignee` held that person. A goal
    // can be for several now, and `assignees` holds them in the order they
    // were picked. `assignee` keeps the first of them, so a goal written
    // here still reads in an older copy of this script.
    // ------------------------------------------------------------------
    function goalAssigneeIds(goal) {
        if (!goal) return [];
        if (Array.isArray(goal.assignees)) {
            return [...new Set(goal.assignees.filter(Boolean).map(String))];
        }
        return goal.assignee ? [String(goal.assignee)] : [];
    }

    function goalPeopleOf(goal) {
        return goalAssigneeIds(goal)
            .map((id) => findGoalPerson(id))
            .filter(Boolean);
    }

    function setGoalAssignees(goal, ids) {
        const clean = [...new Set((ids || []).filter(Boolean).map(String))];
        if (clean.length > 1) goal.assignees = clean;
        else delete goal.assignees;
        goal.assignee = clean[0] || null;
    }

    // The people a goal is for, drawn as one row of faces.
    function goalPersonDots(people) {
        const row = document.createElement('span');
        row.className = 'plan-goal-person-dots';
        people.slice(0, 3).forEach((person) => row.appendChild(goalPersonDot(person)));
        if (people.length > 3) {
            const more = document.createElement('span');
            more.className = 'plan-goal-person-dot plan-goal-person-dot--more';
            more.textContent = `+${people.length - 3}`;
            more.title = people.slice(3).map((person) => person.name).join(', ');
            row.appendChild(more);
        }
        return row;
    }

    function goalPersonDot(person) {
        const dot = document.createElement('span');
        dot.className = 'plan-goal-person-dot';
        const letters = person.initials || (firstNameOf(person.name)[0] || '?').toUpperCase();
        dot.textContent = letters;
        if (person.colour) dot.style.background = person.colour;
        dot.title = person.name;
        if (person.photoUrl) {
            // A photo that will not load shows the letters, not a broken picture.
            const img = document.createElement('img');
            img.alt = '';
            img.src = person.photoUrl;
            img.addEventListener('error', () => { img.remove(); dot.textContent = letters; });
            dot.textContent = '';
            dot.appendChild(img);
        }
        return dot;
    }

    // A goal in the head of its day: who it is for, its words, and how many
    // of its linked tasks are done. A click opens its card, a drag takes it
    // to another day or to a time.
    // `edges` says which edges this pill can be pulled by: { start, end }.
    // A goal in the bar over the week has none, and a bar of a goal over
    // several days has one at each of its two ends only.
    function createWeekGoalPill(goal, edges) {
        const people = goalPeopleOf(goal);
        const pill = document.createElement('div');
        pill.className = 'plan-week-goal-pill';
        if (goal.id === editingGoalId) pill.classList.add('plan-week-goal-pill--editing');
        pill.dataset.goalId = goal.id;
        pill.setAttribute('role', 'button');
        pill.tabIndex = 0;
        pill.title = `${goal.text} — click to change, drag to move`;

        if (people.length) pill.appendChild(goalPersonDots(people));
        const textEl = document.createElement('span');
        textEl.className = 'plan-week-goal-pill-text';
        textEl.textContent = goal.text;
        pill.appendChild(textEl);

        const progress = goalProgress(goal);
        if (progress.total > 0) {
            const count = document.createElement('span');
            count.className = 'plan-week-goal-pill-progress';
            if (progress.done === progress.total) count.classList.add('is-done');
            count.textContent = `${progress.done}/${progress.total}`;
            pill.appendChild(count);
        }

        if (edges && edges.start) pill.appendChild(createWeekGoalEdge(goal, 'start'));
        if (edges && edges.end) pill.appendChild(createWeekGoalEdge(goal, 'end'));

        setupWeekGoalPointerDrag(pill, goal);
        pill.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                startEditingWeekGoal(goal.id);
            }
        });
        return pill;
    }

    /**
     * The pieces of a goal that cross the gaps between the day cards.
     *
     * A day card cuts off everything that crosses its edge, so the bar of a
     * goal cannot reach the next card by itself. Each bar goes out to the
     * edge of its own card, and one piece for each gap covers the rest, so
     * a goal from Monday to Wednesday reads as one band. The pieces are
     * drawn on the grid, over the gap, and they move with the days when the
     * week scrolls sideways — plan.css gives them the same step.
     */
    function drawWeekGoalBridges() {
        const grid = container.querySelector('.plan-calendar-grid');
        if (!grid) return;
        grid.querySelectorAll(':scope > .plan-week-bridge-layer, .plan-week-goal-bridge').forEach((el) => el.remove());
        if (calendarViewMode !== 'week') return;

        const columns = container.querySelectorAll('.plan-week-day-column');
        if (!columns.length) return;
        // One day to the next, the gap between the cards as well. Measured
        // from two cards, so it is the step the week scrolls by exactly.
        const step = columns.length > 1
            ? rectOf(columns[1]).left - rectOf(columns[0]).left
            : rectOf(columns[0]).width + WEEK_DAY_GAP;
        grid.style.setProperty('--week-day-step', `${step}px`);

        // The pieces are on a layer that sticks at the top of the grid as
        // the goals' row does (plan.css): placed by where the bar is in its
        // row, which stays put however far the hours have scrolled.
        const tops = weekStickyTops(grid);
        const layer = document.createElement('div');
        layer.className = 'plan-week-bridge-layer';
        let layerBottom = 0;
        container.querySelectorAll('.plan-week-goal-pill--span').forEach((bar) => {
            // The last day of a goal has nothing to its right.
            if (bar.classList.contains('plan-week-goal-pill--span-last')) return;
            const column = bar.closest('.plan-week-day-column');
            const next = column ? column.nextElementSibling : null;
            if (!next || !next.classList.contains('plan-week-day-column')) return;

            const barRect = rectOf(bar);
            const row = bar.closest('.plan-week-day-goals');
            const top = tops.goals + (row ? barRect.top - rectOf(row).top : 0);
            const piece = document.createElement('div');
            piece.className = 'plan-week-goal-bridge';
            // From the inner edge of this card to the inner edge of the next:
            // the two borders and the gap between them.
            // A pixel of slack at each end, so that a card edge on a half
            // pixel leaves no line of its own between the two.
            // With no gap between the days (only the line at the left of
            // each card), the piece covers that line and no more: the bars
            // are see-through, and an overlap showed as a darker stripe.
            const nextCard = next.querySelector('.plan-week-day-card');
            const line = nextCard ? nextCard.clientLeft : 0;
            const gapped = next.offsetLeft - (column.offsetLeft + column.offsetWidth) > 1;
            const from = column.offsetLeft + column.offsetWidth - (gapped ? 2 : 0);
            piece.style.left = `${from}px`;
            piece.style.width = `${next.offsetLeft + (gapped ? 2 : line) - from}px`;
            piece.style.top = `${top}px`;
            piece.style.height = `${barRect.height}px`;
            piece.style.background = window.getComputedStyle(bar).backgroundColor;
            layer.appendChild(piece);
            layerBottom = Math.max(layerBottom, top + barRect.height);
        });
        if (layer.childElementCount) {
            layer.style.height = `${layerBottom}px`;
            grid.appendChild(layer);
        }
        // New pieces where the days have slid to.
        applyWeekShift();
    }

    function dayGoalsRow(dateKey) {
        return container.querySelector(`.plan-week-day-goals[data-date-key="${dateKey}"]`);
    }

    /**
     * The goals on the days of the week.
     *
     * A goal over more than one day is drawn once in each of its days: the
     * first day on screen carries the words, and the days after it carry a
     * bar that joins them. Each such goal keeps a line of its own, the same
     * line in every day it covers, so a goal from Monday to Wednesday reads
     * as one thing across the three columns. Where a day has nothing on a
     * line that a lower line needs, an empty bar holds the line open.
     *
     * A goal of one day keeps the pill it always had, under the bars.
     */
    function drawWeekDayGoals(goals) {
        const spans = goals.filter((goal) => goalSpanDays(goal) > 1);
        const singles = goals.filter((goal) => goalSpanDays(goal) === 1);
        const lanes = weekGoalLanes(spans);

        // Which goal is on which line, day by day.
        const byDay = new Map();
        spans.forEach((goal) => {
            const days = goalDayKeys(goal);
            days.forEach((dateKey, index) => {
                if (!byDay.has(dateKey)) byDay.set(dateKey, []);
                byDay.get(dateKey)[lanes.get(goal.id)] = {
                    goal,
                    first: index === 0,
                    last: index === days.length - 1,
                };
            });
        });

        // The first day of a goal that is on screen says what the goal is.
        const wordsOn = new Map();
        spans.forEach((goal) => {
            const firstShown = goalDayKeys(goal).find((dateKey) => dayGoalsRow(dateKey));
            if (firstShown) wordsOn.set(goal.id, firstShown);
        });

        byDay.forEach((lanesOfDay, dateKey) => {
            const row = dayGoalsRow(dateKey);
            if (!row) return;
            for (let lane = 0; lane < lanesOfDay.length; lane++) {
                const at = lanesOfDay[lane];
                if (!at) {
                    const gap = document.createElement('div');
                    gap.className = 'plan-week-goal-lane-gap';
                    row.appendChild(gap);
                    continue;
                }
                row.appendChild(createWeekGoalSegment(at.goal, {
                    first: at.first,
                    last: at.last,
                    words: wordsOn.get(at.goal.id) === dateKey,
                }));
            }
        });

        singles.forEach((goal) => {
            const row = dayGoalsRow(goal.dateKey);
            // A day that is not on screen brings its goals back with it.
            if (row) row.appendChild(createWeekGoalPill(goal, { start: true, end: true }));
        });
    }

    // The line each goal over more than one day takes. The first free line
    // wins, and a goal holds its line for every day it covers.
    function weekGoalLanes(spans) {
        const order = [...spans].sort((a, b) => {
            if (a.dateKey !== b.dateKey) return a.dateKey < b.dateKey ? -1 : 1;
            const longer = goalSpanDays(b) - goalSpanDays(a);
            if (longer !== 0) return longer;
            return a.id < b.id ? -1 : 1;
        });
        const taken = [];
        const lanes = new Map();
        order.forEach((goal) => {
            const days = goalDayKeys(goal);
            let lane = 0;
            while (taken[lane] && days.some((dateKey) => taken[lane].has(dateKey))) lane += 1;
            if (!taken[lane]) taken[lane] = new Set();
            days.forEach((dateKey) => taken[lane].add(dateKey));
            lanes.set(goal.id, lane);
        });
        return lanes;
    }

    // One day of a goal that covers several.
    function createWeekGoalSegment(goal, opts) {
        const pill = createWeekGoalPill(goal);
        pill.classList.add('plan-week-goal-pill--span');
        if (opts.first) pill.classList.add('plan-week-goal-pill--span-first');
        if (opts.last) pill.classList.add('plan-week-goal-pill--span-last');
        // Only one day says what the goal is. The others are its bar.
        if (!opts.words) pill.replaceChildren();
        if (opts.first) pill.appendChild(createWeekGoalEdge(goal, 'start'));
        if (opts.last) pill.appendChild(createWeekGoalEdge(goal, 'end'));
        return pill;
    }

    // The edge a pointer pulls to give a goal more days, or fewer.
    function createWeekGoalEdge(goal, edge) {
        const handle = document.createElement('span');
        handle.className = `plan-week-goal-edge plan-week-goal-edge--${edge}`;
        handle.title = currentLanguage === 'da'
            ? 'Træk for at dække flere dage'
            : 'Drag to cover more days';
        setupWeekGoalResize(handle, goal, edge);
        return handle;
    }

    /**
     * Pull an edge of a goal from day to day.
     *
     * The goal follows the pointer while it moves, one whole day at a time,
     * and the day it is written down on comes at the end of the drag. The
     * listeners are on the document, because each day redraws the pills.
     */
    function setupWeekGoalResize(handle, goal, edge) {
        handle.addEventListener('click', (event) => event.stopPropagation());
        handle.addEventListener('pointerdown', (event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();

            let changed = false;
            isWeekGoalDragInProgress = true;
            container.classList.add('plan-week-goal-resizing');

            const onPointerMove = (moveEvent) => {
                moveEvent.preventDefault();
                const dayKey = weekDayKeyAtX(pointerX(moveEvent));
                if (!dayKey) return;
                const moved = edge === 'end'
                    ? stretchGoalEnd(goal, dayKey)
                    : stretchGoalStart(goal, dayKey);
                changed = changed || moved;
            };

            const onPointerUp = () => {
                document.removeEventListener('pointermove', onPointerMove);
                document.removeEventListener('pointerup', onPointerUp);
                document.removeEventListener('pointercancel', onPointerUp);
                container.classList.remove('plan-week-goal-resizing');
                isWeekGoalDragInProgress = false;
                if (changed) saveWeekGoals();
            };

            document.addEventListener('pointermove', onPointerMove);
            document.addEventListener('pointerup', onPointerUp);
            document.addEventListener('pointercancel', onPointerUp);
        });
    }

    function renderWeekGoals() {
        if (calendarViewMode !== 'week') return;

        const goalsBar = container.querySelector('.plan-week-goals');
        const list = container.querySelector('.plan-week-goals-list');
        if (!goalsBar || !list) return;

        list.innerHTML = '';
        container.querySelectorAll('.plan-week-day-goals').forEach((row) => {
            row.innerHTML = '';
        });

        const barWeek = getGoalsForCurrentWeek();
        const onDays = [];
        getVisibleGoals().forEach((goal) => {
            // A goal with no day shows in the bar of its own week only.
            if (!goal.dateKey && !barWeek.includes(goal)) return;
            // A goal with hours is drawn in the time grid, by renderWeekBlocks.
            if (goal.dateKey && goalHasTime(goal) && container.querySelector(
                `.plan-week-time-grid[data-date-key="${goal.dateKey}"]`
            )) return;
            if (goal.dateKey) {
                onDays.push(goal);
                return;
            }
            list.appendChild(createWeekGoalPill(goal));
        });
        drawWeekDayGoals(onDays);

        renderWeekBlocks();
        requestAnimationFrame(() => syncWeekGoalGutterSpacer());
    }

    function updateWeekGoalsVisibility() {
        const goalsBar = container.querySelector('.plan-week-goals');
        if (!goalsBar) return;

        const showGoals = calendarViewMode === 'week';
        goalsBar.classList.toggle('hidden', !showGoals);
        if (showGoals) {
            renderWeekGoals();
        } else {
            hideWeekGoalForm();
        }
    }

    function updateViewModeButtons() {
        container.querySelectorAll('.plan-view-mode-btn').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.view === calendarViewMode);
        });
        calendarContainer?.classList.toggle('plan-week-mode', calendarViewMode === 'week');
        updateWeekGoalsVisibility();
    }

    function resetMonthsRangeToToday() {
        const { month, year } = resetMonthsRangeTo(new Date());
        return { todayMonth: month, todayYear: year };
    }

    // The months drawn around a day's month, as around today's.
    function resetMonthsRangeTo(day) {
        const first = new Date(day.getFullYear(), day.getMonth() - MONTHS_BEFORE, 1);
        startMonth = first.getMonth();
        startYear = first.getFullYear();
        monthsDrawn = MONTHS_TO_RENDER;
        return { month: day.getMonth(), year: day.getFullYear() };
    }

    /** How far down the months are to be for today's row to be in view: as
        they are when it is in view already, else with it in the middle. */
    function monthsTopForToday() {
        const row = container.querySelector(`.plan-day-row[data-date-key="${formatDateKey(new Date())}"]`);
        const at = calendarContainer.scrollTop;
        if (!row) return at;
        const box = rectOf(calendarContainer);
        const day = rectOf(row);
        const head = container.querySelector('.plan-month-header');
        const top = box.top + (head ? rectOf(head).height : 0);
        if (day.top >= top && day.bottom <= box.bottom) return at;
        return Math.max(0, at + (day.top + day.bottom) / 2 - (top + box.bottom) / 2);
    }

    /** `today`: down to today's row too, not only across to the month. */
    function scrollMonthsTo(month, year, behavior = 'auto', today = false) {
        if (!calendarContainer || calendarViewMode !== 'months') return;
        const col = container.querySelector(`.plan-month-column[data-month="${month}"][data-year="${year}"]`);
        if (!col) return;
        clearTimeout(scrollTimeout);
        const top = today ? monthsTopForToday() : calendarContainer.scrollTop;
        if (behavior === 'smooth') {
            calendarContainer.scrollTo({ left: col.offsetLeft, top, behavior: 'smooth' });
        } else {
            calendarContainer.scrollLeft = col.offsetLeft;
            calendarContainer.scrollTop = top;
            lastMonthScrollLeft = calendarContainer.scrollLeft;
        }
        updatePeriodDisplay();
    }

    function setCalendarViewMode(mode) {
        if (mode !== 'months' && mode !== 'week') return;
        if (calendarViewMode === mode) return;

        clearTimeout(scrollTimeout);
        calendarViewMode = mode;
        let monthTarget = null;
        if (mode === 'week') {
            // Back to the week the reader was on, not to today: Today and the
            // arrows are there for that. Lined up again, in case the first
            // day of the week was changed meanwhile.
            weekStartDate = weekStartFor(weekStartDate);
        } else {
            // The month of the week the reader was on: its middle day, so a
            // week across two months opens at the one with most of it.
            monthTarget = resetMonthsRangeTo(phoneWeek() ? weekStartDate : addDays(weekStartDate, 3));
        }
        try {
            localStorage.setItem(VIEW_MODE_KEY, mode);
        } catch {
            /* private mode */
        }

        updateViewModeButtons();
        renderCalendar();
        renderFreeformElements();
        if (calendarContainer) {
            if (mode === 'months' && monthTarget) {
                calendarContainer.scrollTop = 0;
                const today = new Date();
                const todaysWeek = formatDateKey(weekStartFor(today)) === formatDateKey(weekStartDate);
                if (todaysWeek) scrollMonthsTo(today.getMonth(), today.getFullYear(), 'auto', true);
                else scrollMonthsTo(monthTarget.month, monthTarget.year);
            } else {
                calendarContainer.scrollLeft = 0;
            }
        }
        updatePeriodDisplay();
        if (mode === 'week') {
            requestAnimationFrame(() => scrollWeekViewToTop());
        }
    }

    /**
     * The months in the bar start where the calendar starts: in Week at the
     * first day, right of the hours; in Months at the grid's left edge. The
     * hours get wider with more time zones, so this is measured, and again
     * when the hours or the window change size. Never left of where the bar
     * puts it (the Calendar app keeps room there for the window's buttons).
     */
    let titleAlignObserver = null;
    let titleAlignWatched = new WeakSet();
    function alignTitleToGrid() {
        if (!container) return;
        const display = container.querySelector('.plan-period-display');
        const edgeEl = calendarViewMode === 'week'
            ? container.querySelector('.plan-week-time-gutter-header, .plan-week-time-gutter')
            : container.querySelector('.plan-calendar-container');
        if (!display || !edgeEl) return;
        if (typeof ResizeObserver !== 'undefined') {
            if (!titleAlignObserver) {
                titleAlignObserver = new ResizeObserver(() => alignTitleToGrid());
                titleAlignWatched = new WeakSet();
            }
            [edgeEl, container].forEach(el => {
                if (titleAlignWatched.has(el)) return;
                titleAlignWatched.add(el);
                titleAlignObserver.observe(el);
            });
        }
        const edge = calendarViewMode === 'week' ? rectOf(edgeEl).right : rectOf(edgeEl).left;
        const was = parseFloat(display.style.marginLeft) || 0;
        const shift = Math.max(0, was + edge - rectOf(display).left);
        if (Math.abs(shift - was) > 0.5) display.style.marginLeft = `${shift}px`;
    }

    // Calendar functions
    function updatePeriodDisplay(dayOffset = 0) {
        const display = container.querySelector('.plan-period-display');
        const todayBtn = container.querySelector('.plan-today-btn');
        // The host took the calendar off the page — a tab was left, or the
        // window went to another view. A timer of this file can still run
        // after that, and there is nothing left to write on.
        if (!display) return;
        requestAnimationFrame(alignTitleToGrid);

        if (calendarViewMode === 'week') {
            // While the days slide, the week that is mostly in view.
            const weekStartDate_ = addDays(weekStartDate, dayOffset);
            const weekEnd = addDays(weekStartDate_, weekVisibleDays() - 1);
            const months = currentLanguage === 'da' ? MONTHS_DA : MONTHS_EN;
            const month = date => months[date.getMonth()].slice(0, 3);
            const startYear = weekStartDate_.getFullYear();
            const endYear = weekEnd.getFullYear();
            // As Google's: the month and year ("December 2026"); two months
            // short ("Nov – Dec 2026"); two years on both ends ("Dec 2026 –
            // Jan 2027"). The days are over the columns already.
            if (startYear !== endYear) {
                display.textContent = `${month(weekStartDate_)} ${startYear} – ${month(weekEnd)} ${endYear}`;
            } else if (weekStartDate_.getMonth() !== weekEnd.getMonth()) {
                display.textContent = `${month(weekStartDate_)} – ${month(weekEnd)} ${endYear}`;
            } else {
                display.textContent = `${months[weekEnd.getMonth()]} ${endYear}`;
            }

            if (todayBtn) {
                // Any seven days that hold today count as "this week".
                const todayKey = formatDateKey(new Date());
                const isCurrentWeek =
                    todayKey >= formatDateKey(weekStartDate_) && todayKey <= formatDateKey(weekEnd);
                // Always there, as Google's: only a little quieter on this week.
                todayBtn.classList.toggle('is-current', isCurrentWeek);
            }
            return;
        }

        const grid = container.querySelector('.plan-calendar-grid');
        if (!grid) return;
        const columns = grid.querySelectorAll('.plan-month-column');

        if (columns.length === 0) {
            display.textContent = '';
            return;
        }

        // Find visible columns based on scroll position
        const scrollLeft = calendarContainer.scrollLeft;
        const containerWidth = calendarContainer.clientWidth;
        const scrollRight = scrollLeft + containerWidth;

        let firstVisible = null;
        let lastVisible = null;

        columns.forEach(col => {
            const colLeft = col.offsetLeft;
            const colRight = colLeft + col.offsetWidth;

            // Check if column is at least partially visible
            if (colRight > scrollLeft && colLeft < scrollRight) {
                if (!firstVisible) firstVisible = col;
                lastVisible = col;
            }
        });

        if (!firstVisible || !lastVisible) {
            firstVisible = columns[0];
            lastVisible = columns[columns.length - 1];
        }

        const firstYear = parseInt(firstVisible.dataset.year);
        const lastYear = parseInt(lastVisible.dataset.year);

        // The month columns already carry their own names, so the bar shows the
        // level above them — the year (or year span), matching Week view.
        display.textContent = firstYear === lastYear
            ? String(firstYear)
            : `${firstYear} – ${lastYear}`;

        // Show/hide "Go to Today" button based on whether today's month is visible
        if (todayBtn) {
            const today = new Date();
            const todayMonth = today.getMonth();
            const todayYear = today.getFullYear();

            // Check if today's month is in the visible range
            let isTodayVisible = false;
            columns.forEach(col => {
                const m = parseInt(col.dataset.month);
                const y = parseInt(col.dataset.year);
                const colLeft = col.offsetLeft;
                const colRight = colLeft + col.offsetWidth;

                if (m === todayMonth && y === todayYear && colRight > scrollLeft && colLeft < scrollRight) {
                    isTodayVisible = true;
                }
            });

            todayBtn.classList.toggle('is-current', isTodayVisible);
        }
    }

    function renderCalendar() {
        // Nothing to draw on: the calendar was taken off the page (destroy).
        const grid = container && container.querySelector('.plan-calendar-grid');
        if (!grid) return;
        // A draw of the week keeps the hours where they were: the grid is
        // empty for a moment, and the scroll would go back to the top.
        const keepTop = calendarViewMode === 'week' && calendarContainer ? calendarContainer.scrollTop : null;
        const keepLeft = calendarViewMode === 'months' && calendarContainer ? calendarContainer.scrollLeft : null;
        grid.innerHTML = '';
        grid.classList.toggle('plan-week-grid', calendarViewMode === 'week');
        // Its counts are of the tasks in view, which this draw may change.
        renderPeopleToggle();
        renderListsToggle();

        if (calendarViewMode === 'week') {
            renderWeekView(grid);
            markWeekEdges(grid);
            renderWeekGoals();
            if (keepTop !== null && calendarContainer.scrollTop !== keepTop) {
                calendarContainer.scrollTop = keepTop;
                updateWeekHeadCover();
            }
            return;
        }

        // Render the months drawn before (monthsDrawn) starting from startMonth/startYear
        let month = startMonth;
        let year = startYear;

        for (let i = 0; i < monthsDrawn; i++) {
            grid.appendChild(createMonthColumn(month, year));
            month++;
            if (month > 11) {
                month = 0;
                year++;
            }
        }

        // Update the grid template for the number of months
        grid.style.gridTemplateColumns = `repeat(${monthsDrawn}, 240px)`;
        if (keepLeft !== null && calendarContainer.scrollLeft !== keepLeft) {
            calendarContainer.scrollLeft = keepLeft;
        }
    }

    function renderWeekView(grid) {
        weekRoadmapEntries = weekRoadmapItems();
        packWeekRoadmapLanes();
        const { first, last } = weekRenderedRange();
        const carousel = first < 0;
        grid.classList.toggle('plan-week-grid--carousel', carousel);
        grid.classList.toggle('plan-week-grid--eased', weekAllDayHeight > 0);
        grid.classList.toggle('plan-week-grid--roadmap-folded', weekFolded.roadmap);
        grid.classList.toggle('plan-week-grid--due-folded', weekFolded.due);
        // How many days are out of sight at the left: the days, the roadmap
        // and the goals' bridges are moved left by that many (plan.css).
        grid.style.setProperty('--week-buffer', String(-first));
        weekStepCache = 0;
        // Seven days fill the width (three on a phone, see phoneWeek). The
        // hidden days are as wide, outside it. WEEK_DAY_GAP after each day.
        const shown = weekVisibleDays();
        weekColumnCount = last - first + 1;
        WEEK_GUTTER = WEEK_GUTTER_BASE + ZONE_COLUMN_PX * shownExtraZones().length;
        grid.style.gridTemplateColumns = carousel
            ? `${WEEK_GUTTER}px repeat(${weekColumnCount}, calc((100% - ${WEEK_GUTTER}px - ${shown * WEEK_DAY_GAP}px) / ${shown}))`
            : `${WEEK_GUTTER}px repeat(7, minmax(0, 1fr))`;
        // In pixels, once the grid has a width (setWeekDayStep).
        setWeekDayStep(grid);
        // Each in its own place in the grid's one row: the layers of bars
        // (drawWeekRoadmap, drawWeekAllDay, drawWeekGoalBridges) span the
        // row too, and an item placed by the grid itself would go round them.
        const gutterEl = createWeekTimeGutter();
        gutterEl.style.gridArea = '1 / 1';
        grid.appendChild(gutterEl);

        for (let i = first; i <= last; i++) {
            const col = createWeekDayColumn(addDays(weekStartDate, i));
            col.style.gridArea = `1 / ${i - first + 2}`;
            grid.appendChild(col);
        }
        applyWeekShift();
        // A new gutter starts with no shift. Once it is drawn, the observer
        // lines it up (it reports once on observe) and again on each resize.
        requestAnimationFrame(watchWeekHourGutter);
        // Now, so the bars do not blink out for a frame; again once laid out.
        drawWeekRoadmap();
        requestAnimationFrame(drawWeekRoadmap);
        // The new rows go down to where the old ones were now, not a frame on.
        updateWeekHeadCover();
        requestAnimationFrame(updateWeekHeadCover);
    }

    // The column at the left: the hours, and the names of the rows above them.
    // Each extra time zone (shownExtraZones) adds a column of hours to it.
    const WEEK_GUTTER_BASE = 46;
    const ZONE_COLUMN_PX = 38;
    // The gap between two days (plan.css has it too, in the week grid's gap). It
    // was 12px: other calendars have a line between the days and no gap.
    const WEEK_DAY_GAP = 0;
    let WEEK_GUTTER = WEEK_GUTTER_BASE;

    // ---- Sideways scroll, a day at a time ----
    //
    // As in Apple's calendar: the days follow the fingers, and when they let
    // go, the days glide on with the flick's speed and come to rest on a
    // whole day. The OS goes on sending wheel events after the fingers let
    // go (its momentum); those are not followed but read, to know where the
    // flick would stop, and the glide goes to the day nearest that.
    let weekShiftPx = 0;         // how far the days have slid, to later days > 0
    // The glide's spring, per ms: about a third of a second to a day from rest.
    const WEEK_GLIDE_STIFFNESS = 0.014;
    // The softest it gets after a flick: about a second to rest.
    const WEEK_GLIDE_SOFTEST = 0.006;
    let weekStepCache = 0;
    const weekWheel = {
        lastAt: 0,               // time of the last wheel event
        lastAbs: 0,              // its size
        sign: 0,
        velocity: 0,             // px per ms, smoothed
        run: [],                 // the sizes of this run's events, newest last
        coasting: false,         // the OS momentum is under way: its events are read, not followed
        idleTimer: null,
        glide: null,             // { frame, from, to, start, duration, slope }
        shownOffset: 0,          // the days the title is ahead of the drawn week
        tailUntil: 0,            // the end of a flick's momentum may still come until then
        tailSign: 0,
        tailAbs: 0,
    };

    /** One day's width and the gap after it. Measured once per drawing of
        the week: measured on each wheel event, it made the page lay itself
        out mid-scroll. */
    function weekColumnStep() {
        if (weekStepCache) return weekStepCache;
        const col = container.querySelector('.plan-week-day-column');
        weekStepCache = col ? rectOf(col).width + WEEK_DAY_GAP : 0;
        return weekStepCache;
    }
    window.addEventListener('resize', () => { weekStepCache = 0; });

    /*
     * The days, the Roadmap's layer and the goals' pieces in the gaps are
     * moved with their own `translate`, set on each. A CSS variable on the
     * grid did it before, and every element of the week was styled again on
     * each frame of the scroll.
     */
    function applyWeekShift() {
        const grid = container && container.querySelector('.plan-calendar-grid.plan-week-grid--carousel');
        if (!grid) return;
        const x = weekShiftPx ? `${-weekShiftPx}px 0` : '';
        for (const el of grid.children) {
            if (el.classList.contains('plan-week-day-column') ||
                el.classList.contains('plan-week-roadmap-layer') ||
                el.classList.contains('plan-week-allday-layer') ||
                el.classList.contains('plan-week-bridge-layer')) {
                el.style.translate = x;
                if (el.weekSticky) keepWeekBarWords(el);
            }
        }
        const step = weekColumnStep();
        const offset = step ? Math.round(weekShiftPx / step) : 0;
        if (offset !== weekWheel.shownOffset) {
            weekWheel.shownOffset = offset;
            updatePeriodDisplay(offset);
        }
    }

    /*
     * The words of a bar that reaches past the days on show stay in sight
     * while the days slide, as in Apple's Calendar: the name keeps to the
     * left edge of the days, and a Roadmap bar's "until" to the right edge,
     * until the bar's own end pushes them out. They were put there only
     * when the days came to rest, and jumped. Each is moved with its own
     * `translate`, from the place the drawing gave it: no layout.
     */
    function keepWeekBarWords(layer) {
        const { left: seenLeft, right: seenRight, bars } = layer.weekSticky;
        for (const b of bars) {
            if (b.name) {
                const want = Math.max(0, Math.min(seenLeft + weekShiftPx - b.left, b.width - 56));
                const move = want - b.padLeft;
                b.name.style.translate = Math.abs(move) > 0.05 ? `${move}px 0` : '';
            }
            if (b.until) {
                const want = Math.max(0, Math.min(b.left + b.width - (seenRight + weekShiftPx), b.width - 56));
                const move = b.padRight - want;
                b.until.style.translate = Math.abs(move) > 0.05 ? `${move}px 0` : '';
            }
        }
    }

    /** The fingers' moves, put on screen once a frame: wheel events come
        at their own times, and each one moved the days at once. */
    let weekShiftFrame = 0;
    function scheduleWeekShift() {
        if (weekShiftFrame) return;
        weekShiftFrame = requestAnimationFrame(() => {
            weekShiftFrame = 0;
            applyWeekShift();
        });
    }

    // The first and the last day on show get the round corners of the
    // week (plan.css). The days out of sight at the sides are drawn too, so
    // the first and last in the page are not them.
    function markWeekEdges(grid) {
        const first = formatDateKey(weekStartDate);
        const last = formatDateKey(addDays(weekStartDate, weekVisibleDays() - 1));
        grid.querySelectorAll('.plan-week-day-column').forEach((col) => {
            col.classList.toggle('is-week-first', col.dataset.dateKey === first);
            col.classList.toggle('is-week-last', col.dataset.dateKey === last);
        });
    }

    function shiftWeekByDays(days) {
        const top = calendarContainer.scrollTop;
        const barWeekBefore = getCurrentWeekKey();
        // A day on screen, and where it is, to put it at the same place once
        // the week is drawn again. The days were slid by whole steps of a
        // measured width; the new layout can put them a part of a pixel off
        // that (zoom, rounding), and at rest that showed as a small jump back.
        const anchor = weekAnchorColumn();
        weekStartDate = addDays(weekStartDate, days);
        if (getCurrentWeekKey() !== barWeekBefore) hideWeekGoalForm();
        weekShiftPx -= days * (weekColumnStep() || 0);
        weekWheel.shownOffset = 0;
        renderCalendar();
        renderFreeformElements();
        updatePeriodDisplay();
        if (anchor) {
            const col = container.querySelector(`.plan-week-day-column[data-date-key="${anchor.key}"]`);
            const off = col ? rectOf(col).left - anchor.left : 0;
            if (off && Math.abs(off) < 4) {
                weekShiftPx += off;
                applyWeekShift();
            }
        }
        calendarContainer.scrollTop = top;
    }

    /** The first whole day right of the hours, and its left edge. */
    function weekAnchorColumn() {
        if (!container) return null;
        for (const col of container.querySelectorAll('.plan-week-day-column')) {
            const left = rectOf(col).left;
            if (left >= WEEK_GUTTER - 1 && col.dataset.dateKey) return { key: col.dataset.dateKey, left };
        }
        return null;
    }

    /** The farthest the days may slide before the week must be drawn again. */
    function weekShiftLimit(step) {
        return WEEK_SIDE_DAYS * step;
    }

    function stopWeekScroll() {
        clearTimeout(weekWheel.idleTimer);
        weekWheel.idleTimer = null;
        if (weekWheel.glide) cancelAnimationFrame(weekWheel.glide.frame);
        weekWheel.glide = null;
        weekWheel.coasting = false;
        weekWheel.run = [];
    }

    /*
     * Glide from where the days are to `to`, starting at `velocity` (px per
     * ms) so the fingers' speed goes on without a jolt, and slowing to rest.
     * A cubic with that slope at the start and none at the end.
     */
    function glideWeekTo(to, velocity) {
        if (weekWheel.glide) cancelAnimationFrame(weekWheel.glide.frame);
        const from = weekShiftPx;
        const distance = to - from;
        if (Math.abs(distance) < 0.5) {
            weekShiftPx = to;
            applyWeekShift();
            restWeekScroll();
            return;
        }
        // A critically damped spring to the day, from the speed the days
        // have: it comes to rest with no end to see, as Apple's does. A
        // curve of a set length (a cubic) ran at a steady slowing and then
        // stopped: the stop showed. The spring's stiffness is kept between
        // two bounds, so that it never goes past the day (not under
        // speed / distance) and does not speed up after the fingers let go
        // (not over twice that): that looked like a second slide. But never
        // so soft that a slow flick takes seconds to come to rest.
        const speed = Math.abs(velocity);
        const towards = Math.sign(velocity) === Math.sign(distance);
        const reach = Math.abs(distance);
        const v0 = towards ? speed : 0;
        let omega = WEEK_GLIDE_STIFFNESS;
        if (v0 > 0.05) {
            omega = Math.max(v0 / reach, Math.min(omega, Math.max((2 * v0) / reach, WEEK_GLIDE_SOFTEST)));
        }
        // The way left is (reach + c·t)·e^(−ωt).
        const c = omega * reach - v0;
        const sign = Math.sign(distance);
        const glide = { to, start: performance.now(), frame: 0 };
        weekWheel.glide = glide;
        const frame = (now) => {
            if (weekWheel.glide !== glide) return;
            // A frame's time can be a little before the glide began.
            const t = Math.max(0, now - glide.start);
            const left = (reach + c * t) * Math.exp(-omega * t);
            // Under a third of a pixel, or far too long: there.
            if (left > 0.3 && t < 2400) {
                weekShiftPx = to - sign * left;
                applyWeekShift();
                glide.frame = requestAnimationFrame(frame);
                return;
            }
            weekShiftPx = to;
            applyWeekShift();
            weekWheel.glide = null;
            restWeekScroll();
        };
        glide.frame = requestAnimationFrame(frame);
    }

    /** At rest on a whole day: the week is drawn again around it, with no
        change to what shows. After a frame, so the last frame of the glide
        is on screen first. */
    function restWeekScroll() {
        const step = weekColumnStep();
        if (!step) return;
        const days = Math.round(weekShiftPx / step);
        if (!days) {
            weekShiftPx = 0;
            applyWeekShift();
            return;
        }
        requestAnimationFrame(() => setTimeout(() => {
            if (!isInitialized || weekWheel.glide || calendarViewMode !== 'week') return;
            if (Math.abs(weekShiftPx - days * step) > 1) return;   // moved again
            shiftWeekByDays(days);
        }, 0));
    }

    /**
     * The day to rest on, for days that would come to rest at `projected`,
     * going `sign`'s way: the nearest day to that, but not one behind where
     * the days are now (turning back at the end is a correction that
     * shows), unless they are barely past it: a nudge springs back.
     */
    function weekRestFor(projected, step, sign = 0) {
        const limit = weekShiftLimit(step);
        let to = Math.round(projected / step) * step;
        const behind = sign > 0 ? Math.floor(weekShiftPx / step) * step : Math.ceil(weekShiftPx / step) * step;
        const ahead = sign > 0 ? Math.ceil(weekShiftPx / step) * step : Math.floor(weekShiftPx / step) * step;
        if (sign && (to - weekShiftPx) * sign < -0.5) {
            to = Math.abs(weekShiftPx - behind) < step * 0.25 ? behind : ahead;
        }
        return Math.max(-limit, Math.min(limit, to));
    }

    function onWeekWheel(event) {
        if (calendarViewMode !== 'week' || !weekCarouselOn() || isWeekGoalDragInProgress) return;
        if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
        event.preventDefault();
        const step = weekColumnStep();
        if (!step) return;

        const now = performance.now();
        const dx = event.deltaMode === 1 ? event.deltaX * 16 : event.deltaX;
        const abs = Math.abs(dx);
        const sign = Math.sign(dx);
        const gap = now - weekWheel.lastAt;
        const sameRun = gap < 70 && sign === weekWheel.sign;
        const lastAbs = weekWheel.lastAbs;
        weekWheel.lastAt = now;
        weekWheel.lastAbs = abs;
        weekWheel.sign = sign;

        // The last of a flick's momentum, after a pause: small events the
        // same way. Followed, they moved the days off their day, and they
        // sprang back. A real new push is bigger than the momentum was.
        if (!weekWheel.coasting && now < weekWheel.tailUntil && sign === weekWheel.tailSign &&
            abs <= weekWheel.tailAbs * 1.15 + 1) {
            weekWheel.tailUntil = now + 400;
            weekWheel.tailAbs = abs;
            return;
        }
        weekWheel.tailUntil = 0;
        if (weekWheel.coasting) {
            // The rest of the momentum is not followed; a new push is.
            if (sameRun && abs <= lastAbs * 1.15 + 1) {
                resetWeekIdle();
                return;
            }
            weekWheel.coasting = false;
        }
        if (weekWheel.glide) {
            // Taken again mid-glide: the days stop where they are and follow.
            cancelAnimationFrame(weekWheel.glide.frame);
            weekWheel.glide = null;
        }

        const instant = dx / Math.max(gap, 8);
        weekWheel.velocity = sameRun ? weekWheel.velocity * 0.6 + instant * 0.4 : instant;
        weekWheel.run = sameRun ? [...weekWheel.run.slice(-5), abs] : [abs];

        // A wheel of a mouse turns by notches: a day each.
        if (event.deltaMode === 1 || (!sameRun && abs >= 60)) {
            const to = weekRestFor(Math.round(weekShiftPx / step) * step + sign * step, step);
            glideWeekTo(to, 0);
            resetWeekIdle();
            return;
        }

        weekShiftPx += dx;
        // Near the last day drawn at a side: draw the week again there.
        const limit = weekShiftLimit(step) - step / 2;
        if (Math.abs(weekShiftPx) >= limit) shiftWeekByDays(Math.round(weekShiftPx / step));
        scheduleWeekShift();

        const fade = weekMomentumFade(weekWheel.run);
        if (fade) {
            // The momentum: where it would end is a sum that shrinks by the
            // same part each time. The glide goes to the day nearest that,
            // from the speed the days have now, and the rest of the
            // momentum is only read.
            const projected = weekShiftPx + dx * (fade / (1 - fade));
            weekWheel.coasting = true;
            glideWeekTo(weekRestFor(projected, step, sign), weekWheel.velocity);
        }
        resetWeekIdle();
    }

    /*
     * Whether a run of wheel events is the OS momentum, and if so by what
     * part each event shrinks. The momentum's events come in whole pixels,
     * so one is often the same size as the one before (5, 5, 4, 4, 3…): a
     * run of four that never grows (a pixel of give), and that has shrunk
     * by a tenth over its last three.
     */
    function weekMomentumFade(run) {
        if (run.length < 4) return 0;
        const last = run.slice(-4);
        for (let i = 1; i < last.length; i++) {
            if (last[i] > last[i - 1] + 1) return 0;
        }
        if (last[3] < 1 || last[3] > last[0] * 0.9) return 0;
        const fade = Math.pow(last[3] / last[0], 1 / 3);
        return Math.min(0.97, Math.max(0.5, fade));
    }

    // No more events: the fingers stopped and let go with no flick. Rest on
    // the nearest day, a little on in the way they were going.
    function resetWeekIdle() {
        clearTimeout(weekWheel.idleTimer);
        weekWheel.idleTimer = setTimeout(() => {
            weekWheel.idleTimer = null;
            const coasted = weekWheel.coasting;
            weekWheel.coasting = false;
            if (coasted) {
                weekWheel.tailUntil = performance.now() + 400;
                weekWheel.tailSign = weekWheel.sign;
                weekWheel.tailAbs = weekWheel.lastAbs;
            }
            weekWheel.run = [];
            // The speed is the last event's, from before the pause: old.
            // Left in, it sent the days on a day more once a flick's glide
            // had ended (the second slide).
            weekWheel.velocity = 0;
            // A flick's glide brought the days to their day already.
            if (coasted || weekWheel.glide) return;
            const step = weekColumnStep();
            if (!step) return;
            // Let go with no flick: the nearest day.
            glideWeekTo(weekRestFor(weekShiftPx, step), 0);
        }, 90);
    }

    /*
     * A finger slides the days, as the trackpad does (onWeekWheel): they
     * follow it, and when it lets go they glide on at its speed and rest on
     * a whole day. Only a sideways move is taken: an up-and-down one is the
     * page's scroll (plan.css gives the week touch-action: pan-y).
     */
    const weekTouch = { id: null, x: 0, y: 0, from: 0, axis: '', lastX: 0, lastAt: 0, velocity: 0 };

    function onWeekTouchStart(event) {
        if (event.pointerType !== 'touch' || calendarViewMode !== 'week' || !weekCarouselOn()) return;
        if (isWeekGoalDragInProgress || weekTouch.id !== null) return;
        weekTouch.id = event.pointerId;
        weekTouch.x = weekTouch.lastX = event.clientX;
        weekTouch.y = event.clientY;
        weekTouch.from = weekShiftPx;
        weekTouch.axis = '';
        weekTouch.lastAt = performance.now();
        weekTouch.velocity = 0;
    }

    function onWeekTouchMove(event) {
        if (event.pointerId !== weekTouch.id) return;
        const dx = event.clientX - weekTouch.x;
        const dy = event.clientY - weekTouch.y;
        if (!weekTouch.axis) {
            if (Math.hypot(dx, dy) < 8) return;
            weekTouch.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
            if (weekTouch.axis === 'x') {
                stopWeekScroll();
                weekTouch.from = weekShiftPx + dx;
            }
        }
        if (weekTouch.axis !== 'x') return;
        const step = weekColumnStep();
        if (!step) return;
        const now = performance.now();
        const gap = Math.max(now - weekTouch.lastAt, 8);
        // The days go the other way to the finger: a slide to the left
        // brings later days.
        const instant = -(event.clientX - weekTouch.lastX) / gap;
        weekTouch.velocity = weekTouch.velocity * 0.6 + instant * 0.4;
        weekTouch.lastX = event.clientX;
        weekTouch.lastAt = now;
        weekShiftPx = weekTouch.from - dx;
        // Near the last day drawn at a side: draw the week again there.
        const limit = weekShiftLimit(step) - step / 2;
        if (Math.abs(weekShiftPx) >= limit) {
            const days = Math.round(weekShiftPx / step);
            shiftWeekByDays(days);
            weekTouch.from += days * step;
        }
        scheduleWeekShift();
    }

    function onWeekTouchEnd(event) {
        if (event.pointerId !== weekTouch.id) return;
        weekTouch.id = null;
        if (weekTouch.axis !== 'x') return;
        const step = weekColumnStep();
        if (!step) return;
        // A finger held still before it let go threw nothing.
        const velocity = performance.now() - weekTouch.lastAt > 80 ? 0 : weekTouch.velocity;
        const projected = weekShiftPx + velocity * 250;
        glideWeekTo(weekRestFor(projected, step, Math.sign(velocity)), velocity);
    }

    /*
      The view zone (see CalendarSync): the zone the week's hours are in,
      as in Apple Calendar. A small button over the hours names it; its
      menu has the device's zone, the zones picked before, and a search of
      all of them, each with its offset from UTC.
    */
    const VIEW_ZONE_RECENT_KEY = 'redd-plan-view-zone-recent';

    function zoneOffsetLabel(zone, at = new Date()) {
        try {
            const part = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'shortOffset' })
                .formatToParts(at)
                .find(p => p.type === 'timeZoneName');
            return part ? part.value : '';
        } catch {
            return '';
        }
    }

    function zoneCityName(zone) {
        return zone.split('/').pop().replace(/_/g, ' ');
    }

    function readRecentZones() {
        try {
            const list = JSON.parse(localStorage.getItem(VIEW_ZONE_RECENT_KEY) || '[]');
            return Array.isArray(list) ? list.filter(z => typeof z === 'string').slice(0, 5) : [];
        } catch {
            return [];
        }
    }

    function setViewZone(zone) {
        const sync = window.CalendarSync;
        if (!sync || !sync.VIEW_ZONE_KEY) return;
        const device = sync.deviceZone();
        try {
            if (!zone || zone === device) localStorage.removeItem(sync.VIEW_ZONE_KEY);
            else localStorage.setItem(sync.VIEW_ZONE_KEY, zone);
            if (zone && zone !== device) {
                const recent = [zone, ...readRecentZones().filter(z => z !== zone)].slice(0, 5);
                localStorage.setItem(VIEW_ZONE_RECENT_KEY, JSON.stringify(recent));
            }
        } catch {
            /* private mode */
        }
        // The events' days and hours are worked out again in the new zone.
        window.dispatchEvent(new CustomEvent('plan-view-zone', { detail: { zone: sync.viewZone() } }));
        renderCalendar();
        renderFreeformElements();
        if (syncCalendarsNow) syncCalendarsNow();
    }

    let allTimeZones = null;
    function listTimeZones() {
        if (!allTimeZones) {
            allTimeZones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
            const device = window.CalendarSync ? window.CalendarSync.deviceZone() : 'UTC';
            if (!allTimeZones.includes(device)) allTimeZones = [device, ...allTimeZones];
            if (!allTimeZones.includes('UTC')) allTimeZones = [...allTimeZones, 'UTC'];
        }
        return allTimeZones;
    }

    let viewZoneQuery = '';

    function createViewZoneButton() {
        const sync = window.CalendarSync;
        if (!sync || typeof sync.viewZone !== 'function') return null;
        const zone = sync.viewZone();
        const picked = sync.pickedViewZone();
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'plan-view-zone-btn' + (picked ? ' is-picked' : '');
        button.dataset.menuAlign = 'left';
        const offset = zoneOffsetLabel(zone);
        button.title = tx(`Time zone: ${zone} (${offset}). Click to change`, `Tidszone: ${zone} (${offset}). Klik for at skifte`);
        const label = document.createElement('span');
        label.className = 'plan-toolbar-pill-label';
        // The city, as in Apple Calendar ("London"): "GMT+0" said little.
        label.textContent = zoneCityName(zone);
        button.appendChild(label);
        ['pointerdown', 'mousedown', 'dblclick'].forEach(type =>
            button.addEventListener(type, e => e.stopPropagation()));
        button.addEventListener('click', e => {
            e.stopPropagation();
            if (button.dataset.dragged === '1') return;
            if (toolbarMenu && toolbarMenu.key === 'zone') {
                closeToolbarMenu(false);
                return;
            }
            viewZoneQuery = '';
            openToolbarMenu('zone', button, fillViewZoneMenu, e.detail === 0 ? 0 : -1);
        });
        return button;
    }

    function fillViewZoneMenu(menu) {
        const device = window.CalendarSync.deviceZone();
        fillZoneMenu(menu, {
            current: window.CalendarSync.viewZone(),
            onPick: zone => setViewZone(zone === device ? null : zone),
        });
    }

    /** The search of all zones. `current` has the tick; `onPick` gets the zone picked. */
    function fillZoneMenu(menu, { current, onPick, skip = [] }) {
        const sync = window.CalendarSync;
        const device = sync.deviceZone();
        const fold = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
        const row = (zone, words) => {
            const button = document.createElement('button');
            button.type = 'button';
            const on = zone === current;
            button.className = 'plan-list-menu-item' + (on ? ' is-on' : '');
            button.setAttribute('role', 'menuitemradio');
            button.setAttribute('aria-checked', String(on));
            const count = listMenuCount(null);
            count.textContent = zoneOffsetLabel(zone);
            button.append(listMenuName(words), count, listMenuTick());
            button.title = zone;
            button.addEventListener('click', e => {
                e.stopPropagation();
                closeToolbarMenu(true);
                onPick(zone);
            });
            return button;
        };
        const heading = words => {
            const head = document.createElement('div');
            head.className = 'plan-list-menu-heading is-static';
            head.textContent = words;
            return head;
        };
        const search = document.createElement('label');
        search.className = 'plan-list-menu-search';
        search.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>';
        const input = document.createElement('input');
        input.type = 'text';
        input.value = viewZoneQuery;
        input.placeholder = tx('Search time zones', 'Søg i tidszoner');
        input.setAttribute('aria-label', input.placeholder);
        input.autocomplete = 'off';
        input.spellcheck = false;
        search.appendChild(input);
        const items = document.createElement('div');
        items.className = 'plan-list-menu-items';
        const draw = () => {
            items.replaceChildren();
            const query = fold(viewZoneQuery.trim());
            if (!query) {
                if (!skip.includes(device)) {
                    items.appendChild(heading(tx('This device', 'Denne enhed')));
                    items.appendChild(row(device, zoneCityName(device)));
                }
                const recent = readRecentZones().filter(z => z !== device && sync.isTimeZone(z) && !skip.includes(z));
                if (current && current !== device && !recent.includes(current)) recent.unshift(current);
                if (recent.length) {
                    items.appendChild(heading(tx('Recent', 'Senest brugt')));
                    recent.forEach(z => items.appendChild(row(z, zoneCityName(z))));
                }
                items.appendChild(heading(tx('All time zones', 'Alle tidszoner')));
            }
            const matches = listTimeZones().filter(z => !skip.includes(z)).filter(z => !query ||
                fold(z.replace(/_/g, ' ')).includes(query) ||
                fold(zoneOffsetLabel(z)).includes(query));
            matches.forEach(z => items.appendChild(row(z, z.replace(/_/g, ' '))));
            if (!matches.length) {
                const none = document.createElement('div');
                none.className = 'plan-list-menu-none';
                none.textContent = tx('No time zones match', 'Ingen tidszoner passer');
                items.appendChild(none);
            }
        };
        input.addEventListener('input', () => {
            viewZoneQuery = input.value;
            draw();
        });
        input.addEventListener('keydown', e => {
            if (e.key === 'Enter') {
                e.preventDefault();
                items.querySelector('.plan-list-menu-item')?.click();
            }
            if (e.key === 'Home' || e.key === 'End') e.stopPropagation();
        });
        menu.classList.add('plan-toolbar-menu--lists');
        menu.append(search, items);
        draw();
        requestAnimationFrame(() => {
            input.focus({ preventScroll: true });
            items.querySelector('.plan-list-menu-item.is-on')?.scrollIntoView?.({ block: 'nearest' });
        });
    }

    function createWeekTimeGutter() {
        const gutter = document.createElement('div');
        gutter.className = 'plan-week-time-gutter';

        const headerSpacer = document.createElement('div');
        headerSpacer.className = 'plan-week-time-gutter-header';
        gutter.appendChild(headerSpacer);
        const extras = shownExtraZones();

        const roadmapSpacer = weekRoadmapSpace();
        if (roadmapSpacer) {
            roadmapSpacer.appendChild(weekRowLabel('Roadmap', 'Roadmap', 'roadmap', WEEK_ROADMAP_ICON));
            gutter.appendChild(roadmapSpacer);
        }

        const eventsSpacer = weekEventsSpace();
        eventsSpacer.appendChild(weekRowLabel('All-day', 'Hele dagen'));
        gutter.appendChild(eventsSpacer);

        const dayGoalsSpacer = document.createElement('div');
        dayGoalsSpacer.className = 'plan-week-day-goals-spacer';
        gutter.appendChild(dayGoalsSpacer);

        const alldaySpacer = document.createElement('div');
        alldaySpacer.className = 'plan-week-allday-spacer';
        if (weekAllDayHeight) {
            alldaySpacer.style.display = 'block';
            alldaySpacer.style.minHeight = `${weekAllDayHeight}px`;
        }
        alldaySpacer.appendChild(weekRowLabel('Due', 'Frist', 'due'));
        // The zones' names, at the foot of the rows: each stands right
        // over its column of hours.
        const zoneButton = createViewZoneButton();
        if (zoneButton) {
            const zoneNames = document.createElement('div');
            zoneNames.className = 'plan-week-zone-names';
            if (!phoneWeek()) zoneNames.appendChild(createAddZoneButton());
            extras.forEach(zone => zoneNames.appendChild(createExtraZoneButton(zone)));
            zoneNames.appendChild(zoneButton);
            if (!phoneWeek()) makeZonesDraggable(zoneNames);
            alldaySpacer.appendChild(zoneNames);
        }
        gutter.appendChild(alldaySpacer);

        const hours = document.createElement('div');
        hours.className = 'plan-week-time-hours';
        for (let hour = WEEK_VIEW_START_HOUR; hour <= WEEK_VIEW_END_HOUR; hour++) {
            const label = document.createElement('div');
            label.className = 'plan-week-hour-label';
            label.style.height = `${WEEK_VIEW_HOUR_HEIGHT}px`;
            label.textContent = formatMinutesAsTime(hour * 60);
            hours.appendChild(label);
        }
        // The extra zones' hours, left of the main ones: the same rows, in
        // each zone's time on the week's middle day.
        if (extras.length) {
            hours.style.paddingLeft = `${extras.length * ZONE_COLUMN_PX}px`;
            const at = addDays(weekStartDate, 3);
            const main = window.CalendarSync.viewZone();
            extras.forEach((zone, i) => {
                const diff = zoneOffsetMinutes(zone, at) - zoneOffsetMinutes(main, at);
                const column = document.createElement('div');
                column.className = 'plan-week-zone-hours';
                column.style.left = `${i * ZONE_COLUMN_PX}px`;
                column.style.width = `${ZONE_COLUMN_PX}px`;
                for (let hour = WEEK_VIEW_START_HOUR; hour <= WEEK_VIEW_END_HOUR; hour++) {
                    const label = document.createElement('div');
                    label.className = 'plan-week-zone-hour-label';
                    label.style.height = `${WEEK_VIEW_HOUR_HEIGHT}px`;
                    label.textContent = formatMinutesAsTime((((hour * 60 + diff) % 1440) + 1440) % 1440);
                    column.appendChild(label);
                }
                hours.appendChild(column);
            });
        }
        gutter.appendChild(hours);
        return gutter;
    }

    /*
      More time zones beside the hours, as Notion Calendar has them. The
      "+" over the hours adds one; each is a column of its own hours at the
      left of the main ones. The names over the columns can be dragged into
      another order: the zone at the right, beside the days, is the view
      zone, in which the events stand (setViewZone). A press on an extra
      zone's name gives "Show times in this zone" and "Remove".
    */
    const EXTRA_ZONES_KEY = 'redd-plan-extra-zones';
    const MAX_EXTRA_ZONES = 3;

    function readExtraZones() {
        const sync = window.CalendarSync;
        try {
            const list = JSON.parse(localStorage.getItem(EXTRA_ZONES_KEY) || '[]');
            if (!Array.isArray(list)) return [];
            return [...new Set(list.filter(z => typeof z === 'string' && (!sync || sync.isTimeZone(z))))]
                .slice(0, MAX_EXTRA_ZONES);
        } catch {
            return [];
        }
    }

    function writeExtraZones(list) {
        try {
            localStorage.setItem(EXTRA_ZONES_KEY, JSON.stringify(list.slice(0, MAX_EXTRA_ZONES)));
        } catch {
            /* private mode */
        }
    }

    /** The extra zones the week shows: none on a phone, and never the view zone itself. */
    function shownExtraZones() {
        const sync = window.CalendarSync;
        if (phoneWeek() || !sync || typeof sync.viewZone !== 'function') return [];
        const main = sync.viewZone();
        return readExtraZones().filter(z => z !== main);
    }

    /** The zone's offset from UTC at `at`, in minutes. */
    function zoneOffsetMinutes(zone, at) {
        try {
            const part = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
                .formatToParts(at)
                .find(p => p.type === 'timeZoneName');
            const m = part && /([+-])(\d{1,2})(?::?(\d{2}))?/.exec(part.value);
            if (!m) return 0;
            return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0));
        } catch {
            return 0;
        }
    }

    /**
     * The zones in a new order, left to right: the last is the view zone,
     * the others the extra columns.
     */
    function setZoneOrder(order) {
        const main = order[order.length - 1];
        writeExtraZones(order.slice(0, -1));
        const sync = window.CalendarSync;
        if (main !== sync.viewZone()) setViewZone(main === sync.deviceZone() ? null : main);
        else {
            renderCalendar();
            renderFreeformElements();
        }
    }

    function zoneButtonBase(className, words, title) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = className;
        button.dataset.menuAlign = 'left';
        button.title = title;
        const label = document.createElement('span');
        label.className = 'plan-toolbar-pill-label';
        label.textContent = words;
        button.appendChild(label);
        ['mousedown', 'dblclick'].forEach(type =>
            button.addEventListener(type, e => e.stopPropagation()));
        return button;
    }

    function createAddZoneButton() {
        const full = readExtraZones().length >= MAX_EXTRA_ZONES;
        const button = zoneButtonBase('plan-zone-add-btn', '+',
            full
                ? tx(`At most ${MAX_EXTRA_ZONES} more time zones`, `Højst ${MAX_EXTRA_ZONES} ekstra tidszoner`)
                : tx('Add a time zone', 'Tilføj en tidszone'));
        button.setAttribute('aria-label', button.title);
        button.disabled = full;
        button.addEventListener('pointerdown', e => e.stopPropagation());
        button.addEventListener('click', e => {
            e.stopPropagation();
            if (toolbarMenu && toolbarMenu.key === 'zone-add') {
                closeToolbarMenu(false);
                return;
            }
            viewZoneQuery = '';
            const main = window.CalendarSync.viewZone();
            openToolbarMenu('zone-add', button, menu => {
                menu.classList.add('plan-toolbar-menu--zone');
                fillZoneMenu(menu, {
                    current: null,
                    skip: [main, ...readExtraZones()],
                    onPick: zone => {
                        // Next to the main zone, as the newest.
                        writeExtraZones([...readExtraZones().filter(z => z !== zone), zone]);
                        renderCalendar();
                        renderFreeformElements();
                    },
                });
            }, e.detail === 0 ? 0 : -1);
        });
        return button;
    }

    function createExtraZoneButton(zone) {
        const offset = zoneOffsetLabel(zone);
        const button = zoneButtonBase('plan-view-zone-btn plan-extra-zone-btn', zoneCityName(zone),
            tx(`${zone} (${offset}). Drag to the right to see times in this zone`,
                `${zone} (${offset}). Træk til højre for at se tider i denne zone`));
        button.dataset.zone = zone;
        button.style.width = `${ZONE_COLUMN_PX}px`;
        button.addEventListener('click', e => {
            e.stopPropagation();
            if (button.dataset.dragged === '1') return;
            const key = `zone-extra:${zone}`;
            if (toolbarMenu && toolbarMenu.key === key) {
                closeToolbarMenu(false);
                return;
            }
            openToolbarMenu(key, button, menu => {
                const item = (words, onClick) => {
                    const row = document.createElement('button');
                    row.type = 'button';
                    row.className = 'plan-list-menu-item';
                    row.append(listMenuName(words));
                    row.addEventListener('click', ev => {
                        ev.stopPropagation();
                        closeToolbarMenu(true);
                        onClick();
                    });
                    return row;
                };
                const main = window.CalendarSync.viewZone();
                menu.append(
                    item(tx('Show times in this zone', 'Vis tider i denne zone'), () => {
                        const extras = readExtraZones().filter(z => z !== zone && z !== main);
                        setZoneOrder([...extras, main, zone]);
                    }),
                    item(tx('Remove', 'Fjern'), () => {
                        writeExtraZones(readExtraZones().filter(z => z !== zone));
                        renderCalendar();
                        renderFreeformElements();
                    }),
                );
            }, e.detail === 0 ? 0 : -1);
        });
        return button;
    }

    /**
     * Drag to change the order of a list, as the time zones are dragged:
     * the others move aside while the pointer moves, and when it lets go,
     * onOrder gets the keys (each item's data-sort-key) in their new
     * order. A press that does not move is still a click. With handle,
     * only a press on that part of an item drags it (an account by its
     * heading, not by the calendars in it).
     */
    function makeSortable(items, onOrder, handle) {
        if (items.length < 2) return;
        items.forEach(item => {
            item.classList.add('plan-sortable-item');
            item.addEventListener('pointerdown', down => {
                if (down.button !== 0) return;
                if (handle && !down.target.closest(handle)) return;
                // Not from what is typed in or picked from under the row.
                if (down.target.closest('input, textarea, select, [contenteditable="true"], .plan-toolbar-menu-colours, .plan-calendar-item-settings')) return;
                const startY = down.clientY;
                // The pointer moves in the screen's pixels, a style in the
                // page's (the shell's zoom, see rectOf).
                const zoom = item.offsetHeight ? item.getBoundingClientRect().height / item.offsetHeight : 1;
                const from = items.indexOf(item);
                const others = items.filter(el => el !== item);
                const rects = new Map(items.map(el => [el, el.getBoundingClientRect()]));
                const own = rects.get(item);
                const gap = Math.max(0, rects.get(items[1]).top - rects.get(items[0]).bottom);
                const room = (own.height + gap) / zoom;
                let moving = false;
                let to = from;
                const placeOthers = () => {
                    others.forEach((el, j) => {
                        let shift = 0;
                        if (j < from && j >= to) shift = room;
                        else if (j >= from && j < to) shift = -room;
                        const value = shift ? `0 ${shift}px` : '';
                        if (el.style.translate !== value) el.style.translate = value;
                    });
                };
                const finish = () => {
                    item.classList.remove('is-sort-dragging', 'is-sort-settling');
                    items.forEach(el => { el.style.translate = ''; });
                };
                const onMove = move => {
                    const dy = move.clientY - startY;
                    if (!moving && Math.abs(dy) < 4) return;
                    if (!moving) {
                        moving = true;
                        item.classList.add('is-sort-dragging');
                    }
                    move.preventDefault();
                    item.style.translate = `0 ${dy / zoom}px`;
                    // It goes past each other row whose middle its edge
                    // passed: its top going up, its bottom going down (rows
                    // and accounts are not all the same height).
                    const top = own.top + dy;
                    const bottom = own.bottom + dy;
                    to = others.filter((el, j) => {
                        const r = rects.get(el);
                        const middle = r.top + r.height / 2;
                        return j < from ? top > middle : bottom > middle;
                    }).length;
                    placeOthers();
                };
                const onUp = up => {
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                    window.removeEventListener('pointercancel', onUp);
                    if (!moving) return;
                    // The click that ends a drag is not a press on the row.
                    const eat = e => { e.stopPropagation(); e.preventDefault(); };
                    window.addEventListener('click', eat, true);
                    setTimeout(() => window.removeEventListener('click', eat, true), 0);
                    if (up.type === 'pointercancel' || to === from) {
                        to = from;
                        placeOthers();
                        item.classList.add('is-sort-settling');
                        item.style.translate = '';
                        setTimeout(finish, 170);
                        return;
                    }
                    // Into its new place first, then the new order.
                    const passed = to > from ? others.slice(from, to) : others.slice(to, from);
                    const height = passed.reduce((sum, el) => sum + (rects.get(el).height + gap) / zoom, 0);
                    item.classList.add('is-sort-settling');
                    item.style.translate = `0 ${to > from ? height : -height}px`;
                    const order = others.map(el => el.dataset.sortKey);
                    order.splice(to, 0, item.dataset.sortKey);
                    setTimeout(() => {
                        finish();
                        onOrder(order);
                    }, 170);
                };
                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
                window.addEventListener('pointercancel', onUp);
            });
        });
    }

    /**
     * The zones' names over the hours can be dragged sideways into a new
     * order (setZoneOrder). While a name is dragged, the others slide aside
     * to the places they will have, so a name that is passed changes place
     * with it there and then. Let go, the name goes into its place and the
     * order is kept. A press that does not move is a click.
     */
    function makeZonesDraggable(head) {
        const slots = () => Array.from(head.querySelectorAll('.plan-view-zone-btn'));
        const zoneOf = el => el.dataset.zone || window.CalendarSync.viewZone();
        if (slots().length < 2) return;
        slots().forEach(button => {
            button.dataset.zone = zoneOf(button);
            button.addEventListener('pointerdown', down => {
                down.stopPropagation();
                if (down.button !== 0) return;
                const startX = down.clientX;
                // The pointer moves in the screen's pixels, a style in the
                // page's (the shell's zoom, see rectOf).
                const zoom = button.offsetWidth ? button.getBoundingClientRect().width / button.offsetWidth : 1;
                const all = slots();
                const from = all.indexOf(button);
                const others = all.filter(el => el !== button);
                // Where each name is before the drag, in the screen's pixels.
                const rects = new Map(all.map(el => [el, el.getBoundingClientRect()]));
                const startMiddle = rects.get(button).left + rects.get(button).width / 2;
                // The room the dragged name takes: its width and the gap.
                const gap = all.length > 1 ? Math.max(0, rects.get(all[1]).left - rects.get(all[0]).right) : 0;
                const room = (rects.get(button).width + gap) / zoom;
                let moving = false;
                let to = from;
                button.dataset.dragged = '';
                const placeOthers = () => {
                    others.forEach((el, j) => {
                        // j: its place among the others; before the drag
                        // it was before the dragged name if j < from.
                        let shift = 0;
                        if (j < from && j >= to) shift = room;
                        else if (j >= from && j < to) shift = -room;
                        const value = shift ? `${shift}px 0` : '';
                        if (el.style.translate !== value) el.style.translate = value;
                    });
                };
                const finish = () => {
                    button.classList.remove('is-dragging', 'is-settling');
                    all.forEach(el => { el.style.translate = ''; });
                    head.classList.remove('is-zone-dragging');
                };
                const onMove = move => {
                    const dx = move.clientX - startX;
                    if (!moving && Math.abs(dx) < 4) return;
                    if (!moving) {
                        moving = true;
                        button.classList.add('is-dragging');
                        head.classList.add('is-zone-dragging');
                        try { button.setPointerCapture(down.pointerId); } catch { /* gone */ }
                    }
                    button.style.translate = `${dx / zoom}px 0`;
                    // It goes after each other name whose middle it passed.
                    const middle = startMiddle + dx;
                    to = others.filter(el => {
                        const r = rects.get(el);
                        return middle > r.left + r.width / 2;
                    }).length;
                    placeOthers();
                };
                const onUp = up => {
                    button.removeEventListener('pointermove', onMove);
                    button.removeEventListener('pointerup', onUp);
                    button.removeEventListener('pointercancel', onUp);
                    if (!moving) return;
                    button.dataset.dragged = '1';
                    setTimeout(() => { button.dataset.dragged = ''; }, 0);
                    if (up.type === 'pointercancel' || to === from) {
                        to = from;
                        placeOthers();
                        button.classList.add('is-settling');
                        button.style.translate = '';
                        setTimeout(finish, 180);
                        return;
                    }
                    // Into its new place first, then the new order.
                    const passed = to > from ? others.slice(from, to) : others.slice(to, from);
                    const width = passed.reduce((sum, el) => sum + (rects.get(el).width + gap) / zoom, 0);
                    button.classList.add('is-settling');
                    button.style.translate = `${to > from ? width : -width}px 0`;
                    const order = others.map(zoneOf);
                    order.splice(to, 0, button.dataset.zone);
                    setTimeout(() => {
                        finish();
                        setZoneOrder(order);
                    }, 180);
                };
                button.addEventListener('pointermove', onMove);
                button.addEventListener('pointerup', onUp);
                button.addEventListener('pointercancel', onUp);
            });
        });
    }

    /*
      The rows above the hours (the Roadmap, and Due) can be folded to a
      thin band, to give the hours the room. A press on the row's name does
      it, and again opens it. Kept on this device: one reader wants the
      room on a laptop and not on a big screen.
    */
    const weekFolded = { roadmap: false, due: false };

    function loadWeekFolded() {
        let stored = null;
        try {
            stored = JSON.parse(localStorage.getItem(WEEK_FOLDED_KEY) || 'null');
        } catch {
            stored = null;
        }
        weekFolded.roadmap = Boolean(stored && stored.roadmap === true);
        weekFolded.due = Boolean(stored && stored.due === true);
        const height = Number(localStorage.getItem(WEEK_DUE_HEIGHT_KEY));
        weekDueHeight = Number.isFinite(height) && height > 0 ? Math.round(height) : 0;
    }

    function toggleWeekRow(row) {
        weekFolded[row] = !weekFolded[row];
        try {
            localStorage.setItem(WEEK_FOLDED_KEY, JSON.stringify(weekFolded));
        } catch {
            /* private mode */
        }
        renderCalendar();
        renderFreeformElements();
    }

    // The name of a row of the week, in the column at the left. With `row`,
    // it folds that row away and opens it again.
    // The Roadmap tab's icon (Lucide "map", as in lib/appTabs.ts).
    const WEEK_ROADMAP_ICON = '<svg class="plan-week-row-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"/><path d="M15 5.764v15"/><path d="M9 3.236v15"/></svg>';

    /** The name of a row of the week. With `icon` (an SVG), the row shows
     *  the icon and not the word; the word stays as the button's name. */
    function weekRowLabel(en, da, row, icon) {
        const name = currentLanguage === 'da' ? da : en;
        if (!row) {
            const label = document.createElement('span');
            label.className = 'plan-week-row-label';
            label.textContent = name;
            return label;
        }
        const folded = weekFolded[row];
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'plan-week-row-label plan-week-row-toggle' + (folded ? ' is-folded' : '');
        button.setAttribute('aria-expanded', folded ? 'false' : 'true');
        button.title = folded
            ? (currentLanguage === 'da' ? `Vis ${name}` : `Show ${name}`)
            : (currentLanguage === 'da' ? `Skjul ${name}` : `Hide ${name}`);
        const chevron = document.createElement('span');
        chevron.className = 'plan-week-row-chevron';
        chevron.setAttribute('aria-hidden', 'true');
        // After the name: the names stand at the right of the gutter, so
        // the chevrons of the rows line up under each other.
        if (icon) {
            button.insertAdjacentHTML('beforeend', icon);
            button.setAttribute('aria-label', button.title);
        } else {
            button.appendChild(document.createTextNode(name));
        }
        button.appendChild(chevron);
        button.addEventListener('mousedown', (event) => event.stopPropagation());
        button.addEventListener('click', (event) => {
            event.stopPropagation();
            toggleWeekRow(row);
        });
        return button;
    }

    // The way to a new task for a day, under the day's tasks, while the
    // pointer is in that day. It opens the host's task box, as a double
    // click in the row does. It took the place of "+ Add a goal".
    function createWeekAddTaskButton(dateKey, col) {
        const add = document.createElement('button');
        add.type = 'button';
        add.className = 'plan-week-add-task';
        add.textContent = currentLanguage === 'da' ? '+ Tilføj en opgave' : '+ Add a task';
        add.title = currentLanguage === 'da' ? 'Tilføj en opgave for dagen' : 'Add a task for this day';
        add.addEventListener('mousedown', (event) => event.stopPropagation());
        add.addEventListener('click', (event) => {
            event.stopPropagation();
            const openNew = createEvent || createTask;
            if (!openNew) return;
            const colRect = rectOf(col);
            const at = rectOf(add);
            openNew({
                dateKey,
                startMinutes: null,
                initialKind: 'todo',
                // Under the button, as a menu of it. Beside the day, it
                // opened left of a day near the right edge, and higher up.
                anchor: { left: toScreen(colRect.left), right: toScreen(colRect.right), top: toScreen(at.top), bottom: toScreen(at.bottom), below: true },
            });
        });
        return add;
    }

    function createWeekDayColumn(date) {
        const weekday = date.getDay() === 0 ? 6 : date.getDay() - 1;
        const isWeekend = weekday >= 5;
        const isToday = date.toDateString() === new Date().toDateString();

        const col = document.createElement('div');
        col.className =
            'plan-week-day-column' + (isWeekend ? ' weekend' : '') + (isToday ? ' today' : '');
        col.dataset.dateKey = formatDateKey(date);
        const weekdayLabels =
            currentLanguage === 'da' ? WEEKDAYS_THREE_DA : WEEKDAYS_THREE_EN;
        const weekdayFullLabels =
            currentLanguage === 'da' ? WEEKDAYS_FULL_DA : WEEKDAYS_FULL_EN;
        const dateKey = formatDateKey(date);

        const header = document.createElement('div');
        header.className = 'plan-week-day-header';
        header.innerHTML = `
            <span class="plan-week-day-name" title="${weekdayFullLabels[weekday]} ${date.getDate()}">${weekdayLabels[weekday]} <span class="plan-week-day-num">${date.getDate()}</span></span>
        `;
        col.appendChild(header);

        const roadmapSpace = weekRoadmapSpace();
        if (roadmapSpace) col.appendChild(roadmapSpace);

        // The day's name and the Roadmap are on the page. The card of the
        // day starts under them, with the tasks.
        const card = document.createElement('div');
        card.className = 'plan-week-day-card';
        col.appendChild(card);
        card.appendChild(weekEventsSpace());

        const dayGoals = document.createElement('div');
        dayGoals.className = 'plan-week-day-goals';
        dayGoals.dataset.dateKey = dateKey;
        card.appendChild(dayGoals);

        const body = document.createElement('div');
        body.className = 'plan-week-day-body';

        const alldayRow = document.createElement('div');
        alldayRow.className =
            'plan-week-allday-row' + (isWeekend ? ' weekend' : '') + (isToday ? ' today' : '');
        alldayRow.dataset.dateKey = dateKey;
        if (weekAllDayHeight) {
            alldayRow.style.minHeight = `${weekAllDayHeight}px`;
            alldayRow.style.maxHeight = `${weekAllDayHeight}px`;
            alldayRow.style.overflowY = 'auto';
            alldayRow.classList.add('plan-week-allday-row--synced');
        }

        const holidays = getHolidays(date.getFullYear());
        if (holidays[dateKey]) {
            const holidayEl = document.createElement('span');
            holidayEl.className = 'plan-week-allday-item holiday';
            holidayEl.textContent = holidays[dateKey];
            alldayRow.appendChild(holidayEl);
        }
        const deadlineEl = createDeadlineEl(dateKey, 'plan-week-allday-item');
        if (deadlineEl) alldayRow.appendChild(deadlineEl);
        const coursesEl = createCoursesEl(dateKey, 'plan-week-allday-item');
        if (coursesEl) alldayRow.appendChild(coursesEl);
        const dayTasks = calendarTasks.filter((task) => task.dateKey === dateKey);
        // What the Lists pill hides, not the search: a search says what it
        // keeps. Not what Me | Everyone leaves out either: the switch in the
        // bar says that, and a note on each day of the tasks of others was
        // noise.
        const hiddenToday = dayTasks.filter(
            (task) => matchesSearch(task.name, task.listName) && !taskShownForLists(task)
        ).length;
        const dueTasks = dayTasks.filter((task) => !taskTimeOf(task.id) && taskShown(task));
        const folded = (task) => task.completed && !justDoneTasks.has(task.id);
        const doneCount = dueTasks.filter(folded).length;
        const showDone = weekDoneOpen();
        // The open tasks, then the done ones when they are shown.
        [...dueTasks.filter((task) => !folded(task)), ...(showDone ? dueTasks.filter(folded) : [])]
            .forEach((task) => {
                const item = createTaskItemEl(task, 'plan-week-allday-item');
                // The list of the day, on hover, has the whole name; a
                // tooltip would show over it.
                item.removeAttribute('title');
                item.setAttribute('aria-label', task.name);
                item.dataset.taskId = task.id;
                setupWeekDayListHover(item, dateKey);
                setupWeekBlockDrag(item, { kind: 'task', id: task.id }, {
                    onClick: () => { if (openTask) openTaskCard(task.id, taskAnchorOf(item)); },
                });
                alldayRow.appendChild(item);
            });
        if (doneCount) alldayRow.appendChild(createWeekDoneToggle(doneCount));
        if (hiddenToday) alldayRow.appendChild(createHiddenTasksNote(hiddenToday));
        if (createTask) alldayRow.appendChild(createWeekAddTaskButton(dateKey, col));
        body.appendChild(alldayRow);

        const timeGrid = document.createElement('div');
        timeGrid.className = 'plan-week-time-grid';
        timeGrid.dataset.dateKey = dateKey;
        const gridHeight =
            (WEEK_VIEW_END_HOUR - WEEK_VIEW_START_HOUR + 1) * WEEK_VIEW_HOUR_HEIGHT;
        timeGrid.style.height = `${gridHeight}px`;

        for (let hour = WEEK_VIEW_START_HOUR; hour <= WEEK_VIEW_END_HOUR; hour++) {
            const slot = document.createElement('div');
            slot.className =
                'plan-week-hour-slot' + (isWeekend ? ' weekend' : '') + (isToday ? ' today' : '');
            slot.dataset.hour = String(hour);
            slot.dataset.dateKey = dateKey;
            slot.style.height = `${WEEK_VIEW_HOUR_HEIGHT}px`;
            timeGrid.appendChild(slot);
        }
        body.appendChild(timeGrid);
        card.appendChild(body);

        // Legacy hook for month-style note queries (hidden, unused in week layout)
        const legacyRow = document.createElement('div');
        legacyRow.className = 'plan-day-row plan-week-day-row hidden';
        legacyRow.dataset.dateKey = dateKey;
        const legacyNoteArea = document.createElement('div');
        legacyNoteArea.className = 'plan-note-area';
        legacyRow.appendChild(legacyNoteArea);
        card.appendChild(legacyRow);

        return col;
    }

    // A line with hours: drawn down the hours of one day in the week view.
    function lineHasTime(line) {
        return Boolean(line) && Number.isFinite(line.startMinutes) && Number.isFinite(line.endMinutes);
    }

    // Bold, italic and underline on a whole note, kept on the note as its
    // colours are (note.bold, note.italic, note.underline). A part of the
    // words can still be made bold in place, as HTML in note.html; this is
    // the whole note, set with the note selected and no words picked out.
    const NOTE_TEXT_STYLES = {
        bold: ['fontWeight', '700'],
        italic: ['fontStyle', 'italic'],
        underline: ['textDecoration', 'underline'],
    };
    function applyNoteTextStyle(el, note) {
        Object.entries(NOTE_TEXT_STYLES).forEach(([flag, [prop, value]]) => {
            el.style[prop] = note[flag] ? value : '';
        });
    }

    // The toolbar's bold, italic and underline show which the note has.
    function syncNoteStyleButtons(note) {
        container.querySelectorAll('.plan-note-toolbar .plan-toolbar-btn[data-command]').forEach((btn) => {
            btn.classList.toggle('is-on', Boolean(note && note[btn.dataset.command]));
        });
    }

    // The words of the reader's own note in the week view, as the Months view
    // shows a note: the hand font, the note's own colours, and the same menu.
    function dressWeekNoteText(textEl, note) {
        if (!textEl) return;
        textEl.classList.add('plan-week-note-text');
        textEl.dataset.noteId = note.id;
        if (note.fontColor) textEl.style.color = note.fontColor;
        if (note.bgColor) textEl.style.backgroundColor = note.bgColor;
        applyNoteTextStyle(textEl, note);
        // While the words are changed in place (the second click).
        textEl.addEventListener('input', () => {
            note.html = textEl.innerHTML;
            note.text = textEl.textContent.trim();
            saveData();
        });
        textEl.addEventListener('blur', () => {
            if (textEl.getAttribute('contenteditable') !== 'true') return;
            textEl.setAttribute('contenteditable', 'false');
            // No words left: the note goes, as in the week view before.
            if (!textEl.textContent.trim()) {
                pushHistory();
                freeformNotes = freeformNotes.filter((item) => item.id !== note.id);
                saveData();
                deselectElement();
                renderFreeformElements();
            }
        });
    }

    // A click on the reader's own note: the first one selects it and gives the
    // menu of the Months view, the second one puts the caret in its words.
    function selectWeekNote(note, textEl, event) {
        if (!textEl) return;
        if (event) window._lastClickEvent = { clientX: event.clientX, clientY: event.clientY };
        const shiftKey = Boolean(event && event.shiftKey);
        const wasAlone = selectedElements.length === 1 && selectedElements[0].type === 'note' && selectedElements[0].id === note.id;
        showNoteEditor(note.id, textEl, shiftKey);
        // One click writes: chosen alone, the note opens at once for its words.
        if (!shiftKey && !wasAlone && selectedElements.length === 1 && selectedElements[0].id === note.id) {
            showNoteEditor(note.id, textEl, false);
        }
    }

    function createWeekTimedLine(line) {
        const range = weekGridRange();
        const start = Math.min(Math.max(line.startMinutes, range.start), range.end);
        const end = Math.min(Math.max(line.endMinutes, start + WEEK_BLOCK_SHORTEST_MINUTES), range.end);
        const el = document.createElement('div');
        el.className = 'plan-week-line' + (line.source === 'calendar' ? ' calendar-event' : '');
        el.dataset.weekLineId = line.id;
        el.style.top = `${weekMinutesToTop(start)}px`;
        el.style.height = `${weekMinutesToTop(end) - weekMinutesToTop(start)}px`;
        const bar = document.createElement('div');
        bar.className = 'plan-week-line-bar vertical';
        bar.style.width = `${line.width || 8}px`;
        if (line.color) bar.style.background = line.color;
        const name = document.createElement('span');
        name.className = 'plan-week-line-label';
        name.textContent = line.label || '';
        el.appendChild(bar);
        el.appendChild(name);
        if (line.source !== 'calendar') {
            el.title = `${formatWeekBlockHours(start, end)} — click for the menu`;
            el.addEventListener('mousedown', (event) => event.stopPropagation());
            el.addEventListener('click', (event) => {
                event.stopPropagation();
                showLineEditor(line.id, bar);
            });
        } else {
            openableEvent(el, line);
        }
        return el;
    }

    function createWeekAllDayEvent(note) {
        const el = document.createElement('div');
        el.className =
            'plan-week-allday-item' +
            (note.source === 'calendar' ? ' calendar-event' : ' user-event');
        el.textContent = noteDisplayText(note);
        if (note.source === 'calendar') {
            tintWithCalendar(el, note);
            openableEvent(el, note);
        }
        return el;
    }

    /**
     * An event in its calendar's colour, the colour of the calendar's dot in
     * the Calendars menu: plan.css mixes it into the fill and the edge.
     */
    /*
     * The colour an event is filled from. The fill is a part of the
     * calendar's colour over the page (plan.css, --cal), so a pale colour
     * gave a grey: the eight pale ones could not be told apart. A pale or
     * a weak colour is made deeper first, in its own hue: no lighter than
     * 58% and no weaker than 55%. A colour that is deep already (the blue)
     * and a grey stay as they are.
     */
    const eventTints = new Map();
    function eventTint(hex) {
        const key = String(hex).toLowerCase();
        if (eventTints.has(key)) return eventTints.get(key);
        let tint = hex;
        const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(key);
        if (m) {
            const [r, g, b] = m.slice(1).map((part) => parseInt(part, 16) / 255);
            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const l = (max + min) / 2;
            const d = max - min;
            const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
            if (sat >= 0.08 && (l > 0.58 || sat < 0.55)) {
                let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
                h = Math.round(((h * 60) + 360) % 360);
                tint = `hsl(${h} ${Math.round(Math.max(sat, 0.55) * 100)}% ${Math.round(Math.min(l, 0.58) * 100)}%)`;
            }
        }
        eventTints.set(key, tint);
        return tint;
    }

    /*
     * The colour of the words on a picked event, which is filled with the
     * tint itself (plan.css): white, or a dark one on a tint too light for
     * white (the yellows and the light greens).
     */
    const eventTintInks = new Map();
    function eventTintInk(tint) {
        if (eventTintInks.has(tint)) return eventTintInks.get(tint);
        let rgb = null;
        const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(tint);
        const hsl = /^hsl\((\d+) (\d+)% (\d+)%\)$/.exec(tint);
        if (hex) rgb = hex.slice(1).map((part) => parseInt(part, 16) / 255);
        else if (hsl) {
            const h = Number(hsl[1]);
            const sat = Number(hsl[2]) / 100;
            const l = Number(hsl[3]) / 100;
            const a = sat * Math.min(l, 1 - l);
            const f = (n) => {
                const k = (n + h / 30) % 12;
                return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
            };
            rgb = [f(0), f(8), f(4)];
        }
        let ink = '#fff';
        if (rgb) {
            const [r, g, b] = rgb.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
            const whiteContrast = 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
            if (whiteContrast < 3) ink = '#10202a';
        }
        eventTintInks.set(tint, ink);
        return ink;
    }

    function tintWithCalendar(el, note) {
        if (!note.fontColor) return;
        const tint = eventTint(note.fontColor);
        el.style.setProperty('--cal', tint);
        el.style.setProperty('--cal-ink', eventTintInk(tint));
    }

    /** An event's padding and border, and one line of its name: plan.css. */
    const WEEK_EVENT_CHROME = 10;
    const WEEK_EVENT_CHROME_SHORT = 4;
    const WEEK_EVENT_LINE = 15;

    /** An event's place in a few words: a video link as its site ("zoom.us"). */
    function weekEventPlace(location) {
        const text = typeof location === 'string' ? location.trim() : '';
        if (!text) return '';
        if (/^https?:\/\//i.test(text)) {
            try {
                return new URL(text).hostname.replace(/^www\./, '');
            } catch {
                return text;
            }
        }
        return text.split('\n')[0];
    }

    /*
     * The parts of an event with times, one a day: an event over midnight
     * goes to the foot of its day, and on from the top of the next. Each
     * part has the day, and the minutes it goes from and to there.
     */
    function weekEventParts({ dateKey, endDateKey, startMinutes, endMinutes }) {
        const start = startMinutes ?? 9 * 60;
        const end = endMinutes ?? start + 60;
        const lastKey = endDateKey && endDateKey > dateKey ? endDateKey : dateKey;
        if (lastKey === dateKey) {
            return [{ dateKey, from: start, to: end > start ? end : start + 60, first: true, last: true, minutes: Math.max(end - start, 0) }];
        }
        const parts = [];
        let days = 0;
        for (let key = dateKey; key <= lastKey; key = formatDateKey(addDays(parseDateKey(key), 1))) {
            const from = key === dateKey ? start : 0;
            const to = key === lastKey ? end : 24 * 60;
            // One that ends at midnight has no part on the next day.
            if (to > from) parts.push({ dateKey: key, from, to, first: key === dateKey, last: false });
            days += 1;
        }
        parts[parts.length - 1].last = true;
        const minutes = (days - 1) * 24 * 60 + end - start;
        return parts.map((part) => ({ ...part, minutes }));
    }

    function createWeekTimedEvent(note, part) {
        const el = document.createElement('div');
        el.dataset.eventUid = note.calendarEventUid || '';
        el.className =
            'plan-week-event' +
            (note.source === 'calendar' ? ' calendar-event' : ' user-event') +
            (part.first ? '' : ' continues-before') +
            (part.last ? '' : ' continues-after');

        const startMin = part.from;
        const endMin = part.to;

        const rangeStart = WEEK_VIEW_START_HOUR * 60;
        const rangeEnd = (WEEK_VIEW_END_HOUR + 1) * 60;
        const clampedStart = Math.max(startMin, rangeStart);
        const clampedEnd = Math.min(endMin, rangeEnd);
        if (clampedEnd <= rangeStart || clampedStart >= rangeEnd) {
            el.classList.add('hidden');
            return el;
        }

        const top = ((clampedStart - rangeStart) / 60) * WEEK_VIEW_HOUR_HEIGHT;
        const height = Math.max(
            ((clampedEnd - clampedStart) / 60) * WEEK_VIEW_HOUR_HEIGHT,
            22
        );
        el.style.top = `${top}px`;
        el.style.height = `${height}px`;

        const timeEl = document.createElement('span');
        timeEl.className = 'plan-week-event-time';
        // The hours of the whole event, on each of its days.
        const alone = part.first && part.last;
        timeEl.textContent = alone
            ? `${formatMinutesAsTime(startMin)} – ${formatMinutesAsTime(endMin % (24 * 60))}`
            : `${formatMinutesAsTime(note.startMinutes ?? 9 * 60)} – ${formatMinutesAsTime(note.endMinutes ?? 0)}`;
        // One of a repeating series: a small mark after the time.
        if (note.recurringEventId) {
            const mark = document.createElement('span');
            mark.className = 'plan-week-event-repeat';
            mark.title = tx('Repeating event', 'Gentaget begivenhed');
            mark.innerHTML = '<svg viewBox="0 0 24 24" width="9" height="9" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>';
            timeEl.appendChild(mark);
        }

        const titleEl = document.createElement('span');
        titleEl.className = 'plan-week-event-title';
        titleEl.textContent = noteDisplayText(note);
        /*
          The name first, as Apple's calendar has it, in as many whole lines
          as the event's height holds. The time comes after it, and only
          when a line is left: plan.css wraps it into a second column, out
          of sight, when it does not fit. Cut mid-line, a short event showed
          its time and the top halves of a word.
        */
        // Under a line and its padding (a quarter of an hour): less padding,
        // so the one line shows whole.
        const short = height < WEEK_EVENT_CHROME + WEEK_EVENT_LINE;
        if (short) el.classList.add('plan-week-event--short');
        const room = height - (short ? WEEK_EVENT_CHROME_SHORT : WEEK_EVENT_CHROME);
        const titleLines = Math.max(1, Math.floor(room / WEEK_EVENT_LINE));
        titleEl.style.webkitLineClamp = String(titleLines);
        // One line: cut where the line ends, in a word if need be. The
        // clamp cuts at the last whole word, and "Robin : University of…"
        // in a narrow event showed as "Robin :…" with half the line empty.
        if (titleLines === 1) titleEl.classList.add('plan-week-event-title--one-line');

        el.appendChild(titleEl);
        el.appendChild(timeEl);
        // Where, after the time, as Apple's calendar has it. Shown only
        // when a line is left for it, as the time is (plan.css).
        const place = weekEventPlace(note.location);
        if (place) {
            const placeEl = document.createElement('span');
            placeEl.className = 'plan-week-event-place';
            placeEl.textContent = place;
            placeEl.title = String(note.location);
            el.appendChild(placeEl);
        }

        if (note.source === 'calendar') {
            tintWithCalendar(el, note);
            openableEvent(el, note);
            movableEvent(el, note, part);
        }

        return el;
    }

    /*
     * Whether a drop on a day's Due row makes a to-do of this event. Only
     * an event whose delete takes nothing from other people: the reader's
     * own, with no guests, and not one of a series. The host checks again.
     */
    function canNoteBeTask(note) {
        return Boolean(eventToTask)
            && !note.recurringEventId
            && canModifyCalendarNote({ ...note, guestsCanModify: false })
            && !(Array.isArray(note.attendees) ? note.attendees : []).some((a) => a && !a.self);
    }

    /** The Due row of a day in the week, under the pointer. */
    function findWeekDueRowTarget(clientX, clientY) {
        const dateKey = weekDayKeyAtX(clientX);
        const column = dateKey && container.querySelector(`.plan-week-day-column[data-date-key="${dateKey}"]`);
        const row = column && column.querySelector('.plan-week-allday-row');
        if (!row) return null;
        const rect = rectOf(row);
        return clientY >= rect.top && clientY < rect.bottom ? { dateKey, row } : null;
    }

    /*
     * An event held over a day's Due row: the row is framed and the to-do
     * the event will be shows in it, first of the day's tasks, as a new
     * task shows while it is typed (renderTaskDraft).
     */
    let eventTaskDropKey = null;
    function showEventTaskDrop(due, name) {
        const key = due ? due.dateKey : null;
        if (key === eventTaskDropKey) return;
        eventTaskDropKey = key;
        container.querySelectorAll('.plan-week-allday-row.is-event-drop')
            .forEach((row) => row.classList.remove('is-event-drop'));
        activeTaskDraft = key ? { dateKey: key, name } : null;
        renderTaskDraft();
        if (due) due.row.classList.add('is-event-drop');
    }

    /** Whether this Google event can be edited by the calendar's owner. */
    function canModifyCalendarNote(note) {
        if (note.guestsCanModify) return true;
        const attendees = Array.isArray(note.attendees) ? note.attendees : [];
        if (note.organizer) {
            if (note.organizer.self === true) return true;
            if (note.organizer.self === false) return false;
            const selfAttendee = attendees.find((a) => a && a.self);
            if (selfAttendee && selfAttendee.organizer) return true;
            if (note.organizer.email) return false;
        }
        const organizerAttendee = attendees.find((a) => a && a.organizer);
        if (organizerAttendee) return Boolean(organizerAttendee.self);
        return true;
    }

    /*
     * A Google event in the Week view can be dragged to another time or day,
     * as in Apple's calendar. The pale block shows where it will land; on
     * the drop the host writes it (and first asks, when people are invited).
     * The event keeps its length. A drag never opens or selects it.
     */
    /*
     * The two ends of an event in the hours: dragged up or down, the event
     * starts or ends at another time, as a block of a task does. The event
     * is drawn at its new hours while it is held, and the host writes them
     * when it is let go.
     */
    function eventEndHandles(el, note, part) {
        if (!Number.isFinite(note.startMinutes) || !Number.isFinite(note.endMinutes)) return;
        // One that ends at midnight ends at the foot of its day, not at 0.
        const endedAt = part.to;
        ['top', 'bottom'].forEach((edge) => {
            const handle = document.createElement('div');
            handle.className = `plan-week-block-handle plan-week-block-handle--${edge} plan-week-event-handle`;
            el.appendChild(handle);
            handle.addEventListener('mousedown', (event) => event.stopPropagation());
            handle.addEventListener('pointerdown', (event) => {
                if (event.button !== 0) return;
                event.preventDefault();
                event.stopPropagation();
                const range = weekGridRange();
                const from = { y: pointerY(event), top: el.style.top, height: el.style.height };
                let startMinutes = note.startMinutes;
                let endMinutes = endedAt;
                let moved = false;
                isWeekGoalDragInProgress = true;
                closeEventCard();
                el.classList.add('is-resizing');
                // The hours are the first words of the time; a mark of a
                // repeating event can come after them, and stays.
                const timeEl = el.querySelector('.plan-week-event-time');
                const hours = timeEl && timeEl.firstChild && timeEl.firstChild.nodeType === 3 ? timeEl.firstChild : null;
                const words = hours ? hours.nodeValue : '';

                // By how far the pointer went, not by where it is: a short
                // event is drawn taller than its hours.
                const onMove = (e) => {
                    e.preventDefault();
                    const by = snapWeekMinutes(((pointerY(e) - from.y) / WEEK_VIEW_HOUR_HEIGHT) * 60);
                    if (by !== 0) moved = true;
                    if (edge === 'top') {
                        startMinutes = Math.min(Math.max(note.startMinutes + by, range.start), endMinutes - WEEK_BLOCK_SHORTEST_MINUTES);
                    } else {
                        endMinutes = Math.max(Math.min(endedAt + by, range.end), startMinutes + WEEK_BLOCK_SHORTEST_MINUTES);
                    }
                    el.style.top = `${weekMinutesToTop(startMinutes)}px`;
                    el.style.height = `${Math.max(weekMinutesToTop(endMinutes) - weekMinutesToTop(startMinutes), 12)}px`;
                    if (hours) hours.nodeValue = `${formatMinutesAsTime(startMinutes)} – ${formatMinutesAsTime(endMinutes)}`;
                };
                const end = (write) => {
                    isWeekGoalDragInProgress = false;
                    document.removeEventListener('pointermove', onMove);
                    document.removeEventListener('pointerup', onUp);
                    document.removeEventListener('pointercancel', onCancel);
                    el.classList.remove('is-resizing');
                    const changed = startMinutes !== note.startMinutes || endMinutes !== endedAt;
                    if (write && changed) return true;
                    el.style.top = from.top;
                    el.style.height = from.height;
                    if (hours) hours.nodeValue = words;
                    return false;
                };
                const onCancel = () => end(false);
                const onUp = (upEvent) => {
                    if (moved) {
                        // The click that ends a drag is not a click on the event.
                        upEvent.preventDefault();
                        const swallow = (clickEvent) => {
                            clickEvent.stopPropagation();
                            clickEvent.preventDefault();
                        };
                        window.addEventListener('click', swallow, { capture: true, once: true });
                        setTimeout(() => window.removeEventListener('click', swallow, true), 0);
                    }
                    if (!end(true)) return;
                    Promise.resolve(moveEvent(buildOpenedEventPayload(note), {
                        dateKey: note.dateKey,
                        startMinutes,
                        endMinutes,
                    })).catch((err) => console.error('[Plan] Could not change the event\'s time:', err));
                };
                document.addEventListener('pointermove', onMove);
                document.addEventListener('pointerup', onUp);
                document.addEventListener('pointercancel', onCancel);
            });
        });
    }

    function movableEvent(el, note, part) {
        if (!moveEvent) return;
        const uid = String(note.calendarEventUid || '');
        if (note.calendarKind !== 'google' || !uid || uid.startsWith('temp-')) return;
        if (!canModifyCalendarNote(note)) return;
        // An event of a day or more keeps its days: not moved by a drag. One
        // over midnight is moved by its first part.
        if (!part.first || part.minutes >= 24 * 60) return;
        el.classList.add('plan-week-event--movable');
        if (part.last) eventEndHandles(el, note, part);
        el.addEventListener('pointerdown', (event) => {
            if (event.button !== 0) return;
            if (event.target.closest('a, button, .plan-week-block-handle')) return;
            const startX = pointerX(event);
            const startY = pointerY(event);
            const grabOffsetMinutes = snapWeekMinutes(((startY - rectOf(el).top) / WEEK_VIEW_HOUR_HEIGHT) * 60);
            const duration = Math.max(part.minutes || part.to - part.from, WEEK_BLOCK_SHORTEST_MINUTES);
            let dragging = false;

            const placeOf = (clientX, clientY) => {
                const target = findWeekTimeDropTarget(clientX, clientY);
                if (!target) return null;
                const range = weekGridRange();
                const start = Math.min(Math.max(target.minutes - grabOffsetMinutes, range.start), range.end - WEEK_BLOCK_SHORTEST_MINUTES);
                return { target, dateKey: target.dateKey, startMinutes: start, endMinutes: start + duration };
            };
            // Over the top of a day, above its Due row (the day's name and
            // the All-day band): the event becomes an all-day event there.
            const allDayOf = (clientX, clientY) => {
                const dateKey = weekDayKeyAtX(clientX);
                const column = dateKey && container.querySelector(`.plan-week-day-column[data-date-key="${dateKey}"]`);
                const due = column && column.querySelector('.plan-week-allday-row');
                if (!column || !due) return null;
                const top = rectOf(column).top;
                return clientY >= top - 4 && clientY < rectOf(due).top ? { dateKey, column } : null;
            };
            // Over a day's Due row: dropped there, the event becomes a
            // to-do of that day. Only an event whose delete takes nothing
            // from other people: the reader's own, with no guests, and not
            // one of a series. The host checks again.
            const canBeTask = canNoteBeTask(note);
            const dueOf = (clientX, clientY) => (canBeTask ? findWeekDueRowTarget(clientX, clientY) : null);
            const markDue = (due) => showEventTaskDrop(due, noteDisplayText(note));
            // The event shows in the All-day band of the day it is held
            // over, as a bar, the way it will be when dropped.
            let allDayColumn = null;
            const markAllDay = (column) => {
                if (column === allDayColumn) return;
                allDayColumn = column;
                weekAllDayDrop = column
                    ? {
                        dateKey: column.dataset.dateKey,
                        title: noteDisplayText(note),
                        color: note.fontColor ? eventTint(note.fontColor) : null,
                    }
                    : null;
                drawWeekAllDay();
            };
            const cleanup = () => {
                isWeekGoalDragInProgress = false;
                document.removeEventListener('pointermove', onMove);
                document.removeEventListener('pointerup', onUp);
                document.removeEventListener('pointercancel', onCancel);
                el.classList.remove('plan-week-block--source-hidden');
                showWeekBlockGhost(null);
                markAllDay(null);
                markDue(null);
            };
            const onMove = (e) => {
                if (!dragging) {
                    if (Math.hypot(pointerX(e) - startX, pointerY(e) - startY) < GOAL_DRAG_THRESHOLD_PX) return;
                    dragging = true;
                    isWeekGoalDragInProgress = true;
                    closeEventCard();
                    el.classList.add('plan-week-block--source-hidden');
                }
                e.preventDefault();
                const allDay = allDayOf(pointerX(e), pointerY(e));
                markAllDay(allDay && allDay.column);
                const due = allDay ? null : dueOf(pointerX(e), pointerY(e));
                markDue(due);
                const place = allDay || due ? null : placeOf(pointerX(e), pointerY(e));
                showWeekBlockGhost(place && place.target, duration, grabOffsetMinutes, el);
            };
            const onCancel = () => cleanup();
            const onUp = (upEvent) => {
                const allDay = dragging ? allDayOf(pointerX(upEvent), pointerY(upEvent)) : null;
                const due = dragging && !allDay ? dueOf(pointerX(upEvent), pointerY(upEvent)) : null;
                const place = dragging && !allDay && !due ? placeOf(pointerX(upEvent), pointerY(upEvent)) : null;
                const dragged = dragging;
                cleanup();
                if (!dragged) return;
                upEvent.preventDefault();
                // The click that ends a drag is not a click on the event.
                const swallow = (clickEvent) => {
                    clickEvent.stopPropagation();
                    clickEvent.preventDefault();
                };
                window.addEventListener('click', swallow, { capture: true, once: true });
                setTimeout(() => window.removeEventListener('click', swallow, true), 0);
                if (due) {
                    Promise.resolve(eventToTask(buildOpenedEventPayload(note), due.dateKey))
                        .catch((err) => console.error('[Plan] Could not make the to-do:', err));
                    return;
                }
                if (allDay) {
                    Promise.resolve(moveEvent(buildOpenedEventPayload(note), {
                        dateKey: allDay.dateKey,
                        startMinutes: 0,
                        endMinutes: 0,
                        isAllDay: true,
                    })).catch((err) => console.error('[Plan] Could not move the event:', err));
                    return;
                }
                if (!place) return;
                const sameTime = place.dateKey === note.dateKey && place.startMinutes === note.startMinutes;
                if (sameTime) return;
                Promise.resolve(moveEvent(buildOpenedEventPayload(note), {
                    dateKey: place.dateKey,
                    startMinutes: place.startMinutes,
                    endMinutes: place.endMinutes,
                })).catch((err) => console.error('[Plan] Could not move the event:', err));
            };
            document.addEventListener('pointermove', onMove);
            document.addEventListener('pointerup', onUp);
            document.addEventListener('pointercancel', onCancel);
        });
    }

    function renderWeekFreeformElements(isVisible) {
        // The strip's bars are placed by the days' sizes, which a resize changes.
        drawWeekRoadmap();
        weekNotesVisible = isVisible;
        // The calendars' all-day events: bars across their days, in a row of
        // their own at the top of the days (drawWeekAllDay), as Apple's
        // Calendar has them. One a day in the Due row stood apart from its
        // next day's, and a trip of a week was seven chips.
        weekAllDayEntries = [];
        freeformNotes.filter(isVisible).forEach((note) => {
            if (!note.dateKey) return;
            if (note.source === 'calendar' && !isOwnNote(note) && (note.isAllDay || note.startMinutes == null)) {
                weekAllDayEntries.push({ id: `n:${note.id}`, start: note.dateKey, end: note.dateKey, title: noteDisplayText(note), item: note });
                return;
            }
            const allDay = note.isAllDay || note.startMinutes == null;
            // An event of a calendar with times, on each of its days in view.
            if (!allDay && !isOwnNote(note)) {
                weekEventParts(note).forEach((part) => {
                    if (!isDateInVisibleWeek(part.dateKey)) return;
                    const grid = container.querySelector(`.plan-week-time-grid[data-date-key="${part.dateKey}"]`);
                    if (grid) grid.appendChild(createWeekTimedEvent(note, part));
                });
                return;
            }
            if (!isDateInVisibleWeek(note.dateKey)) return;

            if (allDay) {
                const allday = container.querySelector(
                    `.plan-week-allday-row[data-date-key="${note.dateKey}"]`
                );
                if (!allday) return;
                const el = createWeekAllDayEvent(note);
                if (isOwnNote(note)) {
                    // The reader's own note: a drag takes it to a time, a click changes its words.
                    el.classList.add('plan-week-own-note');
                    el.title = tx('Drag to a time. Click to change.', 'Træk til et tidspunkt. Klik for at ændre.');
                    dressWeekNoteText(el, note);
                    setupWeekBlockDrag(el, { kind: 'note', id: note.id }, {
                        onClick: (event) => selectWeekNote(note, el, event),
                    });
                }
                allday.appendChild(el);
            }
            // The reader's own note with hours is a block (see renderWeekBlocks).
        });

        freeformLines.filter(isVisible).forEach((line) => {
            if (!line.startDate || !line.endDate) return;

            // A line drawn down the hours of one day.
            if (lineHasTime(line)) {
                if (!isDateInVisibleWeek(line.startDate)) return;
                const grid = container.querySelector(`.plan-week-time-grid[data-date-key="${line.startDate}"]`);
                if (grid) grid.appendChild(createWeekTimedLine(line));
                return;
            }

            const label = line.label?.trim();
            if (!label) return;
            if (line.source === 'calendar') {
                const [start, end] = line.startDate <= line.endDate
                    ? [line.startDate, line.endDate] : [line.endDate, line.startDate];
                weekAllDayEntries.push({ id: `l:${line.id}`, start, end, title: label, item: line });
                return;
            }

            const drawn = weekRenderedRange();
            for (let i = drawn.first; i <= drawn.last; i++) {
                const dayKey = formatDateKey(addDays(weekStartDate, i));
                if (dayKey < line.startDate || dayKey > line.endDate) continue;

                const allday = container.querySelector(
                    `.plan-week-allday-row[data-date-key="${dayKey}"]`
                );
                if (!allday) continue;

                const el = document.createElement('div');
                el.className =
                    'plan-week-allday-item line-event' +
                    (line.source === 'calendar' ? ' calendar-event' : ' user-event');
                if (line.source === 'calendar') {
                    el.textContent = label;
                    tintWithCalendar(el, line);
                    openableEvent(el, line);
                } else {
                    // The reader's own line, as the Months view has it: its
                    // name in the hand font over a bar of its colour. A click
                    // gives the menu of the Months view.
                    el.classList.add('plan-week-own-line');
                    el.dataset.weekLineId = line.id;
                    const name = document.createElement('span');
                    name.className = 'plan-week-line-label';
                    // The name stands on the first day that shows. The bar goes on.
                    name.textContent = dayKey === line.startDate || i === drawn.first ? label : '\u00a0';
                    const bar = document.createElement('span');
                    bar.className = 'plan-week-line-bar';
                    bar.style.height = `${Math.min(line.width || 8, 8)}px`;
                    if (line.color) bar.style.background = line.color;
                    el.appendChild(name);
                    el.appendChild(bar);
                    el.addEventListener('mousedown', (event) => event.stopPropagation());
                    el.addEventListener('click', (event) => {
                        event.stopPropagation();
                        showLineEditor(line.id, bar);
                    });
                }
                allday.appendChild(el);
            }
        });

        drawWeekAllDay();
        renderWeekBlocks();
        markWeekCurrentTimeIndicator();
        // Notes and calendar events came into the all-day rows above.
        requestAnimationFrame(() => { if (isInitialized) syncWeekGoalGutterSpacer(); });
    }

    /** The day and the time of day now, in the view zone (CalendarSync). */
    function viewNow() {
        const now = new Date();
        const sync = window.CalendarSync;
        if (sync && typeof sync.zonedParts === 'function') {
            const p = sync.zonedParts(now);
            return { key: `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`, minutes: p.minutes };
        }
        return { key: formatDateKey(now), minutes: now.getHours() * 60 + now.getMinutes() };
    }

    let weekNowTimer = 0;

    /*
     * The time of day in the week, as Apple's Calendar shows it: the time
     * in a pill beside the hours, a faint line from there to today, and the
     * strong line on today. An hour's label that the pill is
     * on is not shown. Drawn again each minute.
     */
    function markWeekCurrentTimeIndicator() {
        clearTimeout(weekNowTimer);
        if (!container) return;
        container.querySelectorAll('.plan-week-now-marker, .plan-week-now-faint, .plan-week-now-pill')
            .forEach((el) => el.remove());
        container.querySelectorAll('.plan-week-hour-label.is-under-now')
            .forEach((el) => el.classList.remove('is-under-now'));
        if (calendarViewMode !== 'week') return;
        weekNowTimer = setTimeout(() => {
            if (isInitialized && container && calendarViewMode === 'week') markWeekCurrentTimeIndicator();
        }, 60000 - (Date.now() % 60000) + 500);

        const { key: todayKey, minutes } = viewNow();
        if (!isDateInVisibleWeek(todayKey)) return;

        const rangeStart = WEEK_VIEW_START_HOUR * 60;
        const rangeEnd = (WEEK_VIEW_END_HOUR + 1) * 60;
        if (minutes < rangeStart || minutes > rangeEnd) return;
        const top = `${((minutes - rangeStart) / 60) * WEEK_VIEW_HOUR_HEIGHT}px`;

        container.querySelectorAll('.plan-week-time-grid').forEach((grid) => {
            const marker = document.createElement('div');
            const isToday = grid.dataset.dateKey === todayKey;
            // Not on the days after today: the faint line leads from the
            // pill beside the hours to today, and stops there.
            if (!isToday && String(grid.dataset.dateKey) > todayKey) return;
            marker.className = isToday ? 'plan-week-now-marker' : 'plan-week-now-faint';
            marker.style.top = top;
            grid.appendChild(marker);
        });

        const hours = container.querySelector('.plan-week-time-hours');
        if (!hours) return;
        const pill = document.createElement('div');
        pill.className = 'plan-week-now-pill';
        pill.style.top = top;
        // Always with its minutes: "20:00", not the "20" of an hour's label.
        pill.textContent = new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60)
            .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', ...clockOptions() })
            .replace(/\s?[AP]M$/i, '');
        hours.appendChild(pill);
        hours.querySelectorAll('.plan-week-hour-label').forEach((label, i) => {
            const at = (WEEK_VIEW_START_HOUR + i) * 60;
            if (Math.abs(at - minutes) < 17) label.classList.add('is-under-now');
        });
    }

    /*
      The week opens at the working day: the hours from 07:00 are at the top,
      under the rows that stay in view (the Roadmap, the goals and Due: see
      the sticky rows). With today in view late in the day, it opens at the
      time of day instead, so that "now" is in view.
    */
    function scrollWeekViewToTop() {
        if (calendarViewMode !== 'week' || !calendarContainer || !container) return;
        const grid = container.querySelector('.plan-calendar-grid.plan-week-grid');
        const column = grid && grid.querySelector('.plan-week-day-column');
        const timeGrid = column && column.querySelector('.plan-week-time-grid');
        if (!timeGrid) {
            calendarContainer.scrollTop = 0;
            return;
        }
        const minuteY = minutes => ((minutes - WEEK_VIEW_START_HOUR * 60) / 60) * WEEK_VIEW_HOUR_HEIGHT;
        // The hours that show under the rows that stay in view.
        // From the day's name down to the hours. (Not from the name's
        // offsetTop: a stuck name gives where it is stuck.)
        let pinned = 0;
        for (let at = timeGrid; at && at !== column; at = at.offsetParent) pinned += at.offsetTop;
        const shown = calendarContainer.clientHeight - pinned;
        // A little room over the hour, so that its number is not cut.
        let y = Math.max(0, minuteY(WEEK_VIEW_OPEN_HOUR * 60) - 6);
        const now = viewNow();
        const { from, to } = weekVisibleKeys();
        if (now.key >= from && now.key <= to) {
            const nowY = minuteY(now.minutes);
            if (nowY > y + shown - WEEK_VIEW_HOUR_HEIGHT) y = Math.max(0, nowY - shown / 3);
        }
        calendarContainer.scrollTop = grid.offsetTop + y;
        updateWeekHeadCover();
    }

    function createMonthColumn(month, year) {
        const col = document.createElement('div');
        col.className = 'plan-month-column' + (month === 0 ? ' is-year-start' : '');
        col.dataset.month = month;
        col.dataset.year = year;

        const header = document.createElement('div');
        header.className = 'plan-month-header';
        const monthName = currentLanguage === 'da' ? MONTHS_DA[month] : MONTHS_EN[month];
        header.textContent = monthName;
        // Mark the year only on January, where the year turns over.
        if (month === 0) {
            const yearEl = document.createElement('span');
            yearEl.className = 'plan-month-year';
            yearEl.textContent = String(year);
            header.appendChild(yearEl);
        }
        col.appendChild(header);

        const days = document.createElement('div');
        days.className = 'plan-days-container';
        const daysInMonth = new Date(year, month + 1, 0).getDate();

        for (let d = 1; d <= daysInMonth; d++) {
            const date = new Date(year, month, d);
            const weekday = date.getDay() === 0 ? 6 : date.getDay() - 1;
            const isWeekend = weekday >= 5;
            const isToday = date.toDateString() === new Date().toDateString();

            const row = document.createElement('div');
            row.className = 'plan-day-row' + (isWeekend ? ' weekend' : '') +
                (weekday === 5 ? ' saturday' : '') + (isToday ? ' today' : '');
            row.dataset.dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

            const dayName = document.createElement('span');
            dayName.className = 'plan-day-name';
            dayName.textContent = currentLanguage === 'da' ? WEEKDAYS_DA[weekday] : WEEKDAYS_EN[weekday];
            row.appendChild(dayName);

            const dayNum = document.createElement('span');
            dayNum.className = 'plan-day-number';
            dayNum.textContent = d;
            row.appendChild(dayNum);

            const noteArea = document.createElement('div');
            noteArea.className = 'plan-note-area';

            // Add holiday if applicable
            const dateKey = row.dataset.dateKey;
            const holidays = getHolidays(year);
            if (holidays[dateKey]) {
                const holidayEl = document.createElement('span');
                holidayEl.className = 'plan-note-text holiday';
                holidayEl.textContent = holidays[dateKey];
                noteArea.appendChild(holidayEl);
            }
            row.appendChild(noteArea);

            if (date.getDay() === weekStartDay()) {
                const weekNum = document.createElement('span');
                weekNum.className = 'plan-week-number';
                weekNum.textContent = getWeekNumber(date);
                row.appendChild(weekNum);
            }

            days.appendChild(row);
        }
        col.appendChild(days);
        return col;
    }

    // The ISO number (Monday to Sunday) of the week that starts on `date`.
    // A week that starts on a Sunday or a Saturday takes the number of the
    // Monday in it.
    function getWeekNumber(date) {
        const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
        d.setDate(d.getDate() + ((1 - d.getDay() + 7) % 7));
        // The Thursday of that ISO week decides its year.
        d.setDate(d.getDate() + 3);
        const jan1 = new Date(d.getFullYear(), 0, 1);
        return 1 + Math.floor(Math.round((d - jan1) / 86400000) / 7);
    }



    let onCalendarKeyDown = null;
    let onWeekStartChange = null;
    let onPrefsChange = null;
    let onHolidaysChange = null;
    let redrawAfterWritingTimer = null;

    function readerIsWriting() {
        if (!container) return false;
        return Boolean(container.querySelector(
            '.plan-note-input-inline, .plan-week-inline-input, .plan-note-text[contenteditable="true"], .plan-week-note-text[contenteditable="true"], .plan-line-label[contenteditable="true"]'
        ));
    }

    // A re-draw makes new elements. What was selected is found again by its
    // id, so it keeps its mark and Delete still takes away what is on screen.
    function restoreSelectionAfterRedraw() {
        if (selectedElements.length === 0) return;
        selectedElements = selectedElements.filter((sel) => {
            const found = sel.type === 'note'
                ? container.querySelector(`.plan-note-text[data-note-id="${sel.id}"], .plan-week-note-text[data-note-id="${sel.id}"]`)
                : container.querySelector(`.plan-note-line-container[data-line-id="${sel.id}"], .plan-note-line-container[data-line-id^="${sel.id}-seg-"], [data-week-line-id="${sel.id}"] .plan-week-line-bar`);
            if (!found) return false;
            sel.element = found;
            found.classList.add('selected');
            return true;
        });
        if (selectedElements.length === 0) deselectElement();
    }

    let freeformRenderFrame = 0;
    let freeformRenderTimer = 0;
    /** No frame in this time: the window is covered, so it is drawn without one. */
    const FREEFORM_FRAME_WAIT_MS = 120;

    function renderFreeformElements() {
        // Skip rendering if a drag operation is in progress
        if (isDragInProgress) {
            console.log('[Plan] Skipping render - drag in progress');
            return;
        }

        // A re-draw takes every note and line away and makes them again. The
        // box of a new note is one of them, and so is a note whose words are
        // being changed. The host asks for a re-draw when the tasks change, a
        // linked calendar does when it syncs, and the window does when it is
        // resized: the caret then went away under the reader's hands. The
        // re-draw waits until the writing is done.
        if (readerIsWriting()) {
            clearTimeout(redrawAfterWritingTimer);
            redrawAfterWritingTimer = setTimeout(() => { if (isInitialized) renderFreeformElements(); }, 400);
            return;
        }

        /*
         * In the next frame, so several re-draws in one frame draw once. The
         * old items are taken away and the new ones drawn in the same go:
         * with the old ones gone at once, the calendar stood empty until
         * the frame came. A window that is covered by another gets no
         * frames at all, and the calendar was empty when the reader came
         * back to it. So a timer draws when no frame has come.
         */
        cancelFreeformRender();
        freeformRenderFrame = requestAnimationFrame(drawFreeformElements);
        freeformRenderTimer = setTimeout(drawFreeformElements, FREEFORM_FRAME_WAIT_MS);
    }

    function cancelFreeformRender() {
        cancelAnimationFrame(freeformRenderFrame);
        clearTimeout(freeformRenderTimer);
        freeformRenderFrame = 0;
        freeformRenderTimer = 0;
    }

    /** The old notes, events and lines go; what is made with the days stays. */
    function clearFreeformElements() {
        // Clear canvas layer (for lines)
        canvasLayer.innerHTML = '';

        if (calendarViewMode === 'week') {
            container.querySelectorAll('.plan-week-allday-row').forEach((row) => {
                // The notes and the calendar events are drawn again below. A holiday,
                // a deadline and a To-Do task are made with the column, and stay.
                row.querySelectorAll('.plan-week-allday-item:not(.holiday):not(.application-deadline):not(.facilitator-course):not(.calendar-task)').forEach((el) => el.remove());
            });
            container.querySelectorAll('.plan-week-time-grid').forEach((grid) => {
                grid.querySelectorAll('.plan-week-event, .plan-week-now-marker, .plan-week-line').forEach((el) => el.remove());
            });
        } else {
            // Clear all note-areas
            container.querySelectorAll('.plan-note-area').forEach(area => area.innerHTML = '');

            // Re-add holidays to note-areas
            container.querySelectorAll('.plan-day-row').forEach(row => {
                const dateKey = row.dataset.dateKey;
                if (!dateKey) return;

                const year = parseInt(dateKey.split('-')[0]);
                const holidays = getHolidays(year);

                if (holidays[dateKey]) {
                    const noteArea = row.querySelector('.plan-note-area');
                    if (noteArea) {
                        const holidayEl = document.createElement('span');
                        holidayEl.className = 'plan-note-text holiday';
                        holidayEl.textContent = holidays[dateKey];
                        noteArea.appendChild(holidayEl);
                    }
                }            });
        }
    }

    function drawFreeformElements() {
        cancelFreeformRender();
        if (!isInitialized || !container) return;
        // A drag or a note begun since this was asked for: as when it was asked.
        if (isDragInProgress || readerIsWriting()) {
            renderFreeformElements();
            return;
        }
        clearFreeformElements();
        // Force reflow to ensure all layout calculations are complete
        // This is needed because getBoundingClientRect needs accurate positions
        // Get IDs of visible calendars
        const visibleCalendarIds = calendars
            .filter(c => c.visible !== false && calendarShownForPeople(c))
            .map(c => c.id);

        // Filter function to check if item should be shown
        const view = calendarViewMode === 'week' ? 'week' : 'months';
        const replaced = (activeEventDraft && activeEventDraft.replacesEventUid) || '';
        const isVisible = item => {
            // The event being changed in the form: its draft shows.
            if (replaced && item.source === 'calendar' && String(item.calendarEventUid || '') === replaced) return false;
            if (!matchesSearch(item.text, item.label)) return false;
            if (item.source !== 'calendar') return true; // User items always visible
            if (!visibleCalendarIds.includes(item.calendarId)) return false;
            if (item.found) return true;
            // An unmarked event, read because one view shows all: shown
            // only in a view that does. One kept from before the mark was
            // recorded has none, and shows.
            if (item.marked !== false) return true;
            const cal = calendars.find(c => c.id === item.calendarId);
            return Boolean(cal) && calendarShowsAll(cal, view);
        };

        if (calendarViewMode === 'week') {
            renderWeekFreeformElements(isVisible);
            // A re-draw (a sync as the window comes back, say) makes the
            // days again, and the new event being made goes with them.
            renderEventDraft();
            return;
        }

        // The days first: a day opened in place is taller, and the lines
        // are measured against the rows.
        renderMonthDays(freeformNotes.filter(isVisible));

        repairLineDays();

        // Render all lines (user-drawn AND calendar-synced)
        monthBarLanes = laneMonthBars(freeformLines.filter(isVisible));
        freeformLines.filter(isVisible).forEach(l => {
            renderLineOrSplit(l, canvasLayer);
        });


        placeMonthBarNames();

        restoreSelectionAfterRedraw();
        renderEventDraft();
    }

    // A calendar on the board with no colour of its own: its events, its
    // box in the Calendars list and its dot in the bar are all drawn in
    // this one, the first of the palette. The events once had a blue of
    // their own, so they did not match the colour the list showed as set.
    const CALENDAR_DEFAULT_COLOUR = '#7da9c8';

    /**
     * The colour the board draws a calendar's events in, or null when the
     * calendar is not on the board. Found by account and calendar; then by
     * the calendar alone, since one calendar can be on the board from
     * another account than the one the event box names.
     */
    /**
     * The Google calendars on the board, in the order of the Calendars
     * drawer: the event box lists them in the same order.
     */
    function calendarOrder() {
        return calendars
            .filter(c => c.kind === 'google' && c.calendarId)
            .map(c => ({ accountEmail: c.accountEmail || '', calendarId: c.calendarId }));
    }

    /** Whether new events of a calendar start as private: a choice in its settings. */
    function calendarStartsPrivate(accountEmail, providerCalendarId) {
        const email = (accountEmail || '').toLowerCase();
        return calendars.some(c => c.kind === 'google' && c.newEventsPrivate === true
            && c.calendarId === providerCalendarId && (c.accountEmail || '').toLowerCase() === email);
    }

    function calendarColor(accountEmail, providerCalendarId) {
        if (!providerCalendarId) return null;
        const email = (accountEmail || '').toLowerCase();
        const google = calendars.filter(c => c.kind === 'google' && c.calendarId === providerCalendarId);
        const matched = google.find(c => (c.accountEmail || '').toLowerCase() === email) || google[0];
        return matched ? (matched.fontColor || CALENDAR_DEFAULT_COLOUR) : null;
    }

    /**
     * The guests of the events on the board, one of each address, the most
     * met first: the event box suggests them for a new event's guests.
     */
    function knownGuests() {
        const byEmail = new Map();
        const take = item => (Array.isArray(item.attendees) ? item.attendees : []).forEach(guest => {
            const email = guest && typeof guest.email === 'string' ? guest.email.trim() : '';
            // A room or a calendar of its own, not a person.
            if (!email || guest.self || /@(resource|group)\.calendar\.google\.com$/i.test(email)) return;
            const key = email.toLowerCase();
            const known = byEmail.get(key) || { email, name: '', count: 0 };
            known.count += 1;
            if (!known.name && guest.displayName) known.name = guest.displayName;
            byEmail.set(key, known);
        });
        calendarEventsCache.notes.forEach(take);
        calendarEventsCache.lines.forEach(take);
        return Array.from(byEmail.values())
            .sort((a, b) => b.count - a.count)
            .map(({ email, name }) => (name ? { email, name } : { email }));
    }

    function resolveCalendarColor(accountEmail, providerCalendarId) {
        return calendarColor(accountEmail, providerCalendarId) || '#1f5f55';
    }

    /*
      In Months, an event over several days is drawn as one bar down those
      days, from the first day's top to the last day's foot, as it will
      look once it is made. A month's column has its own piece; the name
      is on the first. Used while the pointer drags over the days, and for
      the event being made.
    */
    function drawMonthDraftSpan(first, last, text, color) {
        if (!container) return;
        container.querySelectorAll('.plan-month-draft-span').forEach((el) => el.remove());
        if (!first || !last) return;
        let named = false;
        container.querySelectorAll('.plan-month-column').forEach((col) => {
            const rows = Array.from(col.querySelectorAll('.plan-day-row[data-date-key]'))
                .filter((row) => row.dataset.dateKey >= first && row.dataset.dateKey <= last);
            if (!rows.length) return;
            const days = rows[0].parentElement;
            if (!days) return;
            if (getComputedStyle(days).position === 'static') days.style.position = 'relative';
            const box = rectOf(days);
            const top = rectOf(rows[0]);
            const foot = rectOf(rows[rows.length - 1]);
            const area = rows[0].querySelector('.plan-note-area') || rows[0];
            const areaBox = rectOf(area);
            const el = document.createElement('div');
            el.className = 'plan-month-event-draft plan-month-draft-span';
            el.style.setProperty('--draft-color', color);
            el.style.top = `${top.top - box.top + 3}px`;
            el.style.height = `${Math.max(16, foot.bottom - top.top - 6)}px`;
            el.style.left = `${areaBox.left - box.left + 4}px`;
            el.style.width = `${Math.max(40, areaBox.right - areaBox.left - 12)}px`;
            if (!named) {
                el.textContent = text;
                named = true;
            }
            days.appendChild(el);
        });
    }

    /*
     * The task being written in the form's To-Do tab, on its due day as it
     * will look: in a month day, or in the week's Due row. Only drawn;
     * nothing on it answers a click.
     */
    let activeTaskDraft = null; // { dateKey, name }

    function renderTaskDraft() {
        if (!container) return;
        container.querySelectorAll('.calendar-task--draft').forEach((el) => el.remove());
        const draft = activeTaskDraft;
        if (!draft) return;
        const week = calendarViewMode === 'week';
        const home = week
            ? container.querySelector(`.plan-week-allday-row[data-date-key="${draft.dateKey}"]`)
            : (() => {
                const row = container.querySelector(`.plan-day-row[data-date-key="${draft.dateKey}"]`);
                return row && (row.querySelector('.plan-note-area') || row);
            })();
        if (!home) return;
        const el = document.createElement('span');
        el.className = `${week ? 'plan-week-allday-item' : 'plan-note-text'} calendar-task calendar-task--draft`;
        el.appendChild(createTaskIcon({ icon: [], initials: '' }));
        const words = document.createElement('span');
        words.className = 'calendar-task-name';
        words.textContent = draft.name.trim() || tx('New task', 'Ny opgave');
        el.appendChild(words);
        // First of the day's tasks, where the task goes once it is added:
        // at the end, a full Due row hid it.
        const firstTask = home.querySelector('.calendar-task');
        if (firstTask) firstTask.before(el);
        else home.appendChild(el);
    }

    function setTaskDraft(draft) {
        activeTaskDraft = draft && /^\d{4}-\d{2}-\d{2}$/.test(String(draft.dateKey))
            ? { dateKey: String(draft.dateKey), name: String(draft.name || '') }
            : null;
        if (isInitialized) renderTaskDraft();
    }

    /** One day's part of the event in the form, as weekEventParts has it. */
    function drawWeekEventDraft(draft, part, title, color) {
        const grid = container.querySelector(`.plan-week-time-grid[data-date-key="${part.dateKey}"]`);
        if (!grid) return;
        const range = weekGridRange();
        const from = Math.max(range.start, Math.min(part.from, range.end - WEEK_BLOCK_SHORTEST_MINUTES));
        const to = Math.min(range.end, Math.max(part.to, from + WEEK_BLOCK_SHORTEST_MINUTES));
        const el = document.createElement('div');
        el.className = 'plan-week-event-draft plan-week-event-draft--live' +
            (part.first ? '' : ' continues-before') + (part.last ? '' : ' continues-after');
        el.style.setProperty('--draft-color', color);
        el.style.top = `${weekMinutesToTop(from)}px`;
        el.style.height = `${Math.max(24, weekMinutesToTop(to) - weekMinutesToTop(from))}px`;
        const titleEl = document.createElement('div');
        titleEl.className = 'plan-week-event-draft-title';
        titleEl.textContent = title;
        const hoursEl = document.createElement('div');
        hoursEl.className = 'plan-week-event-draft-hours';
        hoursEl.textContent = part.first && part.last
            ? formatWeekBlockHours(from, to % (24 * 60))
            : formatWeekBlockHours(draft.startMinutes, draft.endMinutes);
        el.appendChild(titleEl);
        el.appendChild(hoursEl);
        grid.appendChild(el);
    }

    function renderEventDraft() {
        if (!container) return;
        renderTaskDraft();
        drawMonthDraftSpan(null);
        container.querySelectorAll('.plan-week-event-draft--live, .plan-month-event-draft').forEach((el) => el.remove());
        container.querySelectorAll('.plan-day-row.is-draft-span').forEach((el) => el.classList.remove('is-draft-span'));
        // The all-day draft is a bar of the All-day row (drawWeekAllDay).
        if (calendarViewMode === 'week' && (weekAllDayDraftDrawn || weekAllDayDraftEntry())) drawWeekAllDay();
        if (!activeEventDraft) return;

        const draft = activeEventDraft;
        const color = eventTint(draft.color || resolveCalendarColor(draft.accountEmail, draft.providerCalendarId));
        const title = (draft.title || '').trim() || tx('New Event', 'Ny begivenhed');

        if (calendarViewMode === 'week') {
            if (!draft.isAllDay && typeof draft.startMinutes === 'number') {
                weekEventParts(draft).forEach((part) => drawWeekEventDraft(draft, part, title, color));
            }
            return;
        }

        // Months view: an event over several days is one bar down them
        // all; on one day, or with times, a compact pill on its first day.
        if (draft.isAllDay && draft.endDateKey && draft.endDateKey > draft.dateKey) {
            drawMonthDraftSpan(draft.dateKey, draft.endDateKey, title, color);
            return;
        }
        const row = container.querySelector(`.plan-day-row[data-date-key="${draft.dateKey}"]`);
        const area = row && (row.querySelector('.plan-note-area') || row);
        if (!area) return;
        const pill = document.createElement('div');
        pill.className = 'plan-month-event-draft';
        pill.style.setProperty('--draft-color', color);
        const prefix = !draft.isAllDay && typeof draft.startMinutes === 'number'
            ? `${formatMinutesAsTime(draft.startMinutes)} `
            : '';
        pill.textContent = `${prefix}${title}`;
        area.appendChild(pill);
    }

    function setEventDraft(draft) {
        const replacedBefore = (activeEventDraft && activeEventDraft.replacesEventUid) || '';
        activeEventDraft = draft || null;
        const replacedNow = (activeEventDraft && activeEventDraft.replacesEventUid) || '';
        // The colour of the last event made is kept for the next one; a
        // change to an event that is there is not a new event.
        if (draft && draft.color && !replacedNow) {
            try { localStorage.setItem(NEW_EVENT_COLOUR_KEY, draft.color); } catch { /* storage is off */ }
        }
        if (!isInitialized) return;
        // A draft of a change is drawn in the event's place: the event
        // itself goes out of the page, or comes back (renderFreeformElements,
        // which draws the draft after it).
        if (replacedBefore !== replacedNow) renderFreeformElements();
        else renderEventDraft();
    }

    /** Events of a picked calendar as the board draws them, in the calendar's colours. */
    function boardItemsOf(cal, events, options) {
        const result = window.CalendarSync.syncBoardEvents(events, options);
        result.notes.forEach((n) => {
            n.source = 'calendar';
            n.calendarId = cal.id;
            n.calendarSourceId = cal.id;
            n.calendarKind = 'google';
            n.accountEmail = cal.accountEmail || null;
            n.providerCalendarId = cal.calendarId || null;
            n.calendarName = cal.name;
            n.fontFamily = cal.fontFamily || 'Inter';
            n.fontColor = cal.fontColor || CALENDAR_DEFAULT_COLOUR;
        });
        result.lines.forEach((l) => {
            l.source = 'calendar';
            l.calendarId = cal.id;
            l.calendarSourceId = cal.id;
            l.calendarKind = 'google';
            l.accountEmail = cal.accountEmail || null;
            l.providerCalendarId = cal.calendarId || null;
            l.calendarName = cal.name;
            l.color = cal.lineColor || '#4a90e2';
            l.fontFamily = cal.fontFamily || 'Inter';
            l.fontColor = cal.fontColor || CALENDAR_DEFAULT_COLOUR;
        });
        return result;
    }

    /*
     * The event picked in the search. The board reads fourteen months, and
     * the event can be from any year, or not marked for this view. So it is
     * kept apart, and drawn with the others (putCalendarEventsOnScreen)
     * until another one is picked.
     */
    let foundEvent = null;

    function keepFoundEvent(cal, event) {
        const { notes, lines } = boardItemsOf(cal, [event], { markedOnly: false, anyDate: true });
        [...notes, ...lines].forEach((item) => { item.found = true; });
        foundEvent = { uid: event.uid, notes, lines };
    }

    function upsertCalendarEvent(payload) {
        if (!isInitialized || !payload || !payload.event || !window.CalendarSync) return false;
        const email = (payload.accountEmail || '').toLowerCase();
        const cal = calendars.find(
            (c) =>
                c.kind === 'google' &&
                (c.accountEmail || '').toLowerCase() === email &&
                c.calendarId === payload.providerCalendarId
        );
        if (!cal) return false;

        const result = boardItemsOf(cal, [payload.event], { markedOnly: !calendarReadsAll(cal) });
        // The search found it in a year the board does not read: it stays on screen, changed.
        if (foundEvent && [payload.event.uid, payload.replaceEventId].includes(foundEvent.uid)) keepFoundEvent(cal, payload.event);
        const dropIds = new Set([payload.event.uid, payload.replaceEventId].filter(Boolean));
        changeLastCalendarFeed(cal.id, (event) => dropIds.has(event.uid), payload.event);
        const nextNotes = calendarEventsCache.notes
            .filter((n) => !dropIds.has(n.calendarEventUid))
            .concat(result.notes);
        const nextLines = calendarEventsCache.lines
            .filter((l) => !dropIds.has(l.calendarEventUid))
            .concat(result.lines);
        showCalendarItems(nextNotes, nextLines);
        return true;
    }

    /*
     * The last answer of the calendars is kept and drawn again when a sync
     * comes soon after it (CALENDAR_FEED_FLOOR_MS). So a change the host
     * makes to one event is made in that answer too. Without it, an event
     * that was deleted came back on the next sync, and one that was moved
     * went back to its old time, until the calendars were read again.
     * `calendarId` null: in every calendar's answer.
     */
    function changeLastCalendarFeed(calendarId, goes, added) {
        Object.keys(lastCalendarFeeds).forEach((id) => {
            const feed = lastCalendarFeeds[id];
            if (!feed || !Array.isArray(feed.events)) return;
            if (calendarId && id !== calendarId) return;
            feed.events = feed.events.filter((event) => !goes(event));
            if (added) feed.events.push(added);
        });
    }

    /*
     * "Show in Months view" from an event's menu or card: the reader's own
     * private mark on their copy (calendar-months-mark.ts), on every event of
     * a series. The board and the kept answer of the calendar change at once;
     * a refusal puts them back and the promise fails, for the host to say so.
     * `ref`: the item, or its event id with its board calendar.
     */
    function eventShowsInMonths(item) {
        return item.monthsMark === true
            || /^(redd-do|dh-to-do)/i.test(String(item.rawDescription || '').trim());
    }

    function setEventMonthsMark(ref, on) {
        const all = calendarEventsCache.notes.concat(calendarEventsCache.lines);
        const given = ref && ref.sourceLine ? ref.sourceLine : ref;
        const item = given && given.calendarEventUid ? given : all.find((x) =>
            ref && x.calendarEventUid === ref.eventId
            && (!ref.calendarSourceId || x.calendarId === ref.calendarSourceId));
        if (!item || !markEvent || item.calendarKind !== 'google') {
            return Promise.reject(new Error('This event cannot be marked here'));
        }
        const seriesId = item.recurringEventId || item.calendarEventUid;
        const inSeries = (x) => x.calendarId === item.calendarId
            && (x.recurringEventId || x.calendarEventUid) === seriesId;
        const apply = (value) => {
            const feed = lastCalendarFeeds[item.calendarId];
            if (feed && Array.isArray(feed.events)) {
                feed.events = feed.events.map((event) =>
                    (event.recurringEventId || event.uid) === seriesId ? { ...event, marked: value } : event);
            }
            const change = (x) => {
                if (!inSeries(x)) return x;
                const next = { ...x, monthsMark: value };
                next.marked = eventShowsInMonths(next);
                return next;
            };
            showCalendarItems(calendarEventsCache.notes.map(change), calendarEventsCache.lines.map(change));
        };
        apply(on);
        return Promise.resolve()
            .then(() => markEvent({
                accountEmail: item.accountEmail || '',
                calendarId: item.providerCalendarId || '',
                eventId: seriesId,
                marked: on,
            }))
            .catch((err) => {
                apply(!on);
                throw err;
            });
    }

    // `seriesId`: every event of that repeating series goes too.
    /** `seriesId`: the events of the series too; with `from`, those that start then or later. */
    function removeCalendarEvent(eventId, seriesId, from) {
        if (!isInitialized || !eventId) return;
        if (foundEvent && foundEvent.uid === eventId) foundEvent = null;
        const late = (start) => !from || Date.parse(start) >= Date.parse(from);
        changeLastCalendarFeed(null, (event) => event.uid === eventId
            || Boolean(seriesId && (event.uid === seriesId || event.recurringEventId === seriesId) && late(event.start)));
        const stays = (item) => item.calendarEventUid !== eventId
            && !(seriesId && item.recurringEventId === seriesId && late(item.rawStart));
        const nextNotes = calendarEventsCache.notes.filter(stays);
        const nextLines = calendarEventsCache.lines.filter(stays);
        showCalendarItems(nextNotes, nextLines);
    }

    /*
     * The items of each month day: notes, calendar events and application
     * deadlines.
     *
     * A day with one item draws it where it was put. A day with more used to
     * draw them all at their own positions, on the same pixels. Now it keeps
     * one line, so the weeks keep their rhythm: a holiday's name, the first
     * item, and a count of the rest that opens the day in place.
     */
    function dayItemRank(item) {
        if (item.kind === 'deadline') return [0, 0];
        if (item.kind === 'course') return [0, 1];
        if (item.kind === 'task') return [0, 2];
        const note = item.note;
        if (note.source === 'calendar') {
            if (note.isAllDay || note.startMinutes == null) return [1, 0];
            return [3, note.startMinutes];
        }
        return [2, note.offsetX || 0];
    }

    function renderMonthDays(notes) {
        const byDay = new Map();
        const add = (dateKey, item) => {
            if (!byDay.has(dateKey)) byDay.set(dateKey, []);
            byDay.get(dateKey).push(item);
        };
        notes.forEach(note => {
            if (note.dateKey) add(note.dateKey, { kind: 'note', note });
        });
        const deadlines = window.PlanApplicationDeadlines;
        if (Array.isArray(deadlines)) {
            deadlines.forEach(deadline => {
                if (deadline && deadline.dateKey && matchesSearch(deadline.name, deadline.funder)) {
                    add(deadline.dateKey, { kind: 'deadline', deadline });
                }
            });
        }

        const courseDays = window.PlanFacilitatorCourses;
        if (Array.isArray(courseDays)) {
            courseDays.forEach(day => {
                if (day && day.dateKey && matchesSearch(day.name, day.title)) add(day.dateKey, { kind: 'course', day });
            });
        }

        calendarTasks.filter(task => task.shown && !task.completed && taskShown(task)).forEach(task => add(task.dateKey, { kind: 'task', task }));

        container.querySelectorAll('.plan-day-row.is-expanded').forEach(row => row.classList.remove('is-expanded'));
        const itemEl = item => item.kind === 'deadline'
            ? createDeadlineItemEl(item.deadline)
            : item.kind === 'course'
                ? createCourseItemEl(item.day)
            : item.kind === 'task'
                ? createTaskItemEl(item.task)
                : createNote(item.note);

        byDay.forEach((items, dateKey) => {
            const row = container.querySelector(`.plan-day-row[data-date-key="${dateKey}"]`);
            const noteArea = row && row.querySelector('.plan-note-area');
            if (!noteArea) return;
            const holidayEl = noteArea.querySelector('.plan-note-text.holiday');

            if (items.length === 1 && !holidayEl) {
                noteArea.appendChild(itemEl(items[0]));
                return;
            }

            items.sort((a, b) => {
                const x = dayItemRank(a);
                const y = dayItemRank(b);
                return x[0] - y[0] || x[1] - y[1];
            });
            const expanded = expandedDateKey === dateKey && items.length > 1;
            const wrap = document.createElement('div');
            wrap.className = expanded ? 'plan-day-stack' : 'plan-day-line';
            if (holidayEl) wrap.appendChild(holidayEl);
            (expanded ? items : items.slice(0, 1)).forEach(item => {
                const el = itemEl(item);
                // In the line, not at the position it was put.
                el.style.position = '';
                el.style.left = '';
                el.style.zIndex = '';
                if (!expanded) el.classList.add('plan-day-first');
                wrap.appendChild(el);
            });
            if (items.length > 1) wrap.appendChild(createDayMoreButton(dateKey, items.length, expanded));
            if (expanded) row.classList.add('is-expanded');
            noteArea.appendChild(wrap);
        });

        renderRoadmapBands();
    }

    /*
     * The Roadmap's planner entries as bands down the month columns. The host
     * puts them on window.PlanRoadmap, as
     *   { items: [{ id, title, category, start, end }], categories: [{ id, label }] }
     * with ISO dates. The Planner's Calendar tab does; the To-Do app does not,
     * and then nothing is drawn and the header has no Roadmap chip.
     *
     * A band sits against the column's right edge on its days. Bands that
     * overlap stack leftwards, the one that began first at the edge. The days
     * under a band keep room for it, so their notes stop short of it. Which
     * bands show is kept on this device.
     */
    const ROADMAP_BAND_WIDTH = 18;
    const ROADMAP_BAND_GAP = 3;
    const ROADMAP_BAND_EDGE = 4;

    function roadmapData() {
        const data = window.PlanRoadmap;
        return data && Array.isArray(data.items) ? data : null;
    }

    function roadmapViewKey() {
        return STORAGE_PREFIX + 'roadmap-bands';
    }

    /** { shown, hidden: [category ids] }. Shown, all of it, until changed. */
    function readRoadmapView() {
        try {
            const saved = JSON.parse(localStorage.getItem(roadmapViewKey()) || 'null');
            return {
                shown: !saved || saved.shown !== false,
                hidden: saved && Array.isArray(saved.hidden) ? saved.hidden : [],
            };
        } catch (e) {
            return { shown: true, hidden: [] };
        }
    }

    function roadmapOrderKey() {
        return STORAGE_PREFIX + 'roadmap-order';
    }

    /** The Roadmap's parts in the order they were dragged into. */
    function sortRoadmapCategories(categories) {
        let order = [];
        try {
            const saved = JSON.parse(localStorage.getItem(roadmapOrderKey()) || '[]');
            if (Array.isArray(saved)) order = saved;
        } catch (e) { /* none kept */ }
        if (!order.length) return categories;
        const rank = id => { const at = order.indexOf(id); return at < 0 ? order.length : at; };
        return categories.map((c, i) => [c, i])
            .sort((a, b) => rank(a[0].id) - rank(b[0].id) || a[1] - b[1])
            .map(pair => pair[0]);
    }

    function writeRoadmapOrder(ids) {
        try {
            localStorage.setItem(roadmapOrderKey(), JSON.stringify(ids));
        } catch (e) {
            /* private window: the order lasts this visit */
        }
    }

    function writeRoadmapView(view) {
        try {
            localStorage.setItem(roadmapViewKey(), JSON.stringify(view));
        } catch (e) {
            /* private window: the choice lasts this visit */
        }
    }

    /*
     * Whose due tasks the calendar shows: everyone (null), or the people
     * picked with the faces (or "My tasks": me alone). Kept on this device,
     * as the Roadmap's choice is. A task shows when one of its people is
     * picked; a task for no one shows only with everyone. A day says how
     * many it hides, so nothing goes away without a word.
     *
     * A new key for the switch: the old People pill kept who was left
     * showing (all but the one unticked), which the faces would read as
     * "4 people" picked. Everyone starts on Everyone again.
     */
    function taskPeopleKey() {
        return STORAGE_PREFIX + 'task-people-picked';
    }

    function readTaskPeople() {
        try {
            const saved = JSON.parse(localStorage.getItem(taskPeopleKey()) || 'null');
            return Array.isArray(saved) ? saved.map(String) : null;
        } catch (e) {
            return null;
        }
    }

    function writeTaskPeople(ids) {
        try {
            if (ids === null) localStorage.removeItem(taskPeopleKey());
            else localStorage.setItem(taskPeopleKey(), JSON.stringify(ids));
        } catch (e) {
            /* private window: the choice lasts this visit */
        }
    }

    /** The picked people who are still on the board, or null for everyone. */
    function pickedTaskPeople() {
        const saved = readTaskPeople();
        if (saved === null || !goalPeople.length) return null;
        const known = saved.filter((id) => goalPeople.some((person) => person.id === id));
        return known.length === goalPeople.length ? null : known;
    }

    /*
     * The person a calendar belongs to, or null: the one set in the
     * Calendars list, else a guess from the addresses. A person's main
     * calendar has their address as its id, whichever account reads it; any
     * other calendar is its account's. A calendar of an address that is
     * nobody on the board (the team's) belongs to nobody. Not every person
     * has an address, so the guess can be wrong: the list shows it and
     * lets the reader set it.
     */
    function calendarOwnerId(cal) {
        // Set by hand in the Calendars list ("Belongs to").
        if (cal.ownerId === 'none') return null;
        if (cal.ownerId && goalPeople.some((p) => p.id === cal.ownerId)) return cal.ownerId;
        const byEmail = (email) => {
            const wanted = String(email || '').trim().toLowerCase();
            const person = wanted && goalPeople.find((p) => p.email === wanted);
            return person ? person.id : null;
        };
        return byEmail(cal.calendarId) || byEmail(cal.accountEmail);
    }

    /*
     * The people switch is for the calendars too: on "Me", or with faces
     * picked, a calendar of a person who is not picked is not shown. A
     * calendar that belongs to nobody on the board always shows. On
     * "Everyone" all show. The tick in the Calendars list is not changed.
     */
    function calendarShownForPeople(cal) {
        const picked = pickedTaskPeople();
        if (picked === null) return true;
        const owner = calendarOwnerId(cal);
        return owner === null || picked.includes(owner);
    }

    /*
     * Whether a task is one of these people's: one of them is on it. The
     * reader has more, as on the board: the tasks nobody is on that the
     * reader made (task.mine, from the host).
     */
    function taskIsFor(task, who) {
        if (task.assigneeIds.some((id) => who.includes(id))) return true;
        return task.mine === true && task.assigneeIds.length === 0
            && mePersonId !== null && who.includes(mePersonId);
    }

    function taskShownForPeople(task) {
        const picked = pickedTaskPeople();
        if (picked === null) return true;
        return taskIsFor(task, picked);
    }

    /*
     * Which lists' tasks the calendar shows: all, less the ones unticked in
     * the Lists pill. Kept on this device, as the People choice is, and kept
     * as the lists left out, so a new list shows. The board's own lists:
     * the tab group the list view has open does not come into it.
     */
    const NO_LIST_ID = '__none__';
    let taskLists = [];   // [{ id, name, initials, icon, groupId, groupName }]
    let taskListsKey = '';

    function setTaskLists(lists) {
        const next = (Array.isArray(lists) ? lists : [])
            .filter((l) => l && l.id && l.name)
            .map((l) => ({
                id: String(l.id),
                name: String(l.name),
                initials: l.initials ? String(l.initials).slice(0, 2) : '',
                picture: typeof l.picture === 'string' && /^data:image\//.test(l.picture) ? l.picture : '',
                icon: Array.isArray(l.icon)
                    ? l.icon.filter((shape) => Array.isArray(shape) && TASK_ICON_TAGS.includes(shape[0]))
                    : [],
                groupId: l.groupId ? String(l.groupId) : null,
                groupName: l.groupName ? String(l.groupName) : null,
            }));
        // A to Z inside each group; the groups keep the board's order. The
        // board's own order of lists said nothing to a reader of the menu.
        const groupAt = new Map();
        next.forEach((l) => { if (!groupAt.has(l.groupId)) groupAt.set(l.groupId, groupAt.size); });
        const collator = new Intl.Collator(currentLanguage === 'da' ? 'da' : 'en', { sensitivity: 'base', numeric: true });
        next.sort((a, b) => groupAt.get(a.groupId) - groupAt.get(b.groupId) || collator.compare(a.name, b.name));
        const key = JSON.stringify(next);
        if (key === taskListsKey) return;
        taskListsKey = key;
        taskLists = next;
        if (container && isInitialized) {
            // Drawn again in the same frame: the events too, so nothing blinks.
            renderCalendar();
            renderFreeformElements();
        }
    }

    function hiddenListsKey() {
        return STORAGE_PREFIX + 'task-lists-hidden';
    }

    function readHiddenLists() {
        try {
            const saved = JSON.parse(localStorage.getItem(hiddenListsKey()) || '[]');
            return Array.isArray(saved) ? saved.map(String) : [];
        } catch (e) {
            return [];
        }
    }

    function writeHiddenLists(ids) {
        try {
            if (!ids.length) localStorage.removeItem(hiddenListsKey());
            else localStorage.setItem(hiddenListsKey(), JSON.stringify(ids));
        } catch (e) {
            /* private window: the choice lasts this visit */
        }
    }

    function taskShownForLists(task) {
        const hidden = readHiddenLists();
        return !hidden.length || !hidden.includes(task.listId || NO_LIST_ID);
    }

    /** Whether a task shows: picked by the People pill and the Lists pill both. */
    function taskShown(task) {
        return taskShownForPeople(task) && taskShownForLists(task) && matchesSearch(task.name, task.listName);
    }

    function renderRoadmapBands() {
        container.querySelectorAll('.plan-roadmap-band').forEach(el => el.remove());
        container.querySelectorAll('.plan-day-row.has-roadmap-band').forEach(row => {
            row.classList.remove('has-roadmap-band');
            row.style.removeProperty('--plan-band-room');
        });
        const data = roadmapData();
        if (!data || calendarViewMode === 'week') return;
        const view = readRoadmapView();
        if (!view.shown) return;
        const labels = new Map((data.categories || []).map(c => [c.id, c.label]));
        const items = data.items.filter(item =>
            item && item.start && item.end && !view.hidden.includes(item.category));
        if (!items.length) return;

        container.querySelectorAll('.plan-month-column').forEach(col => {
            const days = col.querySelector('.plan-days-container');
            const rows = Array.from(col.querySelectorAll('.plan-day-row[data-date-key]'));
            if (!days || !rows.length) return;
            const first = rows[0].dataset.dateKey;
            const last = rows[rows.length - 1].dataset.dateKey;

            const bands = items
                .filter(item => item.start <= last && item.end >= first)
                .map(item => {
                    const end = item.end < item.start ? item.start : item.end;
                    return {
                        item,
                        from: item.start < first ? first : item.start,
                        to: end > last ? last : end,
                    };
                })
                .sort((a, b) => a.item.start.localeCompare(b.item.start) ||
                    b.item.end.localeCompare(a.item.end));

            // Lane 0 is at the edge. A band takes the first lane free on its first day.
            const laneEnds = [];
            bands.forEach(band => {
                let lane = laneEnds.findIndex(end => end < band.from);
                if (lane === -1) {
                    lane = laneEnds.length;
                    laneEnds.push(band.to);
                } else {
                    laneEnds[lane] = band.to;
                }
                band.lane = lane;
            });

            // Room first, then measure: the room can change a row's height.
            const room = new Map();
            bands.forEach(band => {
                rows.forEach(row => {
                    const key = row.dataset.dateKey;
                    if (key < band.from || key > band.to) return;
                    room.set(row, Math.max(room.get(row) || 0, band.lane + 1));
                });
            });
            room.forEach((lanes, row) => {
                row.classList.add('has-roadmap-band');
                row.style.setProperty('--plan-band-room',
                    `${ROADMAP_BAND_EDGE + lanes * (ROADMAP_BAND_WIDTH + ROADMAP_BAND_GAP)}px`);
            });

            const byKey = new Map(rows.map(row => [row.dataset.dateKey, row]));
            bands.forEach(band => {
                const top = byKey.get(band.from);
                const bottom = byKey.get(band.to);
                if (!top || !bottom) return;
                const item = band.item;
                const el = document.createElement('div');
                el.className = 'plan-roadmap-band' +
                    (item.category ? ` is-${item.category}` : '') +
                    (item.start < first ? ' continues-before' : '') +
                    (item.end > last ? ' continues-after' : '');
                paintRoadmapColour(el, item.category);
                const startY = top.offsetTop;
                el.style.top = `${startY + 2}px`;
                el.style.height = `${bottom.offsetTop + bottom.offsetHeight - startY - 4}px`;
                el.style.width = `${ROADMAP_BAND_WIDTH}px`;
                el.style.right = `${ROADMAP_BAND_EDGE + band.lane * (ROADMAP_BAND_WIDTH + ROADMAP_BAND_GAP)}px`;
                const category = labels.get(item.category);
                el.title = `${item.title}${category ? ` · ${category}` : ''}\n${item.start} – ${item.end}`;
                const label = document.createElement('span');
                label.className = 'plan-roadmap-band-label';
                label.textContent = item.title;
                el.appendChild(label);
                if (changeRoadmapItem) makeRoadmapBandMovable(el, item, {
                    // Its ends can be taken only where they are: not where
                    // the band runs on from, or into, another month. A
                    // milestone is one day, and only moves.
                    start: item.kind !== 'milestone' && item.start >= first,
                    end: item.kind !== 'milestone' && item.end <= last,
                });
                days.appendChild(el);
            });
        });
    }

    /*
     * The Roadmap in the week view. Days run across here, so the bands turn
     * horizontal: a strip under the day headers, one lane per entry, as the
     * all-day row is a strip of its own. Each day keeps room for the strip
     * (and the hours column too, so the hours stay level), and the bars are
     * drawn over that room on one layer, across the gaps between the days.
     * An entry that began before the week starts with "‹"; one that goes on
     * after it ends with "until <day> ›".
     */
    const WEEK_ROADMAP_LANE = 22;
    const WEEK_ROADMAP_GAP = 3;
    let weekRoadmapEntries = [];
    let weekRoadmapLanes = new Map();   // item id → its line in the strip
    let weekRoadmapLaneCount = 0;

    function weekVisibleKeys() {
        return { from: formatDateKey(weekStartDate), to: formatDateKey(addDays(weekStartDate, 6)) };
    }

    /** The days drawn: the week, and the days out of sight at its sides. */
    function weekDrawnKeys() {
        const { first, last } = weekRenderedRange();
        return { from: formatDateKey(addDays(weekStartDate, first)), to: formatDateKey(addDays(weekStartDate, last)) };
    }

    /** The entries the week shows, in start order, the switch and categories obeyed. */
    function weekRoadmapItems() {
        const data = roadmapData();
        if (!data) return [];
        const view = readRoadmapView();
        if (!view.shown) return [];
        // On every day drawn, so the days at the sides have their bars
        // while the week scrolls sideways, before it is drawn again.
        const { from, to } = weekDrawnKeys();
        return data.items
            .filter(item => item && item.start && item.end && !view.hidden.includes(item.category))
            .filter(item => item.start <= to && item.end >= from)
            .sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end));
    }

    /**
     * Each bar takes the first line that is free on all its days, so bars
     * that do not meet share a line. The entries come sorted by start.
     *
     * The week's own bars first: they make the lines, as if no other day
     * were drawn. A bar only on the days out of sight then takes a line
     * that is free on its days; with none free it is not drawn (the week
     * it is in gives it one). So the strip is as tall as the week needs.
     */
    function packWeekRoadmapLanes() {
        const packed = packWeekLanes(weekRoadmapEntries);
        weekRoadmapLanes = packed.lanes;
        weekRoadmapLaneCount = packed.count;
    }

    /** Lines for bars of { id, start, end }, as packWeekRoadmapLanes says. */
    function packWeekLanes(entries) {
        const shown = weekVisibleKeys();
        const drawn = weekDrawnKeys();
        const inWeek = item => item.start <= shown.to && item.end >= shown.from;
        const lines = [];   // per line, the [start, end] it holds
        const free = (line, start, end) => line.every(([a, b]) => b < start || a > end);
        const lanes = new Map();
        entries.filter(inWeek).forEach(item => {
            const start = item.start < drawn.from ? drawn.from : item.start;
            const end = item.end > drawn.to ? drawn.to : item.end;
            let lane = lines.findIndex(line => free(line, start, end));
            if (lane === -1) lane = lines.push([]) - 1;
            lines[lane].push([start, end]);
            lanes.set(item.id, lane);
        });
        const count = lines.length;
        entries.filter(item => !inWeek(item)).forEach(item => {
            const start = item.start < drawn.from ? drawn.from : item.start;
            const end = item.end > drawn.to ? drawn.to : item.end;
            const lane = lines.findIndex(line => free(line, start, end));
            if (lane === -1) return;
            lines[lane].push([start, end]);
            lanes.set(item.id, lane);
        });
        return { lanes, count };
    }

    function weekRoadmapStripHeight() {
        if (!weekRoadmapLaneCount) return '0px';
        return `${weekRoadmapLaneCount * (WEEK_ROADMAP_LANE + WEEK_ROADMAP_GAP) + WEEK_ROADMAP_GAP * 2}px`;
    }

    // The strip's height on screen, so a week drawn again starts at it and
    // a new height eases in (drawWeekRoadmap), as the Due rows do.
    let weekStripShown = '0px';

    /** The room for the strip, the same in every day and in the hours column. */
    function weekRoadmapSpace() {
        if (!weekRoadmapLaneCount && weekStripShown === '0px') return null;
        const space = document.createElement('div');
        space.className = 'plan-week-roadmap-space';
        space.style.height = weekStripShown;
        return space;
    }

    function shortDay(dateKey) {
        const d = parseDateKey(dateKey);
        const months = currentLanguage === 'da' ? MONTHS_DA : MONTHS_EN;
        return `${months[d.getMonth()].slice(0, 3)} ${d.getDate()}`;
    }

    /*
      The days' heads stay at the top while the hours scroll (plan.css), and
      the roadmap bars are drawn on a layer above the days. So the layer is
      cut where the stuck heads cover the grid, and a bar goes under a head
      rather than over it. In the calendar's own pixels: scrollTop and
      offsetTop are both unzoomed (see rectOf).
    */
    function updateWeekHeadCover() {
        if (!container || calendarViewMode !== 'week' || !calendarContainer) return;
        const grid = container.querySelector('.plan-calendar-grid.plan-week-grid');
        const head = grid && grid.querySelector('.plan-week-day-column .plan-week-day-header');
        if (!grid || !head) return;
        const pin = Math.max(0, calendarContainer.scrollTop - grid.offsetTop);
        const cover = pin + head.offsetHeight;
        grid.style.setProperty('--week-head-cover', `${head.offsetHeight}px`);
        grid.classList.toggle('plan-week-grid--pinned', pin > 0);
        setWeekStickyTops(grid);
        // The hour labels too: one would stand beside the heads, level
        // with the days' names. (The rows' names stick with their rows.)
        grid.querySelectorAll('.plan-week-time-hours').forEach(el => {
            let from = 0;
            for (let at = el; at && at !== grid; at = at.offsetParent) from += at.offsetTop;
            const cut = Math.max(0, cover - from);
            el.style.clipPath = cut ? `inset(${cut}px -40px 0 -40px)` : '';
        });
    }

    /*
      The rows above the hours (the Roadmap, All-day, the day's goals and
      Due) stay in view under the days' names while the hours scroll, as the
      all-day row does in Apple Calendar. Each sticks (plan.css) at the top
      this works out: the heights of the rows above it. They were moved down
      by the scroll from here, a frame after the scroll, and a fast scroll
      showed them sliding over the days.

      The layers of bars (the Roadmap's, All-day's, the goals' pieces) stick
      at the top of the grid, so their bars stand where the rows stand.
    */
    function weekStickyTops(grid) {
        const col = grid.querySelector('.plan-week-day-column');
        const tops = { head: 0, roadmap: 0, events: 0, goals: 0, due: 0 };
        if (!col) return tops;
        const head = col.querySelector('.plan-week-day-header');
        const road = col.querySelector(':scope > .plan-week-roadmap-space');
        const card = col.querySelector('.plan-week-day-card');
        const events = card && card.querySelector('.plan-week-events-space');
        const goals = card && card.querySelector('.plan-week-day-goals');
        let at = head ? head.offsetHeight : 0;
        tops.head = at;
        tops.roadmap = at;
        at += road ? road.offsetHeight : 0;
        at += card ? card.clientTop : 0;
        tops.events = at;
        at += events ? events.offsetHeight : 0;
        tops.goals = at;
        at += goals ? goals.offsetHeight : 0;
        tops.due = at;
        return tops;
    }

    function setWeekStickyTops(grid) {
        const tops = weekStickyTops(grid);
        const set = (name, value) => {
            const px = `${value}px`;
            if (grid.style.getPropertyValue(name) !== px) grid.style.setProperty(name, px);
        };
        set('--pin-roadmap', tops.roadmap);
        set('--pin-events', tops.events);
        set('--pin-goals', tops.goals);
        set('--pin-due', tops.due);
        // The hours column has no card: its rows are the same heights
        // without the card's border.
        const gutter = grid.querySelector('.plan-week-time-gutter');
        if (gutter) {
            let at = 0;
            gutter.querySelectorAll(':scope > :not(.plan-week-time-hours)').forEach(el => {
                const px = `${at}px`;
                if (el.style.top !== px) el.style.top = px;
                at += el.offsetHeight;
            });
        }
        return tops;
    }

    /*
      The calendars' all-day events in the week: a row at the top of each
      day's card, one line per event, and the bars on one layer over that
      row, across the gaps, as the Roadmap's (drawWeekRoadmap). An event of
      several days is one bar, as in Apple's Calendar.
    */
    const WEEK_ALLDAY_LANE = 22;
    const WEEK_ALLDAY_GAP = 3;
    let weekAllDayEntries = [];
    // True while drawWeekAllDay has drawn a new event's bar, so a draft that
    // ends or changes draws the row again.
    let weekAllDayDraftDrawn = false;
    /** A timed event dragged over the All-day band: { dateKey, title, color }. */
    let weekAllDayDrop = null;
    // The days a drag across the rows over the hours covers, while it goes.
    let weekAllDayDrawing = null;

    // The colour of the last new event's calendar, kept on this device, so a
    // drag shows its bar in that colour before the host's form opens.
    const NEW_EVENT_COLOUR_KEY = 'dh-calendar-new-event-colour';
    function lastNewEventColour() {
        try {
            return localStorage.getItem(NEW_EVENT_COLOUR_KEY) || CALENDAR_DEFAULT_COLOUR;
        } catch {
            return CALENDAR_DEFAULT_COLOUR;
        }
    }

    /** The all-day event being made, as an entry of the All-day row, or null. */
    function weekAllDayDraftEntry() {
        if (calendarViewMode !== 'week') return null;
        // A timed event held over the All-day band: where it will be.
        if (weekAllDayDrop) {
            return {
                id: 'draft',
                start: weekAllDayDrop.dateKey,
                end: weekAllDayDrop.dateKey,
                title: weekAllDayDrop.title,
                color: weekAllDayDrop.color,
                isDraft: true,
                isDrop: true,
            };
        }
        if (weekAllDayDrawing) {
            return {
                id: 'draft',
                start: weekAllDayDrawing.start,
                end: weekAllDayDrawing.end,
                title: tx('New Event', 'Ny begivenhed'),
                color: lastNewEventColour(),
                isDraft: true,
            };
        }
        const draft = activeEventDraft;
        if (!draft) return null;
        if (!draft.isAllDay && typeof draft.startMinutes === 'number') return null;
        const start = draft.dateKey;
        const end = draft.endDateKey && draft.endDateKey >= start ? draft.endDateKey : start;
        return {
            id: 'draft',
            start,
            end,
            title: (draft.title || '').trim() || tx('New Event', 'Ny begivenhed'),
            color: draft.color || resolveCalendarColor(draft.accountEmail, draft.providerCalendarId),
            isDraft: true,
        };
    }
    let weekAllDayStripShown = '0px';

    function weekEventsSpace() {
        const space = document.createElement('div');
        space.className = 'plan-week-events-space' + (weekAllDayStripShown === '0px' ? ' is-empty' : '');
        space.style.height = weekAllDayStripShown;
        return space;
    }

    /** Where `el` is in `grid`, in the calendar's own pixels. */
    function offsetIn(el, grid) {
        let top = 0;
        let left = 0;
        for (let at = el; at && at !== grid; at = at.offsetParent) {
            top += at.offsetTop;
            left += at.offsetLeft;
        }
        return { top, left };
    }

    /*
     * The two ends of an all-day event's bar: a drag of one changes the
     * event's first or last day. Only for an event the reader can change
     * on Google, as a drag to another time is (movableEvent). An end that
     * is in the days not drawn has no handle.
     */
    /** The days of the all-day event an end of which is being dragged. */
    let weekAllDayResize = null;

    /*
     * An all-day event's bar is dragged as a whole: to another day in the
     * band (it keeps its number of days), or down into the hours, where
     * it becomes an event of one hour at that time. Only for an event the
     * reader can change on Google. An event of more than one day stays an
     * all-day event: it has no place in the hours of one day.
     */
    function allDayBarMove(bar, entry) {
        const item = entry.item;
        if (!moveEvent || !item) return false;
        const uid = String(item.calendarEventUid || '');
        if (item.calendarKind !== 'google' || !uid || uid.startsWith('temp-')) return false;
        if (!canModifyCalendarNote(item)) return false;
        const dayNumber = (key) => {
            const [y, m, d] = key.split('-').map(Number);
            return Math.round(Date.UTC(y, m - 1, d) / 86400000);
        };
        const dayKey = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
        const oneDay = entry.start === entry.end;
        // An event of one day can be a to-do: dropped on a day's Due row.
        const canBeTask = oneDay && canNoteBeTask(item);
        bar.classList.add('plan-week-allday-bar--movable');
        bar.addEventListener('pointerdown', (event) => {
            if (event.button !== 0) return;
            if (event.target.closest('.plan-week-allday-end')) return;
            const startX = pointerX(event);
            const startY = pointerY(event);
            const fromKey = weekDayKeyAtX(startX);
            if (!fromKey) return;
            // Up or down in the band, it takes another line (allDayLaneDrag).
            const laneDrag = allDayLaneDrag(bar, entry);
            let dragging = false;
            let start = entry.start;
            let end = entry.end;
            let timeTarget = null;
            let dueTarget = null;
            // The bar's colours, read now: the band is drawn again during
            // the drag, and a bar no longer on the page has no colours.
            const barLook = getComputedStyle(bar);
            // The edge and fill are the calendar's colour, as on an event
            // in the hours: the bar itself has no edge.
            const tint = item.fontColor ? eventTint(item.fontColor) : barLook.backgroundColor;
            const look = { borderTopColor: tint, backgroundColor: tint, color: barLook.color };
            const done = () => {
                document.removeEventListener('pointermove', onMove);
                document.removeEventListener('pointerup', onUp);
                document.removeEventListener('pointercancel', onCancel);
                weekAllDayResize = null;
                weekAllDayReorder = null;
                isWeekGoalDragInProgress = false;
                showWeekBlockGhost(null);
                showEventTaskDrop(null);
            };
            const onMove = (e) => {
                if (!dragging) {
                    if (Math.hypot(pointerX(e) - startX, pointerY(e) - startY) < GOAL_DRAG_THRESHOLD_PX) return;
                    dragging = true;
                    isWeekGoalDragInProgress = true;
                    closeEventCard();
                }
                e.preventDefault();
                // Over the hours: a pale block of one hour there.
                dueTarget = canBeTask ? findWeekDueRowTarget(pointerX(e), pointerY(e)) : null;
                showEventTaskDrop(dueTarget, noteDisplayText(item));
                timeTarget = oneDay && !dueTarget ? findWeekTimeDropTarget(pointerX(e), pointerY(e)) : null;
                showWeekBlockGhost(timeTarget, newEventMinutes(), 0, look);
                // Over the hours or a Due row, the bar is on its own day.
                const overKey = timeTarget || dueTarget ? null : weekDayKeyAtX(pointerX(e));
                const shift = overKey ? dayNumber(overKey) - dayNumber(fromKey) : 0;
                const nextStart = dayKey(dayNumber(entry.start) + shift);
                const nextEnd = dayKey(dayNumber(entry.end) + shift);
                const laneChanged = laneDrag
                    ? laneDrag.update(timeTarget || dueTarget ? null : pointerY(e))
                    : false;
                if (nextStart === start && nextEnd === end && weekAllDayResize && !laneChanged) return;
                start = nextStart;
                end = nextEnd;
                weekAllDayResize = { id: entry.id, start, end };
                drawWeekAllDay();
            };
            const onCancel = () => {
                done();
                drawWeekAllDay();
            };
            const onUp = (upEvent) => {
                const dragged = dragging;
                const target = timeTarget;
                const due = dueTarget;
                // The new line is kept, unless the event goes to the hours or
                // to a Due row.
                if (dragged && laneDrag && !target && !due) laneDrag.keep();
                done();
                // A press with no drag draws nothing: a bar drawn again
                // under the pointer took the click, and the double-click
                // that opens the event, away from it.
                if (!dragged) return;
                drawWeekAllDay();
                upEvent.preventDefault();
                // The click that ends a drag is not a click on the event.
                const swallow = (clickEvent) => {
                    clickEvent.stopPropagation();
                    clickEvent.preventDefault();
                };
                window.addEventListener('click', swallow, { capture: true, once: true });
                setTimeout(() => window.removeEventListener('click', swallow, true), 0);
                if (due) {
                    Promise.resolve(eventToTask(buildOpenedEventPayload(item), due.dateKey))
                        .catch((err) => console.error('[Plan] Could not make the to-do:', err));
                    return;
                }
                if (target) {
                    Promise.resolve(moveEvent(buildOpenedEventPayload(item), {
                        dateKey: target.dateKey,
                        startMinutes: target.minutes,
                        endMinutes: target.minutes + newEventMinutes(),
                    })).catch((err) => console.error('[Plan] Could not give the event a time:', err));
                    return;
                }
                if (start === entry.start && end === entry.end) return;
                Promise.resolve(moveEvent(buildOpenedEventPayload(item), {
                    dateKey: start,
                    endDateKey: end,
                    startMinutes: 0,
                    endMinutes: 0,
                    isAllDay: true,
                })).catch((err) => console.error('[Plan] Could not move the event:', err));
            };
            document.addEventListener('pointermove', onMove);
            document.addEventListener('pointerup', onUp);
            document.addEventListener('pointercancel', onCancel);
        });
        return true;
    }

    /*
     * The order of the all-day events, top to bottom, as the reader set it
     * by dragging a bar up or down. Kept on this device, by the event's id
     * on its calendar (or the bar's id), with a number for each: lower is
     * higher up. Events with no number come after, in the usual order
     * (first day, then the longest, then the name).
     */
    let weekAllDayOrder = null;
    /** The bars as last drawn: { id, key, start, lane }. */
    let weekAllDayDrawn = [];
    let weekAllDayLaneCount = 0;
    /** A bar being dragged to another line: { id, lane, base }. */
    let weekAllDayReorder = null;

    function allDayOrder() {
        if (weekAllDayOrder) return weekAllDayOrder;
        let stored = null;
        try {
            stored = JSON.parse(localStorage.getItem(WEEK_ALLDAY_ORDER_KEY) || 'null');
        } catch {
            stored = null;
        }
        weekAllDayOrder = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
        return weekAllDayOrder;
    }

    function allDayOrderKey(entry) {
        const uid = entry.item && entry.item.calendarEventUid;
        return uid ? `u:${uid}` : entry.id;
    }

    function compareAllDayEntries(a, b) {
        const order = allDayOrder();
        const ra = order[allDayOrderKey(a)];
        const rb = order[allDayOrderKey(b)];
        const has = (r) => typeof r === 'number';
        if (has(ra) && has(rb) && ra !== rb) return ra - rb;
        if (has(ra) !== has(rb)) return has(ra) ? -1 : 1;
        return a.start.localeCompare(b.start) || b.end.localeCompare(a.end) || a.title.localeCompare(b.title);
    }

    /*
     * While a bar is dragged to another line, the bars are put in the order
     * they would have: the bars as they were when the drag began, by line,
     * with the dragged one before the first bar on the line it is over.
     * The lines are then packed as always, so a bar with room higher up
     * still goes there.
     */
    function allDayOrderWith(reorder) {
        const rest = reorder.base.filter(b => b.id !== reorder.id);
        let at = rest.findIndex(b => b.lane >= reorder.lane);
        if (at === -1) at = rest.length;
        const moved = reorder.base.find(b => b.id === reorder.id);
        if (moved) rest.splice(at, 0, moved);
        return rest;
    }

    function applyAllDayReorder(entries) {
        if (!weekAllDayReorder) return;
        const order = allDayOrderWith(weekAllDayReorder);
        const place = new Map(order.map((b, i) => [b.id, i]));
        const at = (e) => (place.has(e.id) ? place.get(e.id) : Infinity);
        entries.sort((a, b) => (at(a) - at(b)) || compareAllDayEntries(a, b));
    }

    /**
     * Follows a bar up and down the All-day band. `update(y)` says the line
     * under y (unzoomed; null when the pointer is out of the band), and
     * whether that changed the order shown; `keep()` saves the order.
     */
    function allDayLaneDrag(bar, entry) {
        const drawn = weekAllDayDrawn.find(b => b.id === entry.id);
        if (!drawn) return null;
        const base = weekAllDayDrawn.slice()
            .sort((a, b) => a.lane - b.lane || a.start.localeCompare(b.start));
        const count = weekAllDayLaneCount;
        const step = WEEK_ALLDAY_LANE + WEEK_ALLDAY_GAP;
        const firstTop = rectOf(bar).top - drawn.lane * step;
        let lane = drawn.lane;
        return {
            update(y) {
                let next = drawn.lane;
                if (y != null && y >= firstTop - step && y < firstTop + count * step + WEEK_ALLDAY_GAP) {
                    next = Math.max(0, Math.min(count - 1, Math.floor((y - firstTop + WEEK_ALLDAY_GAP / 2) / step)));
                }
                if (next === lane && weekAllDayReorder) return false;
                lane = next;
                weekAllDayReorder = next === drawn.lane ? null : { id: entry.id, lane: next, base };
                return true;
            },
            keep() {
                if (lane === drawn.lane) return;
                const order = allDayOrder();
                allDayOrderWith({ id: entry.id, lane, base }).forEach((b, i) => { order[b.key] = i; });
                try {
                    localStorage.setItem(WEEK_ALLDAY_ORDER_KEY, JSON.stringify(order));
                } catch {
                    /* private mode */
                }
            },
        };
    }

    /*
     * A bar that cannot be moved to other days (a calendar the reader
     * cannot change, or not on Google) can still be dragged up or down to
     * another line.
     */
    function allDayBarReorder(bar, entry) {
        bar.classList.add('plan-week-allday-bar--reorderable');
        bar.addEventListener('pointerdown', (event) => {
            if (event.button !== 0) return;
            if (event.target.closest('.plan-week-allday-end')) return;
            const startY = pointerY(event);
            const laneDrag = allDayLaneDrag(bar, entry);
            if (!laneDrag) return;
            let dragging = false;
            const onMove = (e) => {
                if (!dragging) {
                    if (Math.abs(pointerY(e) - startY) < GOAL_DRAG_THRESHOLD_PX) return;
                    dragging = true;
                    isWeekGoalDragInProgress = true;
                    closeEventCard();
                }
                e.preventDefault();
                if (laneDrag.update(pointerY(e))) drawWeekAllDay();
            };
            const finish = (keep) => {
                document.removeEventListener('pointermove', onMove);
                document.removeEventListener('pointerup', onUp);
                document.removeEventListener('pointercancel', onCancel);
                if (keep) laneDrag.keep();
                weekAllDayReorder = null;
                isWeekGoalDragInProgress = false;
                // Not after a press with no drag (see allDayBarMove).
                if (dragging) drawWeekAllDay();
            };
            const onCancel = () => finish(false);
            const onUp = (upEvent) => {
                const dragged = dragging;
                finish(dragged);
                if (!dragged) return;
                upEvent.preventDefault();
                // The click that ends a drag is not a click on the event.
                const swallow = (clickEvent) => {
                    clickEvent.stopPropagation();
                    clickEvent.preventDefault();
                };
                window.addEventListener('click', swallow, { capture: true, once: true });
                setTimeout(() => window.removeEventListener('click', swallow, true), 0);
            };
            document.addEventListener('pointermove', onMove);
            document.addEventListener('pointerup', onUp);
            document.addEventListener('pointercancel', onCancel);
        });
    }

    function allDayBarEnds(bar, entry, grid, sides) {
        const item = entry.item;
        if (!moveEvent || !item) return;
        const uid = String(item.calendarEventUid || '');
        if (item.calendarKind !== 'google' || !uid || uid.startsWith('temp-')) return;
        if (!canModifyCalendarNote(item)) return;
        const dayAt = (clientX) => {
            let best = null;
            let bestGap = Infinity;
            container.querySelectorAll('.plan-week-day-column').forEach((col) => {
                const rect = rectOf(col);
                const gap = clientX < rect.left ? rect.left - clientX : clientX > rect.right ? clientX - rect.right : 0;
                if (gap < bestGap) {
                    bestGap = gap;
                    best = col;
                }
            });
            return best ? best.dataset.dateKey : null;
        };
        for (const side of ['start', 'end']) {
            if (!sides[side]) continue;
            const handle = document.createElement('span');
            handle.className = `plan-week-allday-end plan-week-allday-end--${side}`;
            handle.addEventListener('mousedown', (event) => event.stopPropagation());
            handle.addEventListener('pointerdown', (event) => {
                if (event.button !== 0) return;
                event.stopPropagation();
                event.preventDefault();
                let start = entry.start;
                let end = entry.end;
                let moved = false;
                // The days are kept apart from the bar (weekAllDayResize)
                // and the band is drawn from them: the calendar can draw
                // the band again in the middle of a drag, and a bar that
                // was moved by hand was then a bar no longer on the page.
                weekAllDayResize = { id: entry.id, start, end };
                drawWeekAllDay();
                const onMove = (e) => {
                    const key = dayAt(pointerX(e));
                    if (!key) return;
                    const nextStart = side === 'start' ? (key > entry.end ? entry.end : key) : entry.start;
                    const nextEnd = side === 'end' ? (key < entry.start ? entry.start : key) : entry.end;
                    if (nextStart === start && nextEnd === end) return;
                    moved = true;
                    start = nextStart;
                    end = nextEnd;
                    weekAllDayResize = { id: entry.id, start, end };
                    drawWeekAllDay();
                };
                const done = () => {
                    document.removeEventListener('pointermove', onMove);
                    document.removeEventListener('pointerup', onUp);
                    document.removeEventListener('pointercancel', onCancel);
                    weekAllDayResize = null;
                };
                const onCancel = () => {
                    done();
                    drawWeekAllDay();
                };
                const onUp = () => {
                    done();
                    if (!moved || (start === entry.start && end === entry.end)) {
                        drawWeekAllDay();
                        return;
                    }
                    // The click that ends a drag is not a click on the event.
                    const swallow = (clickEvent) => {
                        clickEvent.stopPropagation();
                        clickEvent.preventDefault();
                    };
                    window.addEventListener('click', swallow, { capture: true, once: true });
                    setTimeout(() => window.removeEventListener('click', swallow, true), 0);
                    Promise.resolve(moveEvent(buildOpenedEventPayload(item), {
                        dateKey: start,
                        endDateKey: end,
                        startMinutes: 0,
                        endMinutes: 0,
                        isAllDay: true,
                    })).catch((err) => console.error('[Plan] Could not change the days of the event:', err));
                    // The host draws the event on its new days at once. If
                    // it asks about the guests first, the bar is on its old
                    // days until the answer.
                    drawWeekAllDay();
                };
                document.addEventListener('pointermove', onMove);
                document.addEventListener('pointerup', onUp);
                document.addEventListener('pointercancel', onCancel);
            });
            bar.appendChild(handle);
        }
    }

    function drawWeekAllDay() {
        if (!container || calendarViewMode !== 'week') return;
        const grid = container.querySelector('.plan-calendar-grid.plan-week-grid');
        if (!grid) return;
        grid.querySelectorAll(':scope > .plan-week-allday-layer').forEach(el => el.remove());
        const { from: drawnFrom, to: drawnTo } = weekDrawnKeys();
        const entries = weekAllDayEntries
            // One with an end being dragged is drawn on the days of the drag.
            .map(e => (weekAllDayResize && e.id === weekAllDayResize.id
                ? { ...e, start: weekAllDayResize.start, end: weekAllDayResize.end, real: e }
                : e))
            .filter(e => e.start <= drawnTo && e.end >= drawnFrom)
            .sort(compareAllDayEntries);
        applyAllDayReorder(entries);
        // A new all-day event being made is a bar here too, after the
        // others, so it shows where it will be once it is made.
        const draft = weekAllDayDraftEntry();
        weekAllDayDraftDrawn = Boolean(draft);
        if (draft && draft.start <= drawnTo && draft.end >= drawnFrom) entries.push(draft);
        const { lanes, count } = packWeekLanes(entries);
        weekAllDayDrawn = entries
            .filter(e => !e.isDraft && !e.isDrop && lanes.has(e.id))
            .map(e => ({ id: e.id, key: allDayOrderKey(e), start: e.start, lane: lanes.get(e.id) }));
        weekAllDayLaneCount = count;
        const strip = count ? `${count * (WEEK_ALLDAY_LANE + WEEK_ALLDAY_GAP) + WEEK_ALLDAY_GAP}px` : '0px';
        grid.querySelectorAll('.plan-week-events-space').forEach(el => {
            el.style.height = strip;
            el.classList.toggle('is-empty', !count);
        });
        weekAllDayStripShown = strip;
        if (!count) return;
        const { from, to } = weekVisibleKeys();
        const columnFor = key => grid.querySelector(`.plan-week-day-column[data-date-key="${key}"]`);
        const weekFirst = columnFor(from);
        const weekLast = columnFor(to);
        grid.style.setProperty('--week-step', `${weekColumnStep()}px`);
        const tops = weekStickyTops(grid);
        const layer = document.createElement('div');
        layer.className = 'plan-week-allday-layer';
        // For the names to follow a sideways scroll (keepWeekBarWords).
        const seenCard = weekFirst && (weekFirst.querySelector('.plan-week-day-card') || weekFirst);
        const sticky = { left: seenCard ? offsetIn(seenCard, grid).left : 0, right: 0, bars: [] };
        layer.weekSticky = sticky;
        entries.forEach(entry => {
            if (!lanes.has(entry.id)) return;
            const lane = lanes.get(entry.id);
            const startKey = entry.start < drawnFrom ? drawnFrom : entry.start;
            const endKey = entry.end > drawnTo ? drawnTo : entry.end;
            const first = columnFor(startKey);
            const last = columnFor(endKey);
            const space = first && first.querySelector('.plan-week-events-space');
            if (!first || !last || !space) return;
            // From the left of the first day's card to the right of the last's.
            const firstCard = first.querySelector('.plan-week-day-card') || first;
            const lastCard = last.querySelector('.plan-week-day-card') || last;
            const left = offsetIn(firstCard, grid).left + 3;
            const right = offsetIn(lastCard, grid).left + lastCard.offsetWidth - 3;
            const top = tops.events + WEEK_ALLDAY_GAP + lane * (WEEK_ALLDAY_LANE + WEEK_ALLDAY_GAP);
            const bar = document.createElement('div');
            bar.className = 'plan-week-allday-bar calendar-event' +
                (entry.isDraft ? ' plan-week-allday-bar--draft' : '') +
                (entry.isDrop ? ' plan-week-allday-bar--drop' : '') +
                (entry.real ? ' is-resizing' : '') +
                (entry.start < drawnFrom ? ' continues-before' : '') + (entry.end > drawnTo ? ' continues-after' : '');
            if (entry.isDraft) bar.style.setProperty('--draft-color', entry.color);
            else tintWithCalendar(bar, entry.item);
            bar.style.left = `${left}px`;
            bar.style.width = `${right - left}px`;
            bar.style.top = `${top}px`;
            bar.style.height = `${WEEK_ALLDAY_LANE}px`;
            // Its name stays in the week, as a Roadmap bar's does.
            let padLeft = 0;
            if (entry.start < from && entry.end >= from && weekFirst) {
                padLeft = sticky.left - left;
                bar.style.paddingLeft = `${padLeft + 8}px`;
            }
            if (entry.start !== entry.end) {
                bar.title = `${entry.title}\n${shortDay(entry.start)} – ${shortDay(entry.end)}`;
            } else {
                bar.title = entry.title;
            }
            const name = document.createElement('span');
            name.className = 'plan-week-allday-name';
            name.textContent = entry.title;
            bar.appendChild(name);
            if (weekFirst) sticky.bars.push({ name, left, width: right - left, padLeft });
            if (!entry.isDraft) {
                openableEvent(bar, entry.item);
                if (!allDayBarMove(bar, entry.real || entry)) allDayBarReorder(bar, entry);
                allDayBarEnds(bar, entry.real || entry, grid, {
                    start: entry.start >= drawnFrom,
                    end: entry.end <= drawnTo,
                });
            }
            layer.appendChild(bar);
        });
        // The row's new height, not its height now: it eases in. The layer
        // sticks at the top of the grid as the rows do (plan.css).
        layer.style.height = `${tops.events + parseFloat(strip)}px`;
        grid.appendChild(layer);
        applyWeekShift();
        updateWeekHeadCover();
    }


    function drawWeekRoadmap() {
        if (!container || calendarViewMode !== 'week') return;
        const grid = container.querySelector('.plan-calendar-grid.plan-week-grid');
        if (!grid) return;
        grid.querySelectorAll(':scope > .plan-week-roadmap-layer').forEach(el => el.remove());
        // A bar that was moved can now meet another one, or no longer meet it.
        weekRoadmapEntries.sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end));
        packWeekRoadmapLanes();
        const strip = weekRoadmapStripHeight();
        grid.querySelectorAll('.plan-week-roadmap-space').forEach(el => { el.style.height = strip; });
        weekStripShown = strip;
        if (!weekRoadmapLaneCount) return;
        const { from, to } = weekVisibleKeys();
        const drawn = weekDrawnKeys();
        const columnFor = key => grid.querySelector(`.plan-week-day-column[data-date-key="${key}"]`);
        const weekFirst = columnFor(from);
        const weekLast = columnFor(to);
        // The layer moves with the days when they scroll sideways (see the
        // carousel rules in plan.css): one day's width, then the scroll.
        grid.style.setProperty('--week-step', `${weekColumnStep()}px`);
        const tops = weekStickyTops(grid);
        const layer = document.createElement('div');
        layer.className = 'plan-week-roadmap-layer';
        // For the words to follow a sideways scroll (keepWeekBarWords).
        const sticky = {
            left: weekFirst ? weekFirst.offsetLeft : 0,
            right: weekLast ? weekLast.offsetLeft + weekLast.offsetWidth : 0,
            bars: [],
        };
        layer.weekSticky = sticky;
        const data = roadmapData();
        const labels = new Map(((data && data.categories) || []).map(c => [c.id, c.label]));
        weekRoadmapEntries.forEach(item => {
            if (!weekRoadmapLanes.has(item.id)) return;
            const lane = weekRoadmapLanes.get(item.id);
            const startKey = item.start < drawn.from ? drawn.from : item.start;
            const endKey = item.end > drawn.to ? drawn.to : item.end;
            const first = columnFor(startKey);
            const last = columnFor(endKey);
            const space = first && first.querySelector('.plan-week-roadmap-space');
            if (!first || !last || !space) return;
            const bar = document.createElement('div');
            bar.className = 'plan-week-roadmap-bar' + (item.category ? ` is-${item.category}` : '') +
                (item.start < drawn.from ? ' continues-before' : '') + (item.end > drawn.to ? ' continues-after' : '');
            paintRoadmapColour(bar, item.category);
            const left = first.offsetLeft;
            const right = last.offsetLeft + last.offsetWidth;
            bar.style.left = `${left}px`;
            bar.style.width = `${right - left}px`;
            // Its words stay in the week: a bar that reaches into the days
            // out of sight keeps its name from Monday and its "until" by
            // Sunday, where they were before those days were drawn.
            // Across Monday: begun before the week. Across Sunday: goes on after it.
            const acrossMonday = item.start < from && item.end >= from;
            const acrossSunday = item.end > to && item.start <= to;
            const padLeft = acrossMonday && weekFirst ? sticky.left - left : 0;
            const padRight = acrossSunday && weekLast ? right - sticky.right : 0;
            if (acrossMonday && weekFirst) bar.style.paddingLeft = `${padLeft + 10}px`;
            if (acrossSunday && weekLast) bar.style.paddingRight = `${padRight + 10}px`;
            bar.style.top = `${tops.roadmap + WEEK_ROADMAP_GAP + lane * (WEEK_ROADMAP_LANE + WEEK_ROADMAP_GAP)}px`;
            bar.style.height = `${WEEK_ROADMAP_LANE}px`;
            const category = labels.get(item.category);
            bar.title = `${item.title}${category ? ` · ${category}` : ''}\n${item.start} – ${item.end}`;
            const begunBefore = acrossMonday || item.start < drawn.from;
            const goesOn = acrossSunday || item.end > drawn.to;
            if (!begunBefore) {
                const dot = document.createElement('span');
                dot.className = 'plan-week-roadmap-dot';
                bar.appendChild(dot);
            }
            const name = document.createElement('span');
            name.className = 'plan-week-roadmap-name';
            name.textContent = `${begunBefore ? '‹ ' : ''}${item.title}`;
            bar.appendChild(name);
            let until = null;
            if (goesOn) {
                until = document.createElement('span');
                until.className = 'plan-week-roadmap-until';
                until.textContent = `${currentLanguage === 'da' ? 'til' : 'until'} ${shortDay(item.end)} ›`;
                bar.appendChild(until);
            }
            if (weekFirst && weekLast) {
                sticky.bars.push({ name, until, left, width: right - left, padLeft, padRight });
            }
            // Taken anywhere, it moves along the days, the length kept.
            if (changeRoadmapItem) makeRoadmapBandMovable(bar, item, { start: false, end: false });
            layer.appendChild(bar);
        });
        // Only as tall as the Roadmap's row: the layer sticks at the top
        // of the grid as the rows do (plan.css), and the hours scroll under.
        layer.style.height = `${tops.roadmap + parseFloat(strip)}px`;
        grid.appendChild(layer);
        // Where the days have slid to.
        applyWeekShift();
        updateWeekHeadCover();
    }

    /*
     * A band can be taken and moved to other days, the length kept, or taken
     * by its top or bottom end to start or end on another day. It follows
     * the pointer day by day, across months too, and is saved when let go.
     * The week's bars move the same way, along the days of the week.
     */
    function roadmapDayAtPoint(x, y) {
        for (const el of document.elementsFromPoint(x, y)) {
            const row = el.closest &&
                el.closest('.plan-day-row[data-date-key], .plan-week-day-column[data-date-key]');
            if (row && container && container.contains(row)) return row.dataset.dateKey;
        }
        return null;
    }

    /** The bands again, in the months or in the week, where they are now. */
    function redrawRoadmap() {
        if (calendarViewMode === 'week') drawWeekRoadmap();
        else renderRoadmapBands();
    }

    function roadmapDaysBetween(fromKey, toKey) {
        return Math.round((parseDateKey(toKey) - parseDateKey(fromKey)) / 86400000);
    }

    function makeRoadmapBandMovable(el, item, ends) {
        el.classList.add('is-movable');
        const edge = which => {
            const handle = document.createElement('div');
            handle.className = `plan-roadmap-band-edge is-${which}`;
            handle.title = which === 'start' ? 'Drag to start on another day' : 'Drag to end on another day';
            handle.addEventListener('pointerdown', e => startRoadmapDrag(e, item, which));
            el.appendChild(handle);
        };
        if (ends.start) edge('start');
        if (ends.end) edge('end');
        el.addEventListener('pointerdown', e => startRoadmapDrag(e, item, 'move'));
        // The calendar's own handlers must not take these as a press on the days.
        ['mousedown', 'click', 'dblclick'].forEach(type =>
            el.addEventListener(type, e => e.stopPropagation()));
    }

    function startRoadmapDrag(e, item, mode) {
        if (e.button !== 0 || isDragInProgress) return;
        e.preventDefault();
        e.stopPropagation();
        const original = { start: item.start, end: item.end };
        const bar = e.currentTarget;
        const grabKey = roadmapDayAtPoint(e.clientX, e.clientY) || item.start;
        isDragInProgress = true;
        container.classList.add('is-dragging-roadmap', `roadmap-drag-${mode}`);

        const onMove = ev => {
            const key = roadmapDayAtPoint(ev.clientX, ev.clientY);
            if (!key) return;
            let start = original.start;
            let end = original.end;
            if (mode === 'move') {
                const shift = roadmapDaysBetween(grabKey, key);
                start = formatDateKey(addDays(parseDateKey(original.start), shift));
                end = formatDateKey(addDays(parseDateKey(original.end), shift));
            } else if (mode === 'start') {
                start = key > original.end ? original.end : key;
            } else {
                end = key < original.start ? original.start : key;
            }
            if (start === item.start && end === item.end) return;
            item.start = start;
            item.end = end;
            redrawRoadmap();
        };
        const onUp = ev => {
            document.removeEventListener('pointermove', onMove, true);
            document.removeEventListener('pointerup', onUp, true);
            document.removeEventListener('pointercancel', onUp, true);
            isDragInProgress = false;
            if (container) container.classList.remove('is-dragging-roadmap', `roadmap-drag-${mode}`);
            if (item.start === original.start && item.end === original.end) {
                // A press that did not move is a click: it opens the entry's card.
                const still = Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < TASK_DRAG_THRESHOLD;
                if (mode === 'move' && ev.type === 'pointerup' && still) openRoadmapCard(item, bar, pointerX(ev));
                return;
            }
            pushMoveHistory({ kind: 'roadmap', id: item.id, start: original.start, end: original.end });
            Promise.resolve()
                .then(() => changeRoadmapItem(item.id, item.start, item.end))
                .catch(err => {
                    console.warn('[Plan] Could not save the roadmap entry:', err);
                    item.start = original.start;
                    item.end = original.end;
                    if (container) redrawRoadmap();
                });
        };
        document.addEventListener('pointermove', onMove, true);
        document.addEventListener('pointerup', onUp, true);
        document.addEventListener('pointercancel', onUp, true);
    }

    /*
     * A Roadmap entry's card: its name, its track and its dates, as the
     * Roadmap tab shows them (components/ProjectPlanningGantt.tsx). Nothing
     * changes until Done. Escape or a press outside closes it with no change.
     */
    let roadmapCardEl = null;
    // Sent on the window when the calendar opens a card of its own, so the
    // host closes the card it shows for a task (use-calendar-card.ts).
    const PLAN_CARD_OPEN_EVENT = 'plan-calendar-card-open';
    let roadmapCardFor = null;   // the id of the entry it shows
    let roadmapCardClosed = null; // { id, at }: closed by a press on its own bar

    function closeRoadmapCard() {
        roadmapCardEl?.remove();
        roadmapCardEl = null;
        roadmapCardFor = null;
        document.removeEventListener('pointerdown', onRoadmapCardOutside, true);
        document.removeEventListener('keydown', onRoadmapCardKey, true);
        calendarContainer?.removeEventListener('scroll', closeRoadmapCard);
    }

    function onRoadmapCardOutside(event) {
        if (!roadmapCardEl || roadmapCardEl.contains(event.target)) return;
        const id = roadmapCardFor;
        closeRoadmapCard();
        const bar = event.target.closest && event.target.closest('.plan-week-roadmap-bar, .plan-roadmap-band');
        if (bar) roadmapCardClosed = { id, at: Date.now() };
        else swallowNextPress();
    }

    function onRoadmapCardKey(event) {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        closeRoadmapCard();
    }

    /*
     * An event from a calendar, opened with a click: its name, when, which
     * calendar, where, and its description. To read only; the event is
     * changed in the calendar it comes from. Placed and closed as the
     * Roadmap card is.
     */
    let eventCardEl = null;

    function closeEventCard() {
        eventCardEl?.remove();
        eventCardEl = null;
        document.removeEventListener('pointerdown', onEventCardOutside, true);
        document.removeEventListener('keydown', onEventCardKey, true);
        calendarContainer?.removeEventListener('scroll', closeEventCard);
    }

    function onEventCardOutside(event) {
        if (!eventCardEl || eventCardEl.contains(event.target)) return;
        closeEventCard();
        // A press on another event opens that one; anywhere else only closes.
        if (!(event.target.closest && event.target.closest('.calendar-event'))) swallowNextPress();
    }

    function onEventCardKey(event) {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        closeEventCard();
    }

    /** A description as plain text: Google's may be HTML. */
    function eventDescriptionText(raw) {
        const text = String(raw || '');
        if (!/<[a-z][\s\S]*>/i.test(text)) return text.trim();
        const doc = new DOMParser().parseFromString(
            text.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n'),
            'text/html'
        );
        return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
    }

    /** Text with its web addresses as links. */
    function appendLinkedText(el, text) {
        const parts = String(text).split(/(https?:\/\/[^\s<>"]+)/g);
        parts.forEach((part, i) => {
            if (i % 2 === 0) {
                if (part) el.appendChild(document.createTextNode(part));
                return;
            }
            const link = document.createElement('a');
            link.href = part;
            link.target = '_blank';
            link.rel = 'noreferrer';
            link.textContent = part.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
            el.appendChild(link);
        });
    }

    /** "Wed 11 Nov", or "13 – 15 Nov" for days in a row. */
    function eventDateText(startKey, endKey) {
        const locale = currentLanguage === 'da' ? 'da-DK' : 'en-GB';
        const day = (key, options) => parseDateKey(key).toLocaleDateString(locale, options);
        if (!endKey || endKey === startKey) return day(startKey, { weekday: 'short', day: 'numeric', month: 'short' });
        return `${day(startKey, { day: 'numeric', month: 'short' })} – ${day(endKey, { day: 'numeric', month: 'short' })}`;
    }

    function buildOpenedEventPayload(rawItem) {
        const item = rawItem && rawItem.sourceLine ? rawItem.sourceLine : rawItem;
        const isLine = item.startDate != null;
        const startDate = isLine ? item.startDate : item.dateKey;
        const endDate = isLine ? (item.endDate || item.startDate) : (item.endDateKey || item.dateKey);
        return {
            itemId: item.id || '',
            eventId: item.calendarEventUid || '',
            calendarSourceId: item.calendarSourceId || item.calendarId || null,
            calendarKind: item.calendarKind === 'google' ? 'google' : 'ics',
            accountEmail: item.accountEmail || null,
            providerCalendarId: item.providerCalendarId || null,
            calendarName: item.calendarName || '',
            color: item.fontColor || item.color || '#4a90e2',
            title: item.text || item.label || '',
            isAllDay: isLine ? true : Boolean(item.isAllDay || item.startMinutes == null),
            startDate: startDate || formatDateKey(new Date()),
            endDate: endDate || startDate || formatDateKey(new Date()),
            startMinutes: !isLine && typeof item.startMinutes === 'number' ? item.startMinutes : null,
            endMinutes: !isLine && typeof item.endMinutes === 'number' ? item.endMinutes : null,
            rawStart: item.rawStart || null,
            rawEnd: item.rawEnd || null,
            location: item.location || '',
            description: eventDescriptionText(item.details),
            rawDescription: typeof item.rawDescription === 'string' ? item.rawDescription : eventDescriptionText(item.details),
            attendees: Array.isArray(item.attendees) ? item.attendees : [],
            htmlLink: item.htmlLink || null,
            recurringEventId: item.recurringEventId || null,
            organizer: item.organizer || null,
            guestsCanModify: Boolean(item.guestsCanModify),
            monthsMark: item.monthsMark === true,
            isFree: item.isFree === true,
            isPrivate: item.isPrivate === true,
            alerts: Array.isArray(item.alerts) ? item.alerts : undefined,
        };
    }

    function clearSelectedCalendarEvent() {
        if (!selectedCalendarEvent) return;
        selectedCalendarEvent.el?.classList.remove('plan-calendar-event--selected');
        selectedCalendarEvent = null;
    }

    function selectCalendarEvent(item, el) {
        if (selectedElements.length > 0) deselectElement();
        clearSelectedCalendarEvent();
        closeEventCard();
        closeRoadmapCard();
        closeDeadlineCard();
        closeDayMenu();
        window.dispatchEvent(new CustomEvent(PLAN_CARD_OPEN_EVENT));
        el.classList.add('plan-calendar-event--selected');
        selectedCalendarEvent = { item, el };
    }

    function openEventCard(item, anchorEl) {
        closeEventCard();
        closeRoadmapCard();
        closeDeadlineCard();
        closeDayMenu();
        window.dispatchEvent(new CustomEvent(PLAN_CARD_OPEN_EVENT));

        if (openEvent) {
            const r = anchorEl && anchorEl.getBoundingClientRect ? anchorEl.getBoundingClientRect() : null;
            const anchor = r
                ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
                : { left: 200, top: 120, right: 320, bottom: 144 };
            openEvent(buildOpenedEventPayload(item), anchor);
            return;
        }

        const da = currentLanguage === 'da';
        const make = (tag, className, text) => {
            const el = document.createElement(tag);
            if (className) el.className = className;
            if (text != null) el.textContent = text;
            return el;
        };
        const name = item.text || item.label || '';
        const card = make('div', 'plan-event-card');
        card.setAttribute('role', 'dialog');
        card.setAttribute('aria-label', name);
        if (item.fontColor) card.style.setProperty('--cal', item.fontColor);

        const head = make('div', 'plan-event-card-head');
        head.appendChild(make('span', 'plan-event-card-swatch'));
        head.appendChild(make('div', 'plan-event-card-title', name));
        const close = make('button', 'plan-event-card-close', '×');
        close.type = 'button';
        close.setAttribute('aria-label', da ? 'Luk' : 'Close');
        close.addEventListener('click', closeEventCard);
        head.appendChild(close);
        card.appendChild(head);

        // When: the day (or days), then the time or "All day".
        const isLine = item.startDate != null;
        const when = isLine
            ? eventDateText(item.startDate, item.endDate)
            : eventDateText(item.dateKey);
        const hours = !isLine && item.startMinutes != null
            ? (item.endMinutes != null && item.endMinutes > item.startMinutes
                ? `${formatMinutesAsTime(item.startMinutes)} – ${formatMinutesAsTime(item.endMinutes)}`
                : formatMinutesAsTime(item.startMinutes))
            : (da ? 'Hele dagen' : 'All day');
        card.appendChild(make('div', 'plan-event-card-when', `${when} · ${hours}`));
        if (item.calendarName) card.appendChild(make('div', 'plan-event-card-calendar', item.calendarName));

        if (item.location) {
            const where = make('div', 'plan-event-card-where');
            appendLinkedText(where, item.location);
            card.appendChild(where);
        }
        const description = eventDescriptionText(item.details);
        if (description) {
            const body = make('div', 'plan-event-card-details');
            appendLinkedText(body, description);
            card.appendChild(body);
        }

        // The calendar's own handlers must not take a press in the card.
        ['mousedown', 'dblclick', 'click'].forEach(type =>
            card.addEventListener(type, event => event.stopPropagation()));
        container.appendChild(card);
        eventCardEl = card;

        // Under the event, or above it near the foot of the window.
        placeCard(card, anchorEl, 8);
        document.addEventListener('pointerdown', onEventCardOutside, true);
        document.addEventListener('keydown', onEventCardKey, true);
        calendarContainer.addEventListener('scroll', closeEventCard);
        // Focus in the card, for Escape and the keys, with no ring on a button.
        card.tabIndex = -1;
        card.focus({ preventScroll: true });
    }

    /** A calendar event: single-click selects it, double-click opens its card. */
    function openableEvent(el, item) {
        el.addEventListener('mousedown', (event) => event.stopPropagation());
        el.addEventListener('click', (event) => {
            event.stopPropagation();
            selectCalendarEvent(item, el);
        });
        el.addEventListener('dblclick', (event) => {
            event.stopPropagation();
            selectCalendarEvent(item, el);
            openEventCard(item, el);
        });
        el.addEventListener('contextmenu', (event) => {
            event.preventDefault();
            event.stopPropagation();
            selectCalendarEvent(item, el);
            openEventMenu(item, el, pointerX(event), pointerY(event));
        });
    }

    /*
     * The menu of a calendar event, from a right click, as in Apple's
     * Calendar: what can be done to it here. Only what the board already
     * does elsewhere: open it (as a double-click), copy its words, make a
     * to-do of it (as a drop on a Due row), and delete it (as the Delete key).
     */
    function openEventMenu(item, el, x, y) {
        const da = currentLanguage === 'da';
        const icon = (paths) => `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
        const payload = () => buildOpenedEventPayload(item);
        const items = [{
            label: da ? 'Vis info' : 'Get Info',
            icon: icon('<circle cx="12" cy="12" r="9"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'),
            run: () => openEventCard(item, el.isConnected ? el : null),
        }, {
            label: da ? 'Kopiér' : 'Copy',
            icon: icon('<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M4 16V5a1 1 0 0 1 1-1h11"/>'),
            run: () => takeCopyOfEvent(item),
        }];
        if (copyEvent) {
            items.push({
                label: da ? 'Dupliker' : 'Duplicate',
                icon: icon('<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M4 16V5a1 1 0 0 1 1-1h11"/><path d="M14.5 11.5v6"/><path d="M11.5 14.5h6"/>'),
                run: () => copyEvent(payload(), null),
            });
        }
        const oneDay = item.startDate == null && (!item.endDateKey || item.endDateKey === item.dateKey);
        const google = item.calendarKind === 'google' && item.calendarEventUid &&
            !String(item.calendarEventUid).startsWith('temp-');
        if (google && oneDay && canNoteBeTask(item)) {
            items.push({
                label: da ? 'Lav til opgave' : 'Convert to to-do',
                icon: icon('<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>'),
                run: () => {
                    Promise.resolve(eventToTask(payload(), item.dateKey))
                        .catch((err) => console.error('[Plan] Could not make the to-do:', err));
                },
            });
        }
        // The reader's own mark: a guest may set it too. One that only the
        // description marks is changed in the card, where the words are.
        const base = item.sourceLine || item;
        const descriptionMarked = base.monthsMark !== true && eventShowsInMonths(base);
        if (markEvent && google && !descriptionMarked) {
            const shown = base.monthsMark === true;
            items.push({
                label: shown
                    ? (da ? 'Fjern fra månedsvisningen' : 'Hide from Months view')
                    : (da ? 'Vis i månedsvisningen' : 'Show in Months view'),
                icon: icon('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M8 3v4"/><path d="M16 3v4"/>'),
                run: () => {
                    setEventMonthsMark(item, !shown)
                        .catch((err) => console.error('[Plan] Could not change Show in Months view:', err));
                },
            });
        }
        if (deleteEvent && google && canModifyCalendarNote(item)) {
            items.push({
                label: da ? 'Slet' : 'Delete',
                icon: icon('<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>'),
                run: () => {
                    const p = payload();
                    clearSelectedCalendarEvent();
                    deleteEvent(p);
                },
            });
        }
        openDayMenu(x, y, items);
    }

    /** Copy: the event for Paste here, and its words for other apps. */
    function takeCopyOfEvent(item) {
        copiedEvent = buildOpenedEventPayload(item);
        copyEventText(copiedEvent);
    }

    /** The line of a day's menu that puts the copied event on that day. */
    function pasteItem(to) {
        return {
            label: tx('Paste event', 'Indsæt begivenhed'),
            icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M9 11h6"/><path d="M9 15h4"/></svg>',
            run: () => copyEvent(copiedEvent, to),
        };
    }

    function noteLastPointer(event) {
        lastPointer = { clientX: event.clientX, clientY: event.clientY };
    }

    /** Where Cmd+V puts the event: at the pointer, or else on the day a new event gets. */
    function pasteTarget() {
        const inMonths = calendarViewMode !== 'week';
        const under = lastPointer ? document.elementsFromPoint(lastPointer.clientX, lastPointer.clientY) : [];
        const day = under.map((el) => el.closest && el.closest('.plan-week-day-column, .plan-day-row')).find(Boolean);
        if (!day || !container.contains(day)) return { dateKey: dayForNewItem(), startMinutes: null, inMonths };
        const time = inMonths ? null : findWeekTimeDropTarget(pointerX(lastPointer), pointerY(lastPointer));
        return { dateKey: day.dataset.dateKey, startMinutes: time ? time.minutes : null, inMonths };
    }

    /**
     * Cmd+C and Cmd+D on the event that is selected, and Cmd+V. True when the
     * key was for the calendar: not in a text box, not with words selected,
     * and not under an open form.
     */
    function onCopyKey(e) {
        if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || !copyEvent) return false;
        const key = e.key.toLowerCase();
        if (!'cdv'.includes(key) || keyIsForTextBox(e)) return false;
        if (!container || container.getClientRects().length === 0) return false;
        if (document.querySelector('.calendar-event-popover, [role="dialog"][aria-modal="true"]')) return false;
        if (key === 'v') {
            if (!copiedEvent) return false;
            copyEvent(copiedEvent, pasteTarget());
            return true;
        }
        if (!selectedCalendarEvent || String(window.getSelection() || '')) return false;
        if (key === 'c') takeCopyOfEvent(selectedCalendarEvent.item);
        else copyEvent(buildOpenedEventPayload(selectedCalendarEvent.item), null);
        return true;
    }

    /** The event as words: its name, its day and hours, and its place. */
    function copyEventText(event) {
        const day = (key) => parseDateKey(key).toLocaleDateString(
            currentLanguage === 'da' ? 'da-DK' : undefined,
            { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' },
        );
        const hm = formatClock;
        let when = day(event.startDate);
        if (event.endDate && event.endDate !== event.startDate) when += ` – ${day(event.endDate)}`;
        if (!event.isAllDay && event.startMinutes != null) {
            when += ` ${hm(event.startMinutes)}`;
            if (event.endMinutes != null) when += `–${hm(event.endMinutes)}`;
        }
        const text = [event.title, when, event.location].filter(Boolean).join('\n');
        const fallback = () => {
            const box = document.createElement('textarea');
            box.value = text;
            box.style.position = 'fixed';
            box.style.opacity = '0';
            document.body.appendChild(box);
            box.select();
            try { document.execCommand('copy'); } catch { /* nothing to do */ }
            box.remove();
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).catch(fallback);
        } else {
            fallback();
        }
    }

    function roadmapDaysText(start, end) {
        const days = Math.max(1, roadmapDaysBetween(start, end) + 1);
        if (currentLanguage === 'da') return `${days} ${days === 1 ? 'dag' : 'dage'}`;
        return `${days} ${days === 1 ? 'day' : 'days'}`;
    }

    function openRoadmapCard(item, anchorEl, atX) {
        if (!editRoadmapItem) return;
        // The press that closed this card must not open it again.
        if (roadmapCardClosed && roadmapCardClosed.id === item.id && Date.now() - roadmapCardClosed.at < 600) {
            roadmapCardClosed = null;
            return;
        }
        closeRoadmapCard();
        closeDeadlineCard();
        closeDayMenu();
        // One card at a time: the host puts its task card away.
        window.dispatchEvent(new CustomEvent(PLAN_CARD_OPEN_EVENT));
        const da = currentLanguage === 'da';
        const data = roadmapData();
        const categories = (data && data.categories) || [];
        const milestone = item.kind === 'milestone';
        const draft = { title: item.title, category: item.category, start: item.start, end: item.end };

        const make = (tag, className, text) => {
            const el = document.createElement(tag);
            if (className) el.className = className;
            if (text != null) el.textContent = text;
            return el;
        };
        const card = make('div', 'plan-roadmap-card');
        card.setAttribute('role', 'dialog');
        card.setAttribute('aria-label', item.title);

        const title = make('input', 'plan-roadmap-card-title');
        title.type = 'text';
        title.value = item.title;
        title.setAttribute('aria-label', da ? 'Navn' : 'Name');
        card.appendChild(title);

        card.appendChild(make('div', 'plan-roadmap-card-label', da ? 'Spor' : 'Track'));
        const tracks = make('div', 'plan-roadmap-card-tracks');
        const drawTracks = () => {
            tracks.replaceChildren();
            categories.forEach(category => {
                const on = draft.category === category.id;
                const chip = make('button', `plan-roadmap-card-track is-${category.id}` + (on ? ' is-on' : ''));
                chip.type = 'button';
                chip.setAttribute('aria-pressed', String(on));
                paintRoadmapColour(chip, category.id);
                chip.appendChild(make('span', 'plan-roadmap-card-dot'));
                chip.appendChild(make('span', null, category.label));
                if (on) chip.appendChild(make('span', 'plan-roadmap-card-check', '✓'));
                chip.addEventListener('click', () => {
                    draft.category = category.id;
                    drawTracks();
                    tracks.querySelector('.is-on')?.focus();
                });
                tracks.appendChild(chip);
            });
        };
        drawTracks();
        card.appendChild(tracks);

        const datesHead = make('div', 'plan-roadmap-card-dates-head');
        datesHead.appendChild(make('span', 'plan-roadmap-card-label', milestone ? (da ? 'Dato' : 'Date') : (da ? 'Datoer' : 'Dates')));
        const daysCount = make('span', 'plan-roadmap-card-days');
        datesHead.appendChild(daysCount);
        card.appendChild(datesHead);
        const dates = make('div', 'plan-roadmap-card-dates');
        const dateBox = (value, label) => {
            const box = make('input', 'plan-roadmap-card-date');
            box.type = 'date';
            box.value = value;
            box.setAttribute('aria-label', label);
            return box;
        };
        const startBox = dateBox(draft.start, milestone ? (da ? 'Dato' : 'Date') : (da ? 'Start' : 'Start'));
        const endBox = dateBox(draft.end, da ? 'Slut' : 'End');
        const showDays = () => { daysCount.textContent = milestone ? '' : roadmapDaysText(draft.start, draft.end); };
        startBox.addEventListener('change', () => {
            if (!startBox.value) { startBox.value = draft.start; return; }
            // The length is kept when the start moves, as a drag keeps it.
            const shift = roadmapDaysBetween(draft.start, startBox.value);
            draft.start = startBox.value;
            draft.end = milestone ? draft.start : formatDateKey(addDays(parseDateKey(draft.end), shift));
            endBox.value = draft.end;
            showDays();
        });
        endBox.addEventListener('change', () => {
            if (!endBox.value) { endBox.value = draft.end; return; }
            draft.end = endBox.value < draft.start ? draft.start : endBox.value;
            endBox.value = draft.end;
            showDays();
        });
        dates.appendChild(startBox);
        if (!milestone) {
            dates.appendChild(make('span', 'plan-roadmap-card-dash', '–'));
            dates.appendChild(endBox);
        }
        showDays();
        card.appendChild(dates);

        const foot = make('div', 'plan-roadmap-card-foot');
        if (deleteRoadmapItem) {
            const remove = make('button', 'plan-roadmap-card-delete', da ? 'Slet' : 'Delete');
            remove.type = 'button';
            remove.addEventListener('click', () => {
                closeRoadmapCard();
                const list = roadmapData();
                if (!list) return;
                const at = list.items.indexOf(item);
                if (at === -1) return;
                list.items.splice(at, 1);
                setRoadmap(list);
                Promise.resolve()
                    .then(() => deleteRoadmapItem(item.id))
                    .catch(err => {
                        console.warn('[Plan] Could not delete the roadmap entry:', err);
                        list.items.splice(at, 0, item);
                        if (container) setRoadmap(list);
                    });
            });
            foot.appendChild(remove);
        }
        const done = make('button', 'plan-roadmap-card-done', da ? 'Færdig' : 'Done');
        done.type = 'button';
        const save = () => {
            closeRoadmapCard();
            draft.title = title.value.trim() || item.title;
            const before = { title: item.title, category: item.category, start: item.start, end: item.end };
            if (Object.keys(draft).every(key => draft[key] === before[key])) return;
            if (draft.start !== before.start || draft.end !== before.end) {
                pushMoveHistory({ kind: 'roadmap', id: item.id, start: before.start, end: before.end });
            }
            Object.assign(item, draft);
            setRoadmap(roadmapData());
            Promise.resolve()
                .then(() => editRoadmapItem(item.id, { ...draft }))
                .catch(err => {
                    console.warn('[Plan] Could not save the roadmap entry:', err);
                    Object.assign(item, before);
                    if (container) setRoadmap(roadmapData());
                });
        };
        done.addEventListener('click', save);
        title.addEventListener('keydown', event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                save();
            }
        });
        foot.appendChild(done);
        card.appendChild(foot);

        // The calendar's own handlers must not take a press in the card.
        ['mousedown', 'dblclick', 'click'].forEach(type =>
            card.addEventListener(type, event => event.stopPropagation()));
        container.appendChild(card);
        roadmapCardEl = card;
        roadmapCardFor = item.id;

        // Under the bar, from where it was pressed; inside the window.
        const zoom = zoomInfo().zoom;
        placeCard(card, anchorEl, 8, Number.isFinite(atX) ? (atX - 40) * zoom : undefined);
        document.addEventListener('pointerdown', onRoadmapCardOutside, true);
        document.addEventListener('keydown', onRoadmapCardKey, true);
        calendarContainer.addEventListener('scroll', closeRoadmapCard);
        title.focus();
        title.select();
    }

    /**
     * New Roadmap entries from the host (it changed on the Roadmap tab, or a
     * band was saved). Not while a band is being dragged: the drag's own
     * dates win until it is let go.
     */
    function setRoadmap(data) {
        if (isDragInProgress) return;
        window.PlanRoadmap = data;
        if (!container) return;
        renderCalendarsPill();
        if (calendarViewMode === 'week') {
            renderCalendar();
            renderFreeformElements();
            return;
        }
        renderRoadmapBands();
    }

    /*
     * The two pills in the toolbar, "Calendars" and "Roadmap". Each shows a
     * dot in the colour of each of its parts and how many of them are
     * shown, and opens a list to show or hide each one. One list is open at
     * a time. It closes on a press outside it or on Escape.
     *
     * The keys walk the list by hand: the Mac app's web view gives Tab to
     * text boxes only and skips buttons (see lib/todo/focus-walk.ts in
     * To-Do). Up, Down and Tab go round the list.
     *
     * A pill drawn again while its list is open (a row was pressed, a sync
     * came in) opens the list again under the new pill, the caret where it
     * was.
     */
    let toolbarMenu = null; // { key, pill, menu, close, focusAt }
    /** Which row's colours are out in a toolbar list, as "key:id". One at a time. */
    let toolbarColourFor = null;

    function closeToolbarMenu(returnFocus) {
        if (!toolbarMenu) return;
        const { pill } = toolbarMenu;
        toolbarMenu.close();
        toolbarMenu = null;
        // The next time the list opens, its palettes are put away, and
        // the Lists menu's search is empty.
        toolbarColourFor = null;
        listsMenuQuery = '';
        listsMenuOpen = false;
        if (returnFocus && pill.isConnected) pill.focus();
    }

    function toolbarMenuStops(menu) {
        return Array.from(menu.querySelectorAll('button:not([disabled])'));
    }

    // The + menu's two choices (lucide calendar-plus and list-checks).
    const ADD_MENU_ICONS = {
        event: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v4"/><path d="M16 2v4"/><path d="M21 13V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8"/><path d="M3 10h18"/><path d="M16 19h6"/><path d="M19 16v6"/></svg>',
        task: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/></svg>',
    };

    // The pills' icons, as Apple's Calendar has them in its bar (lucide
    // calendar and list-checks). Their lists open under them, at the right.
    const TOOLBAR_PILL_ICONS = {
        calendars: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/></svg>',
        lists: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/></svg>',
    };

    /**
     * Make a pill, put it at the end of `parent`, and open its list again if
     * it was open. A pill with an icon (TOOLBAR_PILL_ICONS) shows the icon
     * alone, with a dot when it hides something (`filtered`); its words are
     * its tooltip.
     */
    function toolbarPill(parent, { key, label, title, dots, avatars, shown, total, fill, filtered, onPress, pressed }) {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = `plan-toolbar-pill plan-toolbar-pill--${key}`;
        pill.title = title;
        pill.setAttribute('aria-haspopup', 'dialog');
        pill.setAttribute('aria-expanded', 'false');
        pill.setAttribute('aria-label', `${label}: ${shown} of ${total} shown`);
        const icon = TOOLBAR_PILL_ICONS[key];
        if (icon) {
            pill.classList.add('plan-toolbar-pill--icon');
            pill.classList.toggle('is-filtered', filtered !== undefined ? filtered : shown < total);
            pill.title = label;
            pill.innerHTML = icon;
            const name = document.createElement('span');
            name.className = 'plan-toolbar-pill-label';
            name.textContent = label;
            pill.appendChild(name);
        } else {

            const stack = document.createElement('span');
            stack.className = 'plan-toolbar-pill-dots';
            if (avatars) {
                // People: their faces or letters, overlapping, as on a goal.
                stack.classList.add('plan-toolbar-pill-avatars');
                avatars.slice(0, 3).forEach(el => stack.appendChild(el));
            } else {
                dots.slice(0, 5).forEach(dot => {
                    const el = document.createElement('span');
                    el.className = 'plan-toolbar-pill-dot' + (dot.off ? ' is-off' : '');
                    el.style.setProperty('--dot', dot.colour);
                    stack.appendChild(el);
                });
            }
            const name = document.createElement('span');
            name.className = 'plan-toolbar-pill-label';
            name.textContent = label;
            const count = document.createElement('span');
            count.className = 'plan-toolbar-pill-count';
            count.textContent = `${shown}/${total}`;
            pill.append(stack, name, count);
        }

        // A press here is not a press on the calendar.
        ['pointerdown', 'mousedown', 'dblclick'].forEach(type =>
            pill.addEventListener(type, e => e.stopPropagation()));
        // A pill that opens something of its own (the Calendars sidebar)
        // rather than a list under it.
        if (onPress) {
            pill.setAttribute('aria-expanded', String(Boolean(pressed)));
            pill.classList.toggle('is-pressed', Boolean(pressed));
            pill.addEventListener('click', e => {
                e.stopPropagation();
                onPress();
            });
            parent.appendChild(pill);
            return pill;
        }
        pill.addEventListener('click', e => {
            e.stopPropagation();
            if (toolbarMenu && toolbarMenu.key === key) {
                closeToolbarMenu(false);
                return;
            }
            // From the keys (no pointer: detail is 0), the caret goes into the list.
            openToolbarMenu(key, pill, fill, e.detail === 0 ? 0 : -1);
        });
        pill.addEventListener('keydown', e => {
            if (e.key !== 'ArrowDown') return;
            e.preventDefault();
            if (toolbarMenu && toolbarMenu.key === key) {
                const first = toolbarMenuStops(toolbarMenu.menu)[0];
                if (first) first.focus();
            } else {
                openToolbarMenu(key, pill, fill, 0);
            }
        });
        parent.appendChild(pill);

        if (toolbarMenu && toolbarMenu.key === key) {
            const at = toolbarMenu.focusAt();
            toolbarMenu.close();
            toolbarMenu = null;
            openToolbarMenu(key, pill, fill, at);
        }
        return pill;
    }

    function openToolbarMenu(key, pill, fill, focusAt) {
        closeToolbarMenu(false);
        const menu = document.createElement('div');
        menu.className = `plan-toolbar-menu plan-toolbar-menu--${key}`;
        menu.setAttribute('role', 'dialog');
        const label = pill.querySelector('.plan-toolbar-pill-label');
        menu.setAttribute('aria-label', label ? label.textContent : (pill.getAttribute('aria-label') || ''));
        fill(menu);
        // On the calendar, not in the toolbar: a narrow toolbar would cut it
        // off. Under the pill, its right edge with the pill's, kept inside
        // the calendar. In unzoomed pixels (see rectOf).
        container.appendChild(menu);
        const parent = menu.offsetParent || container;
        const from = rectOf(parent);
        const at = rectOf(pill);
        const edges = rectOf(container);
        const width = rectOf(menu).width;
        let left = pill.dataset.menuAlign === 'left'
            ? Math.min(at.left, edges.right - 8 - width)
            : Math.min(at.right - width, edges.right - 8 - width);
        left = Math.max(left, edges.left + 8);
        menu.style.left = `${left - from.left + parent.scrollLeft}px`;
        menu.style.top = `${at.bottom + 6 - from.top + parent.scrollTop}px`;

        ['pointerdown', 'mousedown', 'click', 'dblclick'].forEach(type =>
            menu.addEventListener(type, e => e.stopPropagation()));
        menu.addEventListener('keydown', ev => {
            const forward = ev.key === 'ArrowDown' || (ev.key === 'Tab' && !ev.shiftKey);
            const back = ev.key === 'ArrowUp' || (ev.key === 'Tab' && ev.shiftKey);
            if (!forward && !back) return;
            ev.preventDefault();
            const stops = toolbarMenuStops(menu);
            if (!stops.length) return;
            const here = stops.indexOf(document.activeElement);
            const next = here === -1
                ? (forward ? 0 : stops.length - 1)
                : (here + (forward ? 1 : -1) + stops.length) % stops.length;
            stops[next].focus();
        });
        // A press outside puts the list away and does nothing else (as a
        // deadline card does): it does not also start a note.
        const onOutside = ev => {
            if (menu.contains(ev.target) || pill.contains(ev.target)) return;
            closeToolbarMenu(false);
            if (container.contains(ev.target)) swallowNextPress();
        };
        const onKey = ev => {
            if (ev.key !== 'Escape') return;
            ev.preventDefault();
            ev.stopPropagation();
            closeToolbarMenu(true);
        };
        document.addEventListener('pointerdown', onOutside, true);
        document.addEventListener('keydown', onKey, true);
        pill.setAttribute('aria-expanded', 'true');
        pill.classList.add('is-open');
        toolbarMenu = {
            key,
            pill,
            menu,
            focusAt: () => toolbarMenuStops(menu).indexOf(document.activeElement),
            close: () => {
                menu.remove();
                document.removeEventListener('pointerdown', onOutside, true);
                document.removeEventListener('keydown', onKey, true);
                pill.setAttribute('aria-expanded', 'false');
                pill.classList.remove('is-open');
            },
        };
        if (focusAt >= 0) {
            const stops = toolbarMenuStops(menu);
            const target = stops[Math.min(focusAt, stops.length - 1)];
            if (target) target.focus();
        }
    }

    /** The list's heading, and a link beside it when there is one. */
    function toolbarMenuHead(title, link) {
        const head = document.createElement('div');
        head.className = 'plan-toolbar-menu-head';
        const name = document.createElement('span');
        name.className = 'plan-toolbar-menu-title';
        name.textContent = title;
        head.appendChild(name);
        if (link) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'plan-toolbar-menu-all';
            button.textContent = link.label;
            button.addEventListener('click', link.onClick);
            head.appendChild(button);
        }
        return head;
    }

    /**
     * One row: its colour, its name, and "Shown" or "Hidden". A press on the
     * name changes which. A press on the colour brings out the palette under
     * the row, and a press on a colour there gives it to the row.
     */
    function toolbarMenuRow({ colour, off, name, onToggle, colourKey, choices, onColour, redraw }) {
        const item = document.createElement('div');
        item.className = 'plan-toolbar-menu-item' + (off ? ' is-off' : '');
        const swatch = document.createElement('button');
        swatch.type = 'button';
        swatch.className = 'plan-toolbar-menu-swatch';
        swatch.style.setProperty('--dot', colour);
        swatch.title = tx('Change the colour', 'Skift farven');
        swatch.setAttribute('aria-label', `Change the colour of ${name}`);
        swatch.setAttribute('aria-expanded', String(toolbarColourFor === colourKey));
        swatch.addEventListener('click', e => {
            e.stopPropagation();
            toolbarColourFor = toolbarColourFor === colourKey ? null : colourKey;
            redraw();
        });
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'plan-toolbar-menu-row';
        row.setAttribute('aria-pressed', String(!off));
        const label = document.createElement('span');
        label.className = 'plan-toolbar-menu-name';
        label.textContent = name;
        const state = document.createElement('span');
        state.className = 'plan-toolbar-menu-state';
        state.textContent = off ? 'Hidden' : 'Shown';
        row.append(label, state);
        row.addEventListener('click', e => {
            e.stopPropagation();
            onToggle();
        });
        item.append(swatch, row);
        if (toolbarColourFor !== colourKey) return item;

        const box = document.createElement('div');
        box.className = 'plan-toolbar-menu-group';
        const palette = document.createElement('div');
        palette.className = 'plan-toolbar-menu-colours';
        choices.forEach(choice => {
            const dot = document.createElement('button');
            dot.type = 'button';
            dot.className = 'plan-toolbar-menu-colour' + (choice === colour ? ' is-on' : '');
            dot.style.background = choice;
            dot.setAttribute('aria-label', choice);
            dot.addEventListener('click', e => {
                e.stopPropagation();
                onColour(choice);
            });
            palette.appendChild(dot);
        });
        box.append(item, palette);
        return box;
    }

    /** A link under a line at the foot of the list. */
    function toolbarMenuFoot(label, onClick) {
        const foot = document.createElement('div');
        foot.className = 'plan-toolbar-menu-foot';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'plan-toolbar-menu-link';
        button.textContent = label;
        button.addEventListener('click', e => {
            e.stopPropagation();
            onClick();
        });
        foot.appendChild(button);
        return foot;
    }

    /*
     * The colours a calendar can be given.
     *
     * The editorial palette: Sky, Ice, Mint, Buttercup, Blush, Apricot,
     * Sunset, Lavender. Keep in step with PLAN_CALENDAR_COLOR_PRESETS in
     * redd-plan/lib/canvasBackground.ts.
     */
    // The colours a calendar can be given: first the blue the events had
    // from the start, which the pale ones do not replace, then the eight
    // of the Blocker app and of the To-Do's lists (LIST_COLOUR_PRESETS),
    // with their names. Any other colour is the calendar's "custom" one
    // (calendarColourRow).
    const CALENDAR_COLOURS = [
        ['#4a90e2', 'Blue'],
        ['#B8D1DE', 'Sky'], ['#B3D2C8', 'Seafoam'], ['#BCD9B6', 'Fern'], ['#EBDCB6', 'Linen'],
        ['#EECAAD', 'Peach'], ['#E7B3A8', 'Terracotta'], ['#E1BAC3', 'Rose'], ['#C8B9D6', 'Lilac'],
    ];
    const CALENDAR_PALETTE = CALENDAR_COLOURS.map(([hex]) => hex);
    // What the custom colour starts from.
    const CALENDAR_CUSTOM_START = '#4a90e2';
    // The Roadmap's categories keep the deeper colours they had.
    const ROADMAP_PALETTE = ['#7da9c8', '#8eb5b0', '#8cb89c', '#d4ba6a', '#d4a5a8', '#d99a6c', '#d4605a', '#a896c0'];

    // The colours of the Roadmap's categories, as plan.css draws the bands.
    const ROADMAP_COLOURS = { tool: '#0d9488', research: '#3b82f6', grant: '#d97706', profile: '#8b5cf6' };

    /*
     * A category can be given another colour, from the Roadmap list in the
     * toolbar. Kept with the calendar's settings, so the team sees the same.
     * Only the calendar draws with it; the Roadmap tab keeps its own.
     */
    function roadmapColoursKey() {
        return STORAGE_PREFIX + 'roadmap-colours';
    }

    function readRoadmapColours() {
        try {
            const saved = JSON.parse(localStorage.getItem(roadmapColoursKey()) || 'null');
            return saved && typeof saved === 'object' ? saved : {};
        } catch (e) {
            return {};
        }
    }

    function roadmapColourOf(id) {
        return readRoadmapColours()[id] || ROADMAP_COLOURS[id] || '#64748b';
    }

    function setRoadmapColour(id, colour) {
        const colours = readRoadmapColours();
        // The category's own colour is no change: it is not kept.
        if (!colour || colour === ROADMAP_COLOURS[id]) delete colours[id];
        else colours[id] = colour;
        try {
            localStorage.setItem(roadmapColoursKey(), JSON.stringify(colours));
        } catch (e) {
            /* private mode: it lasts until the page closes */
        }
        setRoadmap(roadmapData());
    }

    /** A bar, band or pill drawn in its category's colour, if it was changed. */
    function paintRoadmapColour(el, category) {
        const colour = readRoadmapColours()[category];
        if (!colour) return;
        el.style.setProperty('--band', colour);
        el.classList.add('has-own-colour');
    }

    /** A day's note of the tasks the Lists pill hides there; it opens the pill. */
    function createHiddenTasksNote(count) {
        const da = currentLanguage === 'da';
        const note = document.createElement('button');
        note.type = 'button';
        note.className = 'plan-week-hidden-tasks';
        note.textContent = da ? `${count} skjult` : `${count} hidden`;
        note.title = da
            ? 'Opgaver som Lister skjuler her.'
            : 'Tasks that Lists hides here.';
        ['pointerdown', 'mousedown', 'dblclick'].forEach(type =>
            note.addEventListener(type, e => e.stopPropagation()));
        note.addEventListener('click', e => {
            e.stopPropagation();
            const key = 'lists';
            const pill = container.querySelector(`.plan-toolbar-pill--${key}`);
            if (pill && !(toolbarMenu && toolbarMenu.key === key)) pill.click();
        });
        return note;
    }

    /** The tasks in view: the week shown, or what the months show (the
        tasks ticked "Show on the Calendar" and not done). The counts on the
        People and Lists pills are these, so a count is what can be seen. */
    function tasksInView() {
        if (calendarViewMode !== 'week') return calendarTasks.filter(task => task.shown && !task.completed);
        const first = formatDateKey(weekStartDate);
        const last = formatDateKey(addDays(weekStartDate, 6));
        return calendarTasks.filter(task => task.dateKey >= first && task.dateKey <= last);
    }

    /**
     * Whose due tasks show, as the list view's switch: "My tasks N |
     * Everyone N", and a face per person, each a toggle; with
     * faces picked, the Everyone half says whose ("Ingrid 4", "2 people 9")
     * and a click on it shows everyone again. Without "me" on the board,
     * Everyone and the faces. Only on a board with people.
     */
    function renderPeopleToggle() {
        if (!container) return;
        const toggles = container.querySelector('.plan-calendar-toggles');
        if (!toggles) return;
        toggles.querySelectorAll('.plan-toolbar-pill--people').forEach(el => el.remove());
        if (toolbarMenu && toolbarMenu.key === 'people') closeToolbarMenu(false);
        if (!goalPeople.length) return;
        // In the Lists menu instead (renderListsToggle), when there is one.
        if (peopleInLists()) {
            orderToolbarPills();
            return;
        }
        const da = currentLanguage === 'da';
        const picked = pickedTaskPeople();
        const ids = goalPeople.map(person => person.id);
        const me = mePersonId && ids.includes(mePersonId) ? mePersonId : null;
        const justMe = me !== null && picked !== null && picked.length === 1 && picked[0] === me;
        const change = next => {
            writeTaskPeople(next !== null && (next.length === 0 || next.length === ids.length) ? null : next);
            // Drawn again in the same frame: the events too, so nothing blinks.
            renderCalendar();
            renderFreeformElements();
        };
        const wrap = document.createElement('div');
        wrap.className = 'plan-toolbar-pill--people plan-people-scope-row';
        wrap.setAttribute('role', 'group');
        wrap.setAttribute('aria-label', da ? 'Hvis opgaver der vises' : 'Whose tasks show');
        ['pointerdown', 'mousedown', 'dblclick'].forEach(type =>
            wrap.addEventListener(type, e => e.stopPropagation()));

        // The halves show no count of tasks, in either view.
        const segment = (words, on, onClick, kind) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `plan-people-scope-btn plan-people-scope-btn--${kind}` + (on ? ' is-on' : '');
            button.setAttribute('aria-pressed', String(on));
            const name = document.createElement('span');
            name.textContent = words;
            button.append(name);
            button.addEventListener('click', e => { e.stopPropagation(); onClick(); });
            return button;
        };
        const switcher = document.createElement('div');
        switcher.className = 'plan-people-scope';
        if (me !== null) {
            switcher.appendChild(segment(da ? 'Mig' : 'Me', justMe, () => change([me]), 'me'));
        }
        const someone = picked !== null && !justMe;
        const whose = !someone
            ? (da ? 'Alle' : 'Everyone')
            : picked.length === 1
                ? firstNameOf(goalPeople.find(person => person.id === picked[0])?.name || '')
                : (da ? `${picked.length} personer` : `${picked.length} people`);
        switcher.appendChild(segment(whose, !justMe, () => change(null), 'all'));
        wrap.appendChild(switcher);

        // The faces: a toggle each, any number at once. On Me too, with the
        // reader's own on: when they came and went, every other button of
        // the bar moved, and the next press hit the wrong one.
        wrap.classList.toggle('is-just-me', justMe);
        {
            const faces = document.createElement('div');
            faces.className = 'plan-people-faces';
            goalPeople.forEach(person => {
                const on = picked !== null && picked.includes(person.id);
                const face = document.createElement('button');
                face.type = 'button';
                face.className = 'plan-people-face' + (on ? ' is-on' : '') + (picked !== null && !on ? ' is-dimmed' : '');
                face.title = person.name;
                face.setAttribute('aria-label', person.name);
                face.setAttribute('aria-pressed', String(on));
                face.appendChild(goalPersonDot(person));
                face.addEventListener('click', e => {
                    e.stopPropagation();
                    const now = picked === null ? [] : picked;
                    change(now.includes(person.id) ? now.filter(id => id !== person.id) : [...now, person.id]);
                });
                faces.appendChild(face);
            });
            wrap.appendChild(faces);
        }
        toggles.appendChild(wrap);
        orderToolbarPills();
    }

    /** Whose tasks show is chosen in the Lists menu, not by faces in the bar. */
    function peopleInLists() {
        return peopleInListsMenu && goalPeople.length > 0 && taskLists.length > 0;
    }

    /**
     * The People side of the Tasks menu, at its left as tabs: My tasks and
     * Everyone, then each person, each on or off of its own, as the faces
     * in the bar are. The counts are what the Lists pick leaves.
     */
    function appendPeopleMenuRows(items) {
        const da = currentLanguage === 'da';
        const picked = pickedTaskPeople();
        const ids = goalPeople.map(person => person.id);
        const me = mePersonId && ids.includes(mePersonId) ? mePersonId : null;
        const justMe = me !== null && picked !== null && picked.length === 1 && picked[0] === me;
        const change = next => {
            writeTaskPeople(next !== null && (next.length === 0 || next.length === ids.length) ? null : next);
            // Drawn again in the same frame: the events too, so nothing blinks.
            renderCalendar();
            renderFreeformElements();
        };
        const inView = tasksInView().filter(taskShownForLists);
        const countFor = who => inView.filter(task => taskIsFor(task, who)).length;
        const row = (icon, words, count, on, onClick) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'plan-list-menu-item plan-list-menu-tab' + (on ? ' is-on' : '');
            button.setAttribute('role', 'menuitemcheckbox');
            button.setAttribute('aria-checked', String(on));
            const slot = document.createElement('span');
            slot.className = 'plan-list-menu-icon';
            if (icon) {
                slot.classList.add('has-face');
                slot.appendChild(icon);
            }
            button.append(slot, listMenuName(words), listMenuCount(count));
            button.addEventListener('click', e => {
                e.stopPropagation();
                onClick();
            });
            return button;
        };
        if (me !== null) {
            items.appendChild(row(null, da ? 'Mig' : 'Me', countFor([me]), justMe, () => change([me])));
        }
        items.appendChild(row(null, da ? 'Alle' : 'Everyone', inView.length, picked === null, () => change(null)));
        const head = document.createElement('div');
        head.className = 'plan-list-menu-heading is-static is-section';
        head.textContent = da ? 'Personer' : 'People';
        items.appendChild(head);
        goalPeople.forEach(person => {
            const on = picked !== null && !justMe && picked.includes(person.id);
            items.appendChild(row(goalPersonDot(person), person.name, countFor([person.id]), on, () => {
                const now = picked === null || justMe ? [] : picked;
                change(now.includes(person.id) ? now.filter(id => id !== person.id) : [...now, person.id]);
            }));
        });
    }

    /** How many of the tasks in view are on each list (NO_LIST_ID: on none). */
    function taskCountsByList() {
        const counts = {};
        tasksInView().filter(taskShownForPeople).forEach(task => {
            const id = task.listId || NO_LIST_ID;
            counts[id] = (counts[id] || 0) + 1;
        });
        return counts;
    }

    /**
     * The Lists pill, after the People pill: which lists' tasks show. All,
     * then the lists under their tab groups (a group's name ticks or unticks
     * all of its lists), and the tasks on no list. Only with lists.
     */
    // The Lists menu's search, kept while a tick draws the menu again;
    // cleared when the menu closes (closeToolbarMenu).
    let listsMenuQuery = '';
    let listsMenuOpen = false;

    /** A list's icon in the Lists menu, or an empty slot: never its letters. */
    function listMenuIcon(list) {
        const slot = document.createElement('span');
        slot.className = 'plan-list-menu-icon';
        if (list && list.picture && /^data:image\//.test(list.picture)) {
            slot.classList.add('has-icon');
            const img = createTaskIcon(list);
            img.width = 14;
            img.height = 14;
            slot.appendChild(img);
        } else if (list && Array.isArray(list.icon) && list.icon.length) {
            slot.classList.add('has-icon');
            const svg = createTaskIcon(list);
            svg.setAttribute('width', '14');
            svg.setAttribute('height', '14');
            svg.setAttribute('stroke-width', '2');
            slot.appendChild(svg);
        }
        return slot;
    }

    function listMenuName(words) {
        const name = document.createElement('span');
        name.className = 'plan-list-menu-name';
        name.textContent = words;
        return name;
    }

    function listMenuCount(count) {
        const number = document.createElement('span');
        number.className = 'plan-list-menu-count';
        // No counts in the months: they show only the tasks ticked "Show in Months view".
        if (count !== null && calendarViewMode === 'week') number.textContent = String(count || 0);
        return number;
    }

    function listMenuTick() {
        const tick = document.createElement('span');
        tick.className = 'plan-list-menu-tick';
        tick.setAttribute('aria-hidden', 'true');
        tick.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
        return tick;
    }

    function renderListsToggle() {
        if (!container) return;
        const toggles = container.querySelector('.plan-calendar-toggles');
        if (!toggles) return;
        toggles.querySelectorAll('.plan-toolbar-pill--lists').forEach(el => el.remove());
        if (!taskLists.length) {
            if (toolbarMenu && toolbarMenu.key === 'lists') closeToolbarMenu(false);
            return;
        }
        const da = currentLanguage === 'da';
        const ids = [...taskLists.map(list => list.id), NO_LIST_ID];
        const hidden = readHiddenLists().filter(id => ids.includes(id));
        const isOn = id => !hidden.includes(id);
        const change = next => {
            writeHiddenLists(next);
            // Drawn again in the same frame: the events too, so nothing blinks.
            renderCalendar();
            renderFreeformElements();
        };
        const toggle = id => change(isOn(id) ? [...hidden, id] : hidden.filter(other => other !== id));
        const toggleGroup = groupIds => {
            const allOn = groupIds.every(isOn);
            change(allOn
                ? [...new Set([...hidden, ...groupIds])]
                : hidden.filter(id => !groupIds.includes(id)));
        };
        const shown = taskLists.filter(list => isOn(list.id)).length;
        const counts = taskCountsByList();
        // With the people in this menu, the pill shows whose tasks show:
        // the faces picked, before its words.
        const withPeople = peopleInLists();
        const pickedPeople = withPeople ? pickedTaskPeople() : null;
        const avatars = pickedPeople
            ? goalPeople.filter(person => pickedPeople.includes(person.id)).map(person => goalPersonDot(person))
            : null;

        // A row as the To-Do's list menu has it: the list's icon (none:
        // an empty slot, so the names line up; never its letters), its
        // name, its count, and a tick while it shows.
        const row = (iconOf, words, id, count) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'plan-list-menu-item' + (isOn(id) ? ' is-on' : '');
            button.setAttribute('role', 'menuitemcheckbox');
            button.setAttribute('aria-checked', String(isOn(id)));
            button.append(listMenuIcon(iconOf), listMenuName(words), listMenuCount(count), listMenuTick());
            button.addEventListener('click', e => {
                e.stopPropagation();
                toggle(id);
            });
            return button;
        };

        toolbarPill(toggles, {
            key: 'lists',
            // With the people in it, the menu picks the tasks, not only
            // the lists: its name says so.
            label: withPeople
                ? (da ? 'Opgaver' : 'Tasks')
                : hidden.length ? (da ? 'Lister' : 'Lists') : (da ? 'Alle lister' : 'All lists'),
            title: withPeople
                ? (da ? 'Vælg hvis og hvilke listers opgaver der vises' : 'Choose whose tasks show, and from which lists')
                : (da ? 'Vælg hvilke listers opgaver der vises' : 'Choose which lists\' tasks show'),
            // Its words and count only: the lists' marks made the bar long.
            dots: [],
            avatars: avatars && avatars.length ? avatars : null,
            shown,
            total: taskLists.length,
            filtered: hidden.length > 0 || !!(avatars && avatars.length),
            fill: menu => {
                const items = document.createElement('div');
                items.className = 'plan-list-menu-items';
                // With the people: two sides, the people at the left as
                // tabs, the search and the lists at the right. Each side
                // scrolls on its own.
                let listsSide = menu;
                if (withPeople) {
                    menu.classList.add('plan-toolbar-menu--split');
                    const peopleSide = document.createElement('div');
                    peopleSide.className = 'plan-list-menu-people';
                    peopleSide.setAttribute('role', 'group');
                    peopleSide.setAttribute('aria-label', da ? 'Hvis opgaver' : 'Whose tasks');
                    appendPeopleMenuRows(peopleSide);
                    listsSide = document.createElement('div');
                    listsSide.className = 'plan-list-menu-lists';
                    listsSide.setAttribute('role', 'group');
                    listsSide.setAttribute('aria-label', da ? 'Lister' : 'Lists');
                    menu.append(peopleSide, listsSide);
                }
                const fold = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
                const draw = () => {
                    items.replaceChildren();
                    const query = fold(listsMenuQuery.trim());
                    const matches = list => !query || fold(list.name).includes(query);
                    if (!query) {
                        const all = document.createElement('button');
                        all.type = 'button';
                        all.className = 'plan-list-menu-item' + (hidden.length ? '' : ' is-on');
                        all.setAttribute('role', 'menuitemcheckbox');
                        all.setAttribute('aria-checked', String(!hidden.length));
                        all.append(listMenuIcon(null), listMenuName(da ? 'Alle lister' : 'All lists'), listMenuCount(null), listMenuTick());
                        all.addEventListener('click', e => {
                            e.stopPropagation();
                            change([]);
                        });
                        items.appendChild(all);
                    }
                    // Under their groups, in the board's order; then the
                    // lists in no group, and last the tasks on no list. A
                    // group's heading shows or hides the whole group.
                    let lastGroup;
                    let any = false;
                    taskLists.filter(matches).forEach(list => {
                        if (list.groupId !== lastGroup && (list.groupId || lastGroup !== undefined)) {
                            lastGroup = list.groupId;
                            const groupIds = taskLists.filter(other => other.groupId === list.groupId).map(other => other.id);
                            const head = document.createElement('button');
                            head.type = 'button';
                            head.className = 'plan-list-menu-heading';
                            head.textContent = list.groupName || (da ? 'Ingen gruppe' : 'No group');
                            head.title = da ? 'Vis eller skjul hele gruppen' : 'Show or hide the whole group';
                            head.addEventListener('click', e => {
                                e.stopPropagation();
                                toggleGroup(groupIds);
                            });
                            items.appendChild(head);
                        }
                        lastGroup = list.groupId;
                        any = true;
                        items.appendChild(row(list, list.name, list.id, counts[list.id]));
                    });
                    const noListName = da ? 'Ingen liste' : 'No list';
                    if ((counts[NO_LIST_ID] || hidden.includes(NO_LIST_ID)) && (!query || fold(noListName).includes(query))) {
                        const line = document.createElement('div');
                        line.className = 'plan-list-menu-heading is-line';
                        items.appendChild(line);
                        items.appendChild(row(null, noListName, NO_LIST_ID, counts[NO_LIST_ID]));
                        any = true;
                    }
                    if (!any) {
                        const none = document.createElement('div');
                        none.className = 'plan-list-menu-none';
                        none.textContent = da ? 'Ingen lister passer' : 'No lists match';
                        items.appendChild(none);
                    }
                };
                // More than six lists: a search box first, as in the To-Do.
                if (taskLists.length > 6) {
                    const search = document.createElement('label');
                    search.className = 'plan-list-menu-search';
                    search.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>';
                    const input = document.createElement('input');
                    input.type = 'text';
                    input.value = listsMenuQuery;
                    input.placeholder = da ? 'Søg i lister' : 'Search lists';
                    input.setAttribute('aria-label', input.placeholder);
                    input.autocomplete = 'off';
                    input.spellcheck = false;
                    input.addEventListener('input', () => {
                        listsMenuQuery = input.value;
                        draw();
                    });
                    input.addEventListener('keydown', e => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            items.querySelector('.plan-list-menu-item')?.click();
                        }
                        // The caret's own keys stay in the box.
                        if (e.key === 'Home' || e.key === 'End') e.stopPropagation();
                    });
                    search.appendChild(input);
                    listsSide.appendChild(search);
                    // A frame after it opens, when the menu is placed. Not
                    // when a tick drew the menu again under the pointer.
                    if (!listsMenuOpen) requestAnimationFrame(() => input.focus({ preventScroll: true }));
                }
                listsMenuOpen = true;
                draw();
                listsSide.appendChild(items);
            },
        });
        orderToolbarPills();
    }

    /*
     * The calendars' part of the Calendars list, given by the calendar code
     * (renderCalendarToggles): their dots, how many show, and their rows,
     * or null with no calendar.
     */
    let calendarsSection = () => null;

    /** Calendars, then Lists (Tasks), then People: the bar's order, whichever drew last. */
    function orderToolbarPills() {
        const toggles = container && container.querySelector('.plan-calendar-toggles');
        if (!toggles) return;
        const wanted = ['.plan-toolbar-pill--calendars', '.plan-toolbar-pill--lists', '.plan-people-scope-row']
            .map(selector => toggles.querySelector(`:scope > ${selector}`))
            .filter(Boolean);
        const now = Array.from(toggles.children).filter(el => wanted.includes(el));
        // Moved only when out of order: a move takes the caret off a pill.
        if (now.every((el, i) => el === wanted[i])) return;
        wanted.forEach(el => toggles.appendChild(el));
    }

    /**
     * The Calendars pill: one list for the Roadmap and the calendars. The
     * Roadmap's categories come first, as its band sits above the grid;
     * then the calendars, with Sync now and Manage calendars under them.
     * With the Roadmap off as a whole (as an older version could leave
     * it), every category counts as hidden, and showing one turns the
     * Roadmap on with that one alone.
     */
    function renderCalendarsPill() {
        if (!container) return;
        const toggles = container.querySelector('.plan-calendar-toggles');
        if (!toggles) return;
        toggles.querySelectorAll('.plan-toolbar-pill--calendars').forEach(el => el.remove());
        const data = roadmapData();
        const categories = sortRoadmapCategories((data && data.categories) || []);
        const cals = calendarsSection();
        const sidebarSection = container.querySelector('.plan-calendar-roadmap-section');
        if (sidebarSection) {
            sidebarSection.textContent = '';
            sidebarSection.classList.toggle('hidden', !categories.length);
        }
        if (!categories.length && !cals) {
            if (toolbarMenu && toolbarMenu.key === 'calendars') closeToolbarMenu(false);
            return;
        }
        const view = readRoadmapView();
        const ids = categories.map(c => c.id);
        const isOff = id => !view.shown || view.hidden.includes(id);
        const change = next => {
            writeRoadmapView(next);
            renderCalendarsPill();
            // The week keeps room for the strip: more or fewer lanes is a new week.
            if (calendarViewMode === 'week') renderCalendar();
            renderFreeformElements();
        };
        const toggle = id => {
            if (!view.shown) change({ shown: true, hidden: ids.filter(other => other !== id) });
            else if (view.hidden.includes(id)) change({ ...view, hidden: view.hidden.filter(other => other !== id) });
            else change({ ...view, hidden: [...view.hidden, id] });
        };
        const colourOf = roadmapColourOf;
        const shown = ids.filter(id => !isOff(id)).length;
        const allShown = shown === ids.length;
        const fillRoadmap = menu => {
            menu.appendChild(toolbarMenuHead('Roadmap', {
                label: allShown ? tx('Hide all', 'Skjul alle') : tx('Show all', 'Vis alle'),
                onClick: e => {
                    e.stopPropagation();
                    change({ shown: true, hidden: allShown ? ids : [] });
                },
            }));
            const rows = categories.map(category => menu.appendChild(toolbarMenuRow({
                colour: colourOf(category.id),
                off: isOff(category.id),
                name: category.label,
                onToggle: () => toggle(category.id),
                colourKey: `roadmap:${category.id}`,
                // Its own colour first, to go back to.
                choices: [ROADMAP_COLOURS[category.id] || '#64748b', ...ROADMAP_PALETTE],
                onColour: colour => setRoadmapColour(category.id, colour),
                redraw: renderCalendarsPill,
            })));
            rows.forEach((row, i) => { row.dataset.sortKey = categories[i].id; });
            makeSortable(rows, order => {
                writeRoadmapOrder(order);
                renderCalendarsPill();
            });
        };
        // The Roadmap's parts in the Calendars sidebar, above the calendars.
        if (sidebarSection && categories.length) fillRoadmap(sidebarSection);
        const sidebarOpen = Boolean(toggleCalendarSidebar) &&
            container.classList.contains('has-calendar-sidebar');

        toolbarPill(toggles, {
            key: 'calendars',
            label: cals ? 'Calendars' : 'Roadmap',
            title: cals
                ? (categories.length ? 'Show or hide the Roadmap and your calendars' : 'Show or hide your calendars')
                : 'Show or hide parts of the Roadmap',
            dots: [
                ...categories.map(c => ({ colour: colourOf(c.id), off: isOff(c.id) })),
                ...(cals ? cals.dots : []),
            ],
            shown: shown + (cals ? cals.shown : 0),
            total: ids.length + (cals ? cals.total : 0),
            // With the sidebar there, the button opens and closes it.
            onPress: toggleCalendarSidebar || undefined,
            pressed: sidebarOpen,
            fill: menu => {
                if (categories.length) fillRoadmap(menu);
                if (categories.length && cals) {
                    const line = document.createElement('div');
                    line.className = 'plan-toolbar-menu-divider';
                    menu.appendChild(line);
                }
                if (cals) cals.fill(menu);
            },
        });
        orderToolbarPills();
    }

    /** The words of the button that connects a Google account. */
    function connectGoogleLabel() {
        const label = connectGoogleCalendarLabel;
        if (typeof label === 'string') return label;
        if (label && typeof label === 'object') return tx(label.en || '', label.da || label.en || '');
        return tx('Connect Google Calendar account', 'Forbind en Google Kalender-konto');
    }

    /*
     * The sync button, right of the Calendars pill, as Mail has one: a
     * sync by hand is a thing of its own, not a line in a menu. It turns
     * while a sync runs; its title says when the last one was.
     */
    function updateCalendarSyncButton() {
        const button = container && container.querySelector('.plan-calendar-sync-btn');
        if (!button) return;
        button.classList.toggle('hidden', calendars.length === 0);
        const busy = Boolean(calendarSyncInFlight);
        button.classList.toggle('is-syncing', busy);
        button.setAttribute('aria-busy', String(busy));
        const words = tx('Sync now', 'Synkroniser nu');
        button.setAttribute('aria-label', words);
        button.title = `${words} · ${calendarSyncedWords()}`;
    }

    /** "Synced 10:30", or with the day when it was not today. */
    function calendarSyncedWords() {
        if (calendarSyncInFlight) return tx('Syncing…', 'Synkroniserer…');
        if (!calendarLastSync) return tx('Not synced yet', 'Ikke synkroniseret endnu');
        const when = new Date(calendarLastSync);
        if (Number.isNaN(when.getTime())) return tx('Not synced yet', 'Ikke synkroniseret endnu');
        const time = when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', ...clockOptions() });
        const synced = tx('Synced', 'Synkroniseret');
        if (formatDateKey(when) === formatDateKey(new Date())) return `${synced} ${time}`;
        const months = currentLanguage === 'da' ? MONTHS_DA : MONTHS_EN;
        return `${synced} ${when.getDate()} ${months[when.getMonth()].slice(0, 3).toLowerCase()}, ${time}`;
    }

    function createDayMoreButton(dateKey, count, expanded) {
        const button = document.createElement('button');
        const da = currentLanguage === 'da';
        button.type = 'button';
        button.className = 'plan-day-more';
        button.textContent = expanded ? (da ? 'Vis mindre' : 'Show less') : `+${count - 1}`;
        button.title = expanded
            ? (da ? 'Vis dagen på én linje' : 'Show this day on one line')
            : (da ? `Vis alle ${count} på denne dag` : `Show all ${count} items on this day`);
        button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
        // A press on the day starts a new note; a press here only opens or closes the day.
        ['pointerdown', 'mousedown', 'mouseup', 'dblclick'].forEach(type => {
            button.addEventListener(type, e => e.stopPropagation());
        });
        button.addEventListener('click', e => {
            e.stopPropagation();
            expandedDateKey = expanded ? null : dateKey;
            renderFreeformElements();
        });
        return button;
    }

    function createNote(note) {
        const el = document.createElement('span');
        el.className = 'plan-note-text freeform';

        // Add class for calendar-sourced notes
        if (note.source === 'calendar') {
            el.classList.add('calendar-event');
        }

        el.innerHTML = note.html || note.text || 'Note';

        // Absolute positioning within note-area using offsetX
        // Note: top position is handled by CSS (.plan-note-text.freeform { top: -4px })
        el.style.position = 'absolute';
        el.style.left = (note.offsetX || 0) + 'px';
        el.style.zIndex = note.source === 'calendar' ? '50' : '100'; // User notes on top of calendar events

        // Apply styling
        if (note.fontFamily) el.style.fontFamily = note.fontFamily + ', sans-serif';
        if (note.fontColor) el.style.color = note.source === 'calendar' ? eventTint(note.fontColor) : note.fontColor;
        if (note.bgColor) el.style.backgroundColor = note.bgColor;
        applyNoteTextStyle(el, note);

        el.dataset.noteId = note.id;
        if (note.source === 'calendar') {
            el.title = `${tx('From calendar', 'Fra kalender')}: ${note.calendarName || tx('Unknown', 'Ukendt')}`;
        }

        // Track dragging to distinguish from click
        let hasDragged = false;
        const isCalendarNote = note.source === 'calendar';
        const calendarUid = isCalendarNote ? String(note.calendarEventUid || '') : '';
        const isTempCalendarNote = isCalendarNote && calendarUid.startsWith('temp-');
        const isMultiDayTimedCalendarNote = isCalendarNote &&
            !note.isAllDay &&
            typeof note.startMinutes === 'number' &&
            Boolean(note.endDateKey && note.endDateKey !== note.dateKey);
        const canHighlightCalendarDrop = isCalendarNote &&
            Boolean(moveEvent) &&
            note.calendarKind === 'google' &&
            Boolean(calendarUid) &&
            !isTempCalendarNote &&
            !isMultiDayTimedCalendarNote &&
            canModifyCalendarNote(note);

        el.addEventListener('mousedown', e => {
            if (e.button !== 0) return;
            if (el.getAttribute('contenteditable') === 'true') return;

            e.preventDefault();
            e.stopPropagation();

            isDragInProgress = true;  // Prevent render during drag
            hasDragged = false;
            const mouseStartX = pointerX(e);
            const mouseStartY = pointerY(e);

            // Create a temporary dragging clone on canvas
            const rect = rectOf(el);
            const canvasRect = rectOf(canvasLayer);
            let dragX = rect.left - canvasRect.left;
            let dragY = rect.top - canvasRect.top;

            // Track where within the note the user clicked (for maintaining relative position on drop)
            const clickOffsetX = mouseStartX - rect.left;

            const dragClone = el.cloneNode(true);
            dragClone.classList.add('dragging');
            dragClone.style.position = 'absolute';
            dragClone.style.left = dragX + 'px';
            dragClone.style.top = dragY + 'px';
            dragClone.style.pointerEvents = 'none';
            dragClone.style.opacity = '0.9';
            dragClone.style.zIndex = '9999';
            canvasLayer.appendChild(dragClone);

            // Hide original while dragging
            el.style.opacity = '0.3';

            let overRow = null;
            const markRow = (row) => {
                if (row === overRow) return;
                if (overRow) overRow.classList.remove('is-task-drop-target');
                if (row) row.classList.add('is-task-drop-target');
                overRow = row;
            };

            const onMouseMove = mouseMoveEvent => {
                const deltaX = pointerX(mouseMoveEvent) - mouseStartX;
                const deltaY = pointerY(mouseMoveEvent) - mouseStartY;

                if (Math.abs(deltaX) > 5 || Math.abs(deltaY) > 5) {
                    hasDragged = true;
                }

                dragClone.style.left = (dragX + deltaX) + 'px';
                dragClone.style.top = (dragY + deltaY) + 'px';

                if (hasDragged && canHighlightCalendarDrop) {
                    const hoverKey = roadmapDayAtPoint(mouseMoveEvent.clientX, mouseMoveEvent.clientY);
                    const hoverRow = hoverKey && hoverKey !== note.dateKey
                        ? container.querySelector(`.plan-day-row[data-date-key="${hoverKey}"]`)
                        : null;
                    markRow(hoverRow);
                }
            };

            const onMouseUp = mouseUpEvent => {
                document.removeEventListener('mousemove', onMouseMove);
                document.removeEventListener('mouseup', onMouseUp);

                markRow(null);
                isDragInProgress = false;  // Re-enable render
                dragClone.remove();
                el.style.opacity = '1';

                if (hasDragged) {
                    const swallow = (clickEvent) => {
                        clickEvent.stopPropagation();
                        clickEvent.preventDefault();
                    };
                    window.addEventListener('click', swallow, { capture: true, once: true });
                    setTimeout(() => window.removeEventListener('click', swallow, true), 0);

                    if (isCalendarNote) {
                        // A calendar event's date comes from its calendar, not local state:
                        // moving to another day asks the host to update the event on Google.
                        const dropDateKey = roadmapDayAtPoint(mouseUpEvent.clientX, mouseUpEvent.clientY);
                        if (dropDateKey && dropDateKey !== note.dateKey) {
                            const target = window.PlanCalendarEvents?.monthCalendarMoveTarget?.(note, dropDateKey);
                            if (moveEvent && target && !isTempCalendarNote) {
                                Promise.resolve(moveEvent(buildOpenedEventPayload(note), target))
                                    .catch((err) => console.error('[Plan] Could not move the event:', err));
                            }
                            return;
                        }
                        if (dropDateKey === note.dateKey && !el.closest('.plan-day-line, .plan-day-stack')) {
                            const canvasRect = rectOf(canvasLayer);
                            const cursorX = pointerX(mouseUpEvent) - canvasRect.left;
                            const cursorY = pointerY(mouseUpEvent) - canvasRect.top;
                            const adjustedX = cursorX - clickOffsetX;
                            const snapped = findClosestDateRowPosition(adjustedX, cursorY);
                            if (snapped.dateKey === note.dateKey) {
                                note.offsetX = snapped.offsetX;
                                saveData();
                                renderFreeformElements();
                            }
                        }
                        return;
                    }

                    // Use cursor position for snapping
                    // findClosestDateRowPosition expects viewport-relative coordinates 
                    // (matching how it uses getBoundingClientRect for row positions)
                    const canvasRect = rectOf(canvasLayer);
                    const cursorX = pointerX(mouseUpEvent) - canvasRect.left;
                    const cursorY = pointerY(mouseUpEvent) - canvasRect.top;

                    // Subtract click offset so the note's left edge maintains relative position to cursor
                    const adjustedX = cursorX - clickOffsetX;
                    const snapped = findClosestDateRowPosition(adjustedX, cursorY);

                    console.log('[Plan] Note drag drop:', {
                        cursorX, cursorY, adjustedX,
                        snapped,
                        originalDateKey: note.dateKey
                    });

                    if (snapped.dateKey) {
                        // Update note data
                        note.dateKey = snapped.dateKey;
                        note.offsetX = snapped.offsetX;
                        saveData();

                        // Re-render to move note to new location
                        renderFreeformElements();
                    } else {
                        // No valid drop target found - just re-render to restore original position
                        console.warn('[Plan] No valid drop target, restoring original position');
                        renderFreeformElements();
                    }
                } else if (isCalendarNote) {
                    openEventCard(note, el);
                } else {
                    // It was a click, show editor
                    // Store click position for cursor placement
                    window._lastClickEvent = { clientX: mouseUpEvent.clientX, clientY: mouseUpEvent.clientY };
                    showNoteEditor(note.id, el, mouseUpEvent.shiftKey);
                }
            };

            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
        });

        if (note.source === 'calendar') {
            el.addEventListener('dblclick', (e) => {
                e.stopPropagation();
            });
            el.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
                openEventMenu(note, el, pointerX(e), pointerY(e));
            });
        }

        // Handle input for inline editing
        el.addEventListener('input', () => {
            note.html = el.innerHTML;
            note.text = el.textContent.trim();
            saveData();
        });


        return el;
    }

    /*
     * Multi-day calendar events in the Months view are bars down the days.
     * Bars whose days overlap get lanes side by side, so they do not lie on
     * top of each other and their names do not mix. A group of bars that
     * overlap shares a lane count; the names stand beside the outermost bar.
     */
    let monthBarLanes = new Map();
    const MONTH_BAR_LANE = 14;
    const monthBarKey = (line) => String(line.calendarEventUid || line.id);

    function laneMonthBars(lines) {
        const bars = lines
            .filter((l) => (l.source === 'calendar' || l.isCalendarEvent) && l.startDate && l.endDate && l.startDate !== l.endDate)
            .sort((a, b) => a.startDate.localeCompare(b.startDate) || b.endDate.localeCompare(a.endDate) || monthBarKey(a).localeCompare(monthBarKey(b)));
        const lanes = new Map();
        let group = [];
        let groupEnd = '';
        let laneEnds = [];
        const closeGroup = () => {
            group.forEach((key) => { lanes.get(key).lanes = laneEnds.length; });
            group = [];
            laneEnds = [];
        };
        bars.forEach((bar) => {
            if (group.length && bar.startDate > groupEnd) closeGroup();
            let lane = laneEnds.findIndex((end) => end < bar.startDate);
            if (lane === -1) lane = laneEnds.push('') - 1;
            laneEnds[lane] = bar.endDate;
            const key = monthBarKey(bar);
            lanes.set(key, { lane, lanes: 1 });
            group.push(key);
            if (group.length === 1 || bar.endDate > groupEnd) groupEnd = bar.endDate;
        });
        closeGroup();
        return lanes;
    }

    /*
     * After the days and the bars are drawn: nothing in a day stands under a
     * bar, and no name stands on another.
     *
     * - The items of a day begin after the bars that cross it.
     * - The name of a bar is one line, on a day of the event with nothing on
     *   it, the one nearest its middle. It has two lines when the day after
     *   is free as well. With no free day it goes after the items of the day
     *   with the most room, or, with no room at all, only in the bar's tip.
     */
    const MONTH_BAR_NAME_LEAST = 48;

    function placeMonthBarNames() {
        container.querySelectorAll('.plan-note-area[data-bar-room]').forEach((area) => {
            area.style.marginLeft = '';
            delete area.dataset.barRoom;
        });
        const bars = Array.from(canvasLayer.querySelectorAll('.plan-note-line-container.vertical-line'))
            .filter((el) => el.style.display !== 'none' && el.dataset.startDate);
        if (!bars.length) return;

        const days = new Map(); // each day under a bar: its row, and what is free of it
        const dayOf = (row) => {
            if (!days.has(row)) {
                const area = row.querySelector('.plan-note-area');
                days.set(row, { row, area, from: rectOf(area).left, taken: area.children.length > 0 });
            }
            return days.get(row);
        };
        const spans = bars.map((el) => {
            const column = container.querySelector(`.plan-day-row[data-date-key="${el.dataset.startDate}"]`).parentElement;
            const rows = Array.from(column.querySelectorAll('.plan-day-row[data-date-key]'))
                .filter((row) => row.dataset.dateKey >= el.dataset.startDate && row.dataset.dateKey <= el.dataset.endDate);
            const box = rectOf(el);
            const span = { el, box, days: rows.map(dayOf) };
            // A bar the reader moved far to the side has the items before it.
            const first = span.days[0];
            if (first && box.right - rectOf(first.area).left < rectOf(first.area).width / 2) {
                span.days.forEach((day) => { day.from = Math.max(day.from, box.right + 3); });
            }
            return span;
        });
        days.forEach((day) => {
            const room = day.from - rectOf(day.area).left;
            if (room <= 0) return;
            day.area.style.marginLeft = `${room}px`;
            day.area.dataset.barRoom = '1';
        });

        // The shortest first: a long one has more days to choose from.
        spans.sort((a, b) => a.days.length - b.days.length).forEach((span) => {
            const label = span.el.querySelector('.plan-line-label');
            if (!label || !span.days.length) return;
            span.el.title = `${label.textContent}\n${span.el.title}`;
            const middle = (span.days.length - 1) / 2;
            const nearest = span.days.map((day, at) => ({ day, at }))
                .sort((a, b) => Math.abs(a.at - middle) - Math.abs(b.at - middle) || a.at - b.at);
            let place = nearest.find(({ day }) => !day.taken);
            let from = place ? Math.max(place.day.from, span.box.right + 3) : 0;
            if (!place) {
                const after = nearest.map(({ day, at }) => ({ day, at, from: monthDayItemsEnd(day) + 8 }))
                    .sort((a, b) => a.from - b.from)[0];
                if (rectOf(after.day.area).right - after.from >= MONTH_BAR_NAME_LEAST) {
                    place = after;
                    from = after.from;
                }
            }
            if (!place) {
                label.style.display = 'none';
                return;
            }
            const row = rectOf(place.day.row);
            const below = span.days[place.at + 1];
            place.day.taken = true;
            label.classList.add('is-placed');
            label.style.maxWidth = `${Math.floor(rectOf(place.day.area).right - from - 2)}px`;
            label.style.left = `${from - span.box.left}px`;
            label.style.top = `${row.top + row.height / 2 - span.box.top}px`;
            if (label.scrollWidth > label.clientWidth && below && !below.taken) {
                below.taken = true;
                label.classList.add('has-two-lines');
                label.style.top = `${row.bottom - span.box.top}px`;
            }
            place.day.end = rectOf(label).right;
        });
    }

    /** Where the words of a day end, from the left: its items, or a bar's name. */
    function monthDayItemsEnd(day) {
        return Array.from(day.area.querySelectorAll('.plan-note-text, .plan-day-more'))
            .reduce((end, el) => Math.max(end, rectOf(el).right), Math.max(day.from, day.end || 0));
    }

    // Helper to render a line, splitting it if it crosses month boundaries
    function renderLineOrSplit(line, container) {
        if (!line.startDate || !line.endDate) {
            // Legacy line without dates, just render
            container.appendChild(createLine(line));
            return;
        }

        const startParts = line.startDate.split('-').map(Number);
        const endParts = line.endDate.split('-').map(Number);

        // Check if year and month are the same
        if (startParts[0] === endParts[0] && startParts[1] === endParts[1]) {
            // Same month, render normally
            container.appendChild(createLine(line));
            return;
        }

        // Crosses month boundary - split into segments
        let currentYear = startParts[0];
        let currentMonth = startParts[1];

        // Loop from start month to end month
        while (currentYear < endParts[0] || (currentYear === endParts[0] && currentMonth <= endParts[1])) {
            const isFirstSegment = currentYear === startParts[0] && currentMonth === startParts[1];
            const isLastSegment = currentYear === endParts[0] && currentMonth === endParts[1];

            const segmentStart = isFirstSegment ? line.startDate :
                `${currentYear}-${String(currentMonth).padStart(2, '0')}-01`;

            // Calculate last day of current month
            const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
            const segmentEnd = isLastSegment ? line.endDate :
                `${currentYear}-${String(currentMonth).padStart(2, '0')}-${daysInMonth}`;

            // Clone line properties
            const segment = { ...line };
            // Generate a transient ID for the segment so it doesn't conflict
            segment.id = line.id + `-seg-${currentYear}-${currentMonth}`;
            segment.startDate = segmentStart;
            segment.endDate = segmentEnd;
            // Tag so createLine still renders single-day tail segments as vertical bars
            segment.isMultiDaySegment = true;
            // Keep a reference to the full line so edits, menus, and drags act on the real event
            segment.sourceLine = line;

            // Render this segment
            container.appendChild(createLine(segment));

            // Move to next month
            currentMonth++;
            if (currentMonth > 12) {
                currentMonth = 1;
                currentYear++;
            }
        }
    }

    function createLine(line) {
        // Container for line and handles
        const containerEl = document.createElement('div');
        containerEl.className = 'plan-note-line-container';
        containerEl.dataset.lineId = line.id;

        const color = line.color || '#333333';
        const width = line.width || 8;

        // Check if this is a calendar multi-day event (vertical line)
        const isCalendarLine = line.source === 'calendar' || line.isCalendarEvent;
        const isCalendarMultiDay = isCalendarLine && line.startDate && line.endDate && (line.startDate !== line.endDate || line.isMultiDaySegment);

        if (isCalendarMultiDay) {
            // Render as VERTICAL line spanning multiple dates
            containerEl.classList.add('calendar-event', 'vertical-line');
            containerEl.dataset.startDate = line.startDate;
            containerEl.dataset.endDate = line.endDate;

            // Find all rows for the date range
            const startRow = container.querySelector(`.plan-day-row[data-date-key="${line.startDate}"]`);
            const endRow = container.querySelector(`.plan-day-row[data-date-key="${line.endDate}"]`);

            if (!startRow || !endRow) {
                containerEl.style.display = 'none';
                return containerEl;
            }

            const containerRect = rectOf(calendarContainer);
            const startRect = rectOf(startRow);
            const endRect = rectOf(endRow);

            // Calculate vertical line position relative to the start row
            // verticalLineX stores extra offset from default (50px from row start)
            const rowLeftRelative = startRect.left - containerRect.left + calendarContainer.scrollLeft;
            const userOffset = line.verticalLineX !== undefined ? line.verticalLineX : 50;
            const laneInfo = monthBarLanes.get(monthBarKey(line)) || { lane: 0, lanes: 1 };
            const laneOffset = laneInfo.lane * MONTH_BAR_LANE;
            const xPos = rowLeftRelative + userOffset + laneOffset;
            const topY = startRect.top - containerRect.top + calendarContainer.scrollTop;
            const bottomY = endRect.bottom - containerRect.top + calendarContainer.scrollTop;
            const lineHeight = bottomY - topY;

            containerEl.style.position = 'absolute';
            containerEl.style.left = xPos + 'px';
            containerEl.style.top = topY + 'px';
            containerEl.style.width = width + 'px'; // Just fit the line bar itself
            containerEl.style.height = lineHeight + 'px';
            containerEl.style.overflow = 'visible'; // Allow label to overflow

            // Create vertical line element
            const lineEl = document.createElement('div');
            lineEl.className = 'plan-note-line vertical';
            lineEl.style.position = 'absolute';
            lineEl.style.left = '0';
            lineEl.style.top = '0';
            lineEl.style.width = width + 'px';
            lineEl.style.height = '100%';
            lineEl.style.background = eventTint(color);
            lineEl.style.borderRadius = '4px';
            lineEl.style.cursor = 'pointer';

            // Create label (positioned to the right of the line, centered vertically)
            const labelEl = document.createElement('div');
            labelEl.className = 'plan-line-label vertical';
            labelEl.textContent = line.label || '';
            labelEl.style.position = 'absolute';
            // Beside the outermost bar of its group, and stacked: each lane's
            // name a line below the one before, around the middle.
            labelEl.style.left = ((laneInfo.lanes - 1 - laneInfo.lane) * MONTH_BAR_LANE + width + 4) + 'px';
            labelEl.style.top = '50%';
            labelEl.style.transform = `translateY(${(laneInfo.lane - (laneInfo.lanes - 1) / 2) * 100 - 50}%)`;
            // Its own width, up to 150px: in the bar's 8px box it broke at
            // every word. In a group of bars each name keeps to one line, so
            // the stacked names do not run into each other.
            labelEl.style.width = 'max-content';
            labelEl.style.maxWidth = '150px';
            if (laneInfo.lanes > 1) {
                labelEl.style.whiteSpace = 'nowrap';
                labelEl.style.overflow = 'hidden';
                labelEl.style.textOverflow = 'ellipsis';
                labelEl.title = line.label || '';
            } else {
                labelEl.style.wordWrap = 'break-word';
                labelEl.style.whiteSpace = 'normal';
            }
            labelEl.style.cursor = 'pointer';
            if (line.fontFamily) labelEl.style.fontFamily = line.fontFamily + ', sans-serif';
            if (line.fontColor) labelEl.style.color = eventTint(line.fontColor);

            containerEl.title = `${tx('From calendar', 'Fra kalender')}: ${line.calendarName || tx('Unknown', 'Ukendt')}`;
            containerEl.appendChild(lineEl);
            containerEl.appendChild(labelEl);

            // It is a calendar event, so it acts as the other events do: a
            // click selects it, a double-click opens the event card, and a
            // right click opens the event menu. It is not a drawn line: no
            // line toolbar, and its name is not edited here. A drag moves
            // it: to other days, the number of days kept (an event the
            // reader can change on Google), or sideways in its days, which
            // only the board keeps.
            let movedBar = false;

            const eventLine = line.sourceLine || line;
            const eventUid = String(eventLine.calendarEventUid || '');
            const canMoveDays = Boolean(moveEvent) && eventLine.calendarKind === 'google' &&
                Boolean(eventUid) && !eventUid.startsWith('temp-') && canModifyCalendarNote(eventLine);
            containerEl.style.cursor = canMoveDays ? 'grab' : 'ew-resize';
            labelEl.style.cursor = containerEl.style.cursor;
            lineEl.style.cursor = containerEl.style.cursor;

            containerEl.addEventListener('mousedown', (e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                const dragStartX = pointerX(e);
                const dragStartY = pointerY(e);
                const initialLeft = parseFloat(containerEl.style.left) || 0;
                const initialTop = parseFloat(containerEl.style.top) || 0;
                const rowAt = (x, y) => {
                    const key = roadmapDayAtPoint(x, y);
                    return key ? container.querySelector(`.plan-day-row[data-date-key="${key}"]`) : null;
                };
                // The day the bar was taken by: it stays under the pointer.
                const fromRow = canMoveDays ? rowAt(e.clientX, e.clientY) : null;
                let overRow = fromRow;
                movedBar = false;
                const dayNumber = (key) => {
                    const [y, m, d] = key.split('-').map(Number);
                    return Math.round(Date.UTC(y, m - 1, d) / 86400000);
                };
                const dayKey = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
                // The whole event on the days it is held over: all its
                // days, in each month it reaches into. The bar taken can be
                // one part of it (the days of one month), and alone it
                // showed the event shorter than it is.
                const layer = containerEl.parentNode;
                let preview = null;
                let previewShift = 0;
                const eventBars = () => Array.from(layer.querySelectorAll('.plan-note-line-container'))
                    .filter((el) => el.dataset.lineId === eventLine.id ||
                        String(el.dataset.lineId).startsWith(`${eventLine.id}-seg-`));
                const showPreview = (shift) => {
                    if (preview && shift === previewShift) return;
                    if (preview) preview.remove();
                    preview = null;
                    previewShift = shift;
                    eventBars().forEach((el) => { el.style.visibility = shift ? 'hidden' : ''; });
                    if (!shift) return;
                    preview = document.createElement('div');
                    preview.className = 'plan-month-bar-preview';
                    renderLineOrSplit({
                        ...eventLine,
                        id: `${eventLine.id}-preview`,
                        startDate: dayKey(dayNumber(eventLine.startDate) + shift),
                        endDate: dayKey(dayNumber(eventLine.endDate) + shift),
                    }, preview);
                    preview.querySelectorAll('.plan-note-line-container').forEach((el) => el.classList.add('is-dragging'));
                    layer.appendChild(preview);
                };

                const onMouseMove = (moveEvent_) => {
                    const deltaX = pointerX(moveEvent_) - dragStartX;
                    const deltaY = pointerY(moveEvent_) - dragStartY;
                    if (!movedBar && Math.hypot(deltaX, fromRow ? deltaY : 0) < 4) return;
                    if (!movedBar) {
                        movedBar = true;
                        isDragInProgress = true;  // Prevent render during drag
                        closeEventCard();
                        containerEl.classList.add('is-dragging');
                    }
                    if (!fromRow) {
                        containerEl.style.left = (initialLeft + deltaX) + 'px';
                        return;
                    }
                    // From day to day: the bar goes by whole days, and to
                    // the month the pointer is over.
                    containerEl.style.pointerEvents = 'none';
                    overRow = rowAt(moveEvent_.clientX, moveEvent_.clientY) || overRow;
                    containerEl.style.pointerEvents = '';
                    const shift = dayNumber(overRow.dataset.dateKey) - dayNumber(fromRow.dataset.dateKey);
                    showPreview(shift);
                    // On its own day: sideways in it, as before.
                    containerEl.style.left = (initialLeft + (shift ? 0 : deltaX)) + 'px';
                };

                const onMouseUp = () => {
                    document.removeEventListener('mousemove', onMouseMove);
                    document.removeEventListener('mouseup', onMouseUp);
                    if (!movedBar) return;
                    isDragInProgress = false;  // Re-enable render
                    containerEl.classList.remove('is-dragging');
                    if (fromRow && overRow && overRow !== fromRow) {
                        const shift = dayNumber(overRow.dataset.dateKey) - dayNumber(fromRow.dataset.dateKey);
                        const shown = preview;
                        Promise.resolve(moveEvent(buildOpenedEventPayload(eventLine), {
                            dateKey: dayKey(dayNumber(eventLine.startDate) + shift),
                            endDateKey: dayKey(dayNumber(eventLine.endDate) + shift),
                            startMinutes: 0,
                            endMinutes: 0,
                            isAllDay: true,
                        }))
                            .catch((err) => console.error('[Plan] Could not move the event:', err))
                            // Not moved after all (a calendar that is only
                            // read): the bar goes back to its days.
                            .then(() => {
                                if (shown) shown.remove();
                                if (!isDragInProgress) renderFreeformElements();
                            });
                        return;
                    }
                    showPreview(0);
                    const newLeft = parseFloat(containerEl.style.left) || 0;
                    const nextOffset = newLeft - rowLeftRelative - laneOffset;
                    line.verticalLineX = nextOffset;
                    eventLine.verticalLineX = nextOffset;
                    saveData();
                    if (line.sourceLine) renderFreeformElements();
                };

                document.addEventListener('mousemove', onMouseMove);
                document.addEventListener('mouseup', onMouseUp);
            });

            containerEl.addEventListener('click', (e) => {
                e.stopPropagation();
                // The click that ends a sideways drag is not a click.
                if (movedBar) {
                    movedBar = false;
                    return;
                }
                openEventCard(eventLine, containerEl);
            });
            containerEl.addEventListener('dblclick', (e) => {
                e.preventDefault();
                e.stopPropagation();
            });
            containerEl.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
                openEventMenu(eventLine, containerEl, pointerX(e), pointerY(e));
            });

            return containerEl;
        }

        // Check if using new date-relative format or old pixel format
        const usesDateCoords = line.startDate && line.endDate;

        let x1, y1, x2, y2;

        if (usesDateCoords) {
            // New format: convert date-relative to screen coords
            const start = dateCoordsToScreen(line.startDate, line.startOffsetX || 0);
            const end = dateCoordsToScreen(line.endDate, line.endOffsetX || 0);
            if (!start || !end) {
                console.warn('[Plan] createLine: Could not convert date coords, line may be off-screen', line.id);
                // Return an invisible placeholder if dates are not in DOM
                containerEl.style.display = 'none';
                return containerEl;
            }
            x1 = start.x; y1 = start.y;
            x2 = end.x; y2 = end.y;
        } else {
            // Old format: use pixel coords directly (backward compatibility)
            x1 = line.x1; y1 = line.y1 || line.y;
            x2 = line.x2; y2 = line.y2 || line.y;
        }

        // The line element
        const lineEl = document.createElement('div');
        lineEl.className = 'plan-note-line';

        // Add class for calendar-sourced lines
        if (line.source === 'calendar') {
            containerEl.classList.add('calendar-event');
        }

        lineEl.style.transformOrigin = '0 50%';
        // Only set inline color if explicitly specified, otherwise let CSS control it
        if (color && color !== '#333' && color !== '#333333') {
            lineEl.style.background = color;
        }
        lineEl.style.height = width + 'px';

        // Label element (positioned at center of line)
        const labelEl = document.createElement('div');
        labelEl.className = 'plan-line-label';
        labelEl.textContent = line.label || '';
        if (!line.label) labelEl.classList.add('empty');

        // Apply calendar styling to label
        if (line.fontFamily) labelEl.style.fontFamily = line.fontFamily + ', sans-serif';
        if (line.fontColor) labelEl.style.color = line.fontColor;

        if (line.source === 'calendar') {
            containerEl.title = `${tx('From calendar', 'Fra kalender')}: ${line.calendarName || tx('Unknown', 'Ukendt')}`;
        }

        // Endpoint handles (hidden by default, shown when selected)
        const handle1 = document.createElement('div');
        handle1.className = 'plan-line-handle';
        handle1.dataset.endpoint = '1';

        const handle2 = document.createElement('div');
        handle2.className = 'plan-line-handle';
        handle2.dataset.endpoint = '2';

        function updateLineGeometry() {
            const dx = x2 - x1;
            const dy = y2 - y1;
            const length = Math.sqrt(dx * dx + dy * dy);
            const angle = Math.atan2(dy, dx) * (180 / Math.PI);

            lineEl.style.left = x1 + 'px';
            lineEl.style.top = y1 + 'px';
            lineEl.style.width = length + 'px';
            lineEl.style.transform = `rotate(${angle}deg)`;

            // Update handle positions
            handle1.style.left = (x1 - 6) + 'px';
            handle1.style.top = (y1 - 6) + 'px';
            handle2.style.left = (x2 - 6) + 'px';
            handle2.style.top = (y2 - 6) + 'px';

            // Position label at center of line
            const centerX = (x1 + x2) / 2;
            const centerY = (y1 + y2) / 2;
            labelEl.style.left = centerX + 'px';
            labelEl.style.top = centerY + 'px';
        }

        containerEl.appendChild(lineEl);
        containerEl.appendChild(labelEl);
        containerEl.appendChild(handle1);
        containerEl.appendChild(handle2);
        updateLineGeometry();

        // Double-click to edit label
        lineEl.addEventListener('dblclick', e => {
            e.preventDefault();
            e.stopPropagation();
            // Make label editable for inline editing
            if (!line.label) {
                line.label = '';
                labelEl.textContent = '';
                labelEl.classList.remove('empty');
            }
            labelEl.setAttribute('contenteditable', 'true');
            labelEl.focus();
            // Select all text
            const range = document.createRange();
            range.selectNodeContents(labelEl);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
        });

        labelEl.addEventListener('dblclick', e => {
            e.preventDefault();
            e.stopPropagation();
            // Make label editable for inline editing
            labelEl.setAttribute('contenteditable', 'true');
            labelEl.focus();
            // Select all text
            const range = document.createRange();
            range.selectNodeContents(labelEl);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
        });

        // Handle blur to save label changes
        labelEl.addEventListener('blur', () => {
            labelEl.setAttribute('contenteditable', 'false');
            line.label = labelEl.textContent.trim();
            if (line.label) {
                labelEl.classList.remove('empty');
            } else {
                labelEl.classList.add('empty');
            }
            saveData();
            // Update toolbar label field if visible
            const labelField = container.querySelector('.plan-line-label-field');
            if (labelField) labelField.value = line.label;
        });

        // Handle Enter key to finish editing
        labelEl.addEventListener('keydown', e => {
            if (e.key === 'Enter') {
                e.preventDefault();
                labelEl.blur();
            } else if (e.key === 'Escape') {
                labelEl.textContent = line.label || '';
                labelEl.blur();
            }
        });

        // Track if label was dragged (used by click handler)
        let labelWasDragged = false;

        // Click handler for label - select the line on single click
        labelEl.addEventListener('click', e => {
            // Don't interfere with editing
            if (labelEl.getAttribute('contenteditable') === 'true') return;

            // If we just finished dragging, don't select
            if (labelWasDragged) {
                labelWasDragged = false;
                return;
            }

            e.preventDefault();
            e.stopPropagation();

            // Select the line
            containerEl.classList.add('selected');
            showLineEditor(line.id, lineEl);
        });

        // Mousedown on label - supports drag to move
        labelEl.addEventListener('mousedown', e => {
            // Don't interfere with editing
            if (labelEl.getAttribute('contenteditable') === 'true') return;

            e.preventDefault();
            e.stopPropagation();

            labelWasDragged = false;
            const mouseStartX = pointerX(e);
            const mouseStartY = pointerY(e);
            const origX1 = x1, origY1 = y1, origX2 = x2, origY2 = y2;

            const onMouseMove = moveEvent => {
                const deltaX = pointerX(moveEvent) - mouseStartX;
                const deltaY = pointerY(moveEvent) - mouseStartY;

                if (Math.abs(deltaX) > 5 || Math.abs(deltaY) > 5) {
                    labelWasDragged = true;
                    lineEl.classList.add('dragging');
                }

                if (labelWasDragged) {
                    x1 = origX1 + deltaX;
                    y1 = origY1 + deltaY;
                    x2 = origX2 + deltaX;
                    y2 = origY2 + deltaY;
                    updateLineGeometry();
                }
            };

            const onMouseUp = () => {
                document.removeEventListener('mousemove', onMouseMove);
                document.removeEventListener('mouseup', onMouseUp);
                lineEl.classList.remove('dragging');

                if (labelWasDragged) {
                    // Convert new pixel positions to date-relative coords
                    const startCoords = screenToDateCoords(x1, y1);
                    const endCoords = screenToDateCoords(x2, y2);

                    line.startDate = startCoords.dateKey;
                    line.startOffsetX = startCoords.offsetX;
                    line.endDate = endCoords.dateKey;
                    line.endOffsetX = endCoords.offsetX;
                    delete line.x1; delete line.y1; delete line.x2; delete line.y2;
                    saveData();
                }
                // Note: click handler will handle selection for non-drag clicks
            };

            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
        });

        // Handle dragging for endpoints
        function setupHandleDrag(handle, isEndpoint2) {
            handle.addEventListener('mousedown', e => {
                e.preventDefault();
                e.stopPropagation();

                const onMouseMove = moveEvent => {
                    const rect = rectOf(canvasLayer);
                    const newX = pointerX(moveEvent) - rect.left;
                    const newY = pointerY(moveEvent) - rect.top + calendarContainer.scrollTop;

                    if (isEndpoint2) {
                        x2 = newX;
                        y2 = newY;
                    } else {
                        x1 = newX;
                        y1 = newY;
                    }
                    updateLineGeometry();
                };

                const onMouseUp = () => {
                    document.removeEventListener('mousemove', onMouseMove);
                    document.removeEventListener('mouseup', onMouseUp);

                    // Convert new pixel positions to date-relative coords
                    const startCoords = screenToDateCoords(x1, y1);
                    const endCoords = screenToDateCoords(x2, y2);

                    line.startDate = startCoords.dateKey;
                    line.startOffsetX = startCoords.offsetX;
                    line.endDate = endCoords.dateKey;
                    line.endOffsetX = endCoords.offsetX;
                    // Remove old pixel coords if present
                    delete line.x1; delete line.y1; delete line.x2; delete line.y2;
                    saveData();
                };

                document.addEventListener('mousemove', onMouseMove);
                document.addEventListener('mouseup', onMouseUp);
            });
        }

        setupHandleDrag(handle1, false);
        setupHandleDrag(handle2, true);

        // Track dragging to distinguish from click
        let hasDragged = false;
        let lastClickTime = 0;

        // Drag line to move (also handles click and double-click detection)
        lineEl.addEventListener('mousedown', e => {
            e.preventDefault();
            e.stopPropagation();

            const clickTime = Date.now();
            const isDoubleClick = (clickTime - lastClickTime) < 400;
            lastClickTime = clickTime;

            // If double-click, enable inline label editing
            if (isDoubleClick) {
                if (!line.label) {
                    line.label = '';
                    labelEl.textContent = '';
                    labelEl.classList.remove('empty');
                }
                labelEl.setAttribute('contenteditable', 'true');
                labelEl.focus();
                return;
            }

            hasDragged = false;
            const mouseStartX = pointerX(e);
            const mouseStartY = pointerY(e);
            const origX1 = x1, origY1 = y1, origX2 = x2, origY2 = y2;

            lineEl.classList.add('dragging');

            const onMouseMove = moveEvent => {
                const deltaX = pointerX(moveEvent) - mouseStartX;
                const deltaY = pointerY(moveEvent) - mouseStartY;

                if (Math.abs(deltaX) > 5 || Math.abs(deltaY) > 5) {
                    hasDragged = true;
                }

                x1 = origX1 + deltaX;
                y1 = origY1 + deltaY;
                x2 = origX2 + deltaX;
                y2 = origY2 + deltaY;
                updateLineGeometry();
            };

            const onMouseUp = () => {
                document.removeEventListener('mousemove', onMouseMove);
                document.removeEventListener('mouseup', onMouseUp);
                lineEl.classList.remove('dragging');

                if (hasDragged) {
                    // Convert new pixel positions to date-relative coords
                    const startCoords = screenToDateCoords(x1, y1);
                    const endCoords = screenToDateCoords(x2, y2);

                    // Update line with new date-relative coords
                    line.startDate = startCoords.dateKey;
                    line.startOffsetX = startCoords.offsetX;
                    line.endDate = endCoords.dateKey;
                    line.endOffsetX = endCoords.offsetX;
                    // Remove old pixel coords if present
                    delete line.x1; delete line.y1; delete line.x2; delete line.y2;
                    saveData();
                } else {
                    // It was a click (not drag), show line editor and show handles
                    containerEl.classList.add('selected');
                    showLineEditor(line.id, lineEl);
                }
            };

            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
        });

        return containerEl;
    }

    // Find the closest date row position for snapping
    // Input: x, y are canvas-relative (from mouse event relative to canvasLayer.getBoundingClientRect())
    // Since canvas scrolls with content, these are effectively content-relative
    function findClosestDateRowPosition(x, y) {
        const dayRows = container.querySelectorAll('.plan-day-row');
        let targetRow = null;
        let closestDistance = Infinity;
        // Use canvasLayer rect as reference since coords are relative to it
        const canvasRect = rectOf(canvasLayer);

        // Find the row that contains this point
        // Use center-based matching for more intuitive snapping behavior
        for (const row of dayRows) {
            if (row.classList.contains('hidden')) continue;
            const rect = rectOf(row);
            // Convert row position to canvas-relative coordinates
            const rowLeft = rect.left - canvasRect.left;
            const rowRight = rowLeft + rect.width;
            const rowTop = rect.top - canvasRect.top;
            const rowCenterY = rowTop + rect.height / 2;

            // Check if point is within this row's horizontal bounds and closer to this row's center
            if (x >= rowLeft && x < rowRight) {
                const yDistToCenter = Math.abs(y - rowCenterY);
                if (yDistToCenter < closestDistance) {
                    closestDistance = yDistToCenter;
                    targetRow = row;
                }
            } else {
                // Track closest row as fallback (for points outside columns)
                const xDist = x < rowLeft ? rowLeft - x : (x > rowRight ? x - rowRight : 0);
                const yDistToCenter = Math.abs(y - rowCenterY);
                const distance = Math.sqrt(xDist * xDist + yDistToCenter * yDistToCenter);

                if (distance < closestDistance) {
                    closestDistance = distance;
                    targetRow = row;
                }
            }
        }

        if (targetRow) {
            const rect = rectOf(targetRow);
            const noteArea = targetRow.querySelector('.plan-note-area');
            const dateKey = targetRow.dataset.dateKey;

            // Row's canvas-relative Y position
            const rowY = rect.top - canvasRect.top;

            let snappedX = x;
            let offsetX = 0;
            if (noteArea) {
                const noteAreaRect = rectOf(noteArea);
                const noteAreaLeft = noteAreaRect.left - canvasRect.left;
                snappedX = Math.max(noteAreaLeft, x);
                // Calculate offset relative to note-area left edge
                offsetX = x - noteAreaLeft;
                if (offsetX < 0) offsetX = 0;
            }

            // Return canvas-relative position, dateKey, and offsetX
            return {
                x: snappedX,
                y: rowY,
                dateKey: dateKey,
                offsetX: offsetX
            };
        }

        return { x, y, dateKey: null, offsetX: 0 };
    }

    // Convert screen coordinates to date-relative coordinates
    // screenX/screenY are canvas-relative (from mouse event relative to canvasLayer.getBoundingClientRect())
    // Returns { dateKey, offsetX } where offsetX is relative to the month column's left edge
    // The day under a point: the row of the month whose column holds the
    // point, nearest by height. The months stand side by side, so the 23rd of
    // each is at the same height; by height alone, a line drawn in November
    // was kept as October's. Outside every column, the nearest row.
    function screenToDateCoords(screenX, screenY) {
        const canvasRect = rectOf(canvasLayer);
        const dayRows = container.querySelectorAll('.plan-day-row');

        let closestRow = null;
        let closestDistance = Infinity;
        let columnLeft = 0;

        for (const row of dayRows) {
            if (row.classList.contains('hidden')) continue;
            const rect = rectOf(row);
            const rowTop = rect.top - canvasRect.top;
            const rowCenterY = rowTop + rect.height / 2;
            const monthCol = row.closest('.plan-month-column');
            const colRect = rectOf(monthCol || row);
            const colLeft = colRect.left - canvasRect.left;
            const colRight = colLeft + colRect.width;
            const xDist = screenX < colLeft ? colLeft - screenX : (screenX > colRight ? screenX - colRight : 0);
            const yDist = Math.abs(screenY - rowCenterY);
            const dist = Math.sqrt(xDist * xDist + yDist * yDist);

            if (dist < closestDistance) {
                closestDistance = dist;
                closestRow = row;
                columnLeft = colLeft;
            }
        }

        if (closestRow) {
            const dateKey = closestRow.dataset.dateKey;
            const offsetX = screenX - columnLeft;
            return { dateKey, offsetX };
        }

        return { dateKey: null, offsetX: screenX };
    }

    // A line kept with the day of another month (see screenToDateCoords): its
    // end is drawn in one month, but its day is that day of a month beside
    // it, so the week showed it in the wrong week. Each end that is drawn in
    // another month's column gets the day it is drawn on. Needs the months.
    function repairLineDays() {
        let changed = false;
        freeformLines.forEach((line) => {
            if (line.source === 'calendar' || line.isCalendarEvent || lineHasTime(line)) return;
            ['start', 'end'].forEach((end) => {
                const dateKey = line[`${end}Date`];
                const offsetX = line[`${end}OffsetX`];
                if (!dateKey || !Number.isFinite(offsetX)) return;
                const row = container.querySelector(`.plan-day-row[data-date-key="${dateKey}"]`);
                const ownCol = row?.closest('.plan-month-column');
                if (!ownCol || (offsetX >= 0 && offsetX <= rectOf(ownCol).width)) return;
                const at = dateCoordsToScreen(dateKey, offsetX);
                if (!at) return;
                const real = screenToDateCoords(at.x, at.y);
                const realCol = real.dateKey && container
                    .querySelector(`.plan-day-row[data-date-key="${real.dateKey}"]`)
                    ?.closest('.plan-month-column');
                // Only when the end is inside another month's column, not in
                // the gap between two.
                if (!realCol || realCol === ownCol || real.offsetX < 0 || real.offsetX > rectOf(realCol).width) return;
                line[`${end}Date`] = real.dateKey;
                line[`${end}OffsetX`] = real.offsetX;
                changed = true;
            });
            if (line.startDate && line.endDate && line.startDate > line.endDate) {
                [line.startDate, line.endDate] = [line.endDate, line.startDate];
                [line.startOffsetX, line.endOffsetX] = [line.endOffsetX, line.startOffsetX];
            }
        });
        if (changed) saveData();
    }

    // Convert date-relative coordinates back to screen coordinates
    // Returns { x, y } in canvas-layer pixel coordinates
    function dateCoordsToScreen(dateKey, offsetX) {
        const row = container.querySelector(`.plan-day-row[data-date-key="${dateKey}"]`);
        if (!row) {
            console.warn('[Plan] dateCoordsToScreen: Row not found for', dateKey);
            return null;
        }

        const canvasRect = rectOf(canvasLayer);
        const rowRect = rectOf(row);
        const monthCol = row.closest('.plan-month-column');

        // X = column left + offsetX (canvas-relative)
        let x = offsetX;
        if (monthCol) {
            x = (rectOf(monthCol).left - canvasRect.left) + offsetX;
        }

        // Y = row center (canvas-relative)
        const y = rowRect.top - canvasRect.top + rowRect.height / 2;

        return { x, y };
    }

    // Show inline input for editing line label
    function showLineLabelInput(line, labelEl, updateGeometryCallback) {
        // Remove any existing line label input
        const existingInput = canvasLayer.querySelector('.plan-line-label-input');
        if (existingInput && existingInput.parentNode) existingInput.remove();

        // Get label position
        const labelRect = rectOf(labelEl);
        const containerRect = rectOf(calendarContainer);

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'plan-line-label-input';
        input.value = line.label || '';
        input.placeholder = tx('Add label...', 'Tilføj etiket...');
        input.style.left = (labelRect.left - containerRect.left) + 'px';
        input.style.top = (labelRect.top - containerRect.top + calendarContainer.scrollTop - 10) + 'px';

        const finishEditing = () => {
            const text = input.value.trim();
            if (input.parentNode) input.remove();

            line.label = text;
            labelEl.textContent = text;
            if (text) {
                labelEl.classList.remove('empty');
            } else {
                labelEl.classList.add('empty');
            }
            saveData();
        };

        input.addEventListener('blur', finishEditing);
        input.addEventListener('keydown', e => {
            if (e.key === 'Enter') {
                e.preventDefault();
                input.blur();
            } else if (e.key === 'Escape') {
                if (input.parentNode) input.remove();
            }
        });

        canvasLayer.appendChild(input);
        input.focus();
        input.select();
    }

    // Show note editor toolbar
    function showNoteEditor(noteId, noteElement, shiftKey = false) {
        const note = freeformNotes.find(n => n.id === noteId);
        if (!note) return;

        // Check if this note is already selected
        const existingIndex = selectedElements.findIndex(s => s.type === 'note' && s.id === noteId);

        // If already selected and only one item selected - enter edit mode on second click
        if (existingIndex >= 0 && selectedElements.length === 1 && !shiftKey) {
            // Already selected, enter edit mode
            noteElement.setAttribute('contenteditable', 'true');
            noteElement.focus();

            // Place cursor at click position (if we have click coordinates)
            if (window._lastClickEvent) {
                const range = document.caretRangeFromPoint(window._lastClickEvent.clientX, window._lastClickEvent.clientY);
                if (range) {
                    const sel = window.getSelection();
                    sel.removeAllRanges();
                    sel.addRange(range);
                }
            }
            return;
        }

        // Shift+click: add to selection (or remove if already selected)
        if (shiftKey) {
            if (existingIndex >= 0) {
                // Already selected, remove from selection
                selectedElements[existingIndex].element.classList.remove('selected');
                selectedElements.splice(existingIndex, 1);
                if (selectedElements.length === 0) {
                    container.classList.remove('has-selection');
                }
            } else {
                // Add to selection
                selectedElements.push({ type: 'note', id: noteId, element: noteElement });
                noteElement.classList.add('selected');
                container.classList.add('has-selection');
            }
        } else {
            // Normal click: deselect all and select just this one
            deselectElement();
            selectedElements.push({ type: 'note', id: noteId, element: noteElement });
            noteElement.classList.add('selected');
            container.classList.add('has-selection');
        }

        // Note is selected but NOT in edit mode yet
        // User can click again to enter edit mode, or press delete to remove

        // Exit editing on Enter (if in edit mode)
        const enterHandler = e => {
            if (e.key === 'Enter') {
                e.preventDefault();
                noteElement.blur();
                noteElement.setAttribute('contenteditable', 'false');
            }
        };
        noteElement.addEventListener('keydown', enterHandler);

        const toolbar = container.querySelector('.plan-note-toolbar');

        // Position toolbar centered above the element
        const rect = rectOf(noteElement);
        const containerRect = rectOf(container);
        const toolbarWidth = 280; // Approximate toolbar width

        // Center horizontally above the element
        const elementCenterX = rect.left - containerRect.left + rect.width / 2;
        let leftPos = elementCenterX - toolbarWidth / 2;
        // Ensure toolbar stays within bounds
        const maxLeft = containerRect.width - toolbarWidth - 8;
        leftPos = Math.max(8, Math.min(leftPos, maxLeft));

        toolbar.style.left = leftPos + 'px';
        toolbar.style.top = Math.max(8, rect.top - containerRect.top - 12) + 'px';

        toolbar.classList.remove('hidden');

        // Update snap toggle state
        const snapToggle = container.querySelector('.plan-note-snap-toggle');
        if (snapToggle) snapToggle.checked = note.snapToDate !== false;

        // Update color pickers
        const fontColorPicker = container.querySelector('.plan-font-color-picker');
        const fontColorIndicator = container.querySelector('.plan-font-color-indicator');
        const bgColorPicker = container.querySelector('.plan-bg-color-picker');
        const bgColorIndicator = container.querySelector('.plan-bg-color-indicator');

        if (fontColorPicker) fontColorPicker.value = note.fontColor || '#333333';
        if (fontColorIndicator) fontColorIndicator.style.background = note.fontColor || '#333333';
        if (bgColorPicker) bgColorPicker.value = note.bgColor || '#ffff00';
        if (bgColorIndicator) bgColorIndicator.style.background = note.bgColor || 'transparent';
        syncNoteStyleButtons(note);
    }

    // Show line editor toolbar
    function showLineEditor(lineId, lineElement) {
        // A part of a line over two months has the line's id and "-seg-…".
        // Without this, such a line could not be selected, so not deleted.
        lineId = String(lineId).replace(/-seg-\d+-\d+$/, '');
        const line = freeformLines.find(l => l.id === lineId);
        if (!line) return;

        deselectElement();
        selectedElements.push({ type: 'line', id: lineId, element: lineElement });
        lineElement.classList.add('selected');
        container.classList.add('has-selection');

        const toolbar = container.querySelector('.plan-line-toolbar');

        // Position toolbar centered above the element
        const rect = rectOf(lineElement);
        const containerRect = rectOf(container);
        const toolbarWidth = 280; // Approximate line toolbar width

        // Center horizontally above the element
        const elementCenterX = rect.left - containerRect.left + rect.width / 2;
        let leftPos = elementCenterX - toolbarWidth / 2;
        // Ensure toolbar stays within bounds
        const maxLeft = containerRect.width - toolbarWidth - 8;
        leftPos = Math.max(8, Math.min(leftPos, maxLeft));

        toolbar.style.left = leftPos + 'px';
        toolbar.style.top = Math.max(8, rect.top - containerRect.top - 12) + 'px';

        toolbar.classList.remove('hidden');

        // Update label field
        const labelField = container.querySelector('.plan-line-label-field');
        if (labelField) {
            labelField.value = line.label || '';
            // Remove old listener and add new one
            labelField.onchange = null;
            labelField.oninput = () => {
                line.label = labelField.value.trim();
                // Update the label element in the line container
                const lineContainer = canvasLayer.querySelector(`.plan-note-line-container[data-line-id="${lineId}"]`);
                if (lineContainer) {
                    const labelEl = lineContainer.querySelector('.plan-line-label');
                    if (labelEl) {
                        labelEl.textContent = line.label;
                        if (line.label) {
                            labelEl.classList.remove('empty');
                        } else {
                            labelEl.classList.add('empty');
                        }
                    }
                }
                container.querySelectorAll(`[data-week-line-id="${lineId}"] .plan-week-line-label`).forEach((el) => {
                    el.textContent = line.label;
                });
                saveData();
            };
        }

        // Update color picker
        const colorPicker = container.querySelector('.plan-line-color-picker');
        const colorIndicator = container.querySelector('.plan-line-color-indicator');
        if (colorPicker) colorPicker.value = line.color || '#333333';
        if (colorIndicator) colorIndicator.style.background = line.color || '#333333';

        // Update width select
        const widthSelect = container.querySelector('.plan-line-width-select');
        if (widthSelect) widthSelect.value = line.width || 8;
    }

    // Deselect all selected elements and hide toolbars
    function deselectElement() {
        clearSelectedCalendarEvent();
        selectedElements.forEach(sel => {
            sel.element.classList.remove('selected');

            if (sel.type === 'note') {
                sel.element.setAttribute('contenteditable', 'false');
                const note = freeformNotes.find(n => n.id === sel.id);
                if (note) {
                    note.html = sel.element.innerHTML;
                    note.text = sel.element.textContent.trim();
                }
            }

            // Remove selected class from line containers (hides handles)
            if (sel.type === 'line') {
                const lineContainer = sel.element.closest('.plan-note-line-container');
                if (lineContainer) lineContainer.classList.remove('selected');
            }
        });

        if (selectedElements.length > 0) {
            saveData();
        }
        selectedElements = [];

        container.classList.remove('has-selection');
        container.querySelector('.plan-note-toolbar')?.classList.add('hidden');
        container.querySelector('.plan-line-toolbar')?.classList.add('hidden');
    }

    // Delete all selected elements
    function deleteSelectedElement() {
        if (selectedElements.length === 0) return;

        pushHistory();

        selectedElements.forEach(sel => {
            if (sel.type === 'note') {
                freeformNotes = freeformNotes.filter(n => n.id !== sel.id);
                sel.element.remove();
            } else if (sel.type === 'line') {
                freeformLines = freeformLines.filter(l => l.id !== sel.id);
                const containerEl = sel.element.closest('.plan-note-line-container');
                if (containerEl) containerEl.remove();
                else sel.element.remove();
            }
        });

        saveData();
        selectedElements = [];
        container.classList.remove('has-selection');
        container.querySelector('.plan-note-toolbar')?.classList.add('hidden');
        container.querySelector('.plan-line-toolbar')?.classList.add('hidden');
        // The element that was kept with the selection can be an old one, from
        // before a re-draw, and a line over two months is drawn in parts. The
        // data is right now, so draw from the data.
        renderFreeformElements();
    }

    function setupEventListeners() {
        container.querySelectorAll('.plan-view-mode-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                setCalendarViewMode(btn.dataset.view);
            });
        });

        const goalAddBtn = container.querySelector('.plan-week-goal-add-btn');
        const goalSaveBtn = container.querySelector('.plan-week-goal-save-btn');
        const goalCancelBtn = container.querySelector('.plan-week-goal-cancel-btn');
        const goalTextInput = container.querySelector('.plan-week-goal-text-input');
        const goalAssigneeSelect = container.querySelector('.plan-week-goal-assignee-select');

        goalAddBtn?.addEventListener('click', () => {
            const form = container.querySelector('.plan-week-goal-form');
            if (form?.classList.contains('hidden') || editingGoalId) {
                showWeekGoalForm();
            } else {
                hideWeekGoalForm();
            }
        });

        goalSaveBtn?.addEventListener('click', saveWeekGoalFromForm);

        goalCancelBtn?.addEventListener('click', hideWeekGoalForm);

        goalTextInput?.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                saveWeekGoalFromForm();
            } else if (event.key === 'Escape') {
                hideWeekGoalForm();
            }
        });

        // "Add a person…" opens a box for the name. The host adds the person to
        // its people list, and the menu then has that person picked.
        const goalPersonInput = container.querySelector('.plan-week-goal-person-input');
        goalAssigneeSelect?.addEventListener('change', () => {
            if (goalAssigneeSelect.value !== GOAL_ADD_PERSON_VALUE) {
                hideGoalPersonInput();
                return;
            }
            goalPersonInput?.classList.remove('hidden');
            goalPersonInput?.focus();
        });
        goalPersonInput?.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                void addGoalPersonFromInput();
            } else if (event.key === 'Escape') {
                event.stopPropagation();
                hideGoalPersonInput();
                if (goalAssigneeSelect) goalAssigneeSelect.value = '';
            }
        });

        // Scroll 3 months to the left / navigate previous week
        container.querySelector('.plan-prev-period-btn').addEventListener('click', () => {
            if (calendarViewMode === 'week') {
                hideWeekGoalForm();
                weekStartDate = addDays(weekStartDate, -weekVisibleDays());
                renderCalendar();
                renderFreeformElements();
                updatePeriodDisplay();
                renderWeekGoals();
                // The hours stay where they were: another week, the same time of day.
                requestAnimationFrame(updateWeekHeadCover);
                return;
            }

            const scrollAmount = COLUMN_WIDTH * 3;
            calendarContainer.scrollBy({ left: -scrollAmount, behavior: 'smooth' });
        });

        // Scroll 3 months to the right / navigate next week
        container.querySelector('.plan-next-period-btn').addEventListener('click', () => {
            if (calendarViewMode === 'week') {
                hideWeekGoalForm();
                weekStartDate = addDays(weekStartDate, weekVisibleDays());
                renderCalendar();
                renderFreeformElements();
                updatePeriodDisplay();
                renderWeekGoals();
                // The hours stay where they were: another week, the same time of day.
                requestAnimationFrame(updateWeekHeadCover);
                return;
            }

            const scrollAmount = COLUMN_WIDTH * 3;
            calendarContainer.scrollBy({ left: scrollAmount, behavior: 'smooth' });
        });

        // Go to today button
        container.querySelector('.plan-today-btn')?.addEventListener('click', () => {
            const today = new Date();

            if (calendarViewMode === 'week') {
                hideWeekGoalForm();
                weekStartDate = weekStartFor(today);
                renderCalendar();
                renderFreeformElements();
                updatePeriodDisplay();
                renderWeekGoals();
                requestAnimationFrame(() => scrollWeekViewToTop());
                return;
            }

            const todayMonth = today.getMonth();
            const todayYear = today.getFullYear();

            // Find today's month column
            const todayCol = container.querySelector(`.plan-month-column[data-month="${todayMonth}"][data-year="${todayYear}"]`);

            if (todayCol) {
                // Scroll to put today's column at far left (like app's opening position)
                scrollMonthsTo(todayMonth, todayYear, 'smooth', true);
            } else {
                // Today's column not in DOM, re-render with past buffer and scroll to today
                resetMonthsRangeToToday();
                renderCalendar();
                renderFreeformElements();
                scrollMonthsTo(todayMonth, todayYear, 'auto', true);
            }
        });

        // Update period display and handle infinite loading as user scrolls
        lastMonthScrollLeft = calendarContainer.scrollLeft;

        // Not passive: the week view takes the sideways scroll for itself.
        calendarContainer.addEventListener('wheel', onWeekWheel, { passive: false });
        calendarContainer.addEventListener('pointerdown', onWeekTouchStart, { passive: true });
        calendarContainer.addEventListener('pointermove', onWeekTouchMove, { passive: true });
        // On the document: over a message or a menu it is not on a day before.
        document.addEventListener('pointermove', noteLastPointer, { passive: true, capture: true });
        calendarContainer.addEventListener('pointerup', onWeekTouchEnd);
        calendarContainer.addEventListener('pointercancel', onWeekTouchEnd);
        setupDayDoubleClick();
        setupDayMenu();
        setupWeekPress();

        calendarContainer.addEventListener('scroll', updateWeekHeadCover, { passive: true });
        calendarContainer.addEventListener('scroll', () => {
            clearTimeout(scrollTimeout);
            // Canvas scrolls with content naturally, no need to re-render lines

            scrollTimeout = window.setTimeout(() => {
                updatePeriodDisplay();

                if (calendarViewMode === 'week') return;

                // Only check for loading more months if horizontal scroll changed
                const currentScrollLeft = calendarContainer.scrollLeft;
                if (currentScrollLeft !== lastMonthScrollLeft) {
                    console.log('[Plan] Horizontal scroll changed:', lastMonthScrollLeft, '->', currentScrollLeft);
                    lastMonthScrollLeft = currentScrollLeft;
                    checkAndLoadMoreMonths();
                }
            }, 100);
        });
    }

    // Check scroll position and load more months if near edge
    function checkAndLoadMoreMonths() {
        const grid = container.querySelector('.plan-calendar-grid');
        const scrollLeft = calendarContainer.scrollLeft;
        const scrollRight = scrollLeft + calendarContainer.clientWidth;
        const totalWidth = grid.scrollWidth;

        const LOAD_THRESHOLD = COLUMN_WIDTH * 3; // Load more when within 3 columns of edge
        const MONTHS_TO_ADD = 6;

        // Near right edge - append more months
        if (scrollRight > totalWidth - LOAD_THRESHOLD) {
            appendMonths(MONTHS_TO_ADD);
        }

        // Near left edge - prepend more months
        if (scrollLeft < LOAD_THRESHOLD) {
            prependMonths(MONTHS_TO_ADD);
        }
    }

    // Append months to the right
    function appendMonths(count) {
        const grid = container.querySelector('.plan-calendar-grid');
        const lastCol = grid.querySelector('.plan-month-column:last-child');
        if (!lastCol) return;

        let month = parseInt(lastCol.dataset.month) + 1;
        let year = parseInt(lastCol.dataset.year);

        if (month > 11) { month = 0; year++; }

        for (let i = 0; i < count; i++) {
            grid.appendChild(createMonthColumn(month, year));
            month++;
            if (month > 11) { month = 0; year++; }
        }

        // Update grid template
        const colCount = grid.querySelectorAll('.plan-month-column').length;
        monthsDrawn = colCount;
        grid.style.gridTemplateColumns = `repeat(${colCount}, 240px)`;
    }

    // Prepend months to the left
    function prependMonths(count) {
        const grid = container.querySelector('.plan-calendar-grid');
        const firstCol = grid.querySelector('.plan-month-column:first-child');
        if (!firstCol) return;

        let month = parseInt(firstCol.dataset.month) - 1;
        let year = parseInt(firstCol.dataset.year);

        if (month < 0) { month = 11; year--; }

        // Save current scroll position and width so prepending keeps the same month in place
        const oldScrollLeft = calendarContainer.scrollLeft;
        const oldScrollWidth = grid.scrollWidth;

        for (let i = 0; i < count; i++) {
            grid.insertBefore(createMonthColumn(month, year), grid.firstChild);
            month--;
            if (month < 0) { month = 11; year--; }
        }

        // Update grid template
        const colCount = grid.querySelectorAll('.plan-month-column').length;
        monthsDrawn = colCount;
        grid.style.gridTemplateColumns = `repeat(${colCount}, 240px)`;

        // Adjust scroll position to maintain visual position
        const addedWidth = grid.scrollWidth - oldScrollWidth;
        calendarContainer.scrollLeft = oldScrollLeft + addedWidth;
        lastMonthScrollLeft = calendarContainer.scrollLeft;

        // Re-render freeform elements since their screen positions have changed
        // With date-relative coordinates, lines will automatically render in correct positions
        renderFreeformElements();

        // Update start tracking
        startMonth = month + 1;
        if (startMonth > 11) { startMonth = 0; startYear = year + 1; }
        else startYear = year;
    }

    // ------------------------------------------------------------------
    // The menu of a day: a right click on an empty place of a day.
    //
    // "Add task" is there when the host can make a task. "Add note" and "Draw
    // a line" do what a click and a drag do in the months view, for a reader
    // who does not know those. The week view has no rows to write on, so a
    // note or a line there is made from a small text box in the day's row
    // over the hours, and shows in that row. A right click on a thing that is
    // there already keeps the menu of the app or the browser.
    // ------------------------------------------------------------------
    let dayMenuEl = null;

    function closeDayMenu() {
        dayMenuEl?.remove();
        dayMenuEl = null;
        document.removeEventListener('pointerdown', onDayMenuOutside, true);
        document.removeEventListener('keydown', onDayMenuKey, true);
        calendarContainer?.removeEventListener('scroll', closeDayMenu);
    }

    function onDayMenuOutside(event) {
        if (dayMenuEl && !dayMenuEl.contains(event.target)) closeDayMenu();
    }

    function onDayMenuKey(event) {
        if (event.key === 'Escape') {
            event.stopPropagation();
            closeDayMenu();
        }
    }

    function openDayMenu(clientX, clientY, items) {
        closeDayMenu();
        const menu = document.createElement('div');
        menu.className = 'plan-day-menu';
        menu.setAttribute('role', 'menu');
        items.forEach((item) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'plan-day-menu-item';
            button.setAttribute('role', 'menuitem');
            button.innerHTML = item.icon;
            button.appendChild(document.createTextNode(item.label));
            button.addEventListener('click', () => {
                closeDayMenu();
                item.run();
            });
            menu.appendChild(button);
        });
        container.appendChild(menu);
        dayMenuEl = menu;
        // Inside the window: the menu opens to the left or upwards near an edge.
        const rect = rectOf(menu);
        const zoom = zoomInfo().zoom;
        menu.style.left = `${Math.max(8, Math.min(clientX, window.innerWidth / zoom - rect.width - 8))}px`;
        menu.style.top = `${Math.max(8, Math.min(clientY, window.innerHeight / zoom - rect.height - 8))}px`;
        document.addEventListener('pointerdown', onDayMenuOutside, true);
        document.addEventListener('keydown', onDayMenuKey, true);
        calendarContainer.addEventListener('scroll', closeDayMenu);
        menu.querySelector('button')?.focus();
    }

    // ------------------------------------------------------------------
    // The card of a goal: its words, who it is for, and the tasks it is
    // linked to. It opens under the day's name for a new goal, and beside a
    // goal for a change. Enter, Done or a press elsewhere keeps it. Escape
    // leaves things as they were. No words and no goal before: nothing is made.
    // ------------------------------------------------------------------
    let goalEditorEl = null;
    let closeGoalEditorNow = null;

    function closeGoalEditor(save) {
        if (closeGoalEditorNow) closeGoalEditorNow(save);
    }

    function openGoalEditor({ goal, dateKey, anchorEl }) {
        closeGoalEditor(true);
        closeDayMenu();
        const da = currentLanguage === 'da';
        const draft = {
            text: goal ? goal.text : '',
            assignees: goal
                ? goalAssigneeIds(goal)
                : (findGoalPerson(mePersonId) ? [String(mePersonId)] : []),
            taskIds: goal && Array.isArray(goal.taskIds) ? [...goal.taskIds] : [],
        };
        let searchOpen = false;
        let query = '';
        let listTab = null; // the list whose tasks show, or null for every list

        const card = document.createElement('div');
        card.className = 'plan-goal-editor';
        card.setAttribute('role', 'dialog');
        card.innerHTML = `
            <input type="text" class="plan-goal-editor-text" placeholder="${da ? 'Et mål for dagen…' : 'A goal for the day…'}">
            <div class="plan-goal-editor-row">
                <button type="button" class="plan-goal-editor-person"></button>
                <button type="button" class="plan-goal-editor-link">+ ${da ? 'Tilknyt opgave' : 'Link task'}</button>
            </div>
            <div class="plan-goal-editor-people hidden"></div>
            <div class="plan-goal-editor-linked"></div>
            <div class="plan-goal-editor-search hidden">
                <input type="text" class="plan-goal-editor-query" placeholder="${da ? 'Søg i opgaver…' : 'Search tasks…'}">
                <div class="plan-goal-editor-tabs"></div>
                <div class="plan-goal-editor-results"></div>
            </div>
            <div class="plan-goal-editor-foot">
                <button type="button" class="plan-goal-editor-delete${goal ? '' : ' hidden'}">${da ? 'Slet mål' : 'Delete goal'}</button>
                <button type="button" class="plan-goal-editor-done">${da ? 'Færdig' : 'Done'}</button>
            </div>`;
        const textInput = card.querySelector('.plan-goal-editor-text');
        const personBtn = card.querySelector('.plan-goal-editor-person');
        const peopleBox = card.querySelector('.plan-goal-editor-people');
        const linkedBox = card.querySelector('.plan-goal-editor-linked');
        const searchBox = card.querySelector('.plan-goal-editor-search');
        const queryInput = card.querySelector('.plan-goal-editor-query');
        const tabsBox = card.querySelector('.plan-goal-editor-tabs');
        const resultsBox = card.querySelector('.plan-goal-editor-results');
        textInput.value = draft.text;

        const draftPeople = () => draft.assignees.map((id) => findGoalPerson(id)).filter(Boolean);

        const drawPerson = () => {
            personBtn.innerHTML = '';
            const people = draftPeople();
            if (people.length) {
                personBtn.appendChild(goalPersonDots(people));
                personBtn.appendChild(document.createTextNode(
                    people.length === 1
                        ? shortGoalPersonName(people[0])
                        : `${people.length} ${da ? 'personer' : 'people'}`
                ));
            } else {
                personBtn.textContent = da ? 'Tildel' : 'Assign';
            }
            personBtn.classList.toggle('is-set', people.length > 0);
        };

        // Add a person to the goal, or take that person off it again.
        const togglePerson = (id) => {
            const key = String(id);
            draft.assignees = draft.assignees.includes(key)
                ? draft.assignees.filter((other) => other !== key)
                : [...draft.assignees, key];
            drawPerson();
        };

        const drawPeople = () => {
            peopleBox.innerHTML = '';
            const option = (label, id, dot) => {
                const b = document.createElement('button');
                b.type = 'button';
                const on = id === null
                    ? draft.assignees.length === 0
                    : draft.assignees.includes(String(id));
                b.className = 'plan-goal-editor-option' + (on ? ' is-on' : '');
                if (dot) b.appendChild(dot);
                b.appendChild(document.createTextNode(label));
                b.addEventListener('click', () => {
                    // A goal can be for several people, so the list stays open
                    // and each name goes on or off. "No one" clears it.
                    if (id === null) {
                        draft.assignees = [];
                        peopleBox.classList.add('hidden');
                        drawPerson();
                        return;
                    }
                    togglePerson(id);
                    drawPeople();
                });
                peopleBox.appendChild(b);
            };
            goalPeople.forEach((person) => option(person.name, person.id, goalPersonDot(person)));
            option(da ? 'Ingen' : 'No one', null, null);
            if (addGoalPerson) {
                const add = document.createElement('input');
                add.type = 'text';
                add.className = 'plan-goal-editor-add-person';
                add.placeholder = da ? 'Ny person…' : 'New person…';
                add.addEventListener('keydown', async (event) => {
                    event.stopPropagation();
                    if (event.key === 'Escape') { peopleBox.classList.add('hidden'); return; }
                    if (event.key !== 'Enter' || !add.value.trim()) return;
                    add.disabled = true;
                    const person = await Promise.resolve(addGoalPerson(add.value.trim())).catch(() => null);
                    if (person && person.id) {
                        if (!goalPeople.some((p) => p.id === String(person.id))) {
                            goalPeople.push(toGoalPerson(person));
                        }
                        if (!draft.assignees.includes(String(person.id))) {
                            draft.assignees = [...draft.assignees, String(person.id)];
                        }
                    }
                    peopleBox.classList.add('hidden');
                    drawPerson();
                });
                peopleBox.appendChild(add);
            }
        };

        const drawLinked = () => {
            linkedBox.innerHTML = '';
            draft.taskIds.forEach((id) => {
                const task = linkableTasks.find((t) => t.id === id);
                if (!task) return;
                const row = document.createElement('div');
                row.className = 'plan-goal-editor-linked-task' + (task.completed ? ' is-done' : '');
                const name = document.createElement('span');
                name.textContent = task.name;
                name.title = task.listName ? `${task.listName}: ${task.name}` : task.name;
                const off = document.createElement('button');
                off.type = 'button';
                off.textContent = '×';
                off.title = da ? 'Fjern tilknytning' : 'Take the link away';
                off.addEventListener('click', () => {
                    draft.taskIds = draft.taskIds.filter((other) => other !== id);
                    drawLinked();
                    drawResults();
                });
                row.appendChild(name);
                row.appendChild(off);
                linkedBox.appendChild(row);
            });
        };

        // The search of the focus window: with no words, one list at a time from
        // a row of tabs that say how many open tasks each list has. With words,
        // the hits of every list, under the name of their list, and the tabs say
        // how many hits each list has.
        const drawResults = () => {
            const words = query.trim().toLowerCase();
            const open = linkableTasks.filter((t) => !t.completed);
            const hits = words ? open.filter((t) => t.name.toLowerCase().includes(words)) : open;
            const noList = da ? 'Ingen liste' : 'No list';
            const byList = new Map();
            hits.forEach((t) => {
                const key = t.listName || noList;
                if (!byList.has(key)) byList.set(key, []);
                byList.get(key).push(t);
            });
            const names = [...byList.keys()];
            if (listTab && !byList.has(listTab)) listTab = null;
            if (!words && !listTab) listTab = names[0] || null;

            tabsBox.innerHTML = '';
            names.forEach((name) => {
                const tab = document.createElement('button');
                tab.type = 'button';
                tab.className = 'plan-goal-editor-tab' + (listTab === name ? ' is-on' : '');
                tab.textContent = `${name} ${byList.get(name).length}`;
                tab.addEventListener('click', () => {
                    listTab = listTab === name && words ? null : name;
                    drawResults();
                });
                tabsBox.appendChild(tab);
            });

            resultsBox.innerHTML = '';
            const shown = listTab ? [listTab] : names;
            if (shown.length === 0) {
                const none = document.createElement('div');
                none.className = 'plan-goal-editor-none';
                none.textContent = linkableTasks.length === 0
                    ? (da ? 'Ingen opgaver at tilknytte her.' : 'No tasks to link here.')
                    : (da ? 'Ingen opgaver fundet.' : 'No tasks found.');
                resultsBox.appendChild(none);
            }
            shown.forEach((name) => {
                if (!listTab) {
                    const head = document.createElement('div');
                    head.className = 'plan-goal-editor-group';
                    head.textContent = name;
                    resultsBox.appendChild(head);
                }
                byList.get(name).slice(0, 40).forEach((task) => {
                    const linked = draft.taskIds.includes(task.id);
                    const row = document.createElement('button');
                    row.type = 'button';
                    row.className = 'plan-goal-editor-result' + (linked ? ' is-on' : '');
                    row.textContent = task.name;
                    row.addEventListener('click', () => {
                        draft.taskIds = linked ? draft.taskIds.filter((id) => id !== task.id) : [...draft.taskIds, task.id];
                        drawLinked();
                        drawResults();
                    });
                    resultsBox.appendChild(row);
                });
            });
        };

        const finish = (save) => {
            if (!goalEditorEl) return;
            document.removeEventListener('pointerdown', onOutside, true);
            calendarContainer.removeEventListener('scroll', onScroll);
            card.remove();
            if (pickGoalPerson) pickGoalPerson(null);
            container.querySelector('.plan-calendar-grid')?.classList.remove('has-goal-card');
            goalEditorEl = null;
            closeGoalEditorNow = null;
            editingGoalId = null;
            const text = textInput.value.trim();
            if (save && text) {
                if (goal) {
                    goal.text = text;
                    setGoalAssignees(goal, draft.assignees);
                    goal.taskIds = draft.taskIds;
                } else {
                    const made = { id: createGoalId(), text, dateKey, taskIds: draft.taskIds };
                    setGoalAssignees(made, draft.assignees);
                    goalsOfWeek(weekKeyForDate(parseDateKey(dateKey))).push(made);
                }
                saveWeekGoals();
            }
            renderWeekGoals();
        };
        // The host's people menu is not in the card, but a press in it is a
        // press for the card.
        const inHostPeople = (target) =>
            target instanceof Element && Boolean(target.closest('.assign-menu-portal-root'));
        const onOutside = (event) => { if (!card.contains(event.target) && !inHostPeople(event.target)) finish(true); };
        // A scroll of the calendar puts the card away, saved: its goal moved.
        // Not the scroll "+ Link task" makes to show its search, or it closes.
        let quietUntil = 0;
        const onScroll = () => {
            if (Date.now() < quietUntil) return;
            finish(true);
        };

        personBtn.addEventListener('click', () => {
            if (pickGoalPerson) {
                pickGoalPerson({
                    anchorEl: personBtn,
                    assigneeIds: [...draft.assignees],
                    // A host that knows one person only still reads this.
                    assigneeId: draft.assignees[0] || null,
                    onPick: (picked) => {
                        // A host of this script gives the whole list back. An
                        // older one gives one person, or nothing.
                        if (Array.isArray(picked)) {
                            draft.assignees = [...new Set(picked.filter(Boolean).map(String))];
                        } else {
                            draft.assignees = picked ? [String(picked)] : [];
                        }
                        drawPerson();
                    },
                    // "Edit people…" opens the host's people list over the
                    // page. The card keeps what it has and goes.
                    onLeave: () => finish(true),
                });
                return;
            }
            const show = peopleBox.classList.contains('hidden');
            if (show) drawPeople();
            peopleBox.classList.toggle('hidden', !show);
        });
        // "+ Link task" shows only once the goal has words: a goal with none
        // is not kept on Done, so the tasks linked to it were lost, and the
        // button seemed to do nothing. Cleared again, the search goes too;
        // the tasks stay linked for when words come back.
        const linkBtn = card.querySelector('.plan-goal-editor-link');
        const showLinkWhenNamed = () => {
            const named = textInput.value.trim() !== '';
            linkBtn.hidden = !named;
            if (!named && searchOpen) {
                searchOpen = false;
                searchBox.classList.add('hidden');
            }
        };
        textInput.addEventListener('input', showLinkWhenNamed);
        showLinkWhenNamed();
        linkBtn.addEventListener('click', () => {
            searchOpen = !searchOpen;
            searchBox.classList.toggle('hidden', !searchOpen);
            if (searchOpen) {
                quietUntil = Date.now() + 400;
                drawResults();
                queryInput.focus({ preventScroll: true });
            }
        });
        queryInput.addEventListener('input', () => {
            // The first letter looks in every list. With no words again, one list at a time.
            if (Boolean(query.trim()) !== Boolean(queryInput.value.trim())) listTab = null;
            query = queryInput.value;
            drawResults();
        });
        queryInput.addEventListener('keydown', (event) => {
            event.stopPropagation();
            if (event.key === 'Escape') { searchOpen = false; searchBox.classList.add('hidden'); textInput.focus(); }
        });
        textInput.addEventListener('keydown', (event) => {
            event.stopPropagation();
            if (event.key === 'Enter') finish(true);
            if (event.key === 'Escape') finish(false);
        });
        card.querySelector('.plan-goal-editor-done').addEventListener('click', () => finish(true));
        card.querySelector('.plan-goal-editor-delete').addEventListener('click', () => {
            const id = goal && goal.id;
            finish(false);
            if (id) removeWeekGoal(id);
        });
        card.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') { event.stopPropagation(); finish(false); }
        });
        ['mousedown', 'dblclick', 'click', 'contextmenu'].forEach((type) => {
            card.addEventListener(type, (event) => event.stopPropagation());
        });

        container.appendChild(card);
        // While the card is up, the row under the days' names stays open.
        container.querySelector('.plan-calendar-grid')?.classList.add('has-goal-card');
        goalEditorEl = card;
        closeGoalEditorNow = finish;
        if (goal) editingGoalId = goal.id;
        drawPerson();
        drawLinked();

        // Under the day's name, as wide as the day but not narrower than the
        // card needs, and inside the window.
        const zoom = zoomInfo().zoom;
        const at = rectOf(anchorEl);
        const width = Math.max(at.width, 280);
        card.style.width = `${width}px`;
        card.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth / zoom - width - 8))}px`;
        card.style.top = `${Math.min(at.top, window.innerHeight / zoom - 160)}px`;

        // After this press is over, so the press that opened the card does not close it.
        setTimeout(() => {
            document.addEventListener('pointerdown', onOutside, true);
            calendarContainer.addEventListener('scroll', onScroll);
        }, 0);
        // Without preventScroll the calendar scrolls to the box, and the
        // scroll puts the card away as soon as it opens.
        textInput.focus({ preventScroll: true });
        textInput.select();
    }

    function closeWeekTextBoxes() {
        container.querySelectorAll('.plan-week-inline-input').forEach((input) => input.blur());
        container.querySelectorAll('.plan-week-inline-input, .plan-week-block--writing').forEach((el) => el.remove());
    }


    // In the week view, a click gives a caret to write a note, and a drag
    // creates a calendar event: vertically down the hours for a timed event,
    // or horizontally across days in the all-day row for a multi-day all-day
    // event. Creating freeform lines is retired in the week view.
    function setupWeekPress() {
        calendarContainer.addEventListener('mousedown', (event) => {
            if (calendarViewMode !== 'week' || event.button !== 0 || isWeekGoalDragInProgress) return;
            const target = event.target;
            if (!target || !target.closest) return;
            if (target.closest(
                '.plan-week-block, .plan-week-allday-item, .plan-week-goal-pill, .plan-week-event, ' +
                '.plan-week-goals, .plan-week-day-goals, .plan-week-day-header, button, input'
            )) return;
            const col = target.closest('.plan-week-day-column');
            if (!col) return;
            // A text box is open: the press puts it away (it keeps its words
            // as it loses the caret), and does not open a new one where it
            // was. A new box at once read as the caret jumping to the click.
            if (container.querySelector('.plan-week-inline-input')) return;
            // A press elsewhere takes the mark and the menu away. The same
            // click then goes on to write where it was.
            if (selectedElements.length > 0 || selectedCalendarEvent) deselectElement();
            const startDay = col.dataset.dateKey;
            const startTime = findWeekTimeDropTarget(pointerX(event), pointerY(event));
            const startX = pointerX(event);
            const startY = pointerY(event);
            let drawing = false;
            let endMinutes = startTime ? startTime.minutes : null;
            let endDay = startDay;
            let eventGhost = null;

            // The days are shown as the event they will make: a bar in the
            // All-day row, drawn again only when the last day changes.
            let markedEnd = null;
            const markDays = (on) => {
                const key = on ? endDay : null;
                if (key === markedEnd) return;
                markedEnd = key;
                weekAllDayDrawing = on
                    ? { start: startDay <= endDay ? startDay : endDay, end: startDay <= endDay ? endDay : startDay }
                    : null;
                drawWeekAllDay();
            };

            const onMove = (moveEvent) => {
                const dx = pointerX(moveEvent) - startX;
                const dy = pointerY(moveEvent) - startY;
                if (!drawing && Math.hypot(dx, dy) < 6) return;
                drawing = true;
                moveEvent.preventDefault();
                if (!createEvent) return;
                if (startTime) {
                    const range = weekGridRange();
                    const rect = rectOf(startTime.grid);
                    const at = snapWeekMinutes(range.start + ((pointerY(moveEvent) - rect.top) / WEEK_VIEW_HOUR_HEIGHT) * 60);
                    endMinutes = Math.min(Math.max(at, range.start), range.end);
                    const from = Math.min(startTime.minutes, endMinutes);
                    const to = Math.min(
                        Math.max(Math.max(startTime.minutes, endMinutes), from + WEEK_BLOCK_SHORTEST_MINUTES),
                        range.end
                    );
                    if (!eventGhost) {
                        eventGhost = document.createElement('div');
                        eventGhost.className = 'plan-week-event-draft';
                        // In the last new event's colour from the start (see lastNewEventColour).
                        eventGhost.style.setProperty('--draft-color', lastNewEventColour());
                        const titleEl = document.createElement('div');
                        titleEl.className = 'plan-week-event-draft-title';
                        titleEl.textContent = tx('New Event', 'Ny begivenhed');
                        const label = document.createElement('div');
                        label.className = 'plan-week-event-draft-hours';
                        eventGhost.appendChild(titleEl);
                        eventGhost.appendChild(label);
                        startTime.grid.appendChild(eventGhost);
                    }
                    eventGhost.style.top = `${weekMinutesToTop(from)}px`;
                    eventGhost.style.height = `${Math.max(24, weekMinutesToTop(to) - weekMinutesToTop(from))}px`;
                    eventGhost.querySelector('.plan-week-event-draft-hours').textContent = formatWeekBlockHours(from, to);
                } else {
                    const under = findWeekDayRowTarget(pointerX(moveEvent), pointerY(moveEvent))
                        || findWeekTimeDropTarget(pointerX(moveEvent), pointerY(moveEvent));
                    if (under && under.dateKey) endDay = under.dateKey;
                    markDays(true);
                }
            };

            const onUp = () => {
                document.removeEventListener('mousemove', onMove);
                document.removeEventListener('mouseup', onUp);
                const ghostRect = eventGhost ? eventGhost.getBoundingClientRect() : null;
                eventGhost?.remove();
                markDays(false);
                if (startTime && drawing) {
                    if (!createEvent) return;
                    const from = Math.min(startTime.minutes, endMinutes);
                    const to = Math.min(
                        Math.max(Math.max(startTime.minutes, endMinutes), from + WEEK_BLOCK_SHORTEST_MINUTES),
                        weekGridRange().end
                    );
                    const colRect = rectOf(col);
                    const top = rectOf(startTime.grid).top + weekMinutesToTop(from);
                    const bottom = rectOf(startTime.grid).top + weekMinutesToTop(to);
                    createEvent({
                        dateKey: startDay,
                        endDateKey: startDay,
                        startMinutes: from,
                        endMinutes: to,
                        isAllDay: false,
                        anchor: ghostRect
                            ? { left: ghostRect.left, right: ghostRect.right, top: ghostRect.top, bottom: ghostRect.bottom }
                            : { left: toScreen(colRect.left), right: toScreen(colRect.right), top: toScreen(top), bottom: toScreen(bottom) },
                    });
                } else if (drawing && endDay !== startDay) {
                    if (!createEvent) return;
                    const first = startDay <= endDay ? startDay : endDay;
                    const last = startDay <= endDay ? endDay : startDay;
                    const rowEl = container.querySelector(`.plan-week-allday-row[data-date-key="${first}"]`) || col;
                    const r = rowEl.getBoundingClientRect();
                    createEvent({
                        dateKey: first,
                        endDateKey: last,
                        startMinutes: null,
                        endMinutes: null,
                        isAllDay: true,
                        anchor: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
                    });
                }
                // A click alone makes nothing. It used to start a note to
                // type in, which confused people; the notes made so far
                // stay, and can still be changed.
            };

            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
        });
    }

    function setupDayMenu() {
        const da = () => currentLanguage === 'da';
        const icon = (paths) => `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
        const ICON_TASK = icon('<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>');
        const ICON_EVENT = icon('<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>');

        calendarContainer.addEventListener('contextmenu', (event) => {
            const target = event.target;
            if (!target || !target.closest) return;
            if (target.closest(
                '.plan-note-text, .plan-note-line, .plan-line-label, .plan-line-handle, .plan-day-more, ' +
                '.plan-week-block, .plan-week-allday-item, .plan-week-goal-pill, .plan-week-event, ' +
                'button, input, textarea, [contenteditable="true"]'
            )) return;

            const items = [];
            if (calendarViewMode === 'week') {
                const col = target.closest('.plan-week-day-column');
                if (!col) return;
                const dateKey = col.dataset.dateKey;
                const time = findWeekTimeDropTarget(pointerX(event), pointerY(event));
                const colRect = rectOf(col);
                const top = time
                    ? rectOf(time.grid).top + weekMinutesToTop(time.minutes)
                    : pointerY(event) - 10;
                if (createEvent) {
                    items.push({
                        label: da() ? 'Tilføj begivenhed' : 'Add event',
                        icon: ICON_EVENT,
                        run: () => createEvent({
                            dateKey,
                            startMinutes: time ? time.minutes : null,
                            anchor: { left: toScreen(colRect.left), right: toScreen(colRect.right), top: toScreen(top), bottom: toScreen(top + 22) },
                        }),
                    });
                }
                if (createTask) {
                    items.push({
                        label: da() ? 'Tilføj opgave' : 'Add task',
                        icon: ICON_TASK,
                        run: () => (createEvent || createTask)({
                            dateKey,
                            startMinutes: time ? time.minutes : null,
                            initialKind: 'todo',
                            anchor: { left: toScreen(colRect.left), right: toScreen(colRect.right), top: toScreen(top), bottom: toScreen(top + 22) },
                        }),
                    });
                }
                if (copiedEvent && copyEvent) items.push(pasteItem({ dateKey, startMinutes: time ? time.minutes : null }));
            } else {
                const under = document.elementsFromPoint(event.clientX, event.clientY);
                const row = under.map((el) => el.closest && el.closest('.plan-day-row')).find(Boolean);
                if (!row || !row.dataset.dateKey) return;
                const dateKey = row.dataset.dateKey;
                const area = rectOf(row.querySelector('.plan-note-area') || row);
                if (createEvent) {
                    items.push({
                        label: da() ? 'Tilføj begivenhed' : 'Add event',
                        icon: ICON_EVENT,
                        run: () => createEvent({
                            dateKey,
                            startMinutes: null,
                            anchor: { left: toScreen(area.left), right: toScreen(area.right), top: toScreen(area.top), bottom: toScreen(area.bottom) },
                        }),
                    });
                }
                if (createTask) {
                    items.push({
                        label: da() ? 'Tilføj opgave' : 'Add task',
                        icon: ICON_TASK,
                        run: () => (createEvent || createTask)({
                            dateKey,
                            startMinutes: null,
                            initialKind: 'todo',
                            anchor: { left: toScreen(area.left), right: toScreen(area.right), top: toScreen(area.top), bottom: toScreen(area.bottom) },
                        }),
                    });
                }
                if (copiedEvent && copyEvent) items.push(pasteItem({ dateKey, startMinutes: null, inMonths: true }));
            }
            if (!items.length) return;
            event.preventDefault();
            openDayMenu(pointerX(event), pointerY(event), items);
        });
    }

    // A double click on a day asks the host for a new task on that day.
    //
    // Months view: a click on a day starts a note, so the first click of a
    // double click has put a note box there. An empty box is taken away, and
    // the task box of the host comes in its place. Week view: a double click
    // in the hours also gives the time, and one in the rows over the hours
    // gives the day alone. A double click on a thing that is there already (a
    // note, a highlight, a task, a goal, an event) is that thing's own.
    function setupDayDoubleClick() {
        calendarContainer.addEventListener('dblclick', (event) => {
            const openNew = createEvent || createTask;
            if (!openNew) return;
            const target = event.target;
            if (!target || !target.closest) return;
            if (target.closest(
                '.plan-note-text, .plan-note-line, .plan-line-label, .plan-line-handle, .plan-day-more, ' +
                '.plan-week-block:not(.plan-week-block--writing), .plan-week-allday-item, .plan-week-goal-pill, .plan-week-event, button'
            )) return;

            if (calendarViewMode === 'week') {
                const col = target.closest('.plan-week-day-column');
                if (!col) return;
                const writing = container.querySelector('.plan-week-inline-input');
                if (writing) {
                    if (writing.value.trim()) return; // the reader is writing a note
                    closeWeekTextBoxes();
                }
                const time = findWeekTimeDropTarget(pointerX(event), pointerY(event));
                const colRect = rectOf(col);
                const top = time
                    ? rectOf(time.grid).top + weekMinutesToTop(time.minutes)
                    : pointerY(event) - 10;
                event.preventDefault();
                openNew({
                    dateKey: col.dataset.dateKey,
                    startMinutes: time ? time.minutes : null,
                    isAllDay: !time,
                    // The Due row is the to-dos', as its "+ Add a task" is.
                    initialKind: target.closest('.plan-week-allday-row') ? 'todo' : 'event',
                    anchor: { left: toScreen(colRect.left), right: toScreen(colRect.right), top: toScreen(top), bottom: toScreen(top + 22) },
                });
                return;
            }

            const under = document.elementsFromPoint(event.clientX, event.clientY);
            const row = under.map((el) => el.closest && el.closest('.plan-day-row')).find(Boolean);
            if (!row || !row.dataset.dateKey) return;
            const noteBox = canvasLayer.querySelector('.plan-note-input-inline');
            if (noteBox) {
                if (noteBox.value.trim()) return; // the reader is writing a note
                // The box takes itself away when it loses the caret, and an
                // empty box saves nothing. Taking it away here too made an error.
                noteBox.blur();
                if (noteBox.isConnected) {
                    try { noteBox.remove(); } catch { /* it went by itself */ }
                }
            }
            const area = rectOf(row.querySelector('.plan-note-area') || row);
            event.preventDefault();
            openNew({
                dateKey: row.dataset.dateKey,
                startMinutes: null,
                initialKind: 'event',
                anchor: { left: toScreen(area.left), right: toScreen(area.right), top: toScreen(area.top), bottom: toScreen(area.bottom) },
            });
        });
    }

    /** The day of the Months view under a point of the window, or null. */
    function monthDayKeyAt(clientX, clientY) {
        const row = document.elementsFromPoint(clientX, clientY)
            .map(el => el.closest && el.closest('.plan-day-row'))
            .find(Boolean);
        return row && row.dataset.dateKey ? row.dataset.dateKey : null;
    }

    function setupCanvasInteraction() {
        calendarContainer.addEventListener('mousedown', e => {
            if (
                e.target.closest('.plan-note-text') ||
                e.target.closest('.plan-note-line') ||
                e.target.closest('.plan-line-handle') ||
                e.target.closest('.plan-line-label') ||
                e.target.closest('.plan-week-goal-pill') ||
                // A press in the box of a new note is for the box. Without this,
                // the second click of a double click made a second box, took the
                // first away under the pointer, and no double click came.
                e.target.closest('.plan-note-input-inline') ||
                e.target.closest('.plan-week-block') ||
                e.target.closest('.plan-week-allday-item') ||
                e.target.closest('.plan-week-goals') ||
                e.target.closest('.plan-week-day-goals') ||
                e.target.closest('.plan-week-day-header')
            ) {
                return;
            }

            if (isWeekGoalDragInProgress) return;

            // If something is selected, deselect it and don't create new content
            if (selectedElements.length > 0) {
                deselectElement();
                return;
            }
            // A selected calendar event loses its mark here, as in the week
            // view; the press goes on. Only Escape took the mark off before.
            if (selectedCalendarEvent) clearSelectedCalendarEvent();

            // The week view shows the days by the hour, and it has no day rows
            // to pin a note or a highlight to. A drag there made a grey bar that
            // went away on release, and could save a line with no dates. Notes
            // and highlights are made in the months view.
            if (calendarViewMode === 'week') return;

            // A note is being written. This press ends it (the box keeps its
            // words when it loses the caret), and that is all the press does:
            // it must not start a second note where it landed.

            let isDragging = false;

            // A drag over days makes an event for the whole of those days
            // (with a host that makes events). The days are marked as the
            // pointer goes. Lines are no longer drawn: a line was not an
            // event, and readers took it for one.
            const startDay = createEvent ? monthDayKeyAt(e.clientX, e.clientY) : null;
            if (startDay) {
                let endDay = startDay;
                // The days are shown as the event they will make: one bar.
                const markSpan = (on) => {
                    const first = startDay <= endDay ? startDay : endDay;
                    const last = startDay <= endDay ? endDay : startDay;
                    if (!on) {
                        drawMonthDraftSpan(null);
                        return;
                    }
                    // The colour of the calendar new events go to, as in
                    // the week view: not green first and the calendar's after.
                    drawMonthDraftSpan(first, last, tx('New Event', 'Ny begivenhed'),
                        lastNewEventColour());
                };
                const spanMove = ev => {
                    if (!isDragging && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return;
                    isDragging = true;
                    endDay = monthDayKeyAt(ev.clientX, ev.clientY) || endDay;
                    markSpan(true);
                };
                const spanUp = () => {
                    document.removeEventListener('mousemove', spanMove);
                    document.removeEventListener('mouseup', spanUp);
                    markSpan(false);
                    if (isDragging) {
                        const first = startDay <= endDay ? startDay : endDay;
                        const last = startDay <= endDay ? endDay : startDay;
                        const lastRow = container.querySelector(`.plan-day-row[data-date-key="${last}"]`);
                        const area = lastRow ? (lastRow.querySelector('.plan-note-area') || lastRow).getBoundingClientRect() : null;
                        createEvent({
                            dateKey: first,
                            endDateKey: last,
                            startMinutes: null,
                            endMinutes: null,
                            isAllDay: true,
                            anchor: area
                                ? { left: area.left, right: area.right, top: area.top, bottom: area.bottom }
                                : { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY },
                        });
                    }
                    // A click alone makes no note any more (see the week).
                };
                document.addEventListener('mousemove', spanMove);
                document.addEventListener('mouseup', spanUp);
            }
        });
    }

    function setupToolbarListeners() {
        // Undo and redo are the keys only: the bar has no buttons for them.

        // Calendar sync buttons
        const calendarAddBtn = container.querySelector('.plan-calendar-add-btn');
        const calendarSyncBtn = container.querySelector('.plan-calendar-sync-btn');
        if (calendarSyncBtn) {
            calendarSyncBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                // Asked for by hand: the feed is asked even if it told us to
                // wait — see the 429 wait in calendar-sync.js.
                void syncAllCalendars({ force: true });
            });
        }
        const calendarPopover = container.querySelector('.plan-calendar-popover');
        const calendarList = container.querySelector('.plan-calendar-list');
        const calendarPicker = container.querySelector('.plan-calendar-picker');
        const calendarSelect = container.querySelector('.plan-calendar-select');
        const calendarMenu = container.querySelector('.plan-calendar-menu');
        const calendarMenuList = container.querySelector('.plan-calendar-menu-list');
        const calendarSearch = container.querySelector('.plan-calendar-search');
        const calendarCount = container.querySelector('.plan-calendar-count');
        const calendarAddForm = container.querySelector('.plan-calendar-add-form');
        const calendarNameInput = container.querySelector('.plan-calendar-name-input');
        const calendarUrlInput = container.querySelector('.plan-calendar-url-input');
        const calendarAddSaveBtn = container.querySelector('.plan-calendar-add-save-btn');
        const calendarStatus = container.querySelector('.plan-calendar-status');

        /*
         * A host that offers the picker does not offer the address box.
         *
         * The box asks for a secret address, and the help beside it explains
         * where to copy one from. Both are about a way of adding a calendar
         * that this host does not use, so both go.
         */
        if (listCalendarChoices) {
            if (calendarAddForm) calendarAddForm.classList.add('hidden');
            if (calendarPicker) calendarPicker.classList.remove('hidden');
            const helpIconEl = calendarPopover && calendarPopover.querySelector('.plan-calendar-help-icon');
            if (helpIconEl) helpIconEl.classList.add('hidden');
        }

        /*
         * The dropdown of calendars to add.
         *
         * A press opens it and puts the caret in the search box, because the
         * reader who opens it means to find one. Escape and a press outside
         * put it away, and Enter takes the first calendar still to be added:
         * with nine of them, typing three letters and pressing Enter is the
         * whole job.
         */
        if (calendarSelect) {
            calendarSelect.addEventListener('click', (e) => {
                e.stopPropagation();
                if (calendarMenuIsOpen()) closeCalendarMenu();
                else openCalendarMenu();
            });
        }
        if (calendarSearch) {
            calendarSearch.addEventListener('input', () => renderCalendarMenu());
            calendarSearch.addEventListener('click', (e) => e.stopPropagation());
            calendarSearch.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    e.stopPropagation();
                    closeCalendarMenu();
                    return;
                }
                if (e.key !== 'Enter') return;
                e.preventDefault();
                const first = calendarMenuList
                    && calendarMenuList.querySelector('[data-pickable="true"]');
                if (first) first.click();
            });
        }


        /**
         * Give a calendar a colour, everywhere it shows.
         *
         * The chip in the toolbar and the row in this popover both set the
         * colour, so the work is in one place and neither can leave the
         * other behind.
         */
        function setCalendarColour(cal, newColour) {
            cal.fontColor = newColour;
            cal.lineColor = newColour;
            localStorage.setItem(CALENDARS_KEY, JSON.stringify(calendars));
            freeformNotes.filter(n => n.calendarId === cal.id).forEach(n => {
                n.fontColor = newColour;
            });
            freeformLines.filter(l => l.calendarId === cal.id).forEach(l => {
                l.color = newColour;
                l.fontColor = newColour;
            });
            saveData();
            renderFreeformElements();
            renderCalendarToggles();
        }

        /** What a calendar's row says underneath its name. */
        function calendarItemDetail(cal) {
            if (calendarErrors[cal.id] && calendarNeedsSignIn(cal)) {
                return tx(`Google needs ${cal.accountEmail || 'this account'} to sign in again.`,
                    `Google skal have ${cal.accountEmail || 'denne konto'} til at logge ind igen.`);
            }
            if (calendarErrors[cal.id]) return calendarErrors[cal.id];
            if (cal.kind === 'google') return cal.accountEmail || '';
            return cal.url ? cal.url.substring(0, 40) + '...' : '';
        }

        /*
          A Google calendar that cannot be read because its account is no
          longer signed in: its row says so and has a button to sign in
          again. A calendar kept on this Mac signs in here; a team calendar
          signs in on the Planner, in the browser (onReconnectGoogleAccount).
        */
        function calendarNeedsSignIn(cal) {
            const problem = calendarErrors[cal.id];
            if (!problem || cal.kind !== 'google') return false;
            return /not connected|connect google|sign in|invalid_grant|unauthor|expired|revoked|401/i.test(problem);
        }

        function calendarSignInAction(cal) {
            if (!calendarNeedsSignIn(cal)) return null;
            if (cal.private === true) return connectGoogleCalendar ? () => connectGoogleCalendar() : null;
            if (reconnectGoogleAccount && cal.accountEmail) return () => reconnectGoogleAccount(cal.accountEmail);
            return null;
        }

        function calendarSignInButton(cal) {
            const run = calendarSignInAction(cal);
            if (!run) return null;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'plan-calendar-signin-btn';
            const idle = tx('Sign in to Google again', 'Log ind på Google igen');
            button.textContent = idle;
            button.addEventListener('click', async (e) => {
                e.stopPropagation();
                button.disabled = true;
                button.textContent = cal.private === true
                    ? tx('Opening Google…', 'Åbner Google…')
                    : tx('Finish in your browser…', 'Gør det færdigt i din browser…');
                try {
                    await run();
                    if (cal.private === true) {
                        if (syncCalendarsNow) await syncCalendarsNow();
                        return;
                    }
                    // The sign-in ends in the browser: read the calendars
                    // again when the reader comes back to this window.
                    const again = () => {
                        window.removeEventListener('focus', again);
                        if (syncCalendarsNow) syncCalendarsNow();
                    };
                    window.addEventListener('focus', again);
                } catch (err) {
                    console.warn('[Plan] Google sign-in failed:', err);
                    button.disabled = false;
                    button.textContent = idle;
                    // Said under the button: a press that did nothing
                    // looked broken.
                    let note = button.nextElementSibling;
                    if (!note || !note.classList.contains('plan-calendar-signin-error')) {
                        note = document.createElement('div');
                        note.className = 'plan-calendar-signin-error';
                        button.after(note);
                    }
                    const why = err && err.message ? err.message : String(err || '');
                    note.textContent = tx(`Could not sign in: ${why}`, `Kunne ikke logge ind: ${why}`);
                }
            });
            return button;
        }

        function removeCalendar(id) {
            calendars = calendars.filter(c => c.id !== id);
            delete calendarErrors[id];
            if (openColourFor === id) openColourFor = null;
            localStorage.setItem(CALENDARS_KEY, JSON.stringify(calendars));
            renderCalendarList();
            renderCalendarMenu();
            updateCalendarCount();
            syncAllCalendars(); // Re-sync to update events
        }

        /** Which calendar's colours are out, by id. One at a time. */
        let openColourFor = null;

        /**
         * A row for something the board draws that is not a calendar.
         *
         * No Remove: the application deadlines come from another tab and
         * belong to it. They can be shown or hidden here, and that is all.
         */
        function boardSourceRow(source) {
            const item = document.createElement('div');
            item.className = 'plan-calendar-item';

            const top = document.createElement('div');
            top.className = 'plan-calendar-item-top';

            const swatch = document.createElement('span');
            swatch.className = 'plan-calendar-item-swatch is-still';
            swatch.style.background = source.colour || '#d4605a';
            item.classList.add('plan-calendar-source');

            const info = document.createElement('div');
            info.className = 'plan-calendar-item-info';
            const name = document.createElement('span');
            name.className = 'plan-calendar-item-name';
            name.textContent = source.name;
            const detail = document.createElement('span');
            detail.className = 'plan-calendar-item-url';
            detail.textContent = source.detail || '';
            info.append(name, detail);

            const on = source.shown !== false;
            const toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.className = 'plan-calendar-switch' + (on ? ' is-on' : '');
            toggle.setAttribute('role', 'switch');
            toggle.setAttribute('aria-checked', String(on));
            toggle.setAttribute('aria-label', source.name);
            toggle.title = on ? tx('Hide from the calendar', 'Skjul i kalenderen') : tx('Show on the calendar', 'Vis i kalenderen');
            toggle.addEventListener('click', (e) => {
                e.stopPropagation();
                const next = source.shown === false;
                source.shown = next;
                renderCalendarList();
                Promise.resolve(toggleBoardSource && toggleBoardSource(source.id, next))
                    .catch((err) => {
                        console.warn('[Plan] Could not change that setting:', err);
                        // It did not take, so the row should not say it did.
                        source.shown = !next;
                        renderCalendarList();
                    });
            });

            top.append(swatch, info, toggle);
            item.appendChild(top);
            return item;
        }

        /**
         * Show only the events marked for the board ("dh-to-do" at the
         * start of the description), or everything the calendar holds, in
         * one view ('months' or 'week'). The settings list and a chip's
         * menu both set it here.
         */
        function setCalendarShowAll(cal, view, showAll) {
            if (calendarShowsAll(cal, view) === showAll) return;
            const readAllBefore = calendarReadsAll(cal);
            if (view === 'week') {
                cal.showAllWeek = showAll;
            } else {
                // The week follows the months until it is set, so it is set
                // now, to what it shows: a change to the months is not one
                // to the week.
                if (typeof cal.showAllWeek !== 'boolean') cal.showAllWeek = calendarShowsAll(cal, 'week');
                cal.showAll = showAll;
            }
            localStorage.setItem(CALENDARS_KEY, JSON.stringify(calendars));
            renderCalendarList();
            if (calendarReadsAll(cal) !== readAllBefore) {
                // Asked again, because which events are read has changed
                // and the answer is not in what we kept.
                void syncAllCalendars({ force: true });
            } else {
                // The events are in hand; only what this view shows changed.
                renderFreeformElements();
            }
        }

        /** "Marked dh-to-do" or "All events", for one view. */
        function calendarShowChoices(cal, view, onChange) {
            const group = document.createElement('div');
            group.className = 'plan-calendar-show-group';
            const options = [
                {
                    words: tx('Marked only', 'Kun markerede'),
                    showAll: false,
                    title: tx('Only events whose description starts with dh-to-do', 'Kun begivenheder, hvis beskrivelse starter med dh-to-do'),
                },
                {
                    words: tx('All events', 'Alle begivenheder'),
                    showAll: true,
                    title: tx('Every event in this calendar', 'Alle begivenheder i denne kalender'),
                },
            ];
            const buttons = options.map(option => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'plan-calendar-show-choice';
                button.textContent = option.words;
                button.title = option.title;
                button.classList.toggle('is-on', calendarShowsAll(cal, view) === option.showAll);
                button.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const live = liveCalendar(cal);
                    setCalendarShowAll(live, view, option.showAll);
                    buttons.forEach((b, i) =>
                        b.classList.toggle('is-on', options[i].showAll === option.showAll));
                    if (onChange) onChange();
                });
                group.appendChild(button);
                return button;
            });
            return group;
        }

        /** Marked only, or everything the calendar holds, per view. */
        function calendarShowRow(cal) {
            const box = document.createElement('div');
            for (const [view, words] of [['months', tx('Months', 'Måneder')], ['week', tx('Week', 'Uge')]]) {
                const row = document.createElement('div');
                row.className = 'plan-calendar-item-show';
                const label = document.createElement('span');
                label.className = 'plan-calendar-item-show-label';
                label.textContent = words;
                row.append(label, calendarShowChoices(cal, view));
                box.appendChild(row);
            }
            return box;
        }

        /**
         * Whose calendar this is: it shows when that person is picked in
         * Me | Everyone, and "Everyone" here means it always shows. The
         * guess from the addresses is what is picked until one is set.
         */
        function calendarOwnerRow(cal) {
            const row = document.createElement('div');
            row.className = 'plan-calendar-item-show plan-calendar-item-owner';
            const label = document.createElement('span');
            label.className = 'plan-calendar-item-show-label';
            label.textContent = tx('Belongs to', 'Tilhører');
            const select = document.createElement('select');
            select.className = 'plan-calendar-owner-select';
            select.setAttribute('aria-label', label.textContent);
            select.title = tx(
                'On "Me", only your own calendars and the ones of everyone show.',
                'På "Mig" vises kun dine egne kalendere og dem, der er alles.',
            );
            const add = (value, words) => {
                const option = document.createElement('option');
                option.value = value;
                option.textContent = words;
                select.appendChild(option);
            };
            add('none', tx('Everyone (always shown)', 'Alle (vises altid)'));
            goalPeople.forEach((person) => add(person.id, person.name));
            select.value = calendarOwnerId(cal) || 'none';
            ['click', 'pointerdown', 'mousedown'].forEach((type) =>
                select.addEventListener(type, (e) => e.stopPropagation()));
            select.addEventListener('change', () => {
                cal.ownerId = select.value;
                localStorage.setItem(CALENDARS_KEY, JSON.stringify(calendars));
                saveData();
                renderFreeformElements();
            });
            row.append(label, select);
            return row;
        }

        /** Dark or light ink, the one that reads on this colour. */
        function inkOn(hex) {
            const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex));
            if (!m) return '#1e2d3e';
            const [r, g, b] = m.slice(1).map((part) => parseInt(part, 16));
            return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#1e2d3e' : '#ffffff';
        }

        /** The palette under a calendar, when its square has been pressed. */
        function calendarColourRow(cal) {
            const row = document.createElement('div');
            row.className = 'plan-calendar-item-colours';
            const label = document.createElement('span');
            label.className = 'plan-calendar-item-colours-label';
            label.textContent = tx('Colour', 'Farve');
            row.appendChild(label);
            const now = String(cal.fontColor || CALENDAR_DEFAULT_COLOUR).toLowerCase();
            let isPreset = false;
            for (const [colour, name] of CALENDAR_COLOURS) {
                const dot = document.createElement('button');
                dot.type = 'button';
                dot.className = 'plan-calendar-colour-choice';
                dot.title = name;
                if (now === colour.toLowerCase()) {
                    dot.classList.add('is-on');
                    isPreset = true;
                }
                // As the events show it (eventTint), so the dot is the
                // colour the reader gets.
                dot.style.background = eventTint(colour);
                dot.addEventListener('click', (e) => {
                    e.stopPropagation();
                    setCalendarColour(cal, colour);
                    renderCalendarList();
                });
                row.appendChild(dot);
            }
            // Any other colour, as the Blocker has it: a "+" that opens the
            // system's colour box. A colour that is not one of the eight
            // (also one saved before they were) shows here, as the one set.
            const custom = document.createElement('label');
            custom.className = 'plan-calendar-colour-choice plan-calendar-colour-custom';
            custom.title = tx('Custom colour', 'Egen farve');
            const plus = document.createElement('span');
            plus.className = 'plan-calendar-colour-plus';
            plus.textContent = '+';
            plus.setAttribute('aria-hidden', 'true');
            const input = document.createElement('input');
            input.type = 'color';
            input.setAttribute('aria-label', custom.title);
            input.value = isPreset ? CALENDAR_CUSTOM_START : now;
            const showCustom = (colour) => {
                custom.classList.add('is-on');
                custom.style.background = eventTint(colour);
                custom.style.setProperty('--ink', inkOn(colour));
            };
            if (!isPreset) showCustom(now);
            custom.addEventListener('click', (e) => e.stopPropagation());
            // While the colour box is open, only this row changes: a new
            // draw of the list would take the box away under the pointer.
            input.addEventListener('input', () => {
                row.querySelectorAll('.plan-calendar-colour-choice.is-on').forEach((el) => el.classList.remove('is-on'));
                showCustom(input.value);
                setCalendarColour(cal, input.value);
            });
            input.addEventListener('change', () => renderCalendarList());
            custom.append(plus, input);
            row.appendChild(custom);
            return row;
        }

        // The calendars on the board, with what each one is for and a way to
        // take it off again.
        function renderCalendarList() {
            if (!calendarList) return;
            calendarList.textContent = '';
            // What the board draws besides calendars has a section of its
            // own, under the calendars: it comes from other tabs.
            const sources = calendarPopover && calendarPopover.querySelector('.plan-calendar-sources');
            const sourceList = sources && sources.querySelector('.plan-calendar-source-list');
            if (sources && sourceList) {
                sources.classList.toggle('hidden', boardSources.length === 0);
                sourceList.textContent = '';
                for (const source of boardSources) sourceList.appendChild(boardSourceRow(source));
            }
            if (calendars.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'plan-calendar-empty';
                empty.textContent = listCalendarChoices
                    ? tx('No calendars yet. Pick one below.', 'Ingen kalendere endnu. Vælg en nedenfor.')
                    : tx('No calendars added yet', 'Ingen kalendere tilføjet endnu');
                calendarList.appendChild(empty);
                return;
            }
            // Built as elements, not as text: a calendar's name and the
            // address of its account come from elsewhere, and are shown, not
            // run.
            //
            // As in Apple's Calendar: the calendars under their account, each
            // with a box of its colour that shows or hides it. A press on the
            // row opens its settings under it: its colour, which events show,
            // and Remove.
            //
            // One heading for each account, in the order of their first
            // calendar; a drag changes the order inside an account.
            const groups = new Map();
            for (const cal of calendars) {
                const group = cal.kind === 'google' ? (cal.accountEmail || '') : tx('Other calendars', 'Andre kalendere');
                if (!groups.has(group)) groups.set(group, []);
                groups.get(group).push(cal);
            }
            const accounts = [];
            for (const [group, members] of groups) {
                const account = document.createElement('div');
                account.className = 'plan-calendar-account';
                account.dataset.sortKey = group;
                const head = document.createElement('div');
                head.className = 'plan-calendar-group';
                head.textContent = group;
                head.title = tx('Drag to move this account', 'Træk for at flytte denne konto');
                account.appendChild(head);
                const rows = members.map(cal => calendarRow(cal));
                rows.forEach(row => account.appendChild(row));
                makeSortable(rows, reorderCalendars);
                calendarList.appendChild(account);
                accounts.push(account);
            }
            // An account moves with its calendars, by its heading.
            makeSortable(accounts, order => {
                const next = order.flatMap(group => groups.get(group) || []);
                calendars.splice(0, calendars.length, ...next);
                saveCalendarOrder();
            }, '.plan-calendar-group');
        }

        /** Put the calendars of one account in the order given. */
        function reorderCalendars(ids) {
            const byId = new Map(calendars.map(c => [c.id, c]));
            const moved = new Set(ids);
            let next = 0;
            const order = calendars.map(c => (moved.has(c.id) ? byId.get(ids[next++]) : c));
            calendars.splice(0, calendars.length, ...order);
            saveCalendarOrder();
        }

        function saveCalendarOrder() {
            localStorage.setItem(CALENDARS_KEY, JSON.stringify(calendars));
            renderCalendarList();
            renderCalendarToggles();
            renderFreeformElements();
        }

        /** A calendar's row in the list, with its settings when open. */
        function calendarRow(cal) {
            const open = openColourFor === cal.id;
            const item = document.createElement('div');
            item.className = 'plan-calendar-item' + (open ? ' is-open' : '') +
                (cal.visible === false ? ' is-off' : '');
            item.dataset.id = cal.id;
            item.dataset.sortKey = cal.id;

            const top = document.createElement('div');
            top.className = 'plan-calendar-item-top';

            const box = document.createElement('button');
            box.type = 'button';
            box.className = 'plan-calendar-item-check';
            box.style.setProperty('--cal', eventTint(cal.fontColor || CALENDAR_DEFAULT_COLOUR));
            box.setAttribute('role', 'checkbox');
            box.setAttribute('aria-checked', String(cal.visible !== false));
            box.title = cal.visible === false ? tx('Show', 'Vis') : tx('Hide', 'Skjul');
            box.setAttribute('aria-label', `${box.title} ${cal.name || ''}`);
            box.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleCalendarShown(cal);
            });

            const info = document.createElement('div');
            info.className = 'plan-calendar-item-info';
            const name = document.createElement('span');
            name.className = 'plan-calendar-item-name';
            name.textContent = `${cal.emoji ? `${cal.emoji} ` : ''}${cal.name || tx('Unnamed', 'Uden navn')}`;
            info.appendChild(name);
            const problem = Boolean(calendarErrors[cal.id]);
            // Under the name only what the account's heading does not say.
            const detailWords = problem || cal.kind !== 'google' ? calendarItemDetail(cal) : '';
            const detail = document.createElement('span');
            detail.className = 'plan-calendar-item-url' + (problem ? ' plan-calendar-item-problem' : '');
            detail.textContent = detailWords;
            if (detailWords) info.appendChild(detail);

            const more = document.createElement('span');
            more.className = 'plan-calendar-item-more';
            more.setAttribute('aria-hidden', 'true');
            more.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 15 12 9 18"></polyline></svg>';

            top.append(box, info, more);
            top.tabIndex = 0;
            top.setAttribute('role', 'button');
            top.setAttribute('aria-expanded', String(open));
            top.title = tx('Settings for this calendar', 'Indstillinger for denne kalender');
            const flip = () => {
                openColourFor = open ? null : cal.id;
                renderCalendarList();
            };
            top.addEventListener('click', (e) => {
                e.stopPropagation();
                flip();
            });
            top.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                flip();
            });
            item.appendChild(top);
            const signIn = calendarSignInButton(cal);
            if (signIn) {
                detail.classList.add('is-full');
                item.appendChild(signIn);
            }
            if (open) item.appendChild(calendarSettings(cal));
            return item;
        }

        /** Show or hide a calendar on the board. */
        function toggleCalendarShown(cal) {
            const live = liveCalendar(cal);
            live.visible = live.visible === false;
            localStorage.setItem(CALENDARS_KEY, JSON.stringify(calendars));
            renderFreeformElements();
            renderCalendarToggles();
            renderCalendarList();
        }

        /** A calendar's settings, under its row: name, colour, which events, Remove. */
        function calendarSettings(cal) {
            const box = document.createElement('div');
            box.className = 'plan-calendar-item-settings';

            const nameRow = document.createElement('div');
            nameRow.className = 'plan-calendar-item-show';
            const nameLabel = document.createElement('span');
            nameLabel.className = 'plan-calendar-item-show-label';
            nameLabel.textContent = tx('Name', 'Navn');
            const name = document.createElement('span');
            name.className = 'plan-calendar-item-name is-renamable';
            name.textContent = cal.name || tx('Unnamed', 'Uden navn');
            name.title = tx('Click to rename', 'Klik for at omdøbe');
            name.tabIndex = 0;
            name.addEventListener('click', (e) => {
                e.stopPropagation();
                renameCalendar(name, cal);
            });
            name.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && !name.isContentEditable) {
                    e.preventDefault();
                    renameCalendar(name, cal);
                }
            });
            nameRow.append(nameLabel, name);
            box.appendChild(nameRow);

            box.appendChild(calendarColourRow(cal));
            // Only on a board with people: the Calendar app alone has none.
            if (goalPeople.length) box.appendChild(calendarOwnerRow(cal));
            box.appendChild(calendarShowRow(cal));

            // What Marked means, right under the choice it explains.
            const note = document.createElement('p');
            note.className = 'plan-calendar-item-note';
            note.textContent = tx(
                'Marked shows only events whose description starts with DH-TO-DO (REDD-DO also works). Use it to keep busy calendars calm.',
                'Kun markerede viser kun begivenheder, hvis beskrivelse starter med DH-TO-DO (REDD-DO virker også). Brug det til at holde travle kalendere rolige.',
            );
            box.appendChild(note);
            if (cal.kind === 'google') box.appendChild(calendarPrivateRow(cal));

            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'plan-calendar-item-delete';
            remove.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';
            remove.appendChild(document.createTextNode(tx('Remove', 'Fjern')));
            remove.title = tx('Take this calendar off the board', 'Fjern denne kalender fra tavlen');
            remove.addEventListener('click', (e) => {
                e.stopPropagation();
                removeCalendar(cal.id);
            });
            box.appendChild(remove);
            return box;
        }

        /** "New events are private": what the event form starts with on this calendar. */
        function calendarPrivateRow(cal) {
            const row = document.createElement('div');
            row.className = 'plan-calendar-item-private';
            const words = document.createElement('div');
            const label = document.createElement('span');
            label.className = 'plan-calendar-item-private-label';
            label.textContent = tx('New events are private', 'Nye begivenheder er private');
            const note = document.createElement('p');
            note.className = 'plan-calendar-item-note';
            note.textContent = tx(
                'People you share this calendar with see only that you are busy. You can change it for each event. Events that are here already stay as they are.',
                'Personer, du deler kalenderen med, ser kun, at du er optaget. Du kan ændre det for hver begivenhed. Begivenheder, der er her i forvejen, forbliver, som de er.',
            );
            words.append(label, note);
            const on = cal.newEventsPrivate === true;
            const toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.className = 'plan-calendar-switch' + (on ? ' is-on' : '');
            toggle.setAttribute('role', 'switch');
            toggle.setAttribute('aria-checked', String(on));
            toggle.setAttribute('aria-label', label.textContent);
            toggle.addEventListener('click', (e) => {
                e.stopPropagation();
                const live = liveCalendar(cal);
                if (live.newEventsPrivate === true) delete live.newEventsPrivate;
                else live.newEventsPrivate = true;
                localStorage.setItem(CALENDARS_KEY, JSON.stringify(calendars));
                renderCalendarList();
            });
            row.append(words, toggle);
            return row;
        }

        /**
         * Rename a calendar where its name is, in the calendars settings.
         * Enter keeps the new name, Escape puts the old one back.
         */
        function renameCalendar(nameEl, cal) {
            if (nameEl.isContentEditable) return;
            nameEl.contentEditable = 'true';
            nameEl.focus();
            const range = document.createRange();
            range.selectNodeContents(nameEl);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);

            const onKey = ke => {
                if (ke.key === 'Enter') {
                    ke.preventDefault();
                    nameEl.blur();
                } else if (ke.key === 'Escape') {
                    ke.stopPropagation();
                    nameEl.textContent = liveCalendar(cal).name || tx('Unnamed', 'Uden navn');
                    nameEl.blur();
                }
            };
            nameEl.addEventListener('keydown', onKey);
            nameEl.addEventListener('blur', () => {
                nameEl.removeEventListener('keydown', onKey);
                nameEl.contentEditable = 'false';
                const newName = nameEl.textContent.trim();
                const target = liveCalendar(cal);
                if (newName && newName !== target.name) {
                    target.name = newName;
                    localStorage.setItem(CALENDARS_KEY, JSON.stringify(calendars));
                    renderCalendarToggles();
                } else {
                    nameEl.textContent = target.name || tx('Unnamed', 'Uden navn');
                }
            }, { once: true });
        }

        /** How many calendars are on the board, out of how many there are. */
        function updateCalendarCount() {
            if (!calendarCount) return;
            if (!listCalendarChoices) {
                calendarCount.textContent = '';
                return;
            }
            const offered = calendarChoices.reduce(
                (total, account) => total + (account.calendars || []).length,
                0,
            );
            calendarCount.textContent = offered
                ? tx(`${calendars.length} of ${offered} syncing`, `${calendars.length} af ${offered} synkroniseres`)
                : '';
        }

        /** What the accounts offered, the last time we asked. */
        let calendarChoices = [];
        let calendarChoicesLoaded = false;

        /**
         * Ask the host what the picker can offer.
         *
         * Asked when the popover opens, not when the board draws: it is a
         * round trip to Google, and the board does not need it until the
         * reader means to add something.
         */
        async function loadCalendarChoices(force) {
            if (!listCalendarChoices) return;
            if (calendarChoicesLoaded && !force) return;
            try {
                calendarChoices = (await listCalendarChoices()) || [];
                calendarChoicesLoaded = true;
            } catch (err) {
                console.warn('[Plan] Could not list the calendars to add:', err);
                calendarChoices = [];
                calendarChoicesLoaded = false;
            }
            renderCalendarMenu();
            updateCalendarCount();
        }

        /** Is this calendar already on the board? */
        function calendarIsAdded(accountEmail, calendarId) {
            return calendars.some(
                c => c.kind === 'google' && c.accountEmail === accountEmail && c.calendarId === calendarId,
            );
        }

        /*
         * Google gives each account the calendars other people share with
         * it too. With a team's accounts connected, one calendar was in the
         * list once for each account that can see it: a person's own
         * calendar under a colleague, and theirs under the person. Each
         * calendar is offered once, under one account:
         *   1. the account it was added from, when it is on the board;
         *   2. the account it is named after (a person's main calendar has
         *      their address as its id);
         *   3. the first account that can write to it;
         *   4. the first account that has it.
         */
        function calendarHomes() {
            const homes = new Map();
            const rankOf = (account, choice) => {
                if (calendarIsAdded(account.email, choice.id)) return 0;
                if (String(choice.id).toLowerCase() === String(account.email).toLowerCase()) return 1;
                return choice.writable ? 2 : 3;
            };
            for (const account of calendarChoices) {
                for (const choice of account.calendars || []) {
                    const rank = rankOf(account, choice);
                    const best = homes.get(choice.id);
                    if (!best || rank < best.rank) homes.set(choice.id, { email: account.email, rank });
                }
            }
            return homes;
        }

        /**
         * The calendars to choose from, under the account each is on.
         *
         * Narrowed by what the reader has typed, over both the calendar's
         * name and the account's address: with nine calendars on three
         * accounts, "ulrik" is as good a way to find one as its name.
         */
        function renderCalendarMenu() {
            if (!calendarMenuList) return;
            const needle = (calendarSearch && calendarSearch.value.trim().toLowerCase()) || '';
            calendarMenuList.textContent = '';

            if (!calendarChoicesLoaded) {
                const waiting = document.createElement('div');
                waiting.className = 'plan-calendar-picker-problem';
                waiting.textContent = calendarChoices.length
                    ? tx('Could not reach the accounts. Try again in a moment.', 'Kunne ikke nå kontoerne. Prøv igen om lidt.')
                    : tx('Looking for your calendars…', 'Leder efter dine kalendere…');
                calendarMenuList.appendChild(waiting);
                return;
            }

            if (calendarChoices.length === 0) {
                const none = document.createElement('div');
                none.className = 'plan-calendar-picker-problem';
                none.textContent = connectGoogleCalendar
                    ? tx('No Google Calendar connected yet.', 'Ingen Google Kalender forbundet endnu.')
                    : tx('No Google account yet. Connect one in Settings.', 'Ingen Google-konto endnu. Forbind en i Indstillinger.');
                calendarMenuList.appendChild(none);
                if (connectGoogleCalendar) {
                    const connectBtn = document.createElement('button');
                    connectBtn.type = 'button';
                    connectBtn.className = 'plan-calendar-connect-btn';
                    connectBtn.textContent = tx('Connect Google Calendar', 'Forbind Google Kalender');
                    connectBtn.addEventListener('click', async (e) => {
                        e.stopPropagation();
                        connectBtn.disabled = true;
                        connectBtn.textContent = tx('Opening Google…', 'Åbner Google…');
                        try {
                            await connectGoogleCalendar();
                            await loadCalendarChoices(true);
                        } catch (err) {
                            console.warn('[Plan] Google Calendar connect failed:', err);
                            connectBtn.disabled = false;
                            connectBtn.textContent = tx('Connect Google Calendar', 'Forbind Google Kalender');
                        }
                    });
                    calendarMenuList.appendChild(connectBtn);
                }
                return;
            }

            let shown = 0;
            const homes = calendarHomes();
            for (const account of calendarChoices) {
                const matches = (account.calendars || []).filter(choice => {
                    if (homes.get(choice.id).email !== account.email) return false;
                    if (!needle) return true;
                    return (
                        choice.name.toLowerCase().includes(needle) ||
                        account.email.toLowerCase().includes(needle)
                    );
                });
                const accountMatches =
                    !needle || account.email.toLowerCase().includes(needle);
                // An account whose calendars are all under other accounts
                // has nothing to show.
                if (!matches.length && !(account.error && accountMatches)) continue;

                const group = document.createElement('div');
                group.className = 'plan-calendar-menu-group';

                const heading = document.createElement('div');
                heading.className = 'plan-calendar-menu-email';
                // A host can name an account its own way ("only on this Mac").
                heading.textContent = account.label || account.email;
                group.appendChild(heading);

                if (account.error) {
                    const problem = document.createElement('div');
                    problem.className = 'plan-calendar-picker-problem';
                    problem.textContent = account.error;
                    group.appendChild(problem);
                }

                for (const choice of matches) {
                    const row = document.createElement('button');
                    row.type = 'button';
                    row.className = 'plan-calendar-menu-choice';
                    const already = calendarIsAdded(account.email, choice.id);
                    row.disabled = already;

                    const label = document.createElement('span');
                    label.className = 'plan-calendar-menu-name';
                    label.textContent = choice.name;
                    row.appendChild(label);

                    if (already) {
                        row.classList.add('is-added');
                        const mark = document.createElement('span');
                        mark.className = 'plan-calendar-menu-added';
                        mark.textContent = tx('Added', 'Tilføjet');
                        row.appendChild(mark);
                    } else {
                        shown += 1;
                        row.dataset.pickable = 'true';
                        row.addEventListener('click', (e) => {
                            e.stopPropagation();
                            addPickedCalendar(account.email, choice, account.private === true);
                        });
                    }
                    group.appendChild(row);
                }

                calendarMenuList.appendChild(group);
            }

            if (shown === 0 && needle) {
                const none = document.createElement('div');
                none.className = 'plan-calendar-picker-problem';
                none.textContent = tx(`Nothing matches "${needle}".`, `Intet passer til "${needle}".`);
                calendarMenuList.appendChild(none);
            }

            if (connectGoogleCalendar && !needle) {
                const connectBtn = document.createElement('button');
                connectBtn.type = 'button';
                connectBtn.className = 'plan-calendar-connect-btn';
                connectBtn.textContent = connectGoogleLabel();
                connectBtn.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    connectBtn.disabled = true;
                    connectBtn.textContent = tx('Opening Google…', 'Åbner Google…');
                    try {
                        await connectGoogleCalendar();
                        await loadCalendarChoices(true);
                    } catch (err) {
                        console.warn('[Plan] Google Calendar connect failed:', err);
                        connectBtn.disabled = false;
                        connectBtn.textContent = connectGoogleLabel();
                    }
                });
                calendarMenuList.appendChild(connectBtn);
            }
        }

        function openCalendarMenu() {
            if (!calendarMenu || !calendarSelect) return;
            calendarMenu.classList.remove('hidden');
            calendarSelect.classList.add('is-open');
            if (calendarSearch) {
                calendarSearch.value = '';
                calendarSearch.focus();
            }
            renderCalendarMenu();
            // Asked again each time it opens: an account connected or a
            // calendar made since the last look should be here.
            void loadCalendarChoices(true);
        }

        function closeCalendarMenu() {
            if (!calendarMenu || !calendarSelect) return;
            calendarMenu.classList.add('hidden');
            calendarSelect.classList.remove('is-open');
        }

        function calendarMenuIsOpen() {
            return Boolean(calendarMenu && !calendarMenu.classList.contains('hidden'));
        }

        /** A calendar the reader picked goes on the board under its own name. */
        async function addPickedCalendar(accountEmail, choice, isPrivate) {
            // A colour each, so two calendars are told apart at a glance.
            const colour = CALENDAR_PALETTE[calendars.length % CALENDAR_PALETTE.length];
            calendars.push({
                id: 'cal-' + Date.now(),
                kind: 'google',
                name: choice.name,
                accountEmail,
                calendarId: choice.id,
                fontColor: colour,
                lineColor: colour,
                // A new calendar shows every event in the week, which has
                // room for a whole diary, and only marked ones in months.
                showAllWeek: true,
                // From an account the host keeps to this device: the host
                // does not save it with the shared calendars.
                ...(isPrivate ? { private: true } : null),
            });
            localStorage.setItem(CALENDARS_KEY, JSON.stringify(calendars));
            closeCalendarMenu();
            renderCalendarList();
            renderCalendarMenu();
            updateCalendarCount();
            renderCalendarToggles();
            await syncAllCalendars({ force: true });
        }

        /*
         * One picked calendar, from the answer the host gave.
         *
         * A calendar with no answer of its own is not blank: it is unknown,
         * and an error sends the caller to what that calendar showed before.
         * A host that offers the picker but cannot read is the same case.
         */
        function readPickedCalendar(CalendarSync, cal, feeds, reading) {
            if (!readCalendarEvents) {
                throw new Error('This calendar needs an account, and there is none here');
            }
            const feed = feeds[cal.id];
            if (!feed) throw new Error(tx('Could not read this calendar', 'Kunne ikke læse denne kalender'));
            if (feed.error) throw new Error(feed.error);
            return CalendarSync.syncBoardEvents(feed.events, reading);
        }

        // Sync all calendars. One at a time: a sync asked for while one runs
        // shares its result.
        function syncAllCalendars(options) {
            if (calendarSyncInFlight) return calendarSyncInFlight;
            lastCalendarSyncStartedAt = Date.now();
            calendarSyncInFlight = runCalendarSync(options).finally(() => {
                calendarSyncInFlight = null;
                if (isInitialized) updateCalendarSyncButton();
            });
            updateCalendarSyncButton();
            return calendarSyncInFlight;
        }
        syncCalendarsNow = syncAllCalendars;

        /*
         * A calendar from its address, as the host asks: a webcal link
         * opened in the Calendar app. An address the list has already is
         * not added twice. `private`: kept on this device, never sent with
         * the shared calendars. Answers whether it was added.
         */
        addCalendarFeedNow = async (name, url, isPrivate) => {
            const same = (u) => String(u || '').replace(/^webcals?:\/\//i, 'https://').replace(/\/+$/, '');
            if (calendars.some(c => c.kind !== 'google' && same(c.url) === same(url))) return false;
            const colour = CALENDAR_PALETTE[calendars.length % CALENDAR_PALETTE.length];
            calendars.push({
                id: 'cal-' + Date.now(),
                name: name || tx('Calendar ', 'Kalender ') + (calendars.length + 1),
                url,
                fontColor: colour,
                lineColor: colour,
                showAllWeek: true,
                ...(isPrivate ? { private: true } : null),
            });
            localStorage.setItem(CALENDARS_KEY, JSON.stringify(calendars));
            renderCalendarList();
            updateCalendarCount();
            renderCalendarToggles();
            await syncAllCalendars({ force: true });
            return true;
        };

        async function runCalendarSync(options) {
            if (calendarStatus) calendarStatus.textContent = tx('Syncing…', 'Synkroniserer…');

            try {
                // The copy kept on this device first, if it is still being
                // read: it is what a calendar that cannot be read keeps.
                await calendarEventsLoading;
                // The events stay on screen while the new ones are fetched; the
                // reader's changes to them are put back on the new copies.
                const previousNotes = calendarEventsCache.notes;
                const previousLines = calendarEventsCache.lines;
                const fetchedNotes = [];
                const fetchedLines = [];

                if (calendars.length === 0) {
                    calendarLastSync = null;
                    localStorage.removeItem(CALENDAR_LAST_SYNC_KEY);
                    showCalendarItems([], []);
                    updateCalendarStatus();
                    renderCalendarToggles();
                    return;
                }

                const CalendarSync = window.CalendarSync;
                if (!CalendarSync) throw new Error('CalendarSync module not loaded');

                // The picked calendars come in one answer, because the host
                // reads them with one token each and the board draws them
                // together. A failure here is the same as a feed that would
                // not answer: every one of them keeps what it showed.
                let feeds = lastCalendarFeeds;
                const wantsFeeds = calendars.some(c => c.kind === 'google');
                // Read a moment ago is read enough. Coming back to the tab
                // syncs after a minute, and each read asks Google once per
                // calendar, so without this a reader moving between tabs
                // asks far more often than the calendars change. Asking by
                // hand still asks.
                const readAgain =
                    Boolean(options && options.force) ||
                    Date.now() - lastCalendarFeedsAt >= CALENDAR_FEED_FLOOR_MS;
                if (wantsFeeds && readCalendarEvents && readAgain) {
                    try {
                        // Which calendars, from here. The board knows a
                        // calendar the moment it is picked; the server only
                        // learns it when the save catches up, so a sync
                        // straight after a pick would find nothing.
                        const answered = await readCalendarEvents(
                            calendars.filter(c => c.kind === 'google').map(sourceOf),
                            // A press of sync asks for every window whole;
                            // otherwise the host reads what changed.
                            { full: Boolean(options && options.force) },
                        );
                        feeds = {};
                        for (const feed of answered || []) {
                            if (feed && feed.id) feeds[feed.id] = feed;
                        }
                        lastCalendarFeeds = feeds;
                        lastCalendarFeedsAt = Date.now();
                    } catch (err) {
                        console.warn('[Plan] Could not read the picked calendars:', err);
                    }
                }
                calendarErrors = {};

                for (const cal of calendars) {
                    try {
                        const reading = { ...(options || {}), markedOnly: !calendarReadsAll(cal) };
                        const result = cal.kind === 'google'
                            ? readPickedCalendar(CalendarSync, cal, feeds, reading)
                            : await CalendarSync.syncCalendar(cal.url, reading);

                        // Add calendar styling and source markers to notes
                        result.notes.forEach(n => {
                            n.source = 'calendar';
                            n.calendarId = cal.id;
                            n.calendarSourceId = cal.id;
                            n.calendarKind = cal.kind === 'google' ? 'google' : 'ics';
                            n.accountEmail = cal.accountEmail || null;
                            n.providerCalendarId = cal.calendarId || null;
                            n.calendarName = cal.name;
                            n.fontFamily = cal.fontFamily || 'Inter';
                            n.fontColor = cal.fontColor || CALENDAR_DEFAULT_COLOUR;
                        });

                        // Add calendar styling and source markers to lines
                        result.lines.forEach(l => {
                            l.source = 'calendar';
                            l.calendarId = cal.id;
                            l.calendarSourceId = cal.id;
                            l.calendarKind = cal.kind === 'google' ? 'google' : 'ics';
                            l.accountEmail = cal.accountEmail || null;
                            l.providerCalendarId = cal.calendarId || null;
                            l.calendarName = cal.name;
                            l.color = cal.lineColor || '#4a90e2';
                            l.fontFamily = cal.fontFamily || 'Inter';
                            l.fontColor = cal.fontColor || CALENDAR_DEFAULT_COLOUR;
                        });

                        fetchedNotes.push(...result.notes);
                        fetchedLines.push(...result.lines);
                    } catch (err) {
                        // A calendar that could not be read keeps what it showed
                        // before, rather than going blank until the next sync.
                        // A calendar that was not asked at all — read a moment
                        // ago, or waiting out a 429 — says nothing: see the
                        // waits in calendar-sync.js.
                        if (!err || !err.calendarSkipped) {
                            console.warn(`[Plan] Failed to sync calendar "${cal.name}":`, err);
                            // What went wrong belongs on the calendar's own
                            // row: a token that needs reconnecting is the
                            // reader's to mend, and they cannot mend what
                            // they cannot see.
                            calendarErrors[cal.id] = (err && err.message) || tx('Could not read this calendar', 'Kunne ikke læse denne kalender');
                        }
                        fetchedNotes.push(...previousNotes.filter(n => n.calendarId === cal.id));
                        fetchedLines.push(...previousLines.filter(l => l.calendarId === cal.id));
                    }
                }

                calendarLastSync = new Date().toISOString();
                localStorage.setItem(CALENDAR_LAST_SYNC_KEY, calendarLastSync);

                // On screen and kept on this device; never saved into the shared notes.
                if (!isInitialized) return;
                showCalendarItems(fetchedNotes, fetchedLines);
                updateCalendarStatus();
                renderCalendarToggles();
                // A calendar that could not be read says so on its own row.
                renderCalendarList();

                console.log('[Plan] All calendars synced and merged:', {
                    calendars: calendars.length,
                    totalNotes: freeformNotes.length,
                    totalLines: freeformLines.length
                });
            } catch (error) {
                console.error('[Plan] Calendar sync error:', error);
                if (calendarStatus) calendarStatus.textContent = tx('Sync failed: ', 'Synkronisering fejlede: ') + error.message;
            }
        }

        // The search: the magnifier opens a box; what is typed narrows the
        // calendar as it is typed (see matchesSearch). Escape clears it, and
        // an empty box goes when it loses the caret.
        const searchBtn = container.querySelector('.plan-bar-search-btn');
        const searchInput = container.querySelector('.plan-bar-search-input');
        if (searchBtn && searchInput) {
            let searchTimer = null;
            const redraw = () => {
                renderCalendar();
                renderFreeformElements();
                scheduleLayoutRefresh();
            };
            const openSearch = () => {
                searchBtn.classList.add('hidden');
                searchInput.classList.remove('hidden');
                searchInput.focus();
            };
            const closeSearch = () => {
                searchInput.classList.add('hidden');
                searchBtn.classList.remove('hidden');
                searchList?.stop();
            };
            // The words stay in the box when an event is picked, for the
            // next one in the list; the calendar shows everything again.
            const searchList = setupSearchList(searchInput.parentElement, () => {
                clearTimeout(searchTimer);
                barSearch = '';
            });
            // Clicked in the box with words in it: the list comes back.
            searchInput.addEventListener('click', () => searchList?.again());
            ['pointerdown', 'mousedown', 'dblclick', 'click'].forEach(type => {
                searchInput.addEventListener(type, e => e.stopPropagation());
            });
            searchBtn.addEventListener('mousedown', e => e.stopPropagation());
            searchBtn.addEventListener('click', e => {
                e.stopPropagation();
                openSearch();
            });
            searchInput.addEventListener('input', () => {
                clearTimeout(searchTimer);
                searchTimer = setTimeout(() => {
                    barSearch = searchInput.value;
                    redraw();
                    searchList?.typed(searchInput.value);
                }, 120);
            });
            searchInput.addEventListener('keydown', e => {
                e.stopPropagation();
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (searchList?.isOpen()) searchList.move(e.key === 'ArrowDown' ? 1 : -1);
                    else searchList?.again();
                    return;
                }
                if (e.key === 'Enter') {
                    e.preventDefault();
                    if (searchList?.isOpen()) searchList.pickActive();
                    return;
                }
                if (e.key !== 'Escape') return;
                e.preventDefault();
                clearTimeout(searchTimer);
                searchInput.value = '';
                if (barSearch) {
                    barSearch = '';
                    redraw();
                }
                closeSearch();
                searchBtn.focus();
            });
            searchInput.addEventListener('blur', () => {
                if (!searchInput.value.trim()) closeSearch();
                else searchList?.hide();
            });
        }

        // Add Event toolbar button
        const settingsBtn = container.querySelector('.plan-settings-btn');
        if (settingsBtn && openSettings) {
            settingsBtn.classList.remove('hidden');
            settingsBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openSettings();
            });
        }

        const eventAddBtn = container.querySelector('.plan-event-add-btn');
        if (eventAddBtn && createEvent) {
            eventAddBtn.classList.remove('hidden');
            // As Apple's Calendar: the + asks what to make, an event or a
            // task, and the form opens on that tab.
            eventAddBtn.setAttribute('aria-haspopup', 'dialog');
            const make = (kind) => {
                closeToolbarMenu(false);
                const rect = eventAddBtn.getBoundingClientRect();
                createEvent({
                    dateKey: dayForNewItem(),
                    startMinutes: null,
                    initialKind: kind,
                    // Under the button, not beside it: beside it, it covered
                    // the toolbar.
                    anchor: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, below: true },
                });
            };
            openNewItem = make;
            eventAddBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (toolbarMenu && toolbarMenu.key === 'add') {
                    closeToolbarMenu(false);
                    return;
                }
                openToolbarMenu('add', eventAddBtn, (menu) => {
                    const choice = (kind, icon, words) => {
                        const button = document.createElement('button');
                        button.type = 'button';
                        button.className = 'plan-add-choice';
                        const disc = document.createElement('span');
                        disc.className = 'plan-add-choice-icon';
                        disc.innerHTML = icon; // our own drawing, not given text
                        const name = document.createElement('span');
                        name.textContent = words;
                        button.append(disc, name);
                        button.addEventListener('click', (ev) => {
                            ev.stopPropagation();
                            make(kind);
                        });
                        return button;
                    };
                    menu.append(
                        choice('event', ADD_MENU_ICONS.event, tx('New Event', 'Ny begivenhed')),
                        choice('todo', ADD_MENU_ICONS.task, tx('New Task', 'Ny opgave'))
                    );
                }, 0);
            });
        }

        // Add Calendar button - opens popover
        if (calendarAddBtn && calendarPopover) {
            /*
             * Manage calendars: a drawer at the right of the window, over the
             * calendar, which is dimmed. The ×, Done, Escape and a press on
             * the dimmed calendar close it.
             */
            /*
             * Calendars: a sidebar at the right, beside the calendar, under
             * its button at the top right. The Calendars button
             * opens and closes it, and so does its ×. It stays open while
             * the reader works on the calendar, and is open again next time.
             */
            const setSidebarTop = () => {
                const bar = container.querySelector('.plan-calendar-toolbar, .plan-calendar-header')
                    || (calendarContainer && calendarContainer.previousElementSibling);
                const top = calendarContainer ? calendarContainer.offsetTop : (bar ? bar.offsetTop + bar.offsetHeight : 0);
                container.style.setProperty('--plan-sidebar-top', `${top}px`);
            };
            const openCalendarDrawer = () => {
                calendarPopover.classList.remove('hidden');
                container.classList.add('has-calendar-sidebar');
                try { localStorage.setItem(CALENDAR_SIDEBAR_KEY, '1'); } catch { /* private mode */ }
                setSidebarTop();
                renderCalendarList();
                updateCalendarCount();
                void loadCalendarChoices();
                updateCalendarStatus();
                renderCalendarToggles();
            };
            closeCalendarDrawer = () => {
                calendarPopover.classList.add('hidden');
                container.classList.remove('has-calendar-sidebar');
                try { localStorage.removeItem(CALENDAR_SIDEBAR_KEY); } catch { /* private mode */ }
                closeCalendarMenu();
                renderCalendarToggles();
            };
            toggleCalendarSidebar = () => {
                if (calendarPopover.classList.contains('hidden')) openCalendarDrawer();
                else closeCalendarDrawer();
            };
            calendarAddBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleCalendarSidebar();
            });
            const shut = (e) => {
                e.stopPropagation();
                closeCalendarDrawer();
            };
            calendarPopover.querySelector('.plan-calendar-drawer-done')?.addEventListener('click', shut);

            // Help icon - toggle help content
            const helpIcon = calendarPopover.querySelector('.plan-calendar-help-icon');
            const helpContent = calendarPopover.querySelector('.plan-calendar-help-content');
            if (helpIcon && helpContent) {
                const toggleHelp = (e) => {
                    e.stopPropagation();
                    helpContent.classList.toggle('hidden');
                    helpIcon.classList.toggle('active');
                };
                helpIcon.addEventListener('click', toggleHelp);
                // The same help, from words under the address box: a "?" is easy to miss.
                const helpLink = calendarPopover.querySelector('.plan-calendar-help-link');
                if (helpLink) helpLink.addEventListener('click', toggleHelp);
            }
        }

        // A press outside the dropdown of calendars to add puts it away.
        // The sidebar itself stays open: it is beside the calendar, not over it.
        if (calendarPopover) {
            document.addEventListener('click', (e) => {
                if (!calendarMenuIsOpen()) return;
                const isInsideMenu = calendarMenu.contains(e.target)
                    || (calendarSelect && calendarSelect.contains(e.target));
                if (!isInsideMenu) closeCalendarMenu();
            });
        }

        // Add Calendar save button
        if (calendarAddSaveBtn) {
            calendarAddSaveBtn.addEventListener('click', async () => {
                const name = calendarNameInput?.value?.trim() || tx('Calendar ', 'Kalender ') + (calendars.length + 1);
                const url = calendarUrlInput?.value?.trim();
                if (!url) {
                    if (calendarStatus) calendarStatus.textContent = tx('Please enter a calendar URL', 'Skriv kalenderens adresse');
                    return;
                }

                // Generate unique ID
                const id = 'cal-' + Date.now();
                // Every event in the week, only marked ones in months.
                calendars.push({ id, name, url, showAllWeek: true });
                localStorage.setItem(CALENDARS_KEY, JSON.stringify(calendars));

                // Clear inputs
                if (calendarNameInput) calendarNameInput.value = '';
                if (calendarUrlInput) calendarUrlInput.value = '';

                renderCalendarList();
                await syncAllCalendars();
            });
        }

        // Initial render of calendar list
        renderCalendarList();
        // The sidebar as the reader left it.
        let sidebarWasOpen = false;
        try { sidebarWasOpen = localStorage.getItem(CALENDAR_SIDEBAR_KEY) === '1'; } catch { /* private mode */ }
        if (sidebarWasOpen && toggleCalendarSidebar && calendarPopover.classList.contains('hidden')) toggleCalendarSidebar();
        // The Calendars button opens the sidebar, now that it is there.
        renderCalendarToggles();

        function updateCalendarStatus() {
            if (!calendarStatus) return;
            if (calendarLastSync) {
                const date = new Date(calendarLastSync);
                const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', ...clockOptions() });
                const when = date.toDateString() === new Date().toDateString()
                    ? tx(`today at ${timeStr}`, `i dag kl. ${timeStr}`)
                    : tx(`${date.toLocaleDateString()} at ${timeStr}`, `${date.toLocaleDateString('da-DK')} kl. ${timeStr}`);
                const totalEvents = freeformNotes.filter(n => n.source === 'calendar').length +
                    freeformLines.filter(l => l.source === 'calendar').length;
                calendarStatus.textContent = tx(
                    `Last synced ${when} · ${totalEvents} event${totalEvents === 1 ? '' : 's'}`,
                    `Sidst synkroniseret ${when} · ${totalEvents} ${totalEvents === 1 ? 'begivenhed' : 'begivenheder'}`,
                );
            } else if (calendars.length > 0) {
                calendarStatus.textContent = tx('Click the sync button to get the events', 'Klik på synkroniseringsknappen for at hente begivenhederne');
            } else {
                calendarStatus.textContent = tx('Add a calendar to see its marked events here', 'Tilføj en kalender for at se dens markerede begivenheder her');
            }
        }

        /**
         * The calendar as it is now. A sync reads the list from storage
         * again, which makes new objects, so a menu or a rename that began
         * before it would write to a copy nobody keeps.
         */
        function liveCalendar(cal) {
            return calendars.find(c => c.id === cal.id) || cal;
        }
        // The Calendars pill in the toolbar, and its list to show or hide each one.
        function renderCalendarToggles() {
            // With a calendar there is its pill, whose list says "Manage
            // calendars": the button to add one is only for the first.
            const addBtn = container.querySelector('.plan-calendar-add-btn');
            if (addBtn) addBtn.classList.toggle('hidden', calendars.length > 0);
            updateCalendarSyncButton();

            const togglesContainer = container.querySelector('.plan-calendar-toggles');
            if (!togglesContainer) return;
            togglesContainer.innerHTML = '';

            calendars.forEach(cal => {
                if (cal.visible === undefined) cal.visible = true;
            });
            // The calendars' half of the Calendars list (renderCalendarsPill).
            calendarsSection = () => !calendars.length ? null : {
                dots: calendars.map(cal => ({
                    colour: eventTint(cal.fontColor || CALENDAR_DEFAULT_COLOUR),
                    off: cal.visible === false,
                })),
                shown: calendars.filter(cal => cal.visible !== false).length,
                total: calendars.length,
                fill: menu => {
                    menu.appendChild(toolbarMenuHead(tx('Calendars', 'Kalendere')));
                    calendars.forEach(cal => menu.appendChild(toolbarMenuRow({
                        colour: cal.fontColor || CALENDAR_DEFAULT_COLOUR,
                        off: cal.visible === false,
                        name: `${cal.emoji ? `${cal.emoji} ` : ''}${cal.name || tx('Calendar', 'Kalender')}`,
                        colourKey: `calendars:${cal.id}`,
                        choices: CALENDAR_PALETTE,
                        onColour: colour => {
                            setCalendarColour(liveCalendar(cal), colour);
                            renderCalendarList();
                        },
                        redraw: renderCalendarToggles,
                        onToggle: () => {
                            const live = liveCalendar(cal);
                            live.visible = live.visible === false;
                            localStorage.setItem(CALENDARS_KEY, JSON.stringify(calendars));
                            renderFreeformElements();
                            renderCalendarToggles();
                            renderCalendarList();
                        },
                    })));
                    // Manage under the calendars' rows: it is for the
                    // calendars only, not the Roadmap. Sync is the button
                    // right of the pill (updateCalendarSyncButton).
                    menu.appendChild(toolbarMenuFoot(tx('Manage calendars →', 'Administrer kalendere →'), () => {
                        closeToolbarMenu(false);
                        // The settings of each calendar: its colour,
                        // its name, which events show, and more to add.
                        if (calendarPopover.classList.contains('hidden')) calendarAddBtn.click();
                    }));
                },
            };
            renderCalendarsPill();
            renderPeopleToggle();
            renderListsToggle();
        }

        // Formatting buttons (bold, italic, underline)
        container.querySelectorAll('.plan-note-toolbar .plan-toolbar-btn[data-command]').forEach(btn => {
            btn.addEventListener('mousedown', e => {
                e.preventDefault(); // Prevent losing focus from note
                const command = btn.dataset.command;
                const selectedNotes = selectedElements
                    .filter((s) => s.type === 'note')
                    .map((s) => ({ sel: s, note: freeformNotes.find((n) => n.id === s.id) }))
                    .filter((x) => x.note);
                // Words picked out inside a note being changed: those words,
                // as before. Otherwise the whole note, as a colour does.
                const selection = window.getSelection();
                const wordsPicked = selection && !selection.isCollapsed && selectedNotes.some(
                    ({ sel }) => sel.element?.contains(selection.anchorNode)
                );
                if (wordsPicked || selectedNotes.length === 0 || !NOTE_TEXT_STYLES[command]) {
                    document.execCommand(command, false, null);
                    return;
                }
                pushHistory();
                const turnOn = !selectedNotes.every(({ note }) => note[command]);
                selectedNotes.forEach(({ sel, note }) => {
                    if (turnOn) note[command] = true;
                    else delete note[command];
                    // Week notes keep their words in an inner element.
                    const target = sel.element.querySelector('.plan-week-note-text') || sel.element;
                    applyNoteTextStyle(target, note);
                });
                syncNoteStyleButtons(selectedNotes[0].note);
                saveData();
            });
        });

        // Note toolbar handlers
        container.querySelector('.plan-note-delete-btn')?.addEventListener('click', deleteSelectedElement);

        container.querySelector('.plan-note-snap-toggle')?.addEventListener('change', e => {
            const selectedNotes = selectedElements.filter(s => s.type === 'note');
            if (selectedNotes.length > 0) {
                selectedNotes.forEach(sel => {
                    const note = freeformNotes.find(n => n.id === sel.id);
                    if (note) {
                        note.snapToDate = e.target.checked;
                        // If turning snap on, immediately snap the note
                        if (note.snapToDate) {
                            const snapped = findClosestDateRowPosition(note.x, note.y);
                            note.x = snapped.x;
                            note.y = snapped.y;
                            sel.element.style.left = snapped.x + 'px';
                            sel.element.style.top = snapped.y + 'px';
                        }
                    }
                });
                saveData();
            }
        });

        container.querySelector('.plan-font-color-picker')?.addEventListener('input', e => {
            const color = e.target.value;
            container.querySelector('.plan-font-color-indicator').style.background = color;

            const selectedNotes = selectedElements.filter(s => s.type === 'note');
            if (selectedNotes.length > 0) {
                pushHistory();
                selectedNotes.forEach(sel => {
                    const note = freeformNotes.find(n => n.id === sel.id);
                    if (note) {
                        note.fontColor = color;
                        sel.element.style.color = color;
                    }
                });
                saveData();
            }
        });

        container.querySelector('.plan-bg-color-picker')?.addEventListener('input', e => {
            const color = e.target.value;
            container.querySelector('.plan-bg-color-indicator').style.background = color;

            const selectedNotes = selectedElements.filter(s => s.type === 'note');
            if (selectedNotes.length > 0) {
                pushHistory();
                selectedNotes.forEach(sel => {
                    const note = freeformNotes.find(n => n.id === sel.id);
                    if (note) {
                        note.bgColor = color;
                        sel.element.style.backgroundColor = color;
                    }
                });
                saveData();
            }
        });

        container.querySelector('.plan-clear-bg-btn')?.addEventListener('click', () => {
            const selectedNotes = selectedElements.filter(s => s.type === 'note');
            if (selectedNotes.length > 0) {
                pushHistory();
                selectedNotes.forEach(sel => {
                    const note = freeformNotes.find(n => n.id === sel.id);
                    if (note) {
                        note.bgColor = null;
                        sel.element.style.backgroundColor = 'transparent';
                    }
                });
                container.querySelector('.plan-bg-color-indicator').style.background = 'transparent';
                saveData();
            }
        });

        // Line toolbar handlers
        container.querySelector('.plan-line-delete-btn')?.addEventListener('click', deleteSelectedElement);

        container.querySelector('.plan-line-color-picker')?.addEventListener('input', e => {
            const color = e.target.value;
            container.querySelector('.plan-line-color-indicator').style.background = color;

            const selectedLines = selectedElements.filter(s => s.type === 'line');
            if (selectedLines.length > 0) {
                pushHistory();
                selectedLines.forEach(sel => {
                    const line = freeformLines.find(l => l.id === sel.id);
                    if (line) {
                        line.color = color;
                        const lineEl = sel.element.closest('.plan-note-line-container')?.querySelector('.plan-note-line') || sel.element;
                        lineEl.style.background = color;
                    }
                });
                saveData();
            }
        });

        container.querySelector('.plan-line-width-select')?.addEventListener('change', e => {
            const width = parseInt(e.target.value);

            const selectedLines = selectedElements.filter(s => s.type === 'line');
            if (selectedLines.length > 0) {
                pushHistory();
                selectedLines.forEach(sel => {
                    const line = freeformLines.find(l => l.id === sel.id);
                    if (line) {
                        line.width = width;
                        const container = sel.element.closest('.plan-note-line-container') || sel.element;
                        const lineEl = container.querySelector('.plan-note-line') || sel.element;

                        // Vertical lines use width for bar thickness, horizontal use height
                        if (lineEl.classList.contains('vertical')) {
                            lineEl.style.width = width + 'px';
                        } else {
                            lineEl.style.height = width + 'px';
                        }
                    }
                });
                saveData();
            }
        });

        // Click outside to deselect
        document.addEventListener('click', e => {
            if (!e.target.closest('.plan-inline-toolbar') &&
                !e.target.closest('.plan-note-text') &&
                !e.target.closest('.plan-note-line') &&
                !e.target.closest('.plan-week-note-text, .plan-week-block--note, .plan-week-line, .plan-week-own-line') &&
                selectedElements.length > 0) {
                deselectElement();
            }
        });

        // Keyboard delete (Backspace/Delete key). One handler: the calendar is
        // started again each time its view opens, and with two handlers one
        // Cmd+Z went back two steps.
        if (onCalendarKeyDown) document.removeEventListener('keydown', onCalendarKeyDown);
        onCalendarKeyDown = e => {
            if (!isInitialized) return;
            // Sync: Cmd/Ctrl + R does what the sync button does, while the
            // calendar is on screen. It does not reload the page.
            if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'r') {
                if (!container || container.getClientRects().length === 0) return;
                e.preventDefault();
                void syncAllCalendars({ force: true });
                return;
            }
            // A new event: Cmd/Ctrl + N, in the Calendar app. In a browser the
            // key opens a window, and in To-Do it is not the calendar's.
            if (window.__CALENDAR_APP__ && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'n') {
                if (!container || container.getClientRects().length === 0) return;
                e.preventDefault();
                newEvent();
                return;
            }
            // Copy, paste and duplicate an event.
            if (onCopyKey(e)) {
                e.preventDefault();
                return;
            }
            // Undo: Cmd/Ctrl + Z
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
                if (keyIsForTextBox(e)) return;
                // The newest change goes first. The host's own handler is on
                // the window, so it comes after this one.
                if (hostUndoIsNewest()) return;
                e.preventDefault();
                if (stepHistory('undo') && hostUndoAt > 0) e.stopPropagation();
                return;
            }

            // Redo: Cmd/Ctrl + Shift + Z. With Shift held the key comes as
            // a capital Z, which the old check never matched.
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && e.shiftKey) {
                if (keyIsForTextBox(e)) return;
                e.preventDefault();
                stepHistory('redo');
                return;
            }

            // Selected calendar event keyboard shortcuts: Escape deselects, Enter opens details, Backspace/Delete deletes.
            if (selectedCalendarEvent) {
                const typingIn = e.target;
                const box = typingIn && typingIn.closest && typingIn.closest('input, textarea, [contenteditable="true"]');
                const holdsText = box && !(box.tagName === 'INPUT' && /^(checkbox|radio|range|color|button|submit)$/i.test(box.type));
                if (!holdsText) {
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        clearSelectedCalendarEvent();
                        return;
                    }
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        const { item, el } = selectedCalendarEvent;
                        openEventCard(item, el);
                        return;
                    }
                    if (e.key === 'Backspace' || e.key === 'Delete') {
                        e.preventDefault();
                        const payload = buildOpenedEventPayload(selectedCalendarEvent.item);
                        clearSelectedCalendarEvent();
                        if (deleteEvent) deleteEvent(payload);
                        return;
                    }
                }
            }

            // Delete selected elements
            if ((e.key === 'Backspace' || e.key === 'Delete') && selectedElements.length > 0) {
                // A key that is typed in a text box belongs to the text box: the
                // label box of a highlight, the goal form, the calendar dialog.
                // Backspace there deleted the whole highlight, not one letter.
                const typingIn = e.target;
                const box = typingIn && typingIn.closest && typingIn.closest('input, textarea, [contenteditable="true"]');
                const holdsText = box && !(box.tagName === 'INPUT' && /^(checkbox|radio|range|color|button|submit)$/i.test(box.type));
                // An empty label box has nothing to delete: the key is for the line.
                if (holdsText && !(box.classList.contains('plan-line-label-field') && box.value === '')) {
                    return;
                }
                // The colour or the width of a line was the last thing pressed. The key is for the line.
                if (box && !holdsText) box.blur();
                // Don't delete if we're editing text (contenteditable) - check notes and line labels
                const editingNote = selectedElements.find(s =>
                    s.type === 'note' && s.element.getAttribute('contenteditable') === 'true'
                );
                // Also check if any line label is being edited
                const editingLabel = document.querySelector('.plan-line-label[contenteditable="true"]');
                if (editingNote || editingLabel) {
                    return; // Let normal text editing happen
                }
                e.preventDefault();
                deleteSelectedElement();
            }
        };
        document.addEventListener('keydown', onCalendarKeyDown);

        // The settings sheet changed the first day of the week.
        if (onWeekStartChange) window.removeEventListener(WEEK_START_EVENT, onWeekStartChange);
        onWeekStartChange = () => {
            if (!isInitialized) return;
            if (calendarViewMode === 'week' && !phoneWeek()) {
                weekStartDate = weekStartOf(addDays(weekStartDate, 3));
            }
            renderCalendar();
            renderFreeformElements();
            updatePeriodDisplay();
        };
        window.addEventListener(WEEK_START_EVENT, onWeekStartChange);

        // The settings sheet changed the clock: the hours are drawn again.
        if (onPrefsChange) window.removeEventListener(PREFS_EVENT, onPrefsChange);
        onPrefsChange = () => {
            if (!isInitialized) return;
            renderCalendar();
            renderFreeformElements();
        };
        window.addEventListener(PREFS_EVENT, onPrefsChange);

        // Settings changed which holidays are marked.
        const holidaysEvent = window.PlanCalendarHolidays && window.PlanCalendarHolidays.HOLIDAYS_EVENT;
        if (onHolidaysChange) window.removeEventListener(holidaysEvent, onHolidaysChange);
        onHolidaysChange = () => {
            if (!isInitialized) return;
            holidayCache = {};
            renderCalendar();
            renderFreeformElements();
        };
        if (holidaysEvent) window.addEventListener(holidaysEvent, onHolidaysChange);

        // Initialize calendar toggles
        renderCalendarToggles();
    }

    function refresh() {
        // Re-read localStorage (server hydrate writes here) then re-render
        loadData();
        loadLanguage();
        loadWeekGoals();
        updateViewModeButtons();
        renderCalendar();
        renderWeekGoals();
        renderCalendarsPill();
        scheduleLayoutRefresh();
    }

    /** Add a calendar from its address; see addCalendarFeedNow. */
    function addCalendarFeed(name, url, isPrivate) {
        if (!isInitialized || !addCalendarFeedNow) return Promise.resolve(false);
        return addCalendarFeedNow(name, url, Boolean(isPrivate));
    }

    /** Opens the form of a new item, under the + of the bar; set with the bar. */
    let openNewItem = null;
    let newEventAt = 0;

    /** Today, or the first day of the week in view when today is not in it. */
    function dayForNewItem() {
        const today = formatDateKey(new Date());
        if (calendarViewMode !== 'week') return today;
        const first = formatDateKey(weekStartDate);
        const last = formatDateKey(addDays(weekStartDate, weekVisibleDays() - 1));
        return today >= first && today <= last ? today : first;
    }

    /**
     * A new event, as from the + of the bar: Cmd+N, and "New Event" in the
     * menu of the Calendar app. Not over a form that is open, which has the
     * reader's words. The Mac can send the key and the menu for one press.
     */
    function newEvent() {
        if (!isInitialized || !openNewItem || Date.now() - newEventAt < 400) return;
        if (document.querySelector('.calendar-event-popover, [role="dialog"][aria-modal="true"]')) return;
        newEventAt = Date.now();
        openNewItem('event');
    }

    function syncCalendars(force) {
        if (!isInitialized || !syncCalendarsNow) return Promise.resolve();
        return syncCalendarsNow({ force: Boolean(force) });
    }

    return { init, destroy, refresh, newEvent, alertEvents, showEvent, syncCalendars, addCalendarFeed, setEventDraft, setTaskDraft, pickedTaskPeople: () => pickedTaskPeople(), calendarColor, calendarStartsPrivate, calendarOrder, knownGuests, upsertCalendarEvent, removeCalendarEvent, setEventMonthsMark, setPeople, setTasks, setTaskTime, setLinkableTasks, setMe, setRoadmap, holdDayTasks, dayTasksClosed, carryTask, setTaskLists, putTaskFirst, noteHostUndo };
})();

// Expose globally so React (or other host code) can call init/destroy.
if (typeof window !== 'undefined') {
    window.PlanModule = PlanModule;
}

// Export for Node/Electron
if (typeof module !== 'undefined' && module.exports) {
    module.exports = PlanModule;
}
