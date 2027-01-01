// Derived views only. Replaying the same event log after a rewind restores
// the previous value, including the belief held before a later revelation.
import { validFact } from './story.js';
import { timeline, timelineText, parseTimeline, formatTimeline, validTimelineEntry } from './timeline.js';
import { hierarchy, campaignRequest, mentionsWorld } from './hierarchy.js';
import { t } from './translate.js';

const norm = s => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
export const factId = f => JSON.stringify([f.kind, norm(f.subject), norm(f.key),
    norm(f.world === '*' && f.kind !== 'canon' ? '' : f.world || '')]);
const views = new WeakMap();

export function validateLayers(event, hashes) {
    const { facts = [], arc, scene, timeline: rows = [], amendments = [] } = event;
    if ((arc != null && (typeof arc !== 'string' || arc.length > 140 || /[\r\n]/.test(arc)))
        || (scene != null && (typeof scene !== 'string' || scene.length > 140 || /[\r\n]/.test(scene)))
        || !Array.isArray(rows) || rows.some(row => !validTimelineEntry(row) || !event.text
            || row.source < event.from || row.source > event.to || !hashes[row.source]?.startsWith('v'))
        || !Array.isArray(facts) || !Array.isArray(amendments)
        || facts.some(f => !validFact(f) || f.writer != null || !event.text || f.source < event.from || f.source > event.to
            || !hashes[f.source]?.startsWith('v'))
        || amendments.some(f => !event.edited || !validFact(f?.value === '' ? { ...f, value: '-' } : f)
            || f.source > event.to || !hashes[f.source]?.startsWith('v'))) {
        throw new Error(t`Invalid memory record. Check the source message and fields.`);
    }
}

export function timelineDraft(bank) {
    return formatTimeline(bank.events.flatMap(e => e.timeline || []));
}

// Assign edits to the original passage, so a fork or swipe rewinds them too.
export function replaceTimeline(bank, text, chat) {
    const events = bank.events.map(event => {
        const copy = { ...event };
        delete copy.timeline;
        return copy;
    });
    let i = 0;
    for (const row of parseTimeline(text).sort((a, b) => a.source - b.source)) {
        while (i < events.length && (!events[i].text || events[i].to < row.source)) i++;
        const event = events[i];
        if (!event || event.from > row.source || !bank.hashes[row.source]?.startsWith('v') || !chat[row.source]) {
            throw new Error(t`Timeline entries require an original message from a saved passage.`);
        }
        (event.timeline ??= []).push(row);
    }
    for (const event of events) validateLayers(event, bank.hashes);
    return { ...bank, version: 8, events };
}

function scopedFact(row, clocks) {
    // Portable character facts follow a stable subject across worlds.
    const world = row.world || (row.kind === 'canon' && clocks.worldAt(row.source));
    const status = clocks.flashbacks.has(row.source) ? 'historical' : row.status;
    if (!world && !status) return row;
    return { ...row, ...(world && { world }), ...(status && { status }) };
}

const tentative = fact => ['reported', 'disputed'].includes(fact.status)
    || ['dialogue', 'rumour', 'inference'].includes(fact.authority);

export function layers(bank) {
    const cached = views.get(bank.events);
    if (cached && cached.count === bank.events.length) return cached;
    const clocks = timeline(bank.events);
    const tree = hierarchy(bank, clocks);
    const active = new Map();
    const claims = new Map();
    const inactive = new Set();
    const history = [];
    const stories = new Map();
    const origins = new Map();
    const last = new Map();

    function change(f, at, writer = false) {
        const id = factId(f);
        const previous = active.get(id);
        const row = { ...f, since: at };
        history.push(row);
        if (!writer && (f.status === 'historical' || previous?.source > at)) {
            row.status = 'historical';
            inactive.add(f.source);
            return;
        }
        // Claims are evidence of what was said. They cannot change the world.
        // Beliefs and personal knowledge are independent of the underlying state.
        if (!writer && tentative(f) && (f.status === 'disputed' || !['belief', 'knowledge'].includes(f.kind))) {
            row.status = previous && norm(previous.value) !== norm(f.value) ? 'disputed' : f.status || 'reported';
            if (claims.has(id)) claims.get(id).until = at;
            claims.set(id, row);
            inactive.add(f.source);
            return;
        }
        if (claims.has(id)) {
            claims.get(id).until = at;
            claims.delete(id);
        }
        if (last.has(id)) last.get(id).until = at;
        last.set(id, row);
        if (previous) inactive.add(previous.source);
        if (writer || f.status === 'retired') inactive.add(f.source);
        if (f.value && f.status !== 'retired') active.set(id, f);
        else active.delete(id);
    }

    for (const e of bank.events) {
        // Prose checkpoints also belong to the world in which they were
        // written. Returning restores its most recent local state.
        const flashback = !e.edited && (clocks.flashbacks.has(e.to)
            || (e.timeline?.length && e.timeline.every(r => r.type === 'flashback')));
        if (!flashback && e.changes) {
            const key = norm(clocks.worldAt(e.to, false));
            if (!stories.has(key)) {
                stories.set(key, {});
                origins.set(key, {});
            }
            for (const [section, value] of Object.entries(e.changes)) {
                // Editing just the pins must not erase the original audience.
                if (e.edited && stories.get(key)[section] === value) continue;
                stories.get(key)[section] = value;
                origins.get(key)[section] = e;
            }
        }
        for (const f of [...(e.facts || [])].sort((a, b) => a.source - b.source)) {
            change(scopedFact(f, clocks), f.source);
        }
        for (const f of e.amendments || []) {
            change({ ...f, writer: true, status: f.value ? 'confirmed' : 'retired' }, e.to, true);
        }
    }
    for (const f of active.values()) if (!f.writer) inactive.delete(f.source);
    const conflicts = [...claims.values()].filter(row => row.status === 'disputed')
        .map(row => t`#${row.source} · Disputed claim about ${row.subject} (${row.key}).`);
    const facts = [...active.values()].sort((a, b) => a.source - b.source);
    const view = {
        count: bank.events.length, arcs: tree.arcs, hierarchy: tree, timeline: clocks, history, conflicts,
        claims: [...claims.values()], stories, origins, inactive, facts,
    };
    views.set(bank.events, view);
    return view;
}

export function currentStory(bank, actor = '') {
    const { stories, origins, timeline } = layers(bank);
    const key = norm(timeline.world);
    const story = { ...stories.get(key) };
    // Prose lacks sentence-level attribution. Omit the whole section
    // if its source passage contains private material for another speaker.
    if (actor) {
        for (const section of Object.keys(story)) {
            if (origins.get(key)[section].facts?.some(f => privateFor(f, actor))) delete story[section];
        }
    }
    return story;
}

export function factLine(f) {
    const labels = [f.kind, '#' + f.source, f.world, f.writer ? 'writer' : f.authority, f.status,
        f.knownBy?.length ? 'known by ' + f.knownBy.join(', ') : ''];
    return '[' + labels.filter(Boolean).join(' · ') + '] ' + f.subject + ' / ' + f.key + ' — ' + f.value;
}

function privateFor(f, actor) {
    return actor && f.knownBy?.length && !f.knownBy.some(name => norm(name) === norm(actor));
}

function allowed(f, view, actor) {
    if (privateFor(f, actor)) return false;
    if (!f.world) return f.kind !== 'canon' || !view.world;
    if (f.world === '*') return true;
    const [world, region] = f.world.split('/');
    if (norm(world) !== norm(view.world)) return false;
    const local = view.worlds.find(w => w.name === view.world);
    return !region || norm(local?.place || '') === norm(region);
}

// Prefer a local exception over a broader rule for the same property.
// Keep both in the editor and restore the wider rule when leaving.
function overrides(view, actor) {
    const groups = new Map();
    const hidden = new Set();
    for (const fact of view.facts) {
        if (!allowed(fact, view.timeline, actor)) continue;
        const id = JSON.stringify([fact.kind, norm(fact.subject), norm(fact.key)]);
        const priority = !fact.world || fact.world === '*' ? 0 : fact.world.includes('/') ? 2 : 1;
        const current = groups.get(id);
        if (current && current.priority > priority) hidden.add(fact);
        else {
            if (current && current.priority < priority) hidden.add(current.fact);
            groups.set(id, { priority, fact });
        }
    }
    return hidden;
}

// A direct Name@origin reference disambiguates multiple versions of a
// character even when they are in the same room.
function counterpartFilter(rows, query) {
    if (!query.includes('@')) return () => false;
    const names = new Set();
    const direct = new Set();
    for (const f of rows) {
        if (f.subject.includes('@') && mentionsWorld(query, f.subject)) {
            names.add(norm(f.subject.split('@')[0]));
            direct.add(norm(f.subject));
        }
    }
    return f => names.has(norm(f.subject.split('@')[0])) && !direct.has(norm(f.subject));
}

// Derive a speaker's time and travel notes only from available evidence.
// Filtering after replay could still leak a private duration in a cumulative clock.
export function visibleTimeline(bank, actor) {
    const view = layers(bank);
    if (!actor) return view.timeline;
    const hidden = new Set(view.history.filter(f => privateFor(f, actor)).map(f => f.source));
    if (!hidden.size || !view.timeline.log.some(row => hidden.has(row.source))) return view.timeline;
    const filtered = timeline(bank.events.map(e => ({ timeline: e.timeline?.filter(r => !hidden.has(r.source)) })));
    return filtered.world === view.timeline.world ? filtered : timeline([]);
}

// A named trip to an earlier world can retrieve evidence from there. A
// generic flashback request is still limited to the active world.
export function blockedSources(bank, query, historical, actor = '') {
    const view = layers(bank);
    const { timeline: clocks, history, inactive } = view;
    const blocked = historical ? new Set() : new Set(inactive);
    if (!historical) for (const f of overrides(view, actor)) blocked.add(f.source);
    const allWorlds = historical && campaignRequest(query);
    const worlds = new Set([norm(clocks.world)]);
    if (historical && !allWorlds) {
        for (const w of clocks.worlds) if (mentionsWorld(query, w.name)) worlds.add(norm(w.name));
        for (const row of clocks.log) {
            if (row.type === 'flashback' && mentionsWorld(query, clocks.worldAt(row.source))) {
                worlds.add(norm(clocks.worldAt(row.source)));
            }
        }
    }
    if (!allWorlds && (clocks.world || clocks.flashbacks.size)) {
        // A transfer's message can refer to the laws on both sides of the portal.
        for (const event of bank.events) {
            for (const row of event.timeline || []) {
                if ((row.type === 'travel' && !worlds.has(norm(row.from)))
                    || (row.world && !worlds.has(norm(row.world)))) blocked.add(row.source);
            }
        }
        for (let i = 0; i < bank.hashes.length; i++) {
            const world = clocks.worldAt(i);
            if ((!historical && clocks.flashbacks.has(i)) || !worlds.has(norm(world))) blocked.add(i);
        }
    }
    const other = counterpartFilter(history, query);
    for (const row of history) {
        // A quote is indivisible. If even one fact from it was replaced,
        // return its surviving structured facts without repeating the quote.
        if (other(row) || privateFor(row, actor) || (!historical && (row.until != null || !allowed(row, clocks)
            || ['reported', 'disputed', 'historical', 'retired'].includes(row.status)))) blocked.add(row.source);
        if (historical && !allWorlds && row.world && row.world !== '*'
            && !worlds.has(norm(row.world.split('/')[0]))) blocked.add(row.source);
    }
    return blocked;
}

const words = text => norm(text).match(/[\p{L}\p{N}\p{M}]{2,}/gu) || [];
function match(phrase, terms) {
    const parts = words(phrase);
    if (!parts.length) return 0;
    return parts.filter(word => terms.has(word)).length / parts.length;
}

// Use the immediate scene to resolve short follow-ups. Avoid bringing the
// entire cast back just because everybody knows a recurring protagonist.
export function selectFacts(bank, query, scene, room, actor = '') {
    if (room <= 0) return [];
    const view = layers(bank);
    const { facts, claims, timeline: clocks } = view;
    const hidden = overrides(view, actor);
    const disputed = /\b(?:rumou?rs?|claims?|disput\w*|alleg\w*|hearsay|gossip)\b/i.test(query);
    const candidates = disputed ? [...facts, ...claims] : facts;
    const other = counterpartFilter(candidates, query);
    const direct = new Set(words(query));
    const recent = new Set(words(scene));
    const ranked = [];
    for (const f of candidates) {
        if (hidden.has(f) || !allowed(f, clocks, actor) || other(f)) continue;
        const subject = match(f.subject, direct);
        const key = match(f.key, direct);
        const self = actor && norm(f.subject) === norm(actor);
        const nearby = self ? 1 : match(f.subject, recent);
        const topic = match(f.key, recent);
        const score = subject * 12 + key * 10 + nearby * 5 + topic * 3 + (self ? 2 : 0);
        const exact = subject === 1 || key === 1;
        if (score || f.kind === 'canon' || (disputed && claims.includes(f))) ranked.push({ f, score, exact, nearby, topic });
    }
    ranked.sort((a, b) => b.score - a.score || b.f.source - a.f.source);
    const selected = [];
    const directMatch = ranked.some(row => row.exact);
    for (const { f, exact, nearby, topic } of ranked) {
        // A partial match on a shared noun should not fill the prompt with
        // unrelated owners when there is an exact name or item match.
        if (f.kind !== 'canon' && directMatch && !exact && nearby < 1 && topic < 1) continue;
        const cost = factLine(f).length + 1;
        if (cost > room) continue;
        room -= cost;
        selected.push(f);
    }
    return selected.sort((a, b) => a.source - b.source);
}

export function continuity(bank, passage) {
    const view = layers(bank);
    const arc = view.arcs.at(-1)?.title;
    const scene = view.hierarchy.scenes.at(-1)?.title;
    const clocks = timelineText(view.timeline, 840, passage);
    const facts = selectFacts(bank, passage, '', 1600).map(factLine);
    if (arc || scene || clocks || facts.length) return { arc, scene, clocks, facts };
}
