import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './runtime-helper.js';
import { memoryLimits, subjectMatcher } from '../memory-budget.js';

const fact = (subject, text, kind = 'Character anchor') => ({ subject, text, kind, active: true });
const registered = r => r.ctx.extensionPrompts.summaryception.value;

test('compact limits respect lower user budgets, disabled token trigger and units', () => {
    const settings = { compactRP: true, contextBudget: 4096, verbatimTokenBudget: 6000 };
    assert.equal(memoryLimits(settings, 2048).contextBudget, 256);
    assert.equal(memoryLimits(settings, undefined).contextBudget, 512);
    assert.equal(memoryLimits(settings, 64000).contextBudget, 1024);
    assert.equal(memoryLimits(settings, 4096).verbatimTokenBudget, 1638);
    assert.equal(memoryLimits({ ...settings, contextBudgetUnit: 'characters' }, 4096).contextBudget, 2048);
    const small = { ...settings, contextBudget: 125, verbatimTokenBudget: 0 };
    assert.deepEqual(memoryLimits(small, 2048), small);
    assert.deepEqual(memoryLimits({ ...settings, compactRP: false }, 2048), { ...settings, compactRP: false });
});

for (const cast of [20, 50]) test('compact recall finds returning actors and events in a cast of ' + cast, async () => {
    const r = runtime({ contextBudget: 512, keywordRecall: true }, true);
    await r.ready;
    r.ctx.maxContext = 4096;
    r.ctx.getTokenCountAsync = async text => Math.ceil(text.length / 3);
    const store = r.api.getChatStore();
    store.facts = Array.from({ length: cast }, (_, i) => [
        fact('Actor' + i, 'Keeps the watch at post ' + i),
        ...Array.from({ length: 5 }, (_, j) => fact('Actor' + i, 'Still owes a favor to guild ' + j, 'Promise')),
    ]).flat();
    store.layers = [['The moonstone was stolen in winter.', 'The tribunal acquitted the guard.',
        ...Array.from({ length: 70 }, (_, i) => 'A caravan arrived in district ' + i + '.'),
        'The trial resumes at dawn.']];
    r.addTurns(500);
    r.ctx.chat.push({ is_user: true, mes: 'Ask Actor0 and Actor1 about the moonstone and tribunal.' });
    const snapshot = JSON.stringify(store.facts);
    await r.api.onGenerationStarted();
    assert.doesNotMatch(registered(r), /Actor0 —|moonstone/);
    r.$('#sc_compact_rp').prop('checked', true);
    await r.click('sc_compact_rp', 'change');
    await r.api.onGenerationStarted();
    const prompt = registered(r);
    assert.ok(await r.ctx.getTokenCountAsync(prompt) <= 512);
    assert.match(prompt, /moonstone.*\n.*tribunal/s);
    assert.match(prompt, /trial resumes/);
    for (const i of [0, 1]) {
        assert.match(prompt, new RegExp('Actor' + i + ' — \\[Character anchor\\] Keeps the watch'));
        assert.equal(prompt.split('Actor' + i + ' —').length, 2);
    }
    assert.doesNotMatch(prompt, /Actor[2-9]/);
    assert.match(r.$('#sc_compact_status').text(), new RegExp('12 of ' + cast * 6 + ' active records'));
    assert.equal(JSON.stringify(store.facts), snapshot);
    assert.equal(r.requests.length, 0);
    r.$('#sc_compact_rp').prop('checked', false);
    await r.click('sc_compact_rp', 'change');
    assert.equal(r.$('#sc_compact_status').prop('hidden'), true);
    assert.match(registered(r), new RegExp('Actor' + (cast - 1) + ' —'));
});

test('new outgoing turn refreshes compact memory without enabling keyword recall globally', async () => {
    const r = runtime({ compactRP: true, injectionTemplate: '{{summary}}' }, true);
    await r.ready;
    const store = r.api.getChatStore();
    store.facts = [fact('Li', 'Saved her crew'), fact('Ren', 'Pilot'), fact('Anna', 'Archivist'),
        fact('Ann', 'Offstage'), fact('Zoë', 'Missing'), fact('Kei', 'Forgotten', 'Belief')];
    r.ctx.chat.push({ name: 'Ren', mes: 'Hello.' }, { name: 'Zoë', mes: 'Ann', is_system: true },
        { name: 'Kei', mes: 'Ann', is_hidden: true, is_user: true });
    await r.api.onGenerationStarted();
    assert.equal(registered(r), 'Ren — [Character anchor] Pilot');
    r.ctx.chat.push({ is_user: true, mes: 'Ｌｉ, meet Anna.' });
    await r.ctx.eventSource.emit('MESSAGE_SENT', 3);
    assert.match(registered(r), /Li —/);
    assert.match(registered(r), /Anna —/);
    assert.doesNotMatch(registered(r), /Ann —|Zoë|Kei/);
    assert.equal(r.api.getSettings().keywordRecall, false);
    assert.ok(subjectMatcher('ZOË, here')('Zoe\u0308'));
});

test('compact mode respects pins, notebook, supersession, pause and factual labels', () => {
    const r = runtime({ compactRP: true, injectionTemplate: '{{summary}}' });
    const store = r.api.getChatStore();
    store.facts = [{ ...fact('Li', 'King', 'Belief'), slot: 'role' },
        { ...fact('Li', 'Prince', 'Belief'), slot: 'role' },
        { ...fact('Li', 'Impostor'), active: false }, fact('Li', 'Owes Ren an apology', 'Promise')];
    store.layers = [[{ pinned: true, text: 'First oath' }, 'Latest visit']];
    store.notebookMarkdown = 'Never disclose the pact.';
    r.ctx.chat.push({ is_user: true, mes: 'Li' });
    const block = r.api.assembleSummaryBlock();
    assert.match(block, /First oath\nLatest visit/);
    assert.match(block, /Never disclose the pact/);
    assert.match(block, /Li — \[Promise\] Owes Ren an apology · \[Belief\] Prince/);
    assert.doesNotMatch(block, /King|Impostor/);
    r.api.updateInjection();
    r.api.showMemoryDatabaseModal();
    assert.match(r.$(".sc-capacity").text(), /4 of 500 records stored · 1 historical/);
    assert.equal(r.$(".sc-records").text().match(/Registered/g).length, 2);
});

test('compact extraction supplies an absent actor’s prior slot beyond the latest 60', async () => {
    const r = runtime({ compactRP: true, turnsPerSummary: 1 });
    const store = r.api.getChatStore();
    store.autoMemory = true;
    store.facts = [fact('Mara', 'Oldest record'), ...Array.from({ length: 70 }, (_, i) => fact('Extra' + i, 'Guard'))];
    r.addTurns(1);
    r.respond(async () => '[]');
    await r.api.summarizeOneBatch(r.api.getAssistantTurns(r.ctx.chat));
    assert.match(r.requests[1][2], /Oldest record/);
});

test('catch-up drains token pressure below the reply threshold, keeping the latest two replies', async () => {
    const r = runtime({ compactRP: true, verbatimTurns: 10, turnsPerSummary: 3 });
    r.ctx.maxContext = 2048;
    r.addTurns(6);
    for (const msg of r.ctx.chat) if (!msg.is_user) msg.mes += 'x'.repeat(1500);
    await r.api.runCatchup(r.api.getAssistantTurns(r.ctx.chat));
    assert.equal(r.requests.length, 2);
    assert.equal(r.api.getChatStore().summarizedUpTo, 7);
    assert.ok(r.ctx.chat.slice(8).every(msg => !msg.is_system));
});

test('a long state leaves room for actors and an old event in a 2K window', () => {
    const r = runtime({ compactRP: true, stateBlockEnabled: true });
    r.ctx.maxContext = 2048;
    const store = r.api.getChatStore();
    store.layers = [['The lantern was lost in the fog.', 'The boat docked.']];
    store.facts = [fact('Ivo', 'Harbour master')];
    store.stateHistory = [{ through: 1, text: 'On the quay.\n' + 'Still waiting.\n'.repeat(60) + 'Last line.' }];
    r.ctx.chat.push({ is_user: true, mes: 'Ivo, where is the lantern?' });
    const block = r.api.assembleSummaryBlock();
    assert.ok(block.length <= 1024);
    assert.match(block, /On the quay.*Ivo —.*lantern.*boat docked/s);
    assert.doesNotMatch(block, /Last line/);
    assert.match(store.stateHistory[0].text, /Last line/);
});

test('manually hidden chat cannot trigger an early summary', async () => {
    const r = runtime({ compactRP: true, verbatimTurns: 10 });
    r.addTurns(5);
    r.ctx.chat[1].is_hidden = true;
    r.ctx.chat[1].mes = 'x'.repeat(12000);
    assert.equal(r.api.getAssistantTurns(r.ctx.chat).length, 4);
    await r.api.maybeSummarizeTurns();
    assert.equal(r.requests.length, 0);
});
