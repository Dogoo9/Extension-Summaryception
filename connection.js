// One request per successful compaction. Never substitute a different model.
async function compatible(ctx, config, messages, maxTokens, signal) {
    if (!/^https?:\/\//i.test(config.openaiUrl) || !config.openaiModel.trim()) {
        throw new Error('Enter the endpoint URL and model in Settings.');
    }
    const url = new URL(config.openaiUrl);
    if (url.username || url.password || url.search || url.hash) throw new Error('Use a base URL without credentials or query parameters.');
    const base = url.href.replace(/\/+$/, '');
    const endpoint = base.endsWith('/chat/completions') ? base : base + (base.endsWith('/v1') ? '' : '/v1') + '/chat/completions';
    const headers = { 'Content-Type': 'application/json' };
    if (config.openaiKey) headers.Authorization = 'Bearer ' + config.openaiKey;
    const options = {
        method: 'POST', signal, headers, body: JSON.stringify({
            model: config.openaiModel, messages, stream: false,
            max_tokens: maxTokens, temperature: Number(config.summarizerTemperature),
        }),
    };
    let response;
    try {
        response = await fetch('/proxy/' + endpoint, { ...options, headers: { ...ctx.getRequestHeaders(), ...headers } });
        if (response.status === 404 && /cors proxy is disabled/i.test(await response.clone().text())) response = null;
    } catch (error) {
        if (signal.aborted || !(error instanceof TypeError)) throw error;
    }
    if (!response) {
        signal.throwIfAborted();
        response = await fetch(endpoint, options);
    }
    if (!response.ok) throw new Error('Compaction endpoint returned HTTP ' + response.status + '. Check your connection.');
    return response.json();
}

export async function request(ctx, config, { system, prompt }, signal) {
    signal.throwIfAborted();
    const maxTokens = Number(config.summarizerResponseLength);
    const messages = [{ role: 'system', content: system }, { role: 'user', content: prompt }];
    let result;
    switch (config.connectionSource) {
        case 'default':
            result = await ctx.generateRaw({ systemPrompt: system, prompt, responseLength: maxTokens, trimNames: false });
            break;
        case 'profile':
            if (!config.connectionProfileId || !ctx.ConnectionManagerRequestService?.sendRequest) {
                throw new Error('Select a saved connection profile in Settings.');
            }
            result = await ctx.ConnectionManagerRequestService.sendRequest(config.connectionProfileId, messages, maxTokens,
                { includePreset: false, includeInstruct: false, extractData: true, stream: false, signal },
                { temperature: Number(config.summarizerTemperature) });
            break;
        case 'openai':
            result = await compatible(ctx, config, messages, maxTokens, signal);
            break;
        default:
            throw new Error('Choose a compaction connection in Settings.');
    }
    signal.throwIfAborted();
    if (result?.choices?.[0]?.finish_reason === 'length' || result?.finish_reason === 'length') {
        throw new Error('Response cut short. Increase the output limit.');
    }
    const text = typeof result === 'string' ? result : result?.content ?? result?.message?.content
        ?? result?.choices?.[0]?.message?.content ?? result?.data;
    if (typeof text !== 'string' || !text.trim()) throw new Error('No text returned by the compaction model.');
    return text;
}

// The host raw generator cannot always stop in flight. Drop late replies.
export async function cancellable(start, signal, timeout) {
    signal.throwIfAborted();
    const controller = new AbortController();
    const cancel = () => controller.abort(signal.reason);
    const timer = setTimeout(() => controller.abort(new Error('Request timed out.')), timeout);
    signal.addEventListener('abort', cancel, { once: true });
    try {
        return await Promise.race([
            new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })),
            start(controller.signal),
        ]);
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
    }
}
