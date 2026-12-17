// Structured bank records and source-aware injection. AGPL-3.0
import { messageSignature } from './source-signatures.js';

const factKinds = ['Fact', 'Character anchor', 'Relationship', 'Belief', 'Promise', 'Event'];

function validFacts(rows) {
    return Array.isArray(rows) && rows.length <= 500 && rows.every(row =>
        factKinds.includes(row?.kind) && typeof row.active === 'boolean'
        && [row.subject, row.text].every(value => typeof value === 'string' && value.trim() && value.length <= 1000)
        && (row.source == null || (Number.isSafeInteger(row.source.start) && row.source.start >= 0
            && Array.isArray(row.source.hashes) && row.source.hashes.length > 0 && row.source.hashes.length <= 6
            && row.source.hashes.every(hash => typeof hash === 'string' && /^[a-z0-9]+\.[a-z0-9]+$/.test(hash)))));
}

function factCurrent(row, chat) {
    return !row.source || row.source.hashes.every((hash, i) => {
        const msg = chat[row.source.start + i];
        return msg && messageSignature(msg) === hash;
    });
}

function factEntries(store, chat) {
    return store.facts.flatMap(row => row.active && factCurrent(row, chat)
        ? [{ fact: true, order: -1.5, text: `[${row.kind}] ${row.subject} — ${row.text}` }] : []).reverse();
}

export { factKinds, validFacts, factCurrent, factEntries };
