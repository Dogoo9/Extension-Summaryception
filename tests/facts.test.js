import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runtime } from './runtime-helper.js';

test('suggestions need review, pause independently and follow source swipes', async () => {
    const { api, $, ctx, respond, addTurns } = runtime({ injectionTemplate: '{{summary}}' });
    addTurns(4);
    respond(async () => 'Mara | Owes Alex a favour');
    api.showMemoryDatabaseModal();
    await $('.sc-suggest')[0].onclick();
    assert.equal($('.sc-subject').val(), 'Mara');
    assert.equal(api.getChatStore().facts.length, 0);
    await $('.sc-add')[0].onclick();
    assert.match(api.assembleSummaryBlock(), /Owes Alex/);
    assert.match($('.sc-records').text(), /Registered/);
    await $('.sc-records button')[1].onclick();
    assert.doesNotMatch(api.assembleSummaryBlock(), /Owes Alex/);
    await $('.sc-records button')[1].onclick();
    assert.match(api.assembleSummaryBlock(), /Owes Alex/);
    ctx.chat.at(-1).swipe_id = 2;
    assert.doesNotMatch(api.assembleSummaryBlock(), /Owes Alex/);
    await api.clearActiveMemory();
    assert.equal(api.getChatStore().facts.length, 0);
});

test('manual facts respect budget and can be exported and edited', async () => {
    const { api, $ } = runtime({ injectionTemplate: '{{summary}}', contextBudgetUnit: 'characters', contextBudget: 20 });
    api.getChatStore().layers = [['Latest']];
    api.showMemoryDatabaseModal();
    $('.sc-subject').val('Ivo');
    $('.sc-detail').val('Carries a sword');
    await $('.sc-add')[0].onclick();
    assert.equal(api.assembleSummaryBlock(), 'Latest');
    assert.equal(JSON.parse($('#sc_db_json').val()).banks[0].facts[0].subject, 'Ivo');
    await $('.sc-records button')[0].onclick();
    $('.sc-detail').val('Has a key');
    await $('.sc-add')[0].onclick();
    assert.equal(api.getChatStore().facts[0].text, 'Has a key');
    assert.throws(() => api.validateMemoryImport({ layers: [], facts: [{}] }), /structured/);
});

test('SQLite isolates banks, rejects malformed replacements and clears snapshots', async t => {
    if (!process.getBuiltinModule?.('node:sqlite')) return t.skip('Requires node:sqlite');
    const { init } = await import('../summaryception-memory.mjs');
    const root = mkdtempSync(join(tmpdir(), 'sc-test-'));
    t.after(() => rmSync(root, { recursive: true }));
    let request;
    init({ post(path, fn) {
        request = (bank, rows) => fn({ body: { bank, rows }, user: { directories: { root } } },
            { json: data => data, sendStatus: code => code });
    } });
    const rows = [{ kind: 'Promise', subject: 'Mara', text: "Don't leave", active: false, source: null }];
    assert.equal(request('a', rows).saved, 1);
    assert.equal(request('a', [{}]), 400);
    assert.deepEqual(request('b'), []);
    assert.deepEqual(request('a'), rows);
    request('a', []);
    assert.deepEqual(request('a'), []);
});
