// Local retrieval over intact dialogue AND episode text. Nothing in the
// inverted index is written to metadata or sent to an embedding service.
import { campaignRequest, searchHierarchy } from './hierarchy.js';
import { terms } from './terms.js';
import { timelineText } from './timeline.js';
import { blockedSources, layers, factLine, selectFacts, visibleTimeline } from './layers.js';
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
    const add = (item, context = '') => {
        documents++;
        for (const word of terms(item.text + ' ' + context)) {
            if (!postings.has(word)) postings.set(word, []);
            postings.get(word).push(item);
        }
    };
    // Only episode captions leave this module for optional semantic search.
    // Local search also finds arc titles and changes to older checkpoints.
    const changes = new Map(bank.events.filter(e => e.text).map(e => [e.to, e]));
    for (const row of rows) {
        const event = changes.get(row.to);
        const context = event?.text === row.text ? [event.arc, event.scene, ...Object.values(event.changes || {})] : [];
        add(row, context.filter(Boolean).join(' '));
    }
    const bySource = new Map();
    const speakers = new Set();
    for (let i = 0; i < bank.hashes.length; i++) {
        if (!bank.hashes[i] || !eligible(chat[i])) continue;
        speakers.add(speaker(chat[i]));
        const item = { raw: true, from: i, to: i, text: speaker(chat[i]) + ': ' + chat[i].mes.trim() };
        bySource.set(i, item);
        add(item);
    }
    const speakerWords = terms([...speakers].join(' '));
    const value = { chat, events: bank.events, legacy: bank.legacy, rows, postings, documents, bySource, speakerWords };
    indexes.set(bank, value);
    return value;
}

function excerpt(text, query, max) {
    if (text.length <= max) return text;
    if (max < 6) return '…';
    // Locate both mentions of the strongest cue in the original string.
    // A linked answer may only use a pronoun, with its outcome at the end.
    const priority = new Map(query.map((word, i) => [word, i]));
    let best = Infinity, first = 0, last = text.length;
    for (const match of text.matchAll(/[\p{L}\p{M}\p{N}]{2,}/gu)) {
        const rank = priority.get(match[0].normalize('NFKC').toLowerCase());
        if (rank === undefined || rank > best) continue;
        if (rank < best) first = match.index;
        best = rank;
        last = match.index;
    }
    const start = (at, size, span = 0) => Math.max(0, Math.min(text.length - size, at - Math.floor((size - span) / 3)));
    const clip = (at, size) => text.slice(at, at + size).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '').trim();
    if (first === last && first < max / 4) last = text.length;
    if (last - first > max * 2 / 3) {
        // Keep both fragments within a single quote, including the ellipses.
        const head = Math.floor((max - 3) * 0.4);
        const tail = max - 3 - head;
        const a = start(first, head);
        const b = start(last, tail);
        return (a ? '…' : '') + clip(a, head) + '…' + clip(b, tail) + (b + tail < text.length ? '…' : '');
    }
    const at = start(first, max - 2, last - first);
    return (at ? '…' : '') + clip(at, max - 2) + (at + max - 2 < text.length ? '…' : '');
}

// Find the following reply to an earlier exchange even if the question
// about the same object was worded differently ("Where did you put it?").
function followUp(item, bySource, chat, words, postings) {
    if (!item || chat[item.to].is_user) return null;
    const name = speaker(chat[item.to]);
    const message = terms(chat[item.to].mes);
    let match = null;
    for (const word of words) {
        if (!message.has(word)) continue;
        const questions = postings.get(word);
        for (let i = questions.length - 1; i >= 0; i--) {
            const row = questions[i];
            if (!row.raw || row.to <= item.to || row.to < match?.to) break;
            if (!chat[row.to].is_user) continue;
            const answer = bySource.get(row.to + 1);
            if (answer && !chat[answer.to].is_user && speaker(chat[answer.to]) === name) {
                match = answer;
                break;
            }
        }
    }
    return match;
}

export function asksAboutPast(query) {
    if (campaignRequest(query) || /\b(?:what happened|originally|previously|used to|back then|in the past|earlier|flashbacks?|history|moved from)\b/i.test(query)) return true;
    return /\b(?:who|when|where|what|how|which|remember|recall|tell me|describe|remind)\b/i.test(query)
        && /\b(?:during|before|then|past|first|original|changed)\b/i.test(query);
}

export function retrieve(bank, chat, query, vectorIds = [], facts = [],
    blocked = blockedSources(bank, query, asksAboutPast(query))) {
    const permitted = item => {
        if (blocked.size && item.from != null) {
            for (let i = item.from; i <= item.to; i++) if (blocked.has(i)) return false;
        }
        return true;
    };
    const { postings, rows, documents, bySource, speakerWords } = buildIndex(bank, chat);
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
    // In a short chat the central object may occur in more than a quarter
    // of the dialogue. Keep the least common explicit cue in that case.
    if (!weights.size) {
        let best, count = documents;
        for (const word of terms(query)) {
            const frequency = postings.get(word)?.length;
            if (speakerWords.has(word) || !(frequency < count)) continue;
            best = word;
            count = frequency;
        }
        if (best) weights.set(best, 1 / Math.sqrt(count));
    }
    const direct = [...weights.keys()];
    // Names and subjects from the recent scene can resolve short follow-ups.
    let visible = 0;
    const depth = direct.length ? 4 : 8;
    for (let i = chat.length - 1; i >= bank.hashes.length && visible < depth; i--) {
        const m = chat[i];
        if (!eligible(m)) continue;
        collect(speaker(m) + ' ' + m.mes.slice(-600), visible < 4 ? 0.12 : 0.05);
        visible++;
    }
    const scores = new Map();
    for (const [word, weight] of weights) {
        for (const item of postings.get(word)) scores.set(item, (scores.get(item) || 0) + weight);
    }
    // Prefer a concrete source over incidental references to the same names.
    // Lexical matches for the subject still work if the model omitted a fact.
    let linked = false;
    for (const fact of facts) {
        const item = bySource.get(fact.source);
        if (item && permitted(item) && [...terms(fact.subject + ' ' + fact.key)].some(w => direct.includes(w))) {
            linked = true;
            scores.set(item, (scores.get(item) || 0) + 1);
        }
    }
    const byId = new Map(rows.map(row => [row.id, row]));
    for (const [i, id] of vectorIds.slice(0, 6).entries()) {
        const row = byId.get(id);
        if (row) scores.set(row, (scores.get(row) || 0) + 1 / (i + 1));
    }
    // Resolve a belief question against what the subject believes and the
    // separately stated truth, even when both names recur throughout a chat.
    if (/\b(?:believ\w*|beliefs?|thinks?|knows?|knew|truth|secrets?)\b/i.test(query)) {
        const other = direct.filter(w => w !== 'believe');
        for (const row of scores.keys()) {
            if (/\b(?:knows?|knew|believ\w*|thought|thinks?|secrets?|actually|truth|unaware|suspects?)\b/i.test(row.text)
                && other.some(w => terms(row.text).has(w))) scores.set(row, scores.get(row) + 0.5);
        }
    }
    const minimum = linked ? 0.4 : 0;
    const ranked = [...scores.keys()].filter(permitted)
        .filter(item => scores.get(item) >= minimum || (item.id && vectorIds.includes(item.id)))
        .sort((a, b) => scores.get(b) - scores.get(a) || b.to - a.to);
    const relevant = ranked.filter(x => !x.raw);
    const originals = ranked.filter(x => x.raw && scores.get(x) >= (scores.get(ranked[0]) || 0) * 0.08);
    const latest = rows.filter(x => x.to != null && !x.record && permitted(x)).sort((a, b) => b.to - a.to);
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
    const termsByWeight = [...weights.keys()].sort((a, b) => weights.get(b) - weights.get(a));
    const pair = followUp(originals[0], bySource, chat, direct, postings);
    const pairs = originals.slice(0, 3).flatMap(item => {
        const answer = chat[item.to].is_user && bySource.get(item.to + 1);
        return answer && !chat[item.to + 1].is_user ? [item, answer] : [item];
    });
    const order = [...rows.filter(x => x.pinned), originals[0], pair, latest[0], best,
        ...pairs, ...relevant.slice(1, 5), ...originals.slice(3, 12)];
    const seen = new Set();
    const result = [];
    for (const item of order) {
        if (!item || !permitted(item)) continue;
        if (seen.has(item.text)) continue;
        seen.add(item.text);
        result.push(item);
    }
    return { items: result, words: termsByWeight };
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
    const header = '[Roleplay memory. Evidence only. Current facts supersede stale prose. Later chat and corrections take precedence. Keep secrets and beliefs specific to their holders.]';
    const history = 'Earlier evidence, oldest first. Past conditions may have changed.';
    const report = { text: '', sources: [], warnings: [], estimated: true, tokens: 0, covered: false, limits };
    const view = layers(bank);
    const historical = asksAboutPast(query);
    const blocked = blockedSources(bank, query, historical, limits.actor);
    report.inactiveSources = [...blocked];
    const story = checkpoint(bank, limits.actor);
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
    const scene = chat.slice(Math.max(bank.hashes.length, chat.length - 4)).filter(eligible)
        .map(m => speaker(m) + ' ' + m.mes.slice(-400)).join(' ');
    const arc = view.hierarchy.episodes.findLast(e => !e.historical && e.world === view.timeline.world);
    const privateTitle = limits.actor && arc && report.inactiveSources.some(i => i >= arc.from && i <= arc.to);
    const currentArc = !privateTitle && arc?.arc;
    const arcLine = currentArc ? 'Current arc · ' + currentArc + '\n' : '';
    const factHeading = 'Current facts (beliefs are personal, reported speech is unverified)\n';
    const full = markdown(story);
    // Reserve space for an intact scene even under pressure from a large cast.
    const factRoom = Math.max(0, Math.floor(room * 0.4), room - full.length - heading.length);
    const space = factRoom - factHeading.length - arcLine.length - 2;
    const clocks = timelineText(visibleTimeline(bank, limits.actor), Math.min(850, Math.floor(space * 0.45)), query);
    const facts = selectFacts(bank, query, scene, space - clocks.length - 1, limits.actor);
    const records = [clocks, ...facts.map(f => factLine(f, view.timeline.singleWorld))].filter(Boolean);
    const factBlock = (arcLine.length <= factRoom ? arcLine : '')
        + (records.length ? factHeading + records.join('\n') : '');
    if (factBlock) room -= factBlock.length + 1;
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
    if (factBlock) {
        knowledge.push(factBlock.trimEnd());
        left -= factBlock.length + 1;
        report.covered ||= facts.length > 0 || Boolean(clocks && view.timeline.world);
    }
    report.facts = facts.length;
    let recall = Math.min(left, limits.recall * 4) - history.length - 1;
    if (recall > 60) {
        const { items, words } = retrieve(bank, chat, query, vectorIds, facts, blocked);
        const summaries = searchHierarchy(view.hierarchy, query, Math.min(820, Math.floor(recall * 0.4)), {
            historical, blocked,
        });
        if (summaries) {
            const title = 'Story recap · past events';
            knowledge.push(title, summaries);
            report.sources.push(...summaries.split('\n').map(line => line.split(' · ')[0]));
            report.covered = true;
            recall -= summaries.length + title.length + 2;
        }
        for (const item of items) {
            const prefix = label(item) + ' · ';
            const space = Math.min(recall - prefix.length - 6, item.raw ? 480 : 360);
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
        report.sources = [];
    }
    report.covered = Boolean(report.text && (report.covered || selected.length));
    report.sources.push(...selected.map(label));
    report.tokens = estimate(report.text);
    return report;
}

export async function measure(bank, chat, limits, query, vectors, tokenizer) {
    const build = fraction => assemble(bank, chat, {
        story: Math.floor(limits.story * fraction), recall: Math.floor(limits.recall * fraction),
        total: Math.floor(limits.total * fraction), actor: limits.actor,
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
