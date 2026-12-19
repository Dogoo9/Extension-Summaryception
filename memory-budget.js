// Whole-snippet selection, including wrapper overhead. AGPL-3.0
// Keep the sliders as upper bounds. Unknown window sizes use a 4K baseline.
// The verbatim limit is a trigger for summarization, not a hard prompt cap.
export function memoryLimits(settings, maxContext) {
    if (!settings.compactRP) return settings;
    const windowSize = Number(maxContext) > 0 ? Number(maxContext) : 4096;
    const tokens = Math.max(1, Math.min(1024, Math.floor(windowSize / 8)));
    const units = settings.contextBudgetUnit === 'characters' ? 4 : 1;
    return {
        ...settings,
        contextBudget: Math.min(Number(settings.contextBudget) || 4096, tokens * units),
        verbatimTokenBudget: Math.min(settings.verbatimTokenBudget, Math.max(1, Math.floor(windowSize * 0.4))),
    };
}

// Match whole names, including short ones that keyword search ignores.
export function subjectMatcher(text) {
    const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
    const scene = ' ' + normalize(text || '') + ' ';
    return subject => {
        const name = normalize(subject);
        return name.length > 0 && scene.includes(' ' + name + ' ');
    };
}

// Facts arrive newest first. Give each named subject one turn before
// taking a second record from the same subject. Keep indirect hits bounded.
export function focusFacts(facts, query, chat = []) {
    const recent = [];
    for (let i = chat.length - 1; i >= 0 && recent.length < 4; i--) {
        const msg = chat[i];
        if (!msg || msg.is_system || msg.is_hidden) continue;
        recent.push([msg.name, String(msg.mes || '').slice(-1500)].join(' '));
    }
    const requested = subjectMatcher(String(query || '').slice(-2000));
    const present = subjectMatcher(recent.join('\n'));
    const bySubject = new Map();
    const indirect = [];
    for (const item of facts) {
        if (requested(item.subject) || present(item.subject)) {
            if (!bySubject.has(item.subject)) bySubject.set(item.subject, []);
            bySubject.get(item.subject).push(item);
        } else if (item.score > 0) indirect.push(item);
    }
    const byScore = (a, b) => (b.score || 0) - (a.score || 0);
    const groups = [...bySubject.values()];
    for (const rows of groups) rows.sort((a, b) => byScore(a, b)
        || Number(b.kind === 'Character anchor') - Number(a.kind === 'Character anchor'));
    groups.sort(([a], [b]) => Number(requested(b.subject)) - Number(requested(a.subject)) || byScore(a, b));
    const result = groups.map(rows => rows[0]);
    result.push(...indirect.sort(byScore).slice(0, 4));
    for (let i = 1; i < 6; i++) {
        for (const rows of groups) if (rows[i]) result.push(rows[i]);
    }
    return result.length ? result : facts.slice(0, 3);
}

// Preserve each record's kind (especially belief vs fact), and its original
// identity in the inspector and vector index. Only the prompt is grouped.
function compactBody(list) {
    const lines = [];
    const groups = new Map();
    for (const item of list) {
        if (!item.fact) {
            lines.push(item.text);
            continue;
        }
        const detail = `[${item.kind}] ${item.detail}`;
        if (groups.has(item.subject)) {
            lines[groups.get(item.subject)] += ' · ' + detail;
        } else {
            groups.set(item.subject, lines.length);
            lines.push(item.subject + ' — ' + detail);
        }
    }
    return lines.join('\n');
}

export function createMeter(settings, countTokens) {
    const budget = Math.max(1, Math.floor(Number(settings.contextBudget) || 4096));
    if (settings.contextBudgetUnit === 'characters') return { budget, count: text => text.length, label: 'characters' };
    if (typeof countTokens === 'function') {
        try {
            const count = text => {
                const n = countTokens(text);
                if (n && typeof n.then === 'function') {
                    n.catch(() => {});
                    throw new Error('Async tokenizer requires generation-time measurement');
                }
                if (!Number.isFinite(n) || n < 0 || (text && n === 0)) throw new Error('Tokenizer unavailable');
                return Math.ceil(n);
            };
            count('Summaryception');
            return { budget, count, label: 'tokens (active tokenizer)' };
        } catch { /* fall back explicitly */ }
    }
    return { budget, count: text => Math.ceil(text.length / 4), label: 'estimated tokens (4 characters/token)' };
}

export function wrapMemory(template, summary) {
    const text = String(template || '').trim();
    return text.includes('{{summary}}') ? text.replaceAll('{{summary}}', () => summary) : `${text}\n${summary}`.trim();
}

// Exact word matches, weighted toward terms that occur in fewer memories.
// Score active snippets only. Neither the query nor the scores are persisted.
export function rankKeywordMatches(items, query) {
    const words = text => new Set(text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu));
    const terms = words(String(query || '').slice(-2000));
    const common = new Set('the and that this what who how where when why with for from you your was were have has had did does are can could would should about tell remember again'.split(' '));
    for (const word of common) terms.delete(word);
    if (!terms.size) return;
    const hits = new Map();
    for (const item of items) {
        for (const word of words(item.text)) {
            if (!terms.has(word)) continue;
            if (!hits.has(word)) hits.set(word, []);
            hits.get(word).push(item);
        }
    }
    for (const matches of hits.values()) {
        if (matches.length === items.length) continue;
        for (const item of matches) item.score = (item.score || 0) + 1 / matches.length;
    }
}

// Pins, newest, notebook, up to two keyword matches, then the usual recency reserve
// and deepest layer. Return selected snippets in chronological order.
export function selectWithRecencyReserve(items, budget, measure, compact = false) {
    const chronological = order => [...order].sort((a, b) => a.order - b.order);
    const selected = new Set();
    const tryAdd = (item, limit) => {
        if (selected.has(item)) return true;
        selected.add(item);
        if (measure(chronological(selected)) <= limit) return true;
        selected.delete(item);
        return false;
    };
    for (const item of items) if (item.pinned) tryAdd(item, budget);
    const unpinned = chronological(items.filter(item => !item.pinned && !item.notebook && !item.fact));
    const newest = [...unpinned].reverse();
    // The newest item may use the whole budget, so it is never crowded out by the reserve limit.
    if (newest.length) tryAdd(newest[0], budget);
    // Notes are user-authored and stay whole. Preserve pins and the latest event.
    for (const item of items) if (item.notebook) tryAdd(item, budget);
    const facts = items.filter(item => item.fact);
    // In compact mode facts are already in scene order. Leave half the
    // remaining room for recalled events, then release any unused space.
    if (!compact) facts.sort((a, b) => (b.score || 0) - (a.score || 0));
    const factLimit = compact ? (budget + measure(chronological(selected))) / 2 : budget;
    for (const item of facts) tryAdd(item, factLimit);
    const matches = newest.slice(1).filter(item => item.score > 0).sort((a, b) => b.score - a.score);
    let recalled = 0;
    for (const item of matches) {
        if (tryAdd(item, budget) && ++recalled === 2) break;
    }
    if (compact) for (const item of facts) tryAdd(item, budget);
    for (const item of newest.slice(1)) if (!tryAdd(item, budget / 2)) break;
    for (const item of unpinned) if (item.canonical) tryAdd(item, budget);
    for (const item of newest) tryAdd(item, budget);
    return chronological(selected);
}

function memoryItems(narrative) {
    return narrative
        .map((entry, i) => (typeof entry === 'string' ? { text: entry, order: i } : entry))
        .filter(item => String(item.text).trim())
        .map(item => ({ ...item, text: String(item.text).trim() }));
}

function selectionDetails(items, selected, activeFactCount) {
    const isSnippet = item => !item.state && !item.notebook && !item.fact;
    const snippets = selected.filter(isSnippet);
    return {
        omittedSnippets: items.filter(isSnippet).length - snippets.length,
        selectedIds: snippets.map(item => item.id).filter(Boolean),
        activeFactCount,
        includedFacts: selected.filter(item => item.fact).map(item => item.text),
        notebookIncluded: selected.some(item => item.notebook),
        notebookOmitted: items.some(item => item.notebook) && !selected.some(item => item.notebook),
        keywordMatches: snippets.filter(item => item.keyword || (!item.semantic && item.score > 0)).length,
        semanticMatches: snippets.filter(item => item.semantic).length,
        semanticIds: snippets.filter(item => item.semantic).map(item => item.id),
    };
}

export function assembleBudgetedMemory({ narrative, template, meter, compact = false, activeFactCount }) {
    const items = memoryItems(narrative);
    const body = compact ? compactBody : list => list.map(item => item.text).join('\n');
    const selected = selectWithRecencyReserve(items, meter.budget, list => meter.count(wrapMemory(template, body(list))), compact);
    return {
        text: selected.length ? wrapMemory(template, body(selected)) : '',
        ...selectionDetails(items, selected, activeFactCount),
        meterLabel: meter.label,
    };
}

// Measure ST's async tokenizer before generation and shrink whole-snippet
// selections if necessary. All omitted snippets remain in storage.
export async function assembleBudgetedMemoryAsync(options, countTokens) {
    if (!countTokens || options.meter.label === 'characters') return assembleBudgetedMemory(options);
    const budget = options.meter.budget;
    let trialBudget = budget;
    const cache = new Map();
    const count = async text => {
        if (!text) return 0;
        if (cache.has(text)) return cache.get(text);
        const result = await countTokens(text);
        if (!Number.isFinite(result) || result <= 0) throw new Error('Invalid token count');
        cache.set(text, Math.ceil(result));
        return Math.ceil(result);
    };
    const entries = memoryItems(options.narrative);
    const newest = entries.filter(item => !item.notebook && !item.fact).sort((a, b) => b.order - a.order);
    const priority = entries.find(item => item.pinned) || newest[0];
    try {
        // Don't let a pessimistic estimate displace the first pin or newest
        // memory with an unrelated short item when the priority item fits.
        if (priority) {
            const first = wrapMemory(options.template, priority.text);
            const estimate = options.meter.count(first);
            if (estimate > budget && await count(first) <= budget) trialBudget = estimate;
        }
        for (let attempt = 0; attempt < 8; attempt++) {
            const report = assembleBudgetedMemory({ ...options, meter: { ...options.meter, budget: trialBudget } });
            if (!report.text) break;
            const total = await count(report.text);
            if (total <= budget) return { ...report, meterLabel: 'tokens (active tokenizer)', measuredTokens: total };
            // Scale from what actually fit in this trial. Subtracting a
            // percentage as padding can drop an exact-fit recent event.
            const estimated = options.meter.count(report.text);
            trialBudget = Math.max(0, Math.min(estimated - 1, Math.ceil(estimated * budget / total)));
        }
        // A pessimistic estimate or a steep shrink can exclude even the
        // last fitting item. Probe actual wrapped singletons before giving up.
        // Bound tokenizer round trips even for very large imported banks.
        const candidates = new Set([
            ...entries.filter(item => item.pinned), ...newest.slice(0, 1), ...entries.filter(item => item.notebook),
            ...entries.filter(item => item.fact),
            ...newest.filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 2),
            ...entries.sort((a, b) => a.text.length - b.text.length),
        ]);
        for (const item of [...candidates].slice(0, 8)) {
            const text = wrapMemory(options.template, options.compact ? compactBody([item]) : item.text.trim());
            const total = await count(text);
            if (total <= budget) return {
                text, ...selectionDetails(entries, [item], options.activeFactCount), meterLabel: 'tokens (active tokenizer)', measuredTokens: total,
            };
        }
        return { text: '', ...selectionDetails(entries, [], options.activeFactCount),
            meterLabel: 'tokens (active tokenizer)', measuredTokens: 0 };
    } catch {
        // A later failure must not reinstate a block already measured over budget.
        const fallback = assembleBudgetedMemory({ ...options, meter: { ...options.meter, budget: Math.min(budget, trialBudget) } });
        return { ...fallback, meterLabel: `${options.meter.label}; tokenizer unavailable` };
    }
}

/**
 * How many of the oldest unsummarized replies must go to fit the verbatim token
 * limit. The newest `keep` replies always stay. Tokens are estimated at 4 characters.
 */
export function turnsOverTokenBudget({ chat, turns, from, budget, keep = 2 }) {
    if (!(budget > 0)) return 0;
    const tokens = message => {
        if ((message?.is_system || message?.is_hidden) && !message.extra?.sc_ghosted) return 0;
        return Math.ceil(String(message?.mes || '').length / 4);
    };
    let total = 0;
    for (let i = from; i < chat.length; i++) total += tokens(chat[i]);
    let cursor = from;
    let count = 0;
    while (total > budget && count < turns.length - keep) {
        for (; cursor <= turns[count].index; cursor++) total -= tokens(chat[cursor]);
        count++;
    }
    return count;
}
