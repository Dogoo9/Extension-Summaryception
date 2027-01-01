import test from 'node:test';
import assert from 'node:assert/strict';
import { context, core } from './context.js';
import { Engine } from '../engine.js';
import { layers, selectFacts } from '../layers.js';
import { bankKey, blank, edit, getBank, repair, signature, validateImport } from '../memory.js';
import { parseUpdate } from '../story.js';
import { settings } from '../settings.js';
import { voyage } from '../bench/long-roleplay.js';

const answer = [
    '## Event', 'Mara hid a key and learned a secret.', '## Arc', 'Return to the quay',
    '## Scene', 'The ferry is boarding.', '## Facts',
    '[1] | state | Ivo | life | Alive',
    '1 | possession | Mara | key | Blue teapot',
    '#3 | relationship | Rowan | trust | Trusts Mara',
    '## End',
].join('\n');

function start(config = {}) {
    const ctx = context(config);
    ctx.generateRaw = async input => {
        ctx.calls.push(input);
        return answer;
    };
    const engine = new Engine(() => ctx);
    engine.activate();
    return { ctx, engine };
}

test('one request creates a source-linked arc and facts. Omit invalid optional links, reject a broken checkpoint', async () => {
    const { ctx, engine } = start();
    ctx.generateRaw = async input => {
        ctx.calls.push(input);
        return answer.replace('## End', 'Bad row\n[70] | state | Mara | location | Madrid\n## End');
    };
    await engine.compact();
    assert.equal(ctx.calls.length, 1);
    assert.match(engine.info, /Skipped 2/);
    const bank = getBank(ctx);
    assert.equal(bank.version, 8);
    const { arcs, facts } = layers(bank);
    assert.equal(arcs[0].title, 'Return to the quay');
    assert.equal(facts.length, 3);
    assert.deepEqual(facts.map(f => f.source), [1, 1, 3]);
    assert.equal(engine.ghosted, 4);
    assert.doesNotMatch(JSON.stringify(bank), /Madrid/);
    assert.throws(() => parseUpdate(answer.replace('## End', '## Facts\nNone\n## End')));
    assert.throws(() => parseUpdate(answer.replace('## End', '')));
    const malformed = structuredClone(bank);
    malformed.events[0].facts[0].source = 70;
    assert.throws(() => validateImport(malformed, ctx.chat));
    assert.deepEqual(validateImport(structuredClone(bank), ctx.chat), bank);
    assert.equal(validateImport({ ...blank(), version: 7 }, ctx.chat).version, 8);
    assert.equal(validateImport({ ...blank(), version: 6 }, ctx.chat).version, 8);
});

test('corrections preserve old beliefs, source history, writer edits and a clearable value', () => {
    const { chat } = context();
    const belief = { kind: 'belief', subject: 'Rowan', key: 'Ivo', value: 'Dead', source: 1 };
    const truth = { kind: 'state', subject: 'Ivo', key: 'life', value: 'Alive', source: 1 };
    const update = { ...belief, source: 3, subject: 'ROWAN', value: 'Alive' };
    const bank = { ...blank(), hashes: chat.slice(0, 4).map(signature), events: [
        { from: 0, to: 1, text: 'A secret', changes: {}, facts: [truth, belief] },
        { from: 2, to: 3, text: 'Revelation', changes: {}, facts: [update] },
    ] };
    assert.equal(layers(bank).facts.length, 2);
    assert.ok(!layers(bank).inactive.has(1));
    const changed = edit(bank, '', {}, [{ ...update, value: 'In doubt' }]);
    assert.equal(layers(changed).facts[1].value, 'In doubt');
    const cleared = edit(changed, '', {}, [{ ...update, value: '' }]);
    assert.deepEqual(layers(cleared).facts, [truth]);
    assert.ok(layers(cleared).inactive.has(3));
    assert.equal(layers(bank).facts[1].value, 'Alive');
    chat[3].mes = 'Retcon';
    repair(cleared, chat);
    assert.deepEqual(layers(cleared).facts, [truth, belief]);
    assert.equal(layers(cleared).arcs.length, 1);
});

test('physical visibility persists through reload, disabling, manual unhide, card switch and rewinding', async () => {
    const { ctx, engine } = start();
    await engine.compact();
    const saved = JSON.stringify({ chat: ctx.chat, chatMetadata: ctx.chatMetadata });
    Object.assign(ctx, JSON.parse(saved));
    engine.activate();
    assert.equal(engine.ghosted, 4);
    const input = core(ctx.chat);
    await engine.intercept(input, 32768);
    assert.equal(input.length, 4);
    assert.equal(engine.last.removed, 4);
    ctx.chat[1].is_system = false;
    engine.beforeGeneration();
    assert.equal(engine.ghosted, 3);
    assert.ok(ctx.chat[1].extra.sc_unhidden);
    settings(ctx).enabled = false;
    engine.preview();
    assert.equal(core(ctx.chat).length, 8);
    settings(ctx).enabled = true;
    engine.preview();
    assert.equal(engine.ghosted, 3);
    ctx.characterId = 1;
    engine.beforeGeneration();
    assert.equal(engine.ghosted, 0);
    ctx.characterId = 0;
    engine.beforeGeneration();
    assert.equal(engine.ghosted, 3);
    ctx.chat[2].mes = 'Retcon';
    engine.beforeGeneration();
    assert.equal(engine.ghosted, 0);
    assert.equal(layers(getBank(ctx)).facts.length, 0);
});

test('group chat retains one memory as SillyTavern switches speakers', async () => {
    const { ctx, engine } = start();
    ctx.groupId = 'group';
    ctx.characterId = undefined;
    engine.activate();
    const key = bankKey(ctx);
    const pending = engine.compact();
    ctx.characterId = 1;
    await pending;
    ctx.characterId = 0;
    assert.equal(bankKey(ctx), key);
    assert.equal(layers(getBank(ctx)).facts.length, 3);
    ctx.characterId = undefined;
    assert.equal(engine.ghosted, 4);
    await engine.shutdown();
    assert.equal(core(ctx.chat).length, ctx.chat.length);
    assert.equal(ctx.extensionPrompts.summaryception.value, '');
});

test('a failed save or missing registered prompt releases owned messages', async () => {
    const { ctx, engine } = start();
    ctx.saveMetadata = async () => { throw new Error('Disk error'); };
    await engine.compact();
    assert.equal(engine.ghosted, 0);
    assert.equal(core(ctx.chat).length, 8);
    ctx.saveMetadata = async () => {};
    await engine.compact();
    assert.equal(engine.ghosted, 4);
    let aborted = false;
    ctx.getTokenCountAsync = async () => 100000;
    await engine.intercept(core(ctx.chat), 3000, 'normal', immediately => { aborted = immediately; });
    assert.equal(aborted, true);
    assert.equal(engine.ghosted, 0);
    assert.match(engine.failure, /restored/);
    assert.equal(core(ctx.chat).length, 8);
});

test('one budget per generation, including inactive sources, optional independent mode', async () => {
    const { ctx, engine } = start({ shared: 450 });
    const { bank, chat } = voyage(1000, true);
    ctx.chat = [...chat, ...ctx.chat, { name: 'Alex', is_user: true, mes: 'Where is the jade signet?' }];
    await engine.save(engine.target(), bank);
    const input = core(ctx.chat);
    await engine.intercept(input, 32768);
    const grant = engine.promptBudget(input);
    assert.ok(grant.usedTokens > 0 && grant.usedTokens <= 450);
    assert.equal(grant.maxTokens, 450);
    assert.equal(grant.text, ctx.extensionPrompts.summaryception.value);
    assert.ok(grant.inactiveSources.includes(11));
    assert.equal(engine.promptBudget([...input]), null);
    ctx.chat.at(-1).mes = 'Where was the signet originally?';
    await engine.intercept(input, 32768);
    assert.deepEqual(engine.promptBudget(input).inactiveSources, []);
    settings(ctx).shared = 0;
    await engine.intercept(input, 32768);
    assert.equal(engine.promptBudget(input), null);
    assert.deepEqual(selectFacts(bank, 'jade signet', '', 500).map(f => f.subject), ['Mara']);
});

test('shutdown during a pending save cannot hide chat again', async () => {
    const { ctx, engine } = start();
    let done;
    const first = new Promise(resolve => { done = resolve; });
    ctx.saveMetadata = () => ctx.saves++ === 0 ? first : Promise.resolve();
    const pending = engine.compact();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(engine.ghosted, 4);
    await engine.shutdown();
    done();
    await pending;
    assert.equal(engine.ghosted, 0);
    assert.equal(ctx.extensionPrompts.summaryception.value, '');
    assert.equal(core(ctx.chat).length, ctx.chat.length);
});

test('a group schedules one compaction after the last reply, none for an empty generation', () => {
    const { ctx, engine } = start();
    ctx.groupId = 'crew';
    engine.groupStarted();
    engine.groupFinished();
    assert.equal(engine.timer, undefined);
    engine.groupStarted();
    engine.received('normal');
    ctx.characterId = 1;
    engine.received('normal');
    assert.equal(engine.timer, undefined);
    engine.groupFinished();
    assert.ok(engine.timer);
    engine.stop();
});

test('scripted 1000-message catch-up, persisted reload and correction-aware retrieval', async () => {
    const { ctx, engine } = start({ recent: 800, story: 1600, recall: 600 });
    const { chat, bank } = voyage(1000, true);
    // 10 messages fit in a passage, 12 exceed 3000 tokens.
    ctx.chat = chat.map(m => ({ ...m, extra: { token_count: 275 } }));
    ctx.chat.push(...context().chat.slice(-4).map(m => ({ ...m, extra: { token_count: 275 } })));
    engine.activate();
    let calls = 0;
    ctx.generateRaw = async ({ prompt }) => {
        const source = JSON.parse(prompt);
        const row = bank.events[calls++];
        assert.ok(source.passage.startsWith('[' + row.from + ']') && source.passage.includes('[' + row.to + ']'));
        if (calls > 1) assert.ok(source.continuity.arc);
        return [
            '## Event', row.text, '## Arc', row.arc, '## Scene', 'The voyage continues.',
            '## Facts', ...row.facts.map(f => ['[' + f.source + ']', f.kind, f.subject, f.key, f.value].join(' | ')), '## End',
        ].join('\n');
    };
    await engine.compact('catchup');
    assert.equal(engine.failure, '');
    assert.equal(calls, 100);
    assert.equal(ctx.saves, 100);
    assert.equal(engine.ghosted, 1000);
    const restored = JSON.parse(JSON.stringify({ chat: ctx.chat, chatMetadata: ctx.chatMetadata }));
    Object.assign(ctx, restored);
    const loaded = new Engine(() => ctx);
    loaded.activate();
    assert.equal(layers(getBank(ctx)).arcs.length, 2);
    assert.equal(loaded.ghosted, 1000);
    ctx.chat.push({ is_user: true, name: 'Alex', mes: 'Where is the jade signet now?' });
    const prompt = core(ctx.chat);
    await loaded.intercept(prompt, 32768, 'normal');
    assert.equal(prompt.length, 5);
    assert.match(loaded.last.text, /boathouse/);
    assert.doesNotMatch(loaded.last.text, /pearl signet|amber signet/);
    assert.doesNotMatch(loaded.last.text, /cupboard/);
    for (const body of [{ prompt: loaded.last.text }, { messages: [{ content: loaded.last.text }] }]) {
        loaded.inspect(body, false);
        assert.equal(loaded.last.seen, true);
    }
});
