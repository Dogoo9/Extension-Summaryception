import test from 'node:test';
import assert from 'node:assert/strict';
import { context, core, reply } from './context.js';
import { Engine } from '../engine.js';
import { getBank, checkpoint, edit } from '../memory.js';
import { settings } from '../settings.js';

function start(options) {
    const ctx = context({ ghosting: false, ...options });
    const engine = new Engine(() => ctx);
    engine.activate();
    return { ctx, engine };
}

test('one call per compaction, no chat mutation, identical memory through ST registration and assembly', async () => {
    const { ctx, engine } = start();
    const chat = structuredClone(ctx.chat);
    await engine.compact();
    assert.equal(ctx.calls.length, 1);
    assert.equal(ctx.saves, 1);
    const { passage } = JSON.parse(ctx.calls[0].prompt);
    assert.match(passage, /Mara, put/);
    assert.doesNotMatch(passage, /castle/);
    assert.equal(checkpoint(getBank(ctx)).Scene, 'At North Quay.');
    const copy = core(ctx.chat);
    await engine.intercept(copy, 65000);
    assert.deepEqual(copy.map(m => m.index), [4, 5, 6, 7]);
    assert.equal(engine.report.estimated, false);
    assert.equal(engine.last.removed, 4);
    const registered = ctx.extensionPrompts.summaryception;
    assert.equal(registered.position, 0);
    assert.match(registered.value, /At North Quay/);
    engine.inspect({ prompt: [{ role: 'system', content: registered.value }] }, false);
    assert.equal(engine.last.seen, true);
    await engine.intercept(ctx.chat, 65000);
    assert.deepEqual(ctx.chat, chat);
});

test('swipe, hidden system, tool call, attachment, prompt regex and other interceptors', async () => {
    const { ctx, engine } = start();
    ctx.chat[0].extra = { media: [{ url: 'attachment' }] };
    ctx.chat[1].extra = {};
    ctx.chat.splice(1, 0, { is_system: true, mes: 'hidden' }, { is_system: true, mes: 'tools', extra: { tool_invocations: [] } });
    await engine.compact();
    const copy = core(ctx.chat);
    copy[1].mes = 'changed for prompt by regex';
    copy.pop();
    copy.unshift({ name: 'Mara', mes: 'other extension' });
    await engine.intercept(copy);
    assert.deepEqual(copy.map(m => m.index), [undefined, 0, 4, 5, 6]);
    assert.doesNotMatch(JSON.parse(ctx.calls[0].prompt).passage, /hidden|tools/);
    assert.equal(ctx.chat[1].is_system, true);
});

test('activation releases only old Summaryception-owned flags and preserves original metadata', () => {
    const ctx = context();
    ctx.chat[0].is_system = ctx.chat[1].is_system = ctx.chat[2].is_system = true;
    ctx.chat[0].extra = { sc_ghosted: true, other: 'stay' };
    ctx.chat[2].extra = { sc_ghosted: true };
    ctx.chat[2].is_hidden = true;
    ctx.chatMetadata.summaryception = { notebookMarkdown: 'Past' };
    new Engine(() => ctx).activate();
    assert.deepEqual(ctx.chat[0].extra, { other: 'stay' });
    assert.ok(!ctx.chat[0].is_system && ctx.chat[1].is_system && ctx.chat[2].is_system);
    assert.equal(getBank(ctx).pinned, 'Past');
    assert.deepEqual(ctx.chatMetadata.summaryception, { notebookMarkdown: 'Past' });
    assert.equal(ctx.saves, 0);
});

test('disabled, keep-visible, no registered memory or missing registration never trims', async () => {
    const { ctx, engine } = start();
    await engine.compact();
    for (const update of [{ enabled: false }, { enabled: true, keepVisible: true },
        { keepVisible: false, story: 0, recall: 0 }, { story: 2000, recall: 2000 }]) {
        Object.assign(settings(ctx), update);
        if (update.story === 2000) {
            ctx.extensionPrompts = {};
            ctx.setExtensionPrompt = () => {};
        }
        const copy = core(ctx.chat);
        await engine.intercept(copy);
        assert.equal(copy.length, ctx.chat.length);
    }
});

test('auto pauses independently, catch-up stops at live target, preserves pins and untouched sections', async () => {
    const { ctx, engine } = start({ recent: 280, paused: true });
    ctx.chat = Array.from({ length: 24 }, (_, i) => ({ name: 'A', mes: 'dialogue '.repeat(130), is_user: !(i % 2) }));
    await engine.save(engine.target(), edit(getBank(ctx), 'Do not change', { Cast: 'Mara' }));
    await engine.compact('auto');
    assert.equal(ctx.calls.length, 0);
    await engine.compact('catchup');
    assert.ok(ctx.calls.length > 1 && ctx.calls.length < 10);
    const b = getBank(ctx);
    assert.equal(b.hashes.length, 20);
    assert.equal(b.pinned, 'Do not change');
    assert.equal(checkpoint(b).Cast, 'Mara');
    assert.match(JSON.parse(ctx.calls[1].prompt).previous, /North Quay/);
    assert.equal(JSON.parse(ctx.calls[1].prompt).pinned, 'Do not change');
});

test('malformed and failed saves both leave the prior memory active', async () => {
    const { ctx, engine } = start();
    ctx.generateRaw = async () => '## Event\nIncomplete';
    await engine.compact();
    assert.match(engine.failure, /Incomplete/);
    assert.equal(ctx.saves, 0);
    ctx.generateRaw = async () => reply;
    ctx.saveMetadata = async () => { throw new Error('disk error'); };
    await engine.compact();
    assert.match(engine.failure, /disk error/);
    assert.equal(getBank(ctx).events.length, 0);
    assert.equal(ctx.extensionPrompts.summaryception.value, '');
});

test('concurrent click, edit, chat switch or abort cannot commit late raw output', async () => {
    for (const action of ['stop', 'switch', 'edit', 'card']) {
        const { ctx, engine } = start();
        let done;
        let calls = 0;
        const old = getBank(ctx);
        ctx.generateRaw = () => { calls++; return new Promise(resolve => { done = resolve; }); };
        const pending = engine.compact();
        await engine.compact();
        if (action === 'stop') engine.stop();
        if (action === 'switch') { ctx.chatId = 'second'; ctx.chatMetadata = {}; engine.activate(); }
        if (action === 'edit') ctx.chat[1].mes = 'new';
        if (action === 'card') ctx.characterId = 1;
        done(reply);
        await pending;
        assert.equal(calls, 1);
        assert.equal(ctx.saves, 0);
        assert.equal(old.events.length, 0);
        assert.equal(getBank(ctx).events.length, 0);
    }
});

test('late token results never register memory in a different conversation', async () => {
    const { ctx, engine } = start();
    await engine.compact();
    let finish;
    ctx.getTokenCountAsync = () => new Promise(resolve => { finish = resolve; });
    const copy = core(ctx.chat);
    const pending = engine.intercept(copy);
    await new Promise(resolve => setImmediate(resolve));
    ctx.chatId = 'second';
    ctx.chatMetadata = {};
    engine.activate();
    finish(100);
    await pending;
    assert.equal(ctx.extensionPrompts.summaryception.value, '');
    assert.equal(copy.length, ctx.chat.length);
});

test('VectHare receives only approved event rows and the query, then falls back on failure', async t => {
    const { ctx, engine } = start();
    const calls = [];
    const index = {
        id: 'index', enabled: false,
        sync: rows => calls.push(rows),
        search: (rows, query) => { calls.push(query); throw new Error('offline'); },
    };
    globalThis.VectHareSummaryIndex = { open: key => { assert.match(key, /^v6:/); return index; } };
    t.after(() => { delete globalThis.VectHareSummaryIndex; });
    await engine.save(engine.target(), edit(getBank(ctx), 'private', {}));
    await engine.compact();
    assert.equal(calls.length, 0);
    index.enabled = true;
    await engine.intercept(core(ctx.chat));
    assert.equal(calls.length, 2);
    const rows = calls.find(Array.isArray);
    assert.deepEqual(rows.map(r => r.text), ['Mara hid the brass key.']);
    assert.doesNotMatch(JSON.stringify(calls), /private/);
    assert.ok(calls.includes(ctx.chat[6].mes));
    assert.match(engine.report.text, /At North Quay/);
    settings(ctx).enabled = false;
    engine.preview();
    assert.equal(engine.vectors.job, null);
});
