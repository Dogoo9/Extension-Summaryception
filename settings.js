// Independent settings leave a 5.x installation readable on downgrade.
export const namespace = 'summaryception6';
export const defaults = Object.freeze({
    enabled: true, paused: false, perCard: true, ghosting: true, shared: 3800, recent: 12000, story: 2000, recall: 2000,
    connectionSource: 'default', connectionProfileId: '', openaiUrl: '', openaiModel: '', openaiKey: '',
    summarizerResponseLength: 1536, summarizerTimeoutMs: 180000, summarizerTemperature: 0.2,
    injectionPosition: 'in_prompt', injectionDepth: 2, injectionRole: 'system', injectionScan: false,
});

export const clamp = (n, min, max) => Math.min(max, Math.max(min, Math.floor(Number(n) || 0)));

export function settings(ctx) {
    const all = ctx.extensionSettings;
    if (!all[namespace]) {
        const old = all.summaryception || {};
        const next = { ...defaults };
        for (const key of ['enabled', 'connectionSource', 'connectionProfileId', 'openaiUrl', 'openaiModel',
            'openaiKey', 'summarizerTimeoutMs', 'summarizerTemperature', 'injectionPosition',
            'injectionDepth', 'injectionRole', 'injectionScan']) {
            if (old[key] != null) next[key] = old[key];
        }
        next.paused = Boolean(old.pauseSummarization);
        next.perCard = old.separateMemoryByCharacterCard !== false;
        if (old.verbatimTokenBudget > 0) next.recent = Math.min(next.recent, old.verbatimTokenBudget);
        if (old.summarizerResponseLength > 0) next.summarizerResponseLength = Number(old.summarizerResponseLength);
        const cap = Math.min(old.contextBudget > 0 ? old.contextBudget / (old.contextBudgetUnit === 'characters' ? 4 : 1) : 4000,
            old.compactRP && !old.scaleCompactRP ? 1024 : 4000);
        next.story = Math.ceil(cap / 2);
        next.recall = Math.floor(cap / 2);
        // Never silently reroute an unsupported connection or turn off a user's keep-visible option.
        if (!['default', 'profile', 'openai'].includes(next.connectionSource)) {
            next.connectionSource = 'choose';
            next.paused = true;
        }
        if (old.disableGhosting) next.keepVisible = true;
        all[namespace] = next;
    }
    const config = all[namespace];
    config.ghosting ??= defaults.ghosting;
    config.shared ??= defaults.shared;
    return config;
}

/**
 * @param {object} ctx SillyTavern context. maxContext tracks the text completion slider.
 * @param {number} [promptSize] Host's generation-specific allowance after reserving the reply.
 * @returns {number} Available tokens for this operation.
 */
export function contextWindow(ctx, promptSize) {
    const chatSize = ctx.mainApi === 'openai' ? ctx.chatCompletionSettings?.openai_max_context : undefined;
    for (const value of [promptSize, chatSize, ctx.maxContext]) {
        if (typeof value !== 'number' && typeof value !== 'string') continue;
        const size = Number(value);
        if (Number.isSafeInteger(size) && size > 0) return size;
    }
    return 4096;
}

export function limits(config, maxContext) {
    const window = Math.max(1, Number(maxContext) || 4096);
    const recent = clamp(config.recent, 1, Math.floor(window * 0.4));
    const shared = clamp(config.shared, 0, Math.floor(window / 6));
    const total = Math.min(config.story + config.recall, Math.floor(window / 8), shared || Infinity);
    const story = Math.min(total, Math.ceil(total * config.story / (config.story + config.recall || 1)));
    const batch = Math.min(3000, Math.max(256, Math.floor(window / 6)));
    return { recent, shared, story, recall: total - story, total, batch, trigger: recent + Math.min(batch, Math.ceil(recent / 6)) };
}
