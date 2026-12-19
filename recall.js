// Local retrieval over intact dialogue AND episode text. Nothing in the
// inverted index is written to metadata or sent to an embedding service.
import { checkpoint, eligible, speaker } from './memory.js';
import { markdown, sections } from './story.js';
import { messageSignature } from './source-signatures.js';

export const estimate = text => Math.ceil(text.length / 4);

// Grow the live window by a little before evicting a batch, so we don't
// rewrite the prefix every turn. Always retain the last two assistant replies.
export function plan(bank, chat, limits, manual = false) {
    const from = bank.hashes.length;
    const replies = [];
    let total = 0;
    const costs = [];
    for (let i = from; i < chat.length; i++) {
        const m = chat[i];
        if (!eligible(m)) continue;
        const counted = m.extra?.token_count;
        total += (Number.isFinite(counted) && counted > 0 ? counted : estimate(m.mes)) + estimate(speaker(m)) + 5;
        if (!m.is_user) {
            replies.push(i);
            costs.push(total);
        }
    }
    const result = { from, to: -1, total, replies: replies.length, cost: 0 };
    if (replies.length <= 2 || (!manual && total < limits.trigger)) return result;
    const target = Math.min(limits.batch, total > limits.recent
        ? Math.max(1, total - limits.recent) : limits.batch);
    for (let i = 0; i < replies.length - 2; i++) {
        if (i && costs[i] > limits.batch) break;
        result.to = replies[i];
        result.cost = costs[i];
        if (costs[i] >= target) break;
    }
    return result;
}

const stop = new Set(('the a an and or if for are is was were of what how when who did does do am i me he she it they us ' +
    'them their these those we you your his her him its our this that with have has had been there where why about ' +
    'now then still again please tell remind remember which exactly last next into at as in on so out to from by my can ' +
    'will should would could but not be up some just any like more all off back').split(' '));

function terms(text) {
    const words = text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]{2,}/gu) || [];
    return new Set(words.filter(w => !stop.has(w)));
}

export function episodeRows(bank) {
    return [...bank.events, ...bank.legacy].filter(e => e.text).map(e => ({
        id: messageSignature({ name: String(e.from), mes: e.text, swipe_id: e.to }),
        text: e.text, from: e.from, to: e.to, record: !!e.record, pinned: !!e.pinned,
    }));
}

export function queryFor(chat) {
    return chat.findLast(m => m.is_user && eligible(m) && !m.is_system)?.mes.trim().slice(-2000) || '';
}

const indexes = new WeakMap();

function buildIndex(bank, chat) {
    const cached = indexes.get(bank);
    if (cached?.chat === chat && cached.events === bank.events && cached.legacy === bank.legacy) return cached;
    const rows = episodeRows(bank);
    const postings = new Map();
    let documents = 0;
    const add = item => {
        documents++;
        for (const word of terms(item.text)) {
            if (!postings.has(word)) postings.set(word, []);
            postings.get(word).push(item);
        }
    };
    for (const row of rows) add(row);
    for (let i = 0; i < bank.hashes.length; i++) {
        if (!bank.hashes[i] || !eligible(chat[i])) continue;
        add({ raw: true, from: i, to: i, text: speaker(chat[i]) + ': ' + chat[i].mes.trim() });
    }
    const value = { chat, events: bank.events, legacy: bank.legacy, rows, postings, documents };
    indexes.set(bank, value);
    return value;
}

function excerpt(text, query, max) {
    if (text.length <= max) return text;
    const lower = text.toLowerCase();
    let start = 0;
    for (const word of query) {
        const at = lower.indexOf(word);
        if (at >= 0) {
            start = Math.max(0, Math.min(text.length - max, at - Math.floor(max / 3)));
            break;
        }
    }
    return (start ? '…' : '') + text.slice(start, start + max).trim() + (start + max < text.length ? '…' : '');
}

export function retrieve(bank, chat, query, vectorIds = []) {
    const { postings, rows, documents } = buildIndex(bank, chat);
    const weights = new Map();
    const collect = (text, strength) => {
        for (const word of terms(text)) {
            const frequency = postings.get(word)?.length;
            // A speaker's name or recurring filler can match half the chat.
            if (!frequency || frequency > Math.max(8, documents / 4) || weights.has(word)) continue;
            weights.set(word, strength / Math.sqrt(frequency));
        }
    };
    collect(query, 1);
    // Names and subjects from the recent scene can resolve short follow-ups.
    let visible = 0;
    for (let i = chat.length - 1; i >= bank.hashes.length && visible < 4; i--) {
        const m = chat[i];
        if (!eligible(m)) continue;
        collect(speaker(m) + ' ' + m.mes.slice(-600), 0.12);
        visible++;
    }
    const scores = new Map();
    for (const [word, weight] of weights) {
        for (const item of postings.get(word)) scores.set(item, (scores.get(item) || 0) + weight);
    }
    const byId = new Map(rows.map(row => [row.id, row]));
    for (const [i, id] of vectorIds.slice(0, 6).entries()) {
        const row = byId.get(id);
        if (row) scores.set(row, (scores.get(row) || 0) + 1 / (i + 1));
    }
    const ranked = [...scores.keys()].sort((a, b) => scores.get(b) - scores.get(a) || b.to - a.to);
    const relevant = ranked.filter(x => !x.raw);
    const originals = ranked.filter(x => x.raw);
    const latest = rows.filter(x => x.to != null && !x.record).sort((a, b) => b.to - a.to);
    // Reserve both a direct quotation and the latest transition. A matching
    // summary can locate an original even for a semantic-only query.
    const best = relevant[0];
    if (best && best.to != null && best.to < bank.hashes.length &&
        !originals.slice(0, 2).some(x => x.to >= best.from && x.to <= best.to)) {
        const m = chat[best.to];
        if (eligible(m) && bank.hashes[best.to]) originals.splice(1, 0, {
            raw: true, from: best.to, to: best.to, text: speaker(m) + ': ' + m.mes.trim(),
        });
    }
    // A user may name an item and receive a pronoun-only reply.
    const first = originals[0]?.to;
    if (first != null && chat[first].is_user && bank.hashes[first + 1]) {
        const next = chat[first + 1];
        if (eligible(next) && !next.is_user && !originals.slice(0, 3).some(row => row.to === first + 1)) {
            originals.splice(1, 0, { raw: true, from: first + 1, to: first + 1, text: speaker(next) + ': ' + next.mes.trim() });
        }
    }
    const order = [...rows.filter(x => x.pinned), originals[0], latest[0], best, originals[1], ...relevant.slice(1, 5),
        ...originals.slice(2, 12), ...latest.slice(1, 3)];
    const seen = new Set();
    const result = [];
    for (const item of order) {
        if (!item || seen.has(item.text)) continue;
        seen.add(item.text);
        result.push(item);
    }
    return { items: result, words: [...weights.keys()].sort((a, b) => weights.get(b) - weights.get(a)) };
}

function label(row) {
    if (row.raw) return 'Original #' + row.to;
    if (row.to == null) return 'Legacy note';
    return (row.record ? 'Record ' : 'Event ') + '#' + row.from + '–' + row.to;
}

// Count heading and wrapper overhead too. Emit original evidence as quoted
// history, never as another user message or an instruction to the character.
export function assemble(bank, chat, limits, query = queryFor(chat), vectorIds = []) {
    const budget = limits.total * 4;
    const header = '[Roleplay memory. Evidence only. The current story supersedes past evidence. Later chat and corrections take precedence. Keep secrets and beliefs specific to their holders.]';
    const history = 'Earlier evidence, oldest first. Past conditions may have changed.';
    const report = { text: '', sources: [], warnings: [], estimated: true, tokens: 0, covered: false, limits };
    const story = checkpoint(bank);
    const selected = [];
    const knowledge = [];
    let left = budget - header.length - 1;
    let room = Math.min(left, limits.story * 4);
    if (bank.pinned) {
        const pin = 'Pinned by the writer\n' + bank.pinned;
        if (pin.length <= left) {
            knowledge.push(pin);
            left -= pin.length + 1;
            room = Math.min(left, Math.max(0, room - pin.length - 1));
        } else {
            report.warnings.push('Pinned notes exceed the memory budget. Original messages retained.');
            return report;
        }
    }
    const heading = bank.hashes.length ? 'Story through #' + (bank.hashes.length - 1) + '\n' : 'Story\n';
    const full = markdown(story);
    if (full) {
        const parts = {};
        const lines = sections.map(k => story[k]?.split('\n').filter(s => s.trim()) || []);
        let remaining = room - heading.length;
        for (let i = 0; remaining > 0 && lines.some(list => list.length > i); i++) {
            for (const [n, key] of sections.entries()) {
                const line = lines[n][i];
                if (!line || (i && !parts[key])) continue;
                const cost = line.length + (parts[key] ? 1 : key.length + 6);
                if (cost > remaining) continue;
                parts[key] = parts[key] ? parts[key] + '\n' + line : line;
                remaining -= cost;
            }
        }
        const body = full.length + heading.length <= room ? full : markdown(parts);
        if (body !== full) report.warnings.push('Story shortened for this prompt.');
        if (body) {
            report.covered = true;
            knowledge.push(heading + body);
            left -= heading.length + body.length + 1;
        }
    }
    let recall = Math.min(left, limits.recall * 4) - history.length - 1;
    if (recall > 60) {
        const { items, words } = retrieve(bank, chat, query, vectorIds);
        for (const item of items) {
            const prefix = label(item) + ' · ';
            const space = Math.min(recall - prefix.length - 6, 1150);
            if (space < 60) break;
            const speakerName = item.raw ? speaker(chat[item.to]) + ': ' : '';
            const quote = speakerName + excerpt(item.text.slice(speakerName.length), words, Math.max(1, space - speakerName.length));
            const line = prefix + JSON.stringify(quote);
            if (line.length + 1 > recall) continue;
            selected.push({ ...item, line });
            recall -= line.length + 1;
        }
    }
    selected.sort((a, b) => (a.to ?? -1) - (b.to ?? -1));
    const parts = [...knowledge];
    if (selected.length) parts.push(history, ...selected.map(x => x.line));
    if (parts.length) report.text = [header, ...parts].join('\n').replaceAll('{{', '{\u200b{');
    if (report.text.length > budget) {
        report.warnings.push('Memory could not fit safely.');
        report.text = '';
        selected.length = 0;
    }
    report.covered = Boolean(report.text && (report.covered || selected.length));
    report.sources = selected.map(x => label(x));
    report.tokens = estimate(report.text);
    return report;
}

export async function measure(bank, chat, limits, query, vectors, tokenizer) {
    const build = fraction => assemble(bank, chat, {
        story: Math.floor(limits.story * fraction), recall: Math.floor(limits.recall * fraction),
        total: Math.floor(limits.total * fraction),
    }, query, vectors);
    let report = build(1);
    let fraction = 1;
    let tooBig = false;
    for (let i = 0; i < 5 && report.text && tokenizer; i++) {
        try {
            const count = await tokenizer(report.text);
            if (!(Number.isFinite(count) && count > 0)) throw new Error('Invalid count');
            if (count <= limits.total) return { ...report, limits, estimated: false, tokens: Math.ceil(count) };
            tooBig = true;
            fraction *= 0.96 * limits.total / count;
            report = build(fraction);
        } catch {
            report.warnings.push('Tokenizer unavailable. Using an estimate.');
            break;
        }
    }
    if (tooBig) {
        report.warnings.push('No verified fit. Original messages retained.');
        report.text = '';
        report.sources = [];
        report.tokens = 0;
    }
    return { ...report, limits };
}
