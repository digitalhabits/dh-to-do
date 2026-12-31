/*
 * The holidays the calendar marks on its days, as pure rules.
 *
 * A set of holidays (England's or Denmark's), each day on or off, and the
 * reader's own days, which come back every year. The choice is kept on
 * this device under HOLIDAYS_KEY. Settings writes it and sends
 * HOLIDAYS_EVENT; plan.js then draws the days again.
 *
 * Loaded before plan.js, which reads them as window.PlanCalendarHolidays.
 * Settings reads the same object for its list. No DOM in this file, so a
 * test can require it.
 */
(function (root) {
    const HOLIDAYS_KEY = 'redd-plan-holidays';
    const HOLIDAYS_EVENT = 'redd-plan-holidays';

    /*
     * A day's rule: a date ("12-25"), a number of days from Easter Sunday
     * ({ easter: -2 }), or a weekday of a month ({ month: 5, weekday: 1,
     * nth: 1 } is the first Monday of May; nth -1 is the last).
     * shown: whether the day is marked before the reader changes it. The
     * days the calendar marked before there was a choice are shown; the
     * days added with the choice are not, so nothing new comes up unasked.
     */
    const SETS = {
        england: {
            en: 'England', da: 'England',
            days: [
                { id: 'new-year', en: "New Year's Day", da: 'Nytårsdag', date: '01-01', shown: true },
                { id: 'palm-sunday', en: 'Palm Sunday', da: 'Palmesøndag', easter: -7, shown: true },
                { id: 'maundy-thursday', en: 'Maundy Thursday', da: 'Skærtorsdag', easter: -3, shown: true },
                { id: 'good-friday', en: 'Good Friday', da: 'Langfredag', easter: -2, shown: true },
                { id: 'easter-sunday', en: 'Easter Sunday', da: 'Påskedag', easter: 0, shown: true },
                { id: 'easter-monday', en: 'Easter Monday', da: '2. påskedag', easter: 1, shown: true },
                { id: 'early-may', en: 'Early May bank holiday', da: 'Bankferie (maj)', month: 5, weekday: 1, nth: 1, shown: false },
                { id: 'spring-bank', en: 'Spring bank holiday', da: 'Bankferie (forår)', month: 5, weekday: 1, nth: -1, shown: false },
                { id: 'summer-bank', en: 'Summer bank holiday', da: 'Bankferie (sommer)', month: 8, weekday: 1, nth: -1, shown: false },
                { id: 'christmas-eve', en: 'Christmas Eve', da: 'Juleaften', date: '12-24', shown: true },
                { id: 'christmas-day', en: 'Christmas Day', da: 'Juledag', date: '12-25', shown: true },
                { id: 'boxing-day', en: 'Boxing Day', da: '2. juledag', date: '12-26', shown: false },
            ],
        },
        denmark: {
            en: 'Denmark', da: 'Danmark',
            days: [
                { id: 'new-year', en: "New Year's Day", da: 'Nytårsdag', date: '01-01', shown: true },
                { id: 'palm-sunday', en: 'Palm Sunday', da: 'Palmesøndag', easter: -7, shown: true },
                { id: 'maundy-thursday', en: 'Maundy Thursday', da: 'Skærtorsdag', easter: -3, shown: true },
                { id: 'good-friday', en: 'Good Friday', da: 'Langfredag', easter: -2, shown: true },
                { id: 'easter-sunday', en: 'Easter Sunday', da: 'Påskedag', easter: 0, shown: true },
                { id: 'easter-monday', en: 'Easter Monday', da: '2. påskedag', easter: 1, shown: true },
                { id: 'ascension', en: 'Ascension Day', da: 'Kr. himmelfartsdag', easter: 39, shown: true },
                { id: 'whit-sunday', en: 'Whit Sunday', da: 'Pinsedag', easter: 49, shown: true },
                { id: 'whit-monday', en: 'Whit Monday', da: '2. pinsedag', easter: 50, shown: true },
                { id: 'constitution-day', en: 'Constitution Day', da: 'Grundlovsdag', date: '06-05', shown: true },
                { id: 'christmas-eve', en: 'Christmas Eve', da: 'Juleaften', date: '12-24', shown: true },
                { id: 'christmas-day', en: 'Christmas Day', da: 'Juledag', date: '12-25', shown: true },
                { id: 'boxing-day', en: 'Boxing Day', da: '2. juledag', date: '12-26', shown: true },
            ],
        },
    };
    const SET_IDS = ['england', 'denmark'];

    const pad = n => String(n).padStart(2, '0');
    const keyOf = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

    // Easter Sunday (the Gregorian rule).
    function easterSunday(year) {
        const a = year % 19;
        const b = Math.floor(year / 100);
        const c = year % 100;
        const d = Math.floor(b / 4);
        const e = b % 4;
        const f = Math.floor((b + 8) / 25);
        const g = Math.floor((b - f + 1) / 3);
        const h = (19 * a + b - d - g + 15) % 30;
        const i = Math.floor(c / 4);
        const k = c % 4;
        const l = (32 + 2 * e + 2 * i - h - k) % 7;
        const m = Math.floor((a + 11 * h + 22 * l) / 451);
        const month = Math.floor((h + l - 7 * m + 114) / 31) - 1;
        const day = ((h + l - 7 * m + 114) % 31) + 1;
        return new Date(year, month, day);
    }

    /** The day a rule gives in a year, as "YYYY-MM-DD"; null if none. */
    function dateOf(day, year) {
        if (typeof day.date === 'string') {
            const [m, d] = day.date.split('-').map(Number);
            const date = new Date(year, m - 1, d);
            // 29 February comes only in a leap year.
            return date.getMonth() === m - 1 ? keyOf(date) : null;
        }
        if (Number.isFinite(day.easter)) {
            const date = easterSunday(year);
            date.setDate(date.getDate() + day.easter);
            return keyOf(date);
        }
        if (day.month && Number.isFinite(day.weekday) && day.nth) {
            if (day.nth > 0) {
                const date = new Date(year, day.month - 1, 1);
                date.setDate(1 + ((day.weekday - date.getDay() + 7) % 7) + 7 * (day.nth - 1));
                return keyOf(date);
            }
            const date = new Date(year, day.month, 0);
            date.setDate(date.getDate() - ((date.getDay() - day.weekday + 7) % 7));
            return keyOf(date);
        }
        return null;
    }

    /** What is kept, made whole: { set, on, off, own }. */
    function normalisePrefs(value) {
        const v = value && typeof value === 'object' ? value : {};
        const ids = list => (Array.isArray(list) ? list.filter(x => typeof x === 'string') : []);
        return {
            set: SET_IDS.includes(v.set) || v.set === 'none' ? v.set : null,
            on: ids(v.on),
            off: ids(v.off),
            own: (Array.isArray(v.own) ? v.own : []).filter(d =>
                d && typeof d.id === 'string' && typeof d.name === 'string' && d.name.trim() &&
                typeof d.date === 'string' && /^\d{2}-\d{2}$/.test(d.date)),
        };
    }

    function readPrefs(storage) {
        try {
            return normalisePrefs(JSON.parse((storage || root.localStorage).getItem(HOLIDAYS_KEY) || 'null'));
        } catch (e) {
            return normalisePrefs(null);
        }
    }

    /** The set shown: the one picked, else the one of the language. */
    function setIdOf(prefs, lang) {
        if (prefs.set) return prefs.set;
        return lang === 'da' ? 'denmark' : 'england';
    }

    function isShown(day, prefs) {
        if (prefs.off.includes(day.id)) return false;
        if (prefs.on.includes(day.id)) return true;
        return day.shown;
    }

    /** { "YYYY-MM-DD": name } for a year: the set's days shown, and the reader's own. */
    function forYear(year, prefs, lang) {
        const p = normalisePrefs(prefs);
        const out = {};
        const set = SETS[setIdOf(p, lang)];
        if (set) {
            for (const day of set.days) {
                if (!isShown(day, p)) continue;
                const key = dateOf(day, year);
                if (key) out[key] = lang === 'da' ? day.da : day.en;
            }
        }
        for (const day of p.own) {
            const key = dateOf(day, year);
            if (!key) continue;
            const name = day.name.trim();
            out[key] = out[key] ? `${out[key]} · ${name}` : name;
        }
        return out;
    }

    /** The rule in words, for Settings: "25 Dec", "Easter −2", "Last Mon of May". */
    function ruleText(day, lang) {
        const da = lang === 'da';
        const months = da
            ? ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']
            : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        if (typeof day.date === 'string') {
            const [m, d] = day.date.split('-').map(Number);
            return da ? `${d}. ${months[m - 1]}` : `${d} ${months[m - 1]}`;
        }
        if (Number.isFinite(day.easter)) {
            const word = da ? 'Påske' : 'Easter';
            if (day.easter === 0) return word;
            return `${word} ${day.easter > 0 ? '+' : '−'}${Math.abs(day.easter)}`;
        }
        if (day.month) {
            const which = day.nth === -1 ? (da ? 'Sidste' : 'Last') : (da ? '1.' : '1st');
            return da ? `${which} mandag i ${months[day.month - 1]}` : `${which} Mon of ${months[day.month - 1]}`;
        }
        return '';
    }

    const api = {
        HOLIDAYS_KEY, HOLIDAYS_EVENT, SETS, SET_IDS,
        easterSunday, dateOf, normalisePrefs, readPrefs, setIdOf, isShown, forYear, ruleText,
    };
    root.PlanCalendarHolidays = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
