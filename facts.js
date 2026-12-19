// Structured bank records and source-aware injection. AGPL-3.0
import { messageSignature } from './source-signatures.js';

const FACT_LIMIT = 500;
const factKinds = ['Fact', 'Character anchor', 'Relationship', 'Belief', 'Promise', 'Event', 'Location', 'Inventory', 'Injury', 'Secret', 'Open thread', 'Development'];

function validFacts(rows) {
    return Array.isArray(rows) && rows.length <= FACT_LIMIT && rows.every(row =>
        factKinds.includes(row?.kind) && typeof row.active === 'boolean'
        && (row.slot == null || (typeof row.slot === 'string' && row.slot.length <= 150))
        && (row.locked == null || typeof row.locked === 'boolean')
        && [row.subject, row.text].every(value => typeof value === 'string' && value.trim() && value.length <= 1000)
        && (row.source == null || (Number.isSafeInteger(row.source.start) && row.source.start >= 0
            && Array.isArray(row.source.hashes) && row.source.hashes.length > 0 && row.source.hashes.length <= 40
            && row.source.hashes.every(hash => typeof hash === 'string' && /^[a-z0-9]+\.[a-z0-9]+$/.test(hash)))));
}

function factCurrent(row, chat) {
    return !row.source || row.source.hashes.every((hash, i) => {
        const msg = chat[row.source.start + i];
        return msg && messageSignature(msg) === hash;
    });
}

function factKey(row) {
    return JSON.stringify([row.kind, row.subject, row.slot || row.text].map(s => s.trim().toLowerCase()));
}

function activeFacts(store, chat, includePaused = false) {
    const latest = new Map();
    for (const row of store.facts) {
        if (!factCurrent(row, chat)) continue;
        const key = factKey(row);
        if (latest.get(key)?.locked && !row.locked) continue;
        latest.delete(key);
        latest.set(key, row);
    }
    return [...latest.values()].filter(row => includePaused || row.active);
}

function livingNotebook(store, chat) {
    const rows = activeFacts(store, chat);
    return factKinds.flatMap(kind => {
        const lines = rows.filter(row => row.kind === kind).map(row => '- ' + row.subject + ' — ' + row.text);
        return lines.length ? ['## ' + kind + '\n' + lines.join('\n')] : [];
    }).join('\n\n');
}

function factEntries(store, chat) {
    return activeFacts(store, chat).map(row => ({
        subject: row.subject, kind: row.kind, detail: row.text,
        fact: true, order: -1.5, id: 'fact-' + messageSignature({ mes: factKey(row) }),
        text: `[${row.kind}] ${row.subject} — ${row.text}`,
    })).reverse();
}

export { FACT_LIMIT, factKinds, validFacts, factCurrent, factEntries, activeFacts, factKey, livingNotebook };
