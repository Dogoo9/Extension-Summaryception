// All clocks advance only on explicit evidence. A traveller's experienced
// duration never implies a conversion between two worlds' calendars.
import { t } from './translate.js';

const key = s => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const field = s => typeof s === 'string' && s.length > 0 && s.length <= 128 && s.trim() === s && !/[|\u0000-\u001f]/.test(s);
const named = s => field(s) && s !== '-';
const list = a => Array.isArray(a) && a.length <= 64 && a.every(name => named(name) && !name.includes(','));
const split = value => value == null || value === '-' ? [] : value.split(',').map(x => x.trim());
const units = { w: 604800, d: 86400, h: 3600, m: 60, s: 1 };
const pad = n => String(n).padStart(2, '0');

function duration(text) {
    if (!named(text)) return null;
    const parts = { y: 0, mo: 0, seconds: 0 };
    const tokens = text.match(/\d+\s*(?:mo|[ywdhms])/gi);
    if (!tokens || tokens.join('').toLowerCase().replace(/\s/g, '') !== text.toLowerCase().replace(/\s/g, '')) return null;
    for (const token of tokens) {
        const unit = token.match(/[a-z]+$/i)[0].toLowerCase();
        const count = Number.parseInt(token, 10);
        if (count > 1000000) return null;
        if (unit === 'mo' || unit === 'y') parts[unit] += count;
        else parts.seconds += count * units[unit];
    }
    return parts;
}

function describe({ y, mo, seconds }) {
    const parts = [];
    if (y) parts.push(y + 'y');
    if (mo) parts.push(mo + 'mo');
    for (const unit of ['d', 'h', 'm', 's']) {
        const count = Math.floor(seconds / units[unit]);
        if (count) parts.push(count + unit);
        seconds %= units[unit];
    }
    return parts.join(' ') || '0m';
}

// Midnight arithmetic is defined only where the clock is unambiguous.
// Preserve custom calendars and year/month offsets as a label plus a delta.
function localTime(anchor, delta) {
    const match = /^(?:(Day \d+|\d{4}-\d{2}-\d{2})[ T])?([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/i.exec(anchor);
    const relative = () => (anchor || 'unknown') + ' +' + describe(delta);
    if (!match || delta.y || delta.mo) return relative();
    const [, label, hours, minutes, seconds] = match;
    const total = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds || 0) + delta.seconds;
    const days = Math.floor(total / units.d);
    const time = pad(Math.floor(total / units.h) % 24) + ':' + pad(Math.floor(total / units.m) % 60)
        + (seconds || total % 60 ? ':' + pad(total % 60) : '');
    if (!label) return days ? '+' + days + 'd ' + time : time;
    if (/^day /i.test(label)) {
        const day = Number(label.slice(4)) + days;
        return Number.isSafeInteger(day) ? 'Day ' + day + ' ' + time : relative();
    }
    const date = new Date(label + 'T00:00:00Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== label) return relative();
    date.setUTCDate(date.getUTCDate() + days);
    if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() > 9999) return relative();
    return date.toISOString().slice(0, 10) + ' ' + time;
}

/** @param {object} row Source-linked timeline update from chat metadata. @returns {boolean} */
export function validTimelineEntry(row) {
    if (!Number.isSafeInteger(row?.source) || row.source < 0) return false;
    // Extra scope fields would affect source filtering and summary grouping.
    if ((row.type === 'elapsed' && row.world !== undefined)
        || (row.type !== 'travel' && row.from !== undefined)) return false;
    switch (row.type) {
        case 'focus': return Boolean(named(row.world) && field(row.place) && field(row.time));
        case 'clock':
        case 'flashback': return Boolean(named(row.world) && field(row.time));
        case 'advance': return Boolean(named(row.world) && duration(row.duration));
        case 'elapsed': return Boolean(named(row.name) && duration(row.duration));
        case 'present': return Boolean(named(row.world) && list(row.people) && row.people.length);
        case 'travel': return Boolean(field(row.from) && named(row.world) && list(row.people)
            && list(row.items) && (row.people.length || row.items.length));
        default: return false;
    }
}

// Both input paths validate exactly the same fields. Only the model path
// handles presentation quirks or recovers from optional malformed rows.
export function timelineEntry([at, action, ...args]) {
    const number = /^(?:\[(\d+)\]|#?(\d+))$/.exec(at);
    const source = Number(number?.[1] ?? number?.[2]);
    const type = action?.toLowerCase();
    const [world, value, third, fourth] = args;
    const row = { source, type };
    switch (type) {
        case 'focus': Object.assign(row, { world, place: value, time: third }); break;
        case 'clock':
        case 'flashback': Object.assign(row, { world, time: value }); break;
        case 'advance': Object.assign(row, { world, duration: value }); break;
        case 'elapsed': Object.assign(row, { name: world, duration: value }); break;
        case 'present': Object.assign(row, { world, people: split(value) }); break;
        case 'travel': Object.assign(row, { from: world, world: value, people: split(third), items: split(fourth) }); break;
    }
    const arity = type === 'travel' ? [3, 4] : type === 'focus' ? [3] : [2];
    return arity.includes(args.length) && validTimelineEntry(row) ? row : null;
}

/** @param {string} text Manually edited timeline. @returns {object[]} */
export function parseTimeline(text) {
    if (!text || /^none\.?$/i.test(text.trim())) return [];
    return text.split(/\r?\n/).filter(line => line.trim()).map(line => {
        const row = timelineEntry(line.trim().replace(/^[-*]\s+/, '').split('|').map(x => x.trim()));
        if (!row) throw new Error(t`Invalid timeline entry. Check the source and fields.`);
        return row;
    });
}

/**
 * @param {object[]} rows Source-linked timeline updates.
 * @returns {string} Editable lines using the same fields as the model.
 */
export function formatTimeline(rows = []) {
    return rows.map(row => {
        const prefix = ['[' + row.source + ']', row.type];
        switch (row.type) {
            case 'focus': return [...prefix, row.world, row.place, row.time].join(' | ');
            case 'clock':
            case 'flashback': return [...prefix, row.world, row.time].join(' | ');
            case 'advance': return [...prefix, row.world, row.duration].join(' | ');
            case 'elapsed': return [...prefix, row.name, row.duration].join(' | ');
            case 'present': return [...prefix, row.world, row.people.join(', ')].join(' | ');
            case 'travel': return [...prefix, row.from, row.world, row.people.join(', ') || '-', row.items.join(', ') || '-'].join(' | ');
            default: throw new Error(t`Invalid timeline entry. Check the source and fields.`);
        }
    }).join('\n');
}

function accumulate(map, name, amount) {
    const previous = map.get(key(name)) || { y: 0, mo: 0, seconds: 0 };
    const plus = duration(amount);
    for (const unit of Object.keys(previous)) previous[unit] += plus[unit];
    map.set(key(name), previous);
    return previous;
}

/**
 * Replaying a trimmed event array also restores the clocks on its branch.
 * @param {object[]} events Saved episode updates.
 * @param {boolean} singleWorld Treat the recorded destinations as local places.
 */
export function timeline(events, singleWorld = false) {
    const worlds = new Map(), people = new Map(), items = new Map();
    const anchors = new Map(), offsets = new Map(), ages = new Map();
    const history = [], log = [], warnings = [];
    const rows = events.flatMap(e => e.timeline || []).sort((a, b) => a.source - b.source);
    const historical = new Map(rows.filter(row => row.type === 'flashback').map(row => [row.source, row.world]));
    // The option changes the replay, never the original rows. Give the
    // unlabelled opening the same scope as the first named location.
    const first = singleWorld && rows.find(r => r.world && !historical.has(r.source));
    const home = first ? (first.from && first.from !== '-' ? first.from : first.world) : '';
    let world = home;
    function entry(map, name, initial) {
        const id = key(name);
        if (!map.has(id)) map.set(id, { name, ...initial });
        return map.get(id);
    }
    function getWorld(name) {
        return entry(worlds, home || name, { place: '', time: '' });
    }
    function locate(map, names, row) {
        for (const name of names) {
            const who = entry(map, name, map === people ? { elapsed: '' } : {});
            if (!singleWorld && row.type === 'travel' && who.world && row.from !== '-' && key(who.world) !== key(row.from)) {
                warnings.push(t`#${row.source} · ${name} left ${row.from} but was last seen in ${who.world}.`);
            }
            who.world = getWorld(row.world).name;
            who.source = row.source;
        }
    }
    const seen = new Set();
    for (const row of rows) {
        const { source, type } = row;
        // A single time jump can be recorded against both location names.
        const id = singleWorld && type === 'advance'
            ? JSON.stringify([source, type, duration(row.duration)]) : JSON.stringify(row);
        if (seen.has(id)) continue;
        seen.add(id);
        if (historical.has(source)) {
            if (type === 'flashback') log.push({ source, type, text: t`Flashback · ${row.world} · ${row.time}` });
            continue;
        }
        if (type === 'elapsed') {
            const person = entry(people, row.name, { world: '' });
            person.elapsed = describe(accumulate(ages, row.name, row.duration));
            person.elapsedSource = source;
            log.push({ source, type, text: t`${person.name} experienced ${row.duration}.` });
            continue;
        }
        if (type === 'travel' && row.from !== '-') getWorld(row.from);
        const local = getWorld(row.world);
        const localId = key(local.name);
        if (type === 'focus' || type === 'travel') {
            world = local.name;
            history.push({ source, world: singleWorld ? row.world : world });
        }
        if (type === 'focus') local.place = row.place === '-' ? '' : row.place;
        if (type === 'travel') local.place = singleWorld && key(row.world) !== localId ? row.world : '';
        if ((type === 'focus' && row.time !== '-') || type === 'clock') {
            local.time = row.time === '-' ? '' : row.time;
            anchors.set(localId, local.time);
            offsets.delete(localId);
            local.source = source;
        }
        let text;
        if (type === 'travel') {
            locate(people, row.people, row);
            locate(items, row.items, row);
            text = [row.from + ' → ' + row.world, ...row.people, ...row.items].join(' · ');
        } else if (type === 'present') {
            locate(people, row.people, row);
            text = [local.name, ...row.people].join(' · ');
        } else {
            if (type === 'advance') {
                local.time = localTime(anchors.get(localId) || '', accumulate(offsets, local.name, row.duration));
                local.source = source;
            }
            text = [local.name, local.place, type === 'advance' ? '+' + row.duration : '', local.time].filter(Boolean).join(' · ');
        }
        log.push({ source, type, text });
    }
    const sourceWorldAt = (source, includeFlashback = true) => {
        if (includeFlashback && historical.has(source)) return historical.get(source);
        let lo = 0, hi = history.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (history[mid].source <= source) lo = mid + 1;
            else hi = mid;
        }
        return history[lo - 1]?.world || '';
    };
    // Canon corrections must retain their original scope across mode changes.
    const worldAt = singleWorld ? () => home : sourceWorldAt;
    return { world, singleWorld, worlds: [...worlds.values()], people: [...people.values()], items: [...items.values()],
        log, warnings, worldAt, sourceWorldAt, flashbacks: new Set(historical.keys()) };
}

/**
 * Compact, bounded context. Selected subjects take precedence over the
 * rest of the cast. A historical query may include dated transition rows.
 * @param {ReturnType<typeof timeline>} view Replayed clocks and locations.
 * @param {number} maxChars Space left for the entire block, including labels.
 * @param {string} query Latest player message.
 */
export function timelineText(view, maxChars, query = '') {
    if (!view.log.length || !(maxChars > 0)) return '';
    const phrase = s => ' ' + key(s).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim() + ' ';
    const words = phrase(query);
    const mentioned = name => words.includes(phrase(name));
    const lines = [];
    let room = maxChars;
    const add = line => {
        const cost = line.length + (lines.length ? 1 : 0);
        if (cost > room) return;
        room -= cost;
        lines.push(line);
    };
    const clock = w => [w.name, w.place, w.time || 'unknown time'].filter(Boolean).join(' · ');
    const person = p => p.name + ' @ ' + (p.world || 'unknown') + (p.elapsed ? ' · experienced ' + p.elapsed : '');
    const current = view.worlds.find(w => w.name === view.world);
    if (current) {
        add('Active world · ' + clock(current));
        if (!lines.length) add('Active world · ' + current.name);
    }
    const rest = view.worlds.filter(w => w !== current);
    const cast = [...view.people, ...view.items];
    for (const w of rest) if (mentioned(w.name)) add('Last clock · ' + clock(w));
    for (const p of cast) if (mentioned(p.name)) add(person(p));
    if (view.warnings.length) add('Conflict · ' + view.warnings.at(-1));
    if (/\b(?:before|original|when|earlier|flashback|returned|journey|travelled|trip)\b/i.test(query)) {
        for (let i = view.log.length - 1; i >= 0 && room >= 20; i--) {
            const row = view.log[i];
            if (row.type === 'travel' || row.type === 'flashback') add('Past #' + row.source + ' · ' + row.text);
            if (lines.length >= 6) break;
        }
    }
    for (const w of rest) if (!mentioned(w.name)) add('Last clock · ' + clock(w));
    for (const p of cast) if (!mentioned(p.name)) add(person(p));
    return lines.join('\n');
}
