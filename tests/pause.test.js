import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './runtime-helper.js';

test('Paused blocks new runs and manual model actions while saved memory still reaches the prompt', async () => {
    const r = runtime({ stateBlockEnabled: true, injectionTemplate: '{{summary}}' }, true);
    await r.ready;
    r.addTurns(6);
    const store = r.api.getChatStore();
    store.layers = [[{ text: 'Earlier memory', turnRange: [0, 1] }]];
    store.summarizedUpTo = 1;
    store.autoMemory = true;
    r.api.updateInjection();
    r.$('label[for="sc_pause_summarization"] span')[0].click();
    r.api.updateUI();
    assert.equal(r.api.getSettings().pauseSummarization, true);
    await r.ctx.eventSource.emit('MESSAGE_RECEIVED', 11);
    await r.ctx.eventSource.emit('GENERATION_STARTED', 'normal');
    await r.click('sc_force_summarize');
    await r.api.runCatchup(r.api.getAssistantTurns(r.ctx.chat), 3);
    await r.api.summarizeOneBatch(r.api.getAssistantTurns(r.ctx.chat));
    await r.api.regenerateSnippets(store.layers[0]);
    await r.api.refreshSceneState();
    r.api.showMemoryDatabaseModal();
    await r.$('.sc-backfill')[0].onclick();
    await r.$('.sc-suggest')[0].onclick();
    assert.equal(r.requests.length, 0);
    assert.equal(store.summarizedUpTo, 1);
    assert.equal(r.hides.length, 0);
    assert.equal(r.ctx.extensionPrompts.summaryception.value, 'Earlier memory');
    for (const selector of ['#sc_force_summarize', '#sc_regenerate_latest', '.sc-db-snippet-redo-btn',
        '.sc-db-state-refresh-btn', '.sc-backfill', '.sc-suggest']) {
        assert.equal(r.$(selector).prop('disabled'), true, selector);
    }
    assert.equal(r.$('.sc-detail').prop('disabled'), false);
    r.$('#sc_pause_summarization')[0].click();
    assert.equal(r.$('#sc_force_summarize').prop('disabled'), false);
    assert.equal(r.$('.sc-backfill').prop('disabled'), false);
    r.respond(async (_, prompt) => prompt.includes('roleplay notebook') ? '[]' : 'New memory');
    await r.api.maybeSummarizeTurns();
    assert.equal(r.requests.length, 3);
    assert.equal(store.summarizedUpTo, 7);
});

test('pausing aborts a pending request, rejects its late result and cancels delayed turns', async () => {
    const r = runtime({}, true);
    await r.ready;
    r.addTurns(6);
    let complete;
    r.respond(() => new Promise(resolve => { complete = resolve; }));
    const work = r.api.maybeSummarizeTurns();
    await r.ctx.eventSource.emit('MESSAGE_RECEIVED', 11);
    r.$('#sc_pause_summarization')[0].click();
    assert.equal(r.requests[0][3].signal.aborted, true);
    complete('Late response');
    await work;
    assert.equal(r.api.getChatStore().summarizedUpTo, -1);
    assert.equal(r.api.isMemoryRunning(), false);
    // A reply received while paused must not leave a timer that starts a
    // fresh run if the user resumes inside the debounce window.
    r.addTurns(1, 6);
    await r.ctx.eventSource.emit('MESSAGE_RECEIVED', 13);
    r.respond(async () => 'Unexpected follow-up');
    r.$('#sc_pause_summarization')[0].click();
    await new Promise(resolve => setTimeout(resolve, 550));
    assert.equal(r.requests.length, 1);
});

test('an input-only pause stops automatic processing and survives a settings refresh', async () => {
    const r = runtime({}, true);
    await r.ready;
    r.addTurns(5);
    const checkbox = r.$('#sc_pause_summarization');
    checkbox.prop('checked', true).trigger('input');
    r.api.updateUI();
    await r.api.maybeSummarizeTurns();
    assert.equal(r.requests.length, 0);
    assert.equal(checkbox.prop('checked'), true);
});

test('an active batch cannot commit or start more work if the pause setting changes during the request', async () => {
    const r = runtime({ stateBlockEnabled: true });
    r.addTurns(6);
    r.respond(async () => {
        r.api.getSettings().pauseSummarization = true;
        return 'Late summary';
    });
    await r.api.maybeSummarizeTurns();
    assert.equal(r.requests.length, 1);
    assert.equal(r.api.getChatStore().summarizedUpTo, -1);
    assert.equal(r.hides.length, 0);
});
