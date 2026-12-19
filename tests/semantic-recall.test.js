import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './runtime-helper.js';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const settings = { injectionTemplate: '{{summary}}', contextBudget: 22, contextBudgetUnit: 'characters' };

async function fixture() {
    const syncs = [], queries = [];
    const index = {
        id: 'first', source: 'transformers', backend: 'standard',
        enable() { this.enabled = this.managed = true; },
        async sync(rows) { syncs.push(JSON.parse(JSON.stringify(rows))); },
        async search(rows, query) { queries.push(query); return ['b']; },
        async remove() { this.enabled = this.managed = false; },
    };
    const r = runtime(settings, true, { open: () => index });
    await r.ready;
    const store = r.api.getChatStore();
    store.layers = [[{ id: 'a', text: 'Old bridge' }, { id: 'b', text: 'Sold plans' }, { id: 'c', text: 'New harbor' }]];
    store.archive = [{ layer: 0, text: 'Private archive' }];
    store.notebookMarkdown = 'Private notebook';
    r.ctx.chat.push({ is_user: true, mes: 'Who betrayed us?' });
    r.api.updateInjection();
    return { ...r, index, store, syncs, queries, prompt: () => r.ctx.extensionPrompts.summaryception.value };
}

test('bank opt-in sends active summaries only and ranks semantic hits inside one existing block', async () => {
    const r = await fixture();
    await r.api.recallSummaries();
    assert.equal(r.syncs.length, 0);
    assert.equal(r.queries.length, 0);
    assert.equal(r.prompt(), 'Old bridge\nNew harbor');
    await r.click('sc_vector_sync');
    await tick();
    assert.deepEqual(r.syncs[0], r.store.layers[0].map(({ id, text }) => ({ id, text })));
    r.ctx.chat.push({ is_user: true, is_system: true, mes: 'Hidden' });
    await r.api.recallSummaries(null, null, null, 'quiet');
    assert.equal(r.queries.length, 0);
    await r.api.recallSummaries();
    assert.deepEqual(r.queries, ['Who betrayed us?']);
    assert.equal(r.prompt(), 'Sold plans\nNew harbor');
    assert.equal(Object.keys(r.ctx.extensionPrompts).length, 1);
    assert.match(r.$('#sc_injection_inspector').text(), /VectHare matches included: 1/);
    assert.equal(r.syncs.length, 1);
    r.store.layers[0][0].pinned = true;
    r.api.updateInjection();
    assert.equal(r.prompt(), 'Old bridge\nNew harbor');
    await r.click('sc_vector_remove');
    assert.equal(r.index.enabled, false);
    assert.equal(r.store.layers[0].length, 3);
});

test('stale requests cannot reapply an old ranking after a new turn or edit', async () => {
    const r = await fixture();
    await r.click('sc_vector_sync');
    await tick();
    let release;
    r.index.search = () => new Promise(resolve => { release = resolve; });
    const slow = r.api.recallSummaries();
    r.ctx.chat.push({ is_user: true, mes: 'What was at the dock?' });
    r.index.search = async () => [];
    await r.api.recallSummaries();
    release(['b']);
    await slow;
    assert.equal(r.prompt(), 'Old bridge\nNew harbor');
    r.index.search = async () => ['b'];
    await r.api.recallSummaries();
    assert.match(r.prompt(), /Sold plans/);
    r.store.layers[0][1].text = 'Was honest';
    r.api.updateInjection();
    await tick();
    assert.equal(r.prompt(), 'Old bridge\nNew harbor');
    assert.equal(r.syncs.at(-1)[1].text, 'Was honest');
    await r.api.clearActiveMemory();
    assert.equal(r.index.managed, false);
    assert.equal(r.prompt(), '');
});

test('provider outages and a missing bridge preserve normal memory selection', async () => {
    const r = await fixture();
    await r.click('sc_vector_sync');
    await tick();
    await r.api.recallSummaries();
    r.index.search = async () => { throw new Error('Offline'); };
    await r.api.recallSummaries();
    assert.equal(r.prompt(), 'Old bridge\nNew harbor');
    assert.match(r.$('#sc_vector_status').text(), /unavailable/);
    const other = runtime(settings, true);
    await other.ready;
    other.api.getChatStore().layers = [['Only memory']];
    other.api.updateInjection();
    await other.api.recallSummaries();
    assert.equal(other.ctx.extensionPrompts.summaryception.value, 'Only memory');
    assert.equal(other.$('#sc_vector_sync').prop('disabled'), true);
});

test('a timed-out search falls back and late results cannot replace memory', async () => {
    const r = await fixture();
    await r.click('sc_vector_sync');
    await tick();
    let finish;
    r.index.search = () => new Promise(resolve => { finish = resolve; });
    await r.api.recallSummaries();
    assert.match(r.$('#sc_vector_status').text(), /unavailable/);
    finish(['b']);
    await tick();
    assert.equal(r.prompt(), 'Old bridge\nNew harbor');
});

test('keyword and semantic evidence share two slots and never repeat a snippet', async () => {
    const r = await fixture();
    r.api.getSettings().keywordRecall = true;
    r.ctx.chat[0].mes = 'Who sold us out?';
    await r.click('sc_vector_sync');
    await tick();
    await r.click('sc_test_injection');
    assert.equal(r.prompt(), 'Sold plans\nNew harbor');
    assert.match(r.$('#sc_injection_inspector').text(), /Keyword matches included: 1/);
    assert.match(r.$('#sc_injection_inspector').text(), /VectHare matches included: 1/);
});

test('compact recall keeps the vector index complete and can surface a matching offstage fact', async () => {
    const r = await fixture();
    Object.assign(r.api.getSettings(), { compactRP: true, contextBudget: 180 });
    r.ctx.chat[0].mes = 'Who betrayed Mara?';
    r.store.indexFacts = true;
    r.store.facts = ['Ivo', 'Mara', 'Elia', 'Galen', 'Tavi', 'Ren'].map(subject =>
        ({ subject, kind: 'Fact', text: 'Guard of ' + subject, active: true }));
    r.index.search = async rows => [rows.find(row => row.text === '[Fact] Ivo — Guard of Ivo').id];
    await r.click('sc_vector_sync');
    await tick();
    assert.equal(r.syncs[0].filter(row => row.id.startsWith('fact-')).length, 6);
    await r.api.recallSummaries();
    assert.match(r.prompt(), /Ivo — \[Fact\] Guard of Ivo/);
    assert.match(r.prompt(), /Mara — \[Fact\] Guard of Mara/);
    assert.doesNotMatch(r.prompt(), /Ren|Tavi|Elia|Galen/);
    assert.equal(r.syncs.length, 1);
    assert.equal(Object.keys(r.ctx.extensionPrompts).length, 1);
});
