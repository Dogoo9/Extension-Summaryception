import { bankKey, checkpoint, eligible, getBank, passage, repair, signature } from './memory.js';
import { contextWindow, limits, namespace, settings } from './settings.js';
import { instructions, parseUpdate } from './story.js';
import { assemble, estimate, measure, plan, queryFor } from './recall.js';
import { cancellable, request } from './connection.js';
import { Vectors } from './vectors.js';
import { continuity, validateLayers } from './layers.js';
import { canGhost, syncGhosts } from './visibility.js';
import { t as tr } from './translate.js';

// Only a group generation identifies an individual speaker reliably.
// A single card can narrate an ensemble.
function speakerName(ctx) {
    return ctx.groupId != null ? ctx.characters?.[ctx.characterId]?.name || ctx.name2 || '' : '';
}

function promptLimits(ctx, config, size) {
    return { ...limits(config, contextWindow(ctx, size)), actor: speakerName(ctx) };
}

function register(ctx, text) {
    const c = settings(ctx);
    const position = { in_prompt: 0, in_chat: 1, before_prompt: 2 }[c.injectionPosition] ?? 0;
    const role = { system: 0, user: 1, assistant: 2 }[c.injectionRole] ?? 0;
    ctx.setExtensionPrompt('summaryception', text, position, c.injectionDepth, c.injectionScan, role);
    return ctx.extensionPrompts?.summaryception?.value === text;
}

// ST labels shallow copies with their index AFTER filtering system messages
// and BEFORE applying interceptors. Keep additions by other extensions.
export function removeCovered(core, chat, bank) {
    if (!Array.isArray(core) || core === chat || !bank.hashes.length) return 0;
    const sources = chat.map((m, i) => ({ m, i })).filter(({ m }) => !m.is_system
        || (Array.isArray(m.extra?.tool_invocations) && core.some(c => c.extra === m.extra)));
    let removed = 0;
    let tail = chat.length;
    let replies = 0;
    while (tail && replies < 2) {
        const message = chat[--tail];
        if (eligible(message) && !message.is_user) replies++;
    }
    for (let i = core.length - 1; i >= 0; i--) {
        const copy = core[i];
        const source = sources[copy.index];
        if (!source || source.i >= tail || !bank.hashes[source.i] || !canGhost(source.m)) continue;
        const m = source.m;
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
        this.ghosted = 0;
        this.budgets = new WeakMap();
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
        this.stopped = false;
        this.group = null;
        this.stop();
        this.epoch++;
        this.vectors.stop();
        this.info = '';
        this.failure = '';
        this.last = null;
        this.recovering = false;
        this.preview();
    }

    preview() {
        if (this.stopped) return;
        this.sequence++;
        const t = this.target();
        this.vectors.sync(t);
        this.report = t?.config.enabled ? assemble(t.bank, t.ctx.chat, promptLimits(t.ctx, t.config)) : null;
        const ctx = this.context();
        const registered = register(ctx, this.report?.text || '');
        const hide = registered && this.report?.covered && t?.config.ghosting && !t.config.keepVisible && !this.recovering;
        this.visibilityBank = t?.bank;
        this.visibilityEpoch = t?.epoch;
        this.ghosted = syncGhosts(ctx, hide ? t.bank : null);
        this.refresh();
    }

    beforeGeneration() {
        // Catch /hide, /unhide, branch cuts and changed cards before ST skips
        // hidden messages. Leave the prompt untouched during token-count dry runs.
        const t = this.target();
        if (!t || this.visibilityBank !== t.bank || this.visibilityEpoch !== t.epoch
            || this.report?.limits.actor !== speakerName(t.ctx)) {
            this.preview();
        } else {
            this.ghosted = syncGhosts(t.ctx, this.ghosted ? t.bank : null);
        }
    }

    async shutdown() {
        this.stopped = true;
        this.group = null;
        this.stop();
        this.epoch++;
        this.sequence++;
        this.vectors.stop();
        this.budgets = new WeakMap();
        const ctx = this.context();
        register(ctx, '');
        const owned = ctx.chat?.some(m => m?.extra?.sc_ghosted === true);
        this.ghosted = syncGhosts(ctx, null);
        if (owned && ctx.getCurrentChatId()) await ctx.saveMetadata();
    }

    promptBudget(core) {
        const grant = this.budgets.get(core);
        if (!grant || !this.current(grant.target) || !grant.target.config.enabled) return null;
        return grant.budget;
    }

    // The host filters is_system before calling any interceptor. If final
    // tokenization rejects a preview, retry with the originals through the
    // host pipeline (including regexes and attachments).
    recover(abort) {
        this.ghosted = syncGhosts(this.context(), null);
        this.recovering = true;
        this.failure = tr`Memory unavailable. Original messages restored. Retry generation.`;
        abort?.(true);
        globalThis.toastr?.warning(this.failure, 'Summaryception');
        this.refresh();
    }

    async intercept(core, size, type, abort) {
        const t = this.target();
        const seq = ++this.sequence;
        this.budgets.delete(core);
        const filtered = this.ghosted;
        let safe = false;
        try {
            safe = await this.prepare(t, core, size, type, seq);
        } finally {
            if (filtered && !safe) {
                if (this.current(t)) this.recover(abort);
                else abort?.(true);
            }
        }
    }

    async prepare(t, core, size, type, seq) {
        this.last = null;
        if (!t?.config.enabled) {
            register(this.context(), '');
            return;
        }
        const { ctx, bank, config } = t;
        const { chat } = ctx;
        const history = type === 'swipe' ? chat.slice(0, -1) : chat;
        const query = queryFor(history);
        const budget = promptLimits(ctx, config, size);
        const vectors = budget.recall ? await this.vectors.search(t, query) : [];
        if (!this.current(t) || seq !== this.sequence) return;
        const tokens = ctx.getTokenCountAsync ? text => ctx.getTokenCountAsync(text, 0) : null;
        const report = await measure(bank, history, budget, query, vectors, tokens);
        if (!this.current(t) || seq !== this.sequence) return;
        if (!config.enabled || budget.actor !== speakerName(this.context())
            || query !== queryFor(type === 'swipe' ? chat.slice(0, -1) : chat) || repair(bank, chat)) {
            this.preview();
            return;
        }
        const registered = register(ctx, report.text);
        this.report = report;
        const covered = Boolean(registered && report.text && report.covered && !config.keepVisible);
        const removed = covered ? this.ghosted || removeCovered(core, chat, bank) : 0;
        this.last = { text: report.text, removed, covered, seen: null };
        if (registered && report.text && budget.shared && Array.isArray(core)) {
            this.budgets.set(core, { target: t, budget: {
                maxTokens: budget.shared, usedTokens: report.tokens, text: report.text,
                inactiveSources: report.inactiveSources,
            } });
        }
        if (covered) this.recovering = false;
        this.refresh();
        return covered;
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

    groupStarted() {
        clearTimeout(this.timer);
        this.group = { received: false };
    }

    groupFinished() {
        const group = this.group;
        this.group = null;
        if (group?.received) this.received('normal');
    }

    received(type) {
        this.preview();
        clearTimeout(this.timer);
        if (type === 'first_message') return;
        if (this.group) {
            this.group.received = true;
            return;
        }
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
            // Persist the flags and the checkpoint in the same host save.
            const { ctx, config } = target;
            const report = config.enabled && config.ghosting && !config.keepVisible && !this.recovering
                ? assemble(next, ctx.chat, promptLimits(ctx, config)) : null;
            const hide = report?.covered && register(ctx, report.text);
            this.ghosted = syncGhosts(ctx, hide ? next : null);
            await ctx.saveMetadata();
        } catch (error) {
            if (banks[target.key] === next) banks[target.key] = target.bank;
            throw error;
        } finally {
            this.saving = false;
            this.preview();
        }
    }

    async compact(mode = 'once') {
        if (this.stopped || this.job || this.saving) return;
        const job = this.job = new AbortController();
        let count = 0;
        let omitted = 0;
        let skippedTimeline = 0;
        this.info = '';
        this.failure = '';
        try {
            do {
                const target = this.target();
                if (!target?.config.enabled || job.signal.aborted || (mode === 'auto' && target.config.paused)) break;
                const { ctx, bank, config } = target;
                const windowSize = contextWindow(ctx);
                const budget = limits(config, windowSize);
                const step = plan(bank, ctx.chat, budget, mode !== 'auto');
                if (step.to < 0 || (mode === 'catchup' && step.total <= budget.recent)) {
                    if (!count && mode !== 'auto') this.info = 'Nothing to compact. The latest two replies always stay live.';
                    break;
                }
                const { from, to } = step;
                const hashes = ctx.chat.slice(0, to + 1).map(signature);
                const words = Math.max(60, Math.min(Math.floor(budget.story * 0.6), Math.floor(config.summarizerResponseLength * 0.43)));
                const dialogue = passage(ctx.chat, from, to);
                const input = instructions(checkpoint(bank), bank.pinned, dialogue, words, continuity(bank, dialogue));
                if (estimate(input.prompt + input.system) + config.summarizerResponseLength > windowSize) {
                    throw new Error('Passage plus memory exceeds the context. Shorten your notes or increase the context.');
                }
                this.info = 'Compacting #' + from + '–' + to + '…';
                this.refresh();
                const raw = await cancellable(signal => request(ctx, config, input, signal), job.signal, config.summarizerTimeoutMs || 180000);
                if (!this.current(target) || job.signal.aborted || !config.enabled) break;
                if (hashes.some((h, i) => !ctx.chat[i] || h !== signature(ctx.chat[i]))) {
                    throw new Error('Passage changed during compaction. Discarded the result.');
                }
                const update = parseUpdate(raw);
                const { event, changes, arc, scene, timeline, facts = [], omitted: invalid = 0 } = update;
                const row = { from, to, text: event, changes };
                if (arc != null) row.arc = arc;
                if (scene != null) row.scene = scene;
                if (timeline?.length) row.timeline = timeline;
                const usable = facts.filter(f => f.source >= from && f.source <= to && eligible(ctx.chat[f.source]));
                if (usable.length) row.facts = usable;
                const skipped = invalid + facts.length - usable.length;
                if ((skipped || update.skippedTimeline) && !timeline?.length && !usable.length && !Object.keys(changes).length) {
                    throw new Error(tr`No valid memory changes. Check the compaction model.`);
                }
                validateLayers(row, hashes);
                const next = {
                    ...bank, version: 8, hashes: [...bank.hashes, ...hashes.slice(from)],
                    events: [...bank.events, row],
                };
                await this.save(target, next);
                if (!this.current({ ...target, bank: next }) || job.signal.aborted) break;
                omitted += skipped;
                skippedTimeline += update.skippedTimeline || 0;
                count++;
                this.info = 'Compacted ' + count + (count === 1 ? ' passage' : ' passages') + ' through #' + to + '.';
                if (skippedTimeline) this.info += ' ' + tr`Skipped timeline entries · ${skippedTimeline}`;
                if (omitted) this.info += ' ' + tr`Skipped ${omitted} invalid facts. Review the saved events.`;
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
