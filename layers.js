// Derived views only. Replaying the same event log after a rewind restores
// the previous value, including the belief held before a later revelation.
import { validFact } from './story.js';
import { t } from './translate.js';

const norm = s => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
export const factId = f => JSON.stringify([f.kind, norm(f.subject), norm(f.key)]);
const views = new WeakMap();

export function validateLayers(event, hashes) {
    const { facts = [], arc, amendments = [] } = event;
    if ((arc != null && (typeof arc !== 'string' || arc.length > 140 || /[\r\n]/.test(arc)))
        || !Array.isArray(facts) || !Array.isArray(amendments)
        || facts.some(f => !validFact(f) || f.source < event.from || f.source > event.to
            || !hashes[f.source]?.startsWith('v'))
        || amendments.some(f => !event.edited || !validFact(f?.value === '' ? { ...f, value: '-' } : f)
            || f.source > event.to || !hashes[f.source]?.startsWith('v'))) {
        throw new Error(t`Invalid memory record. Check the source message and fields.`);
    }
}

export function layers(bank) {
    const cached = views.get(bank.events);
    if (cached && cached.count === bank.events.length) return cached;
    const active = new Map();
    const arcs = [];
    const inactive = new Set();
    for (const e of bank.events) {
        if (e.text) {
            let arc = arcs.at(-1);
            const title = e.arc || '';
            // Group untitled v6 passages into short chapters. Preserve explicit arc boundaries.
            if (!arc || norm(arc.title) !== norm(title) || (!title && arc.count >= 8)) {
                arc = { title, from: e.from, to: e.to, count: 0, first: e.text };
                arcs.push(arc);
            }
            arc.count++;
            arc.to = e.to;
            arc.last = e.text;
        }
        for (const f of e.facts || []) {
            const id = factId(f);
            const prev = active.get(id);
            if (!prev || prev.source <= f.source) {
                if (prev) inactive.add(prev.source);
                active.set(id, f);
            } else inactive.add(f.source);
        }
        for (const change of e.amendments || []) {
            const id = factId(change);
            inactive.add(change.source);
            if (change.value) active.set(id, { ...change, writer: true });
            else active.delete(id);
        }
    }
    // A correction must not disqualify a whole message if it still
    // supports a different current fact.
    for (const f of active.values()) if (!f.writer) inactive.delete(f.source);
    const view = { count: bank.events.length, arcs, inactive, facts: [...active.values()].sort((a, b) => a.source - b.source) };
    views.set(bank.events, view);
    return view;
}

export const factLine = f => '[' + f.kind + ' · #' + f.source + (f.writer ? ' · writer' : '') + '] '
    + f.subject + ' / ' + f.key + ' — ' + f.value;

const words = text => norm(text).match(/[\p{L}\p{N}\p{M}]{2,}/gu) || [];
function match(phrase, terms) {
    const parts = words(phrase);
    if (!parts.length) return 0;
    return parts.filter(word => terms.has(word)).length / parts.length;
}

// Use the immediate scene to resolve short follow-ups. Avoid bringing the
// entire cast back just because everybody knows a recurring protagonist.
export function selectFacts(bank, query, scene, room) {
    const { facts } = layers(bank);
    if (room <= 0 || !facts.length) return [];
    const direct = new Set(words(query));
    const recent = new Set(words(scene));
    const ranked = [];
    for (const f of facts) {
        const subject = match(f.subject, direct);
        const key = match(f.key, direct);
        const nearby = match(f.subject, recent);
        const topic = match(f.key, recent);
        const score = subject * 12 + key * 10 + nearby * 5 + topic * 3;
        const exact = subject === 1 || key === 1;
        if (score || f.kind === 'canon') ranked.push({ f, score, exact, nearby, topic });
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
    const arc = layers(bank).arcs.at(-1)?.title;
    const facts = selectFacts(bank, passage, '', 1600).map(factLine);
    if (arc || facts.length) return { arc, facts };
}
