import { bankKey, checkpoint, eligible, getBank, passage, repair, signature } from './memory.js';
import { limits, namespace, settings } from './settings.js';
import { instructions, parseUpdate } from './story.js';
import { assemble, estimate, measure, plan, queryFor } from './recall.js';
import { cancellable, request } from './connection.js';
import { Vectors } from './vectors.js';

function releaseOldFlags(chat) {
    for (let i = 0; i < chat.length; i++) {
        const m = chat[i];
        if (m?.extra?.sc_ghosted !== true) continue;
        if (m.is_system && !m.is_hidden) {
            m.is_system = false;
            globalThis.document?.querySelector('#chat .mes[mesid="' + i + '"]')?.setAttribute('is_system', 'false');
        }
        delete m.extra.sc_ghosted;
    }
}

function register(ctx, text) {
    const c = settings(ctx);
    const position = { in_prompt: 0, in_chat: 1, before_prompt: 2 }[c.injectionPosition] ?? 0;
    const role = { system: 0, user: 1, assistant: 2 }[c.injectionRole] ?? 0;
    ctx.setExtensionPrompt('summaryception', text, position, c.injectionDepth, c.injectionScan, role);
}

// ST labels shallow copies with their index AFTER filtering system messages
// and BEFORE applying interceptors. Keep additions by other extensions.
export function removeCovered(core, chat, bank) {
    if (!Array.isArray(core) || core === chat || !bank.hashes.length) return 0;
    const sources = chat.map((m, i) => ({ m, i })).filter(({ m }) => !m.is_system
        || (Array.isArray(m.extra?.tool_invocations) && core.some(c => c.extra === m.extra)));
    let removed = 0;
    for (let i = core.length - 1; i >= 0; i--) {
        const copy = core[i];
        const source = sources[copy.index];
        if (!source || !bank.hashes[source.i] || !eligible(source.m)) continue;
        const m = source.m;
        if (m.extra?.file || m.extra?.media?.length || m.extra?.image || m.extra?.files?.length) continue;
        if (copy.name !== m.name || copy.is_user !== m.is_user || copy.send_date !== m.send_date) continue;
        if (copy.mes !== m.mes && (!m.extra || copy.extra !== m.extra)) continue;
        core.splice(i, 1);
        removed++;
    }
    return removed;
}

export class Engine {
    constructor(context, refresh = () => {}) {
        this.context = context;
        this.refresh = refresh;
        this.epoch = 0;
        this.sequence = 0;
        this.vectors = new Vectors(refresh);
    }

    target() {
        const ctx = this.context();
        const id = ctx.getCurrentChatId();
        if (!id || !ctx.chatMetadata || !ctx.chat) return null;
        const bank = getBank(ctx);
        if (repair(bank, ctx.chat)) {
            this.stop();
            this.epoch++;
            this.info = 'History changed. Affected passages are available to compact again.';
        }
        return { ctx, id, key: bankKey(ctx), bank, config: settings(ctx), epoch: this.epoch };
    }

    current(target) {
        const ctx = this.context();
        return target && target.epoch === this.epoch && target.id === ctx.getCurrentChatId()
            && ctx.chat === target.ctx.chat && ctx.chatMetadata === target.ctx.chatMetadata
            && target.key === bankKey(ctx) && ctx.chatMetadata[namespace]?.banks[target.key] === target.bank;
    }

    activate() {
        this.stop();
        this.epoch++;
        this.vectors.stop();
        this.info = '';
        this.failure = '';
        this.last = null;
        releaseOldFlags(this.context().chat || []);
        this.preview();
    }

    preview() {
        this.sequence++;
        const t = this.target();
        this.vectors.sync(t);
        this.report = t?.config.enabled ? assemble(t.bank, t.ctx.chat, limits(t.config, t.ctx.maxContext)) : null;
        register(this.context(), this.report?.text || '');
        this.refresh();
    }

    async intercept(core, size, type) {
        const t = this.target();
        const seq = ++this.sequence;
        this.last = null;
        if (!t?.config.enabled) {
            register(this.context(), '');
            return;
        }
        const { ctx, bank, config } = t;
        const { chat } = ctx;
        const history = type === 'swipe' ? chat.slice(0, -1) : chat;
        const query = queryFor(history);
        const budget = limits(config, size || ctx.maxContext);
        const vectors = budget.recall ? await this.vectors.search(t, query) : [];
        if (!this.current(t) || seq !== this.sequence) return;
        const tokens = ctx.getTokenCountAsync ? text => ctx.getTokenCountAsync(text, 0) : null;
        const report = await measure(bank, history, budget, query, vectors, tokens);
        if (!this.current(t) || seq !== this.sequence) return;
        if (!config.enabled || query !== queryFor(type === 'swipe' ? chat.slice(0, -1) : chat) || repair(bank, chat)) {
            this.preview();
            return;
        }
        register(ctx, report.text);
        this.report = report;
        const registered = ctx.extensionPrompts?.summaryception?.value === report.text;
        const removed = registered && report.text && report.covered && !config.keepVisible ? removeCovered(core, chat, bank) : 0;
        this.last = { text: report.text, removed, seen: null };
        this.refresh();
    }

    inspect(data, dryRun) {
        if (dryRun || !this.last?.text) return;
        const prompt = data?.prompt ?? data?.messages;
        const messages = Array.isArray(prompt) ? prompt.map(m => m.content).join('\n') : String(prompt || '');
        const normalize = s => s.replace(/\s+/g, ' ').trim();
        this.last.seen = normalize(messages).includes(normalize(this.last.text));
        this.refresh();
    }

    stop() {
        clearTimeout(this.timer);
        this.job?.abort();
    }

    received(type) {
        this.preview();
        clearTimeout(this.timer);
        if (type === 'first_message') return;
        const t = this.target();
        if (t?.config.enabled && !t.config.paused) {
            this.timer = setTimeout(() => {
                if (this.current(t)) void this.compact('auto');
            }, 600);
        }
    }

    async save(target, next) {
        if (this.saving) throw new Error('Memory is already being saved.');
        if (!this.current(target) || repair(target.bank, target.ctx.chat)) throw new Error('History changed. Reopen memory.');
        const banks = target.ctx.chatMetadata[namespace].banks;
        this.saving = true;
        banks[target.key] = next;
        try {
            await target.ctx.saveMetadata();
        } catch (error) {
            if (banks[target.key] === next) banks[target.key] = target.bank;
            throw error;
        } finally {
            this.saving = false;
            this.preview();
        }
    }

    async compact(mode = 'once') {
        if (this.job || this.saving) return;
        const job = this.job = new AbortController();
        let count = 0;
        this.info = '';
        this.failure = '';
        try {
            do {
                const target = this.target();
                if (!target?.config.enabled || job.signal.aborted || (mode === 'auto' && target.config.paused)) break;
                const { ctx, bank, config } = target;
                const budget = limits(config, ctx.maxContext);
                const step = plan(bank, ctx.chat, budget, mode !== 'auto');
                if (step.to < 0 || (mode === 'catchup' && step.total <= budget.recent)) {
                    if (!count && mode !== 'auto') this.info = 'Nothing to compact. The latest two replies always stay live.';
                    break;
                }
                const { from, to } = step;
                const hashes = ctx.chat.slice(0, to + 1).map(signature);
                const words = Math.max(60, Math.min(Math.floor(budget.story * 0.6), Math.floor(config.summarizerResponseLength * 0.43)));
                const input = instructions(checkpoint(bank), bank.pinned, passage(ctx.chat, from, to), words);
                if (estimate(input.prompt + input.system) + config.summarizerResponseLength > (ctx.maxContext || 4096)) {
                    throw new Error('Passage plus memory exceeds the context. Shorten your notes or increase the context.');
                }
                this.info = 'Compacting #' + from + '–' + to + '…';
                this.refresh();
                const raw = await cancellable(signal => request(ctx, config, input, signal), job.signal, config.summarizerTimeoutMs || 180000);
                if (!this.current(target) || job.signal.aborted || !config.enabled) break;
                if (hashes.some((h, i) => !ctx.chat[i] || h !== signature(ctx.chat[i]))) {
                    throw new Error('Passage changed during compaction. Discarded the result.');
                }
                const { event, changes } = parseUpdate(raw);
                const next = {
                    ...bank, hashes: [...bank.hashes, ...hashes.slice(from)],
                    events: [...bank.events, { from, to, text: event, changes }],
                };
                await this.save(target, next);
                if (!this.current({ ...target, bank: next }) || job.signal.aborted) break;
                count++;
                this.info = 'Compacted ' + count + (count === 1 ? ' passage' : ' passages') + ' through #' + to + '.';
            } while (mode === 'catchup');
        } catch (error) {
            if (!job.signal.aborted) this.failure = error.message || String(error);
        } finally {
            if (job.signal.aborted) this.info = '';
            this.job = null;
            this.refresh();
        }
    }
}
