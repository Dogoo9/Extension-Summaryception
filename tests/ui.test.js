import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { context, core, reply } from './context.js';
import { Engine } from '../engine.js';
import { layers } from '../layers.js';
import { getBank, signature } from '../memory.js';
import { settings } from '../settings.js';
import { parseTimeline } from '../timeline.js';
import { bindUI } from '../ui.js';

function browser(t, ctx) {
    const dom = new JSDOM('<body><div id="extensions_settings2"></div></body>');
    const { window } = dom;
    globalThis.document = window.document;
    globalThis.Option = window.Option;
    globalThis.SillyTavern = { getContext: () => ctx };
    t.after(() => {
        dom.window.close();
        for (const k of ['SillyTavern', 'Option', 'document', 'summaryception_recall', 'SummaryceptionMemory']) delete globalThis[k];
    });
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.HTMLDialogElement.prototype.close = function () {
        this.open = false;
        this.dispatchEvent(new window.Event('close'));
    };
    ctx.renderExtensionTemplateAsync = async (path, name) => {
        assert.equal(path, 'third-party/Extension-Summaryception');
        return readFileSync(new URL('../' + name + '.html', import.meta.url), 'utf8');
    };
    return window;
}

test('load real browser entry, drive tabs, compaction, editor, history and stale chat checks', async t => {
    const ctx = context();
    const window = browser(t, ctx);
    ctx.extensionSettings.connectionManager = { profiles: [{ name: 'Demo', id: 'demo' }] };
    const commands = new Map();
    ctx.SlashCommandParser = { addCommandObject: c => commands.set(c.name, c.callback) };
    ctx.SlashCommand = { fromProps: p => p };
    const extension = await import('../index.js');
    await extension.onActivate();
    await extension.onActivate();
    assert.equal(document.querySelectorAll('#sc_enabled').length, 1);
    ctx.eventSource.emit('APP_READY');
    const el = id => document.getElementById('sc_' + id);
    assert.equal(el('status_title').textContent, 'Active');
    assert.equal(el('overview').hidden, false);
    el('tab_overview').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight' }));
    assert.equal(el('settings').hidden, false);
    assert.equal(el('tab_settings').tabIndex, 0);
    assert.equal(el('tab_overview').getAttribute('aria-selected'), 'false');
    const source = document.querySelector('[data-field=connectionSource]');
    source.value = 'profile';
    source.onchange();
    assert.equal(el('profile').hidden, false);
    assert.equal(el('profile').querySelectorAll('option').length, 2);
    source.value = 'default';
    source.onchange();
    let toggles = 0;
    document.querySelector('.inline-drawer-toggle').onclick = () => { toggles++; };
    el('enabled').click();
    assert.equal(toggles, 0);
    assert.equal(settings(ctx).enabled, false);
    el('enabled').click();
    el('pause_summarization').click();
    assert.equal(el('status_title').textContent, 'Paused');
    ctx.eventSource.emit('MESSAGE_RECEIVED', 7, 'normal');
    assert.equal(ctx.calls.length, 0);
    ctx.generateRaw = async body => {
        ctx.calls.push(body);
        return reply.replace('## End', [
            '## Arc', 'Voyage', '## Facts', '[1] | possession | Mara | brass key | In the blue teapot',
            '[1] | state | Ivo | life | Alive', '## End',
        ].join('\n'));
    };
    el('tab_tools').click();
    await el('once').onclick();
    assert.equal(ctx.calls.length, 1);
    await globalThis.summaryception_recall(core(ctx.chat), 64000);
    assert.match(commands.get('sc-injected')(), /North Quay/);
    assert.ok(ctx.chat[1].is_system);
    const visibility = document.querySelector('[data-field=visibility]');
    visibility.value = 'prompt';
    visibility.onchange();
    assert.ok(!ctx.chat[1].is_system && !settings(ctx).keepVisible);
    visibility.value = 'full';
    visibility.onchange();
    assert.equal(settings(ctx).keepVisible, true);
    visibility.value = 'ghost';
    visibility.onchange();
    assert.ok(ctx.chat[1].is_system);
    assert.match(commands.get('sc-status')(), /4 messages/);
    ctx.eventSource.emit('GENERATE_AFTER_DATA', { prompt: commands.get('sc-injected')() }, false);
    assert.match(el('injection_inspector').textContent, /Found/);
    commands.get('sc-db')();
    const dialog = document.querySelector('dialog');
    assert.ok(dialog.open);
    assert.equal(el('fact_count').textContent, '2');
    assert.equal(el('hidden_count').textContent, '4');
    assert.match(el('arc').options[1].textContent, /Voyage/);
    el('arc').value = '0';
    el('arc').onchange();
    el('subject').value = 'Mara';
    el('subject').onchange();
    const value = el('facts').querySelector('input');
    assert.equal(value.value, 'In the blue teapot');
    const sourceDetails = el('facts').querySelector('details');
    sourceDetails.open = true;
    sourceDetails.ontoggle();
    assert.match(sourceDetails.textContent, /I hid the brass key/);
    value.value = 'In the teapot under a cloth';
    value.oninput();
    el('subject').value = 'Ivo';
    el('subject').onchange();
    assert.equal(el('facts').querySelector('input').value, 'Alive');
    el('search').value = 'teapot';
    el('search').oninput();
    assert.equal(el('results').querySelectorAll('details').length, 1);
    const details = el('results').querySelector('details');
    details.open = true;
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.match(details.textContent, /blue teapot/);
    el('pins').value = 'Known only to Mara';
    el('story').value = '## Wrong\nInvalid';
    await el('save').onclick();
    assert.match(el('edit_status').textContent, /heading/);
    el('story').value = '## Scene\n<img src=x onerror=alert(1)>';
    await el('save').onclick();
    assert.equal(getBank(ctx).pinned, 'Known only to Mara');
    assert.equal(dialog.open, false);
    assert.equal(layers(getBank(ctx)).facts.find(f => f.subject === 'Mara').value, 'In the teapot under a cloth');
    assert.equal(el('checkpoint').querySelector('img'), null);
    assert.match(commands.get('sc-preview')(), /<img/);
    el('view_database').click();
    ctx.chatMetadata = {};
    ctx.chatId = 'second';
    ctx.eventSource.emit('CHAT_CHANGED');
    assert.equal(el('save').disabled, true);
    assert.equal(el('last').value, 'No memory sent yet.');
    el('close').click();
    assert.equal(ctx.extensionPrompts.summaryception.value, '');
    await extension.onDisable();
    assert.equal(globalThis.SummaryceptionMemory, undefined);
});

test('inspect original passages, claims and world transfers, then correct the timeline', async t => {
    const ctx = context({ enabled: false });
    const window = browser(t, ctx);
    const el = id => document.getElementById('sc_' + id);
    document.body.innerHTML = await ctx.renderExtensionTemplateAsync('third-party/Extension-Summaryception', 'settings');
    const engine = new Engine(() => ctx);
    const bank = getBank(ctx);
    const law = { kind: 'canon', subject: 'Magic', key: 'Access', authority: 'narration', world: 'Earth' };
    for (let i = 0; i < 32; i++) {
        ctx.chat[i] ??= { name: 'Mara', mes: 'Mara follows the river, step ' + i };
        bank.hashes.push(signature(ctx.chat[i]));
        bank.events.push({ from: i, to: i, text: 'Journey ' + i, changes: {}, arc: 'Return', scene: 'Stop ' + i });
    }
    bank.events[0].timeline = parseTimeline('[0] | focus | Earth | Dock | Day 5 09:00\n[0] | present | Earth | Mara');
    bank.events[0].facts = [{ ...law, source: 0, value: 'Forbidden' }];
    bank.events[1].facts = [{ ...law, source: 1, value: 'Allowed', knownBy: ['Mara'] }];
    bank.events[2].facts = [{ ...law, source: 2, value: 'Impossible', authority: 'rumour' }];
    bank.events[3].timeline = parseTimeline([
        '[3] | travel | Moon | Vale | Mara | Compass', '[3] | elapsed | Mara | 2d', '[3] | clock | Vale | Winter 8',
    ].join('\n'));
    bank.events[4].facts = [{ ...law, source: 4, value: 'Banned', world: 'Vale' }];
    bindUI(engine, document.querySelector('.sc-settings'));
    engine.refresh();
    assert.match(el('world').textContent, /Vale.*Winter 8/);
    assert.match(el('review').textContent, /Conflicting facts/);

    await el('view_database').onclick();
    el('tab_story').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight' }));
    assert.equal(el('records').hidden, false);
    assert.equal(el('overview').hidden, false);
    assert.match(el('conflicts').textContent, /Magic/);
    assert.match(el('facts').textContent, /Earth.*narration.*Known by Mara/);
    assert.equal(el('facts').querySelectorAll('input').length, 2);
    el('validity').value = 'past';
    el('validity').onchange();
    assert.match(el('facts').textContent, /Forbidden.*Replaced at #1/);
    assert.equal(el('facts').querySelector('input'), null);
    el('validity').value = 'claims';
    el('validity').onchange();
    assert.match(el('facts').textContent, /Impossible.*disputed.*rumour/);
    assert.equal(el('facts').querySelector('input'), null);

    el('tab_history').click();
    assert.equal(el('results').querySelectorAll('details').length, 24);
    el('results').querySelector('button').click();
    assert.equal(el('results').querySelectorAll('details').length, 32);
    el('arc').value = String(el('arc').options.length - 2);
    el('arc').onchange();
    assert.ok(el('chapter').options.length > 2);
    el('chapter').value = '0';
    el('chapter').onchange();
    assert.ok(el('scene').options.length > 2);
    el('scene').value = '0';
    el('scene').onchange();
    assert.equal(el('results').querySelectorAll('details').length, 1);
    const selected = layers(bank).hierarchy.arcs.at(-1).from;
    const result = el('results').querySelector('details');
    result.open = true;
    result.ontoggle();
    assert.ok(result.textContent.includes(ctx.chat[selected].mes));
    el('search').value = 'step 31';
    el('search').oninput();
    assert.match(el('results').textContent, /No matching/);
    el('arc').value = '';
    el('arc').onchange();
    assert.match(el('results').textContent, /Journey 31/);

    el('tab_timeline').click();
    assert.match(el('worlds').textContent, /Vale.*Winter 8.*Mara.*2d elapsed.*Compass.*Earth/);
    assert.match(el('warnings').textContent, /Mara/);
    const transfer = [...el('log').querySelectorAll('details')].find(row => row.textContent.includes('Moon'));
    transfer.open = true;
    transfer.ontoggle();
    assert.ok(transfer.textContent.includes(ctx.chat[3].mes));
    const draft = el('timeline_draft');
    assert.equal(draft.value, '');
    el('edit_timeline').open = true;
    el('edit_timeline').ontoggle();
    const original = draft.value;
    draft.value = '[99] | advance | Earth | 1h';
    await el('save').onclick();
    assert.match(el('edit_status').textContent, /original message/);
    assert.equal(getBank(ctx), bank);
    let confirmations = 0;
    globalThis.confirm = () => { confirmations++; return false; };
    try {
        for (const empty of ['', 'None.']) {
            draft.value = empty;
            await el('save').onclick();
            assert.equal(getBank(ctx), bank);
        }
        assert.equal(confirmations, 2);
    } finally {
        delete globalThis.confirm;
    }
    draft.value = original.replace('Moon', 'Earth');
    await el('save').onclick();
    assert.equal(getBank(ctx).events.length, 32);
    assert.equal(layers(getBank(ctx)).timeline.warnings.length, 0);

    await el('view_database').onclick();
    el('tab_records').click();
    el('fact_search').value = 'mara';
    el('fact_search').oninput();
    const input = el('facts').querySelector('input');
    assert.equal(input.value, 'Allowed');
    input.value = 'Restricted';
    input.oninput();
    el('tab_timeline').click();
    el('edit_timeline').open = true;
    el('edit_timeline').ontoggle();
    draft.value = draft.value.replace('Winter 8', 'Winter 9');
    await el('save').onclick();
    const view = layers(getBank(ctx));
    assert.equal(view.timeline.worlds.find(w => w.name === 'Vale').time, 'Winter 9');
    assert.equal(view.facts.find(f => f.world === 'Earth').value, 'Restricted');
    assert.equal(view.facts.find(f => f.world === 'Vale').value, 'Banned');
    assert.equal(el('results').textContent, '');
    assert.equal(draft.value, '');
    await engine.shutdown();
});

test('the single-world checkbox changes only this memory on save and can be switched back', async t => {
    const ctx = context();
    browser(t, ctx);
    document.body.innerHTML = await ctx.renderExtensionTemplateAsync('third-party/Extension-Summaryception', 'settings');
    const engine = new Engine(() => ctx);
    const original = getBank(ctx);
    original.hashes = ctx.chat.slice(0, 4).map(signature);
    original.events.push({
        from: 0, to: 3, text: 'They walk into the harbour.', changes: { Scene: 'The harbour.' },
        timeline: parseTimeline('0 | focus | Earth | Dock | 09:00\n3 | travel | Earth | Harbour | Jo, Mara | Map'),
    });
    const before = structuredClone(original);
    bindUI(engine, document.querySelector('.sc-settings'));
    engine.activate();
    const el = id => document.getElementById('sc_' + id);
    const open = async () => {
        await el('view_database').onclick();
        el('tab_timeline').click();
        return el('single_world');
    };
    const toggle = await open();
    assert.equal(toggle.checked, false);
    toggle.click();
    el('close').click();
    assert.equal((await open()).checked, false);
    assert.equal(ctx.saves, 0);
    toggle.click();
    await el('save').onclick();
    assert.equal(getBank(ctx).singleWorld, true);
    assert.equal((await open()).checked, true);
    assert.equal(el('worlds').childElementCount, 1);
    assert.match(el('worlds').textContent, /Earth.*09:00.*Harbour/);
    toggle.click();
    await el('save').onclick();
    assert.deepEqual(getBank(ctx), before);
    assert.equal(layers(getBank(ctx)).timeline.worlds.length, 2);
    assert.equal(ctx.saves, 2);
    assert.equal(ctx.calls.length, 0);
    await engine.shutdown();
});
