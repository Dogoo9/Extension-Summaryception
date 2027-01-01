// Index the event log once per revision. Child links and extracts are derived
// data, so a rewind never has to repair a second, persisted summary tree.
import { timeline } from './timeline.js';

const views = new WeakMap();
const normalize = text => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const tokens = text => normalize(text).match(/[\p{L}\p{M}\p{N}]+/gu) || [];
const limits = [0, 0, 420, 560, 720, 960];
const labels = ['Dialogue', 'Episode', 'Scene', 'Chapter', 'Arc', 'Campaign'];

function shorten(text, max) {
    if (text.length <= max) return text;
    const cut = text.lastIndexOf(' ', max - 1);
    return text.slice(0, cut > max / 2 ? cut : max - 1).replace(/[\uD800-\uDBFF]$/, '') + '…';
}

// Keep an opening and outcome, then prefer the developments that stand out
// against recurring background activity. At each level only extracts that
// survived the preceding level compete for space. Never rewrite the quotes.
function consolidate(children, limit) {
    const distinct = new Map();
    const frequency = new Map();
    for (const child of children) {
        for (const point of child.points) {
            const key = normalize(point.text);
            if (distinct.has(key)) continue;
            const terms = new Set(tokens(key).filter(t => /\p{L}/u.test(t)));
            distinct.set(key, { point, terms });
            for (const term of terms) frequency.set(term, (frequency.get(term) || 0) + 1);
        }
    }
    const choices = [...distinct.values()];
    for (const row of choices) {
        const sum = [...row.terms].reduce((n, term) => n + 1 / frequency.get(term), 0);
        row.score = sum / Math.sqrt(row.terms.size || 1);
    }
    if (choices.length) choices[0].score = choices.at(-1).score = Infinity;
    choices.sort((a, b) => b.score - a.score || a.point.from - b.point.from);
    const points = [];
    const formats = new Map();
    for (const { point } of choices) {
        // Routine notes can differ only in a date or watch number. Keep
        // the underlying events but limit their share of the recap.
        const form = normalize(point.text).replace(/\d+/g, '#');
        if (formats.get(form) >= 2) continue;
        const cost = point.text.length + (points.length ? 1 : 0);
        if (cost > limit) continue;
        points.push(point);
        formats.set(form, (formats.get(form) || 0) + 1);
        limit -= cost;
    }
    return points.sort((a, b) => a.from - b.from);
}

function parent(level, children, title = '') {
    const points = consolidate(children, limits[level]);
    const worlds = [...new Set(children.flatMap(c => c.worlds))];
    const mixed = worlds.length > 1 || children.some(c => c.mixed || c.world !== children[0].world);
    return {
        level, title, children, points, worlds, mixed, unknown: children.some(c => c.unknown),
        world: mixed ? '' : children[0]?.world || '',
        historical: children.some(c => c.historical),
        from: children[0]?.from ?? -1, to: children.at(-1)?.to ?? -1,
        count: children.reduce((n, child) => n + child.count, 0),
        summary: points.map(p => p.text).join(' '),
    };
}

function episode(e, clock) {
    const { from, to } = e;
    const summary = e.text.trim().replace(/\s+/g, ' ');
    const title = e.scene || '';
    const worlds = new Map();
    const track = (name = '') => worlds.set(normalize(name), name);
    track(clock.worldAt(from));
    track(clock.worldAt(to));
    let historical = clock.flashbacks.has(from) || clock.flashbacks.has(to);
    // The caption of a transfer can contain the rules of both places.
    // Keep it in the archive but never present it as local evidence.
    for (const row of e.timeline || []) {
        if (!clock.singleWorld && row.world) track(row.world);
        if (!clock.singleWorld && row.type === 'travel') track(row.from);
        if (row.type === 'flashback' || clock.flashbacks.has(row.source)) historical = true;
    }
    const mixed = worlds.size > 1;
    const world = mixed ? '' : clock.worldAt(to);
    const point = { from, to, text: shorten(summary, 132) };
    const range = {
        from, to, world, worlds: [...worlds.values()].filter(name => name && name !== '-'),
        unknown: worlds.has('') || worlds.has('-'), mixed, historical,
    };
    return {
        ...range, level: 1, title, summary, count: 1, arc: e.arc || '',
        points: [point],
        // Level zero is a source pointer. Read the original text from the
        // active chat, keeping edits, swipes and user hides authoritative.
        children: [{ ...range, level: 0, title: '', summary: '', children: [] }],
    };
}

function groups(items, startsGroup) {
    const result = [];
    for (const item of items) {
        if (!result.length || startsGroup(result.at(-1), item)) result.push([]);
        result.at(-1).push(item);
    }
    return result;
}

function startsArc(group, next) {
    const previous = group.at(-1);
    return previous.to + 1 !== next.from || next.mixed || previous.mixed
        || next.world !== previous.world || next.historical !== previous.historical
        || normalize(next.arc) !== normalize(previous.arc) || (!next.arc && group.length >= 8);
}

export function hierarchy(bank, timelineView) {
    const { events } = bank;
    const cached = views.get(events);
    if (cached && cached.length === events.length && cached.timelineView === timelineView
        && cached.singleWorld === bank.singleWorld) return cached.view;
    const clock = timelineView ?? timeline(events, bank.singleWorld);
    const episodes = [];
    let previous;
    for (const event of events) {
        if (!event.text?.trim() || event.from < 0) continue;
        const next = episode(event, clock);
        // The compactor omits unchanged headings. Carry public titles only
        // within a continuous run of episodes in the same world.
        if (previous && !next.mixed && !next.historical && previous.world === next.world
            && previous.to + 1 === next.from) {
            if (event.arc == null) next.arc = previous.arc;
            if (event.scene == null && next.arc === previous.arc) next.title = previous.title;
        }
        episodes.push(next);
        previous = next.mixed || next.historical || event.facts?.some(f => f.knownBy?.length) ? null : next;
    }
    const scenes = [];
    const chapters = [];
    const arcs = [];
    for (const strand of groups(episodes, startsArc)) {
        const cuts = groups(strand, (scene, next) => normalize(scene[0].title) !== normalize(next.title)
            || scene.length >= (next.title ? 4 : 2));
        const pages = cuts.map(cut => parent(2, cut, cut[0].title));
        const volumes = groups(pages, part => part.length >= 3).map(part => parent(3, part, part[0].title));
        scenes.push(...pages);
        chapters.push(...volumes);
        arcs.push(parent(4, volumes, strand[0].arc));
    }
    const view = { episodes, scenes, chapters, arcs, campaign: parent(5, arcs), world: clock.world };
    views.set(events, { view, timelineView, length: events.length, singleWorld: bank.singleWorld });
    return view;
}

function overlaps(indices, node) {
    let lo = 0, hi = indices.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (indices[mid] < node.from) lo = mid + 1;
        else hi = mid;
    }
    return lo < indices.length && indices[lo] <= node.to;
}

// Fit whole supporting points before clipping a single long one. The
// opening survives short budgets when the request names only a chapter.
function line(node, room, terms) {
    const label = labels[node.level] + ' #' + node.from + '–' + node.to + ' · ';
    const title = node.title ? node.title + ' — ' : '';
    const budget = room - label.length - JSON.stringify(title).length;
    if (budget < Math.min(node.summary.length, 28)) return '';
    const points = node.points.map((point, i) => ({
        point, score: matches(point.text, terms) * 3 + (i === 0 ? 2 : i === node.points.length - 1 ? 1 : 0),
    })).sort((a, b) => b.score - a.score || a.point.from - b.point.from);
    let remaining = budget;
    const picked = [];
    for (const { point } of points) {
        const cost = JSON.stringify(point.text).length - 2 + (picked.length ? 1 : 0);
        if (cost <= remaining) {
            picked.push(point);
            remaining -= cost;
        } else if (!picked.length) {
            // JSON escaping also counts against the prompt. A literal
            // quote or backslash may consume two characters.
            let text = shorten(point.text, remaining);
            while (JSON.stringify(text).length - 2 > remaining) text = shorten(text, text.length - 1);
            picked.push({ ...point, text });
            break;
        }
    }
    const body = picked.sort((a, b) => a.from - b.from).map(p => p.text).join(' ');
    const text = label + JSON.stringify(title + body);
    return text.length <= room ? text : '';
}

const noise = new Set(('the about when what where who why how did was were and has are happened happen during ' +
    'before then earlier past current previous first last latest original previously originally chapter arc scene').split(' '));
const matches = (text, terms) => new Set(tokens(text).filter(w => terms.has(w))).size;
const phraseOf = text => ' ' + tokens(text).join(' ') + ' ';

export function campaignRequest(query) {
    return /\b(?:story\s+so\s+far|across\s+(?:all\s+)?worlds)\b/i.test(query)
        || (/\bcampaign\b/i.test(query) && /\b(?:recap|summary|overview|summari[sz]e|whole|entire|history)\b/i.test(query));
}

export function mentionsWorld(query, world) {
    const phrase = phraseOf(world);
    return phrase.length > 2 && phraseOf(query).includes(phrase);
}

// Ordinary dialogue uses targeted source retrieval. Broader narrative
// summaries are for explicit titles, earlier events and recap requests.
export function searchHierarchy(view, query, maxChars, options = {}) {
    const { historical = false, world = view.world, blocked } = options;
    if (!view.episodes.length || !query || !Number.isFinite(maxChars) || maxChars < 20) return '';
    const phrase = phraseOf(query);
    const terms = new Set(tokens(query).filter(w => w.length > 2 && !noise.has(w)));
    const campaign = campaignRequest(query);
    const overview = campaign || /\b(?:overview|recap|summari[sz]e|summary so far)\b/i.test(query);
    const local = normalize(world);
    const permitted = new Set([local]);
    if (historical && !campaign) {
        for (const name of view.campaign.worlds) if (mentionsWorld(query, name)) permitted.add(normalize(name));
    }
    const section = /\b(arc|chapter|scene)s?\b/i.exec(query)?.[1]?.toLowerCase();
    const earliest = /\b(?:first|earliest|opening)\b/i.test(query);
    const exclusions = blocked?.size ? [...blocked].sort((a, b) => a - b) : [];
    const candidates = [];
    const visit = (node, namedParent) => {
        const named = node.title && phrase.includes(phraseOf(node.title));
        // A transfer caption may mention two worlds at the very same
        // source index. A source blocklist alone cannot isolate it.
        const forbidden = historical
            ? !campaign && ((node.unknown && local) || node.worlds.some(w => !permitted.has(normalize(w))))
            : node.historical || node.mixed || normalize(node.world) !== local;
        const excluded = forbidden || overlaps(exclusions, node);
        const requested = labels[node.level].toLowerCase() === section;
        if (!excluded && (named || namedParent || overview || requested || historical)) {
            const hits = matches(node.summary, terms);
            if (hits || named || namedParent || overview || requested) {
                const score = (named ? 50 : namedParent ? 20 : 0) + hits * 2
                    + (requested ? 15 : 0) + (overview ? node.level * 5 : -node.level);
                candidates.push({ node, score });
            }
        }
        if (node.level > 2) {
            for (const child of node.children) visit(child, namedParent || (named && excluded));
        }
    };
    visit(view.campaign, false);
    candidates.sort((a, b) => b.score - a.score || (earliest ? a.node.from - b.node.from : b.node.to - a.node.to));
    const selected = [];
    let room = Math.floor(maxChars);
    for (const { node } of candidates) {
        if (selected.some(s => node.from <= s.to && node.to >= s.from)) continue;
        const text = line(node, room, terms);
        if (!text) continue;
        selected.push({ text, from: node.from, to: node.to });
        room -= text.length + 1;
        if (selected.length === 3 || room < 20) break;
    }
    return selected.sort((a, b) => a.from - b.from).map(s => s.text).join('\n');
}
