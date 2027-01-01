import test from 'node:test';
import assert from 'node:assert/strict';
import { context, core } from './context.js';
import { Engine } from '../engine.js';
import { getBank } from '../memory.js';

function setup(textWindow, chatWindow) {
    const ctx = context({ story: 1600, recall: 1200 });
    ctx.mainApi = 'openai';
    ctx.maxContext = textWindow;
    ctx.chatCompletionSettings = { openai_max_context: chatWindow };
    const engine = new Engine(() => ctx);
    engine.activate();
    return { ctx, engine };
}

test('preview and compaction use the active API window even when the inactive slider is small', async () => {
    const { ctx, engine } = setup(2048, 32768);
    assert.equal(engine.report.limits.total, 2800);
    assert.equal(engine.report.limits.recent, 12000);
    await engine.compact();
    assert.equal(engine.failure, '');
    assert.equal(ctx.calls.length, 1);
    assert.equal(getBank(ctx).hashes.length, 4);
    assert.equal(engine.report.limits.total, 2800);
    ctx.mainApi = 'textgenerationwebui';
    engine.preview();
    assert.equal(engine.report.limits.total, 256);
});

test('an inactive small text window does not trigger early compaction during a 50-message chat', async () => {
    const { ctx, engine } = setup(4096, 32768);
    ctx.chat = Array.from({ length: 50 }, (_, i) => ({
        name: i % 2 ? 'Jo' : 'Alex', is_user: i % 2 === 0, mes: 'Watch ' + i, extra: { token_count: 245 },
    }));
    await engine.compact('auto');
    assert.equal(engine.failure, '');
    assert.equal(ctx.calls.length, 0);
    assert.equal(engine.ghosted, 0);
});

test('a smaller Chat Completion window blocks oversized input before saving or hiding messages', async () => {
    const { ctx, engine } = setup(32768, 2048);
    await engine.compact();
    assert.match(engine.failure, /exceeds the context/);
    assert.equal(ctx.calls.length, 0);
    assert.equal(getBank(ctx).hashes.length, 0);
    assert.equal(engine.ghosted, 0);
});

test('the host prompt budget takes priority and missing or invalid window sizes fall back safely', async () => {
    const { ctx, engine } = setup(8192, '32768');
    const chat = core(ctx.chat);
    await engine.intercept(chat, 4096);
    assert.equal(engine.report.limits.total, 512);
    for (const size of [undefined, 0, -1, NaN, Infinity, true]) {
        await engine.intercept(chat, size);
        assert.equal(engine.report.limits.total, 2800);
    }
    ctx.chatCompletionSettings = undefined;
    engine.preview();
    assert.equal(engine.report.limits.total, 1024);
    ctx.maxContext = Infinity;
    engine.preview();
    assert.equal(engine.report.limits.total, 512);
});
