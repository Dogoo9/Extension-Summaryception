import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './runtime-helper.js';

const row = text => ({ kind: 'Location', subject: 'Mara', slot: 'home', text });
const batch = r => r.api.summarizeOneBatch(r.api.getAssistantTurns(r.ctx.chat));

test('automatic extraction uses original passages, separate profile and frequency without rewriting notes', async () => {
    const r = runtime({ turnsPerSummary: 1, memoryProfile: 'small' });
    const store = r.api.getChatStore();
    Object.assign(store, { autoMemory: true, factFrequency: 2, notebookMarkdown: 'Keep me' });
    r.addTurns(2);
    r.respond(async s => s.connectionProfileId === 'small' ? JSON.stringify([row('Lives in Perth')]) : 'Compressed');
    await batch(r);
    assert.equal(store.facts.length, 0);
    await batch(r);
    assert.equal(store.facts.length, 1);
    const [settings, , prompt] = r.requests.find(([s]) => s.connectionProfileId === 'small');
    assert.equal(settings.connectionSource, 'profile');
    assert.match(prompt, /Player action 0/);
    assert.match(prompt, /Reply 1/);
    assert.doesNotMatch(prompt, /Compressed/);
    r.api.showMemoryDatabaseModal();
    assert.match(r.$('.sc-living').text(), /Lives in Perth/);
    assert.equal(r.$('.sc-notebook-text').val(), 'Keep me');
    assert.equal(r.api.assembleSummaryBlock().split('Lives in Perth').length, 2);
});

test('backfill resumes, supersedes old values and rolls back on branch edits', async () => {
    const r = runtime();
    const store = r.api.getChatStore();
    r.addTurns(2);
    r.ctx.chat[0].is_hidden = true;
    r.api.showMemoryDatabaseModal();
    const fill = () => r.$('.sc-backfill')[0].onclick();
    r.respond(async () => JSON.stringify([row('Sydney'), row('Sydney')]));
    await fill();
    await fill();
    assert.equal(r.requests.length, 1);
    assert.doesNotMatch(r.requests[0][2], /Player action 0/);
    assert.equal(store.facts.length, 1);
    r.addTurns(1, 2);
    r.respond(async () => JSON.stringify([row('Perth')]));
    await fill();
    assert.equal(store.facts.length, 2);
    assert.match(r.api.assembleSummaryBlock(), /Perth/);
    assert.doesNotMatch(r.api.assembleSummaryBlock(), /Sydney/);
    r.ctx.chat[5].swipe_id = 2;
    r.api.updateInjection();
    assert.match(r.api.assembleSummaryBlock(), /Sydney/);
    assert.equal(store.factHashes.length, 4);
    assert.equal(store.facts.length, 1);
});

test('failed or stale extraction never advances the cursor and locked values win', async () => {
    const r = runtime();
    const store = r.api.getChatStore();
    store.facts = [{ ...row('Sydney'), locked: true, active: true }];
    r.addTurns(1);
    r.api.showMemoryDatabaseModal();
    const fill = () => r.$('.sc-backfill')[0].onclick();
    r.respond(async () => 'not JSON');
    await fill();
    assert.equal(store.factHashes.length, 0);
    r.respond(async () => { r.ctx.chat[0].mes = 'Changed'; return '[]'; });
    await fill();
    assert.equal(store.factHashes.length, 0);
    r.respond(async () => JSON.stringify([row('Perth')]));
    await fill();
    assert.equal(store.factHashes.length, 2);
    assert.equal(store.facts.length, 1);
    assert.equal(store.facts[0].text, 'Sydney');
});

test('only opted-in current records reach VectHare', async () => {
    let records = [];
    const index = { id: 'facts', enabled: true, async sync(rows) { records = rows; } };
    const r = runtime({}, false, { open: () => index });
    const store = r.api.getChatStore();
    store.facts = [{ ...row('Sydney'), active: true }, { ...row('Perth'), active: true }];
    r.api.updateInjection();
    await Promise.resolve();
    assert.equal(records.length, 0);
    store.indexFacts = true;
    r.api.updateInjection();
    await Promise.resolve();
    assert.equal(records.length, 1);
    assert.match(records[0].text, /Perth/);
    store.facts[1].active = false;
    r.api.updateInjection();
    await Promise.resolve();
    assert.equal(records.length, 0);
});

test('SQLite autosaves and manual backups restore separate values, locks and extraction cursors', async t => {
    if (!process.getBuiltinModule?.('node:sqlite')) return t.skip('Requires node:sqlite');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const { init } = await import('../summaryception-memory.mjs');
    const root = mkdtempSync(join(tmpdir(), 'sc-auto-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const r = runtime();
    r.ctx.chatId = 'story';
    r.ctx.getRequestHeaders = () => ({});
    init({ post(path, handler) {
        r.setFetch(async (url, options) => {
            assert.equal(url, '/api/plugins/summaryception-memory' + path);
            return handler({ user: { directories: { root } }, body: JSON.parse(options.body) },
                { json: data => ({ ok: true, json: async () => data }), sendStatus: () => ({ ok: false }) });
        });
    } });
    const store = r.api.getChatStore();
    store.facts = [{ ...row('Sydney'), active: true, locked: true }];
    r.addTurns(1);
    r.api.showMemoryDatabaseModal();
    const click = selector => r.$('.sc-' + selector)[0].onclick();
    await click('backup');
    const toggle = r.$('.sc-autoSQLite')[0];
    toggle.checked = true;
    await toggle.onchange();
    r.respond(async () => JSON.stringify([{ ...row('Perth'), subject: 'Ivo' }]));
    await click('backfill');
    assert.equal(store.facts.length, 2);
    toggle.checked = false;
    await toggle.onchange();
    await click('restore');
    assert.equal(store.facts.length, 1);
    assert.equal(store.factHashes.length, 0);
    await click('recover');
    assert.equal(store.factHashes.length, 2);
    assert.equal(store.facts.length, 2);
    assert.equal(store.facts[0].locked, true);
    assert.equal(store.facts[1].slot, 'home');
});
