// Optional VectHare integration. Keep rankings transient and text authoritative
// in the active Summaryception bank. No provider credentials or vectors here.
import { factEntries } from './facts.js';
import { getSettings, log } from './settings.js';
import { captureMemoryTarget, targetIsCurrent } from './run.js';
import { measureInjection, updateInjection } from './injection.js';

let session = null;
let removing = null;

function openIndex(key) {
    try {
        return globalThis.VectHareSummaryIndex?.open(key) || null;
    } catch (error) {
        log('VectHare index unavailable:', error);
        return null;
    }
}

function visibleQuery() {
    return String(SillyTavern.getContext().chat.findLast(m => m.is_user && !m.is_hidden && !m.is_system)?.mes || '').trim().slice(-2000);
}

function stopSemanticRecall() {
    session?.sync.abort();
    session?.search?.abort();
    session = null;
}

function renderIndex(index, status) {
    const available = Boolean(index && getSettings().enabled && removing !== index.id);
    $('#sc_vector_sync').prop('disabled', !available || Boolean(session?.building))
        .text(index?.enabled ? 'Sync now' : 'Enable and sync');
    $('#sc_vector_remove').prop('disabled', !index?.managed || removing === index?.id);
    $('#sc_vector_status').text(index
        ? `${index.backend} · ${index.source} ${index.model || ''} · ${status}`
        : 'Open a chat with a compatible version of VectHare enabled to use semantic recall.');
}

function summaryRows(store) {
    const rows = store.layers.flat().filter(sn => sn.text.trim()).map(({ id, text }) => ({ id, text }));
    if (store.indexFacts) {
        for (const { id, text } of factEntries(store, SillyTavern.getContext().chat)) rows.push({ id, text });
    }
    return rows;
}

function isCurrent(job) {
    return session === job && targetIsCurrent(job.target) && getSettings().enabled
        && openIndex(job.target.key)?.id === job.index.id && job.index.enabled;
}

// Called after source repair. Only changed banks need a storage round trip.
// Background sync never holds up a generation, even during the initial build.
function refreshSemanticRecall(force = false) {
    if (!globalThis.VectHareSummaryIndex?.open) {
        stopSemanticRecall();
        renderIndex(null);
        return;
    }
    const target = captureMemoryTarget();
    const index = openIndex(target.key);
    if (!getSettings().enabled || !index?.enabled || removing === index.id) {
        stopSemanticRecall();
        renderIndex(index, !getSettings().enabled ? 'Summaryception disabled' : removing === index?.id ? 'Removing…' : 'Off for this bank');
        return;
    }
    const rows = summaryRows(target.store);
    const key = JSON.stringify(rows);
    if (!force && session?.key === key && isCurrent(session)) {
        // Apply changes to VectHare scoring settings without rebuilding vectors.
        session.index = index;
        return;
    }

    stopSemanticRecall();
    const job = session = { target, index, rows, key, sync: new AbortController(), building: true };
    renderIndex(index, 'Checking summaries…');
    const progress = (done, total) => {
        if (session === job) renderIndex(index, `Indexing ${done} of ${total}`);
    };
    Promise.resolve().then(() => index.sync(rows, job.sync.signal, progress)).then(() => {
        if (!isCurrent(job)) return;
        job.building = false;
        renderIndex(index, `${rows.length} summaries indexed`);
    }).catch(() => {
        if (session !== job) return;
        job.building = false;
        job.failed = true;
        renderIndex(index, 'Sync failed. Check VectHare and retry with Sync now.');
    });
}

function rankSemanticMatches(items, store) {
    const job = session;
    if (!job?.matches?.length || job.target.store !== store || job.query !== visibleQuery() || !isCurrent(job)) return;
    // Reciprocal rank fusion avoids comparing keyword weights with cosine scores.
    const lexical = items.filter(item => item.score > 0).sort((a, b) => b.score - a.score);
    for (const [rank, item] of lexical.entries()) {
        item.keyword = true;
        item.score = 1 / (rank + 1);
    }
    for (const item of items) {
        const rank = job.matches.indexOf(item.id);
        if (rank < 0) continue;
        item.semantic = true;
        item.score = (item.score || 0) + 1 / (rank + 1);
    }
}

// ST runs this after appending the outgoing message and before VectHare's
// ordinary lore interceptor. Never splice chat or write a second prompt.
async function recallSummaries(_chat, _size, _abort, type) {
    if (type === 'quiet') return;
    refreshSemanticRecall();
    const job = session;
    if (!job?.rows.length) return false;
    const query = visibleQuery();
    job.search?.abort();
    const controller = job.search = new AbortController();
    const { signal } = controller;
    job.matches = null;
    job.query = query;
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
        if (query) {
            const result = await Promise.race([
                job.index.search(job.rows, query, signal),
                new Promise(resolve => signal.addEventListener('abort', () => resolve(null), { once: true })),
            ]);
            if (!isCurrent(job) || controller !== job.search || visibleQuery() !== query) return;
            if (Array.isArray(result)) job.matches = result;
        }
    } catch {
        // Keep normal selection when the provider is offline or still indexing.
    } finally {
        clearTimeout(timer);
    }
    if (!isCurrent(job) || controller !== job.search || visibleQuery() !== query) return;
    if (query && !job.matches) renderIndex(job.index, 'Search unavailable. Using normal memory selection.');
    else if (!job.building && !job.failed) renderIndex(job.index, `${job.rows.length} summaries indexed · ${job.matches?.length || 0} matches`);
    await measureInjection();
    return true;
}

async function removeSemanticIndex(key) {
    const index = openIndex(key);
    if (!index?.managed || removing === index.id) return;
    if (session?.index.id === index.id) stopSemanticRecall();
    removing = index.id;
    try {
        const pending = index.remove();
        updateInjection();
        await pending;
    } catch {
        toastr.warning('VectHare removal failed. Use Remove index again to delete the stored vectors.', 'Summaryception');
    } finally {
        removing = null;
        refreshSemanticRecall();
    }
}

function bindSemanticRecall() {
    $('.sc-tab[data-tab="injection"]').on('click', () => refreshSemanticRecall());
    $('#sc_vector_sync').on('click', () => {
        const index = openIndex(captureMemoryTarget().key);
        if (!index || !getSettings().enabled) return;
        try {
            index.enable();
            refreshSemanticRecall(true);
        } catch {
            toastr.warning('Could not enable summary recall. Check your VectHare configuration.', 'Summaryception');
        }
    });
    $('#sc_vector_remove').on('click', async () => {
        if (confirm('Stop semantic recall and delete this bank’s VectHare index for the current provider? Summaries and notes will stay saved.')) {
            await removeSemanticIndex(captureMemoryTarget().key);
        }
    });
}

export {
    bindSemanticRecall,
    rankSemanticMatches,
    recallSummaries,
    refreshSemanticRecall,
    removeSemanticIndex,
    stopSemanticRecall,
};
