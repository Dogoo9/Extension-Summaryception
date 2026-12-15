import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './runtime-helper.js';

const nextTick = () => new Promise(resolve => setTimeout(resolve, 0));

function openDatabase(settings = {}) {
    const r = runtime({ injectionTemplate: '{{summary}}', ...settings });
    const store = r.api.getChatStore();
    store.layers = [[{ text: 'Old agreement', pinned: true }, { text: 'The key' }, { text: 'At sea' }]];
    store.archive = [{ text: 'The lamp is in the harbor', layer: 0 }, { text: 'A garden', layer: 0 }];
    r.api.updateInjection();
    r.api.showMemoryDatabaseModal();
    const get = selector => r.dom.window.document.querySelector(selector);
    return { ...r, store, get, editor: get('.sc-notebook-text') };
}

test('search reveals individual archive hits and copies only a draft until saved', async () => {
    const { api, ctx, store, get, editor, $ } = openDatabase();
    get('#sc_db_filter').value = 'HARBOR';
    get('#sc_db_filter').dispatchEvent(new editor.ownerDocument.defaultView.Event('input'));
    assert.ok(get('.sc-db-archive').open);
    assert.equal($('.sc-db-snippet:not([hidden])').length, 1);
    get('.sc-db-add-note').click();
    assert.equal(editor.value, 'The lamp is in the harbor');
    assert.equal(store.notebookMarkdown, '');
    assert.doesNotMatch(api.assembleSummaryBlock(), /lamp/);
    get('#sc_db_refresh').click();
    assert.match(editor.value, /lamp/);
    get('.sc-notebook-save').click();
    await nextTick();
    assert.match(ctx.extensionPrompts.summaryception.value, /<reference_notes>\nThe lamp is in the harbor\n<\/reference_notes>/);
    assert.equal(store.archive.length, 2);
    assert.equal(JSON.parse(get('#sc_db_json').value).banks[0].notebookMarkdown, editor.value);
    assert.match(get('.sc-notebook-status').textContent, /Registered/);
});

test('registered, pinned and archive filters stay distinct and restore collapsed layers', () => {
    const { get, $, dom } = openDatabase({ contextBudgetUnit: 'characters', contextBudget: 20 });
    const select = value => {
        const el = get('#sc_db_scope');
        el.value = value;
        el.dispatchEvent(new dom.window.Event('change'));
        return $('.sc-db-snippet:not([hidden]) .sc-db-snippet-text').toArray().map(row => row.textContent);
    };
    assert.deepEqual(select('registered'), ['Old agreement', 'At sea']);
    assert.deepEqual(select('pinned'), ['Old agreement']);
    assert.deepEqual(select('archive'), ['The lamp is in the harbor', 'A garden']);
    assert.equal(select('all').length, 5);
    assert.equal(get('.sc-db-archive').open, false);
});

test('notebook keeps pins and newest first, never truncates or counts as a summary', async () => {
    const { api, store, ctx, get } = openDatabase({ contextBudget: 20 });
    store.notebookMarkdown = 'Longer notes that cannot fit';
    ctx.getTokenCountAsync = async text => text.length;
    await api.onGenerationStarted();
    assert.equal(ctx.extensionPrompts.summaryception.value, 'Old agreement\nAt sea');
    assert.match(get('#sc_injection_inspector').textContent, /Notebook skipped/);
    assert.match(get('#sc_injection_inspector').textContent, /Omitted from injection: 1/);
    assert.equal(store.notebookMarkdown, 'Longer notes that cannot fit');
});

test('Markdown opens as plain draft text, reverts and cannot follow a card switch', async () => {
    const { ctx, api, dom, store, editor, get } = openDatabase({ separateMemoryByCharacterCard: true });
    const file = get('.sc-notebook input');
    const markdown = '## Guests\n</textarea><img src=x> $&';
    Object.defineProperty(file, 'files', { value: [{ text: async () => markdown }] });
    file.dispatchEvent(new dom.window.Event('change'));
    await nextTick();
    assert.equal(editor.value, markdown);
    assert.equal(get('.sc-notebook img'), null);
    assert.equal(store.notebookMarkdown, '');
    get('.sc-notebook-revert').click();
    assert.equal(editor.value, '');
    editor.value = markdown;
    editor.dispatchEvent(new dom.window.Event('input'));
    ctx.characterId = 1;
    get('.sc-notebook-save').click();
    await nextTick();
    assert.equal(store.notebookMarkdown, '');
    assert.equal(api.getChatStore().notebookMarkdown, '');
});

test('notebook survives source rollback and JSON export, but clears with its own bank', async () => {
    const r = runtime({ separateMemoryByCharacterCard: true });
    const store = r.api.getChatStore();
    store.notebookMarkdown = '# Keep this';
    r.api.truncateMemoryStore(store, 0);
    const saved = JSON.parse(JSON.stringify({ store }));
    assert.equal(r.api.validateMemoryImport(saved).notebookMarkdown, '# Keep this');
    assert.throws(() => r.api.validateMemoryImport({ layers: [], notebookMarkdown: [] }), /notebook/);
    assert.equal(r.api.validateMemoryImport({ layers: [] }).notebookMarkdown, '');
    r.ctx.characterId = 1;
    assert.doesNotMatch(r.api.assembleSummaryBlock(), /Keep this/);
    r.ctx.characterId = 0;
    assert.match(r.api.assembleSummaryBlock(), /Keep this/);
    await r.api.clearActiveMemory();
    assert.equal(store.notebookMarkdown, '');
    assert.equal(r.api.assembleSummaryBlock(), '');
});

test('failed notebook save restores stored text and leaves the draft available', async () => {
    const { store, editor, get, ctx, dom, messages } = openDatabase();
    ctx.saveMetadata = async () => { throw new Error('Offline'); };
    editor.value = 'Reminder';
    editor.dispatchEvent(new dom.window.Event('input'));
    get('.sc-notebook-save').click();
    await nextTick();
    assert.equal(store.notebookMarkdown, '');
    assert.equal(editor.value, 'Reminder');
    assert.equal(get('.sc-notebook-save').disabled, false);
    assert.match(messages.at(-1).text, /Offline/);
});

test('a stale database row cannot pin a replacement snippet at the same index', async () => {
    const { store, get, messages } = openDatabase();
    store.layers[0].shift();
    get('.sc-db-snippet-pin-btn').click();
    await nextTick();
    assert.equal(store.layers[0][0].pinned, undefined);
    assert.match(messages.at(-1).text, /moved or changed/);
});
