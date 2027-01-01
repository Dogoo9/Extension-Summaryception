import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { blank, eligible, repair, signature } from '../memory.js';
import { canGhost, syncGhosts } from '../visibility.js';
import { context, core } from './context.js';

function memory(ctx, count = 4) {
    const bank = blank();
    bank.hashes = ctx.chat.slice(0, count).map(signature);
    bank.events.push({ from: 0, to: count - 1, text: 'At the quay.', changes: {} });
    return bank;
}

test('chat, host filter, source hashes and rendered rows agree after hide and release', t => {
    const ctx = context();
    const dom = new JSDOM('<div id="chat"><div class="mes" mesid="1"></div><div class="mes" mesid="5"></div></div><div class="mes" mesid="1"></div>');
    const previous = globalThis.document;
    globalThis.document = dom.window.document;
    t.after(() => { globalThis.document = previous; dom.window.close(); });
    const [rendered, recent, unrelated] = document.querySelectorAll('.mes');
    const bank = memory(ctx);
    const text = ctx.chat.map(m => m.mes);
    assert.equal(syncGhosts(ctx, bank), 4);
    assert.equal(syncGhosts(ctx, bank), 4);
    assert.equal(rendered.getAttribute('is_system'), 'true');
    assert.ok(!recent.hasAttribute('is_system') && !unrelated.hasAttribute('is_system'));
    assert.ok(ctx.chat.slice(0, 4).every(m => eligible(m) && m.is_system && m.extra.sc_ghosted));
    assert.deepEqual(core(ctx.chat).map(m => m.mes), text.slice(4));
    assert.equal(repair(bank, ctx.chat), false);
    assert.equal(syncGhosts(ctx, null), 0);
    assert.equal(rendered.getAttribute('is_system'), 'false');
    assert.deepEqual(core(ctx.chat).map(m => m.mes), text);
    assert.ok(ctx.chat.every(m => !m.extra?.sc_ghosted));
    assert.equal(ctx.saves, 0);
});

test('only intact, covered originals can be hidden and two latest replies stay live', () => {
    const ctx = context();
    const bank = memory(ctx, ctx.chat.length);
    bank.hashes[0] = null;
    bank.events[0].to = 1;
    bank.legacy = [
        { from: 2, to: 2, text: 'Record', record: true },
        { from: 3, to: 3, text: '' },
        { from: 4, to: 7, text: 'Legacy summary' },
    ];
    assert.equal(syncGhosts(ctx, bank), 2);
    assert.deepEqual(ctx.chat.flatMap((m, i) => m.is_system ? [i] : []), [1, 4]);
    ctx.chat[1].mes = 'Edited';
    assert.equal(syncGhosts(ctx, bank), 0);
    assert.equal(core(ctx.chat).length, ctx.chat.length);
    assert.equal(syncGhosts(ctx, { ...bank, hashes: [...bank.hashes, 'missing'] }), 0);
    assert.equal(syncGhosts({ ...ctx, chatId: 'another' }, memory(ctx)), 0);
    assert.equal(syncGhosts(null, null), 0);
});

test('system messages, tool calls, attachments and old user-hidden messages are left alone', () => {
    const ctx = context();
    const exceptions = [
        { is_system: true }, { is_hidden: true }, { extra: 'invalid' }, { mes: ' ' },
        ...[{ isSmallSys: true }, { tool_invocations: [] }, { swipe_tool_calls: [{}] }, { file: {} },
            { media: [{}] }, { files: [{}] }, { image: 'a' }, { video: 'b' }, { image_swipes: ['c'] }].map(extra => ({ extra })),
    ].map(fields => ({ mes: 'Skipped', ...fields }));
    ctx.chat.unshift(...structuredClone(exceptions));
    assert.ok(exceptions.every(m => !canGhost(m)));
    assert.equal(syncGhosts(ctx, memory(ctx, exceptions.length + 1)), 1);
    syncGhosts(ctx, null);
    assert.deepEqual(ctx.chat.slice(0, exceptions.length), exceptions);
});

test('manual unhide survives resync and reload. User-owned hides survive release', () => {
    const ctx = context();
    ctx.chat[2].is_system = true;
    const bank = memory(ctx);
    assert.equal(syncGhosts(ctx, bank), 3);
    ctx.chat[1].is_system = false;
    assert.equal(canGhost(ctx.chat[1]), false);
    assert.equal(syncGhosts(ctx, bank), 2);
    ctx.chat = structuredClone(ctx.chat);
    assert.equal(syncGhosts(ctx, bank), 2);
    assert.equal(canGhost(ctx.chat[1]), false);
    assert.equal(ctx.chat[1].extra.sc_ghosted, undefined);
    ctx.chat[0].is_hidden = true;
    syncGhosts(ctx, null);
    assert.deepEqual(ctx.chat.flatMap((m, i) => m.is_system ? [i] : []), [0, 2]);
    assert.ok(!ctx.chat[0].extra.sc_ghosted);
});

test('changing a swipe never strands a hidden alternative or rewrites unrelated metadata', () => {
    const ctx = context();
    const m = ctx.chat[1];
    m.extra = { from: 'first' };
    m.swipe_id = 0;
    m.swipes = [m.mes, 'Alternative'];
    m.swipe_info = [{ extra: { from: 'first' } }, { extra: { from: 'next' } }];
    const original = structuredClone(m.swipe_info);
    const bank = memory(ctx);
    assert.equal(syncGhosts(ctx, bank), 4);
    assert.deepEqual(m.swipe_info[0].extra, { sc_ghosted: true, from: 'first' });
    assert.deepEqual(m.swipe_info[1], original[1]);
    m.swipe_id = 1;
    m.mes = m.swipes[1];
    m.extra = structuredClone(m.swipe_info[1].extra);
    assert.ok(repair(bank, ctx.chat));
    assert.equal(syncGhosts(ctx, bank), 0);
    assert.equal(m.is_system, false);
    assert.deepEqual(m.swipe_info, original);
    assert.deepEqual(m.extra, { from: 'next' });
});
