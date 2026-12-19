import { episodeRows } from './recall.js';
import { cancellable } from './connection.js';

// Each VectHare collection is scoped by chat, branch, provider, model and bank.
export class Vectors {
    constructor(refresh) {
        this.refresh = refresh;
    }

    open(key) {
        try {
            return globalThis.VectHareSummaryIndex?.open('v6:' + key);
        } catch {
            return null;
        }
    }

    stop() {
        this.job?.controller.abort();
        this.job = null;
    }

    sync(target, force = false) {
        const index = target?.config.enabled && this.open(target.key);
        if (!index?.enabled) return this.stop();
        const { bank } = target;
        if (!force && this.job?.index.id === index.id && this.job.events === bank.events && this.job.legacy === bank.legacy) return;
        this.stop();
        const events = episodeRows(bank).filter(e => !e.record && !e.pinned && e.to != null);
        const rows = [...new Map(events.map(({ id, text }) => [id, { id, text }])).values()];
        const job = this.job = { index, rows, events: bank.events, legacy: bank.legacy, controller: new AbortController(), status: 'Syncing' };
        Promise.resolve().then(() => index.sync(rows, job.controller.signal))
            .then(() => { job.status = 'Ready'; }, () => { job.status = 'Sync failed · local search active'; })
            .finally(() => { if (this.job === job) this.refresh(); });
    }

    async search(target, query) {
        this.sync(target);
        const job = this.job;
        if (!job || !query || !job.rows.length) return [];
        try {
            const ids = await cancellable(signal => job.index.search(job.rows, query, signal), job.controller.signal, 1400);
            if (this.job === job && job.index.enabled && this.open(target.key)?.id === job.index.id && Array.isArray(ids)) return ids;
        } catch { /* Offline and slow providers fall back to original dialogue. */ }
        return [];
    }
}
