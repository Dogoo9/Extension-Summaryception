import test from 'node:test';
import assert from 'node:assert/strict';
import { assemble, estimate, measure, plan, queryFor, retrieve } from '../recall.js';
import { context } from './context.js';
import { blank, getBank, repair } from '../memory.js';
import { defaults, limits } from '../settings.js';
import { longScene, questions } from '../bench/scenes.js';

const budget = limits(defaults, 65536);

test('budget trigger uses cached token counts, preserves two replies, manual can force one passage', () => {
    const ctx = context();
    const bank = getBank(ctx);
    assert.equal(plan(bank, ctx.chat, budget).to, -1);
    assert.equal(plan(bank, ctx.chat, budget, true).to, 3);
    ctx.chat.forEach(m => { m.extra = { token_count: 1800 }; });
    assert.equal(plan(bank, ctx.chat, budget).to, 1);
    assert.equal(plan(bank, ctx.chat.slice(0, 4), budget, true).to, -1);
});

test('500 turns, eight questions and a deliberately incomplete checkpoint', () => {
    const { chat, bank } = longScene();
    const report = assemble(bank, chat, budget);
    const expected = [/blue teapot/i, /bronze compass/i, /ankle has healed/i, /emerald before sunrise/i,
        /trusts us now/i, /believes Ivo died/i, /snowberry/i, /North Quay/i];
    for (const [i, fact] of expected.entries()) {
        assert.match(report.text, fact);
        const alone = assemble(bank, chat, budget, questions[i]);
        assert.match(alone.text, fact);
    }
    assert.match(report.text, /Ivo is alive/);
    assert.match(report.text, /broke her oath/);
    assert.match(report.text, /Original #6/);
    assert.ok(report.tokens <= 4000);
    assert.equal(report.sources.length, new Set(report.sources).size);
    assert.equal(queryFor(chat), questions.join('\n'));
});

test('a quote removed by a branch change cannot reappear from cached postings', () => {
    const { chat, bank } = longScene();
    assert.match(assemble(bank, chat, budget).text, /blue teapot/);
    chat[1].mes = 'A new story';
    repair(bank, chat);
    assert.doesNotMatch(assemble(bank, chat, budget).text, /blue teapot/);
});

test('quotations keep the speaker, center on matches and neutralize host macros', () => {
    const { chat, bank } = longScene();
    chat[1].mes = 'wait '.repeat(500) + 'amethyst {{user}} ' + 'wait '.repeat(500);
    const report = assemble(bank, chat, budget, 'amethyst');
    assert.match(report.text, /Mara: ….*amethyst/);
    assert.doesNotMatch(report.text, /\{\{/);
    assert.equal(estimate(report.text), report.tokens);
});

test('prompt measurement fits wrapper and quotes, unverified oversize is never sent', async () => {
    const { chat, bank } = longScene();
    const small = { story: 150, recall: 180, total: 330 };
    const measured = await measure(bank, chat, small, 'key', [], async s => Math.ceil(s.length / 2));
    assert.equal(measured.estimated, false);
    assert.ok(measured.tokens > 0 && measured.tokens <= small.total);
    const rejected = await measure(bank, chat, small, 'key', [], () => 10000);
    assert.equal(rejected.text, '');
    const error = await measure(bank, chat, small, 'key', [], () => { throw new Error('offline'); });
    assert.ok(error.estimated);
    assert.ok(error.warnings.length);
});

test('pins have priority, no partial pin is invented, recall can be set to zero', () => {
    const b = blank();
    b.pinned = 'Dragon';
    assert.match(assemble(b, [], budget).text, /Dragon/);
    const report = assemble(b, [], { total: 20, story: 10, recall: 10 });
    assert.equal(report.text, '');
    assert.ok(report.warnings.length);
    const { chat, bank } = longScene();
    assert.equal(assemble(bank, chat, { ...budget, recall: 0 }).sources.length, 0);
    assert.ok(retrieve(bank, chat, 'snowberry').items[0].raw);
});

test('frequent speaker names do not fill recall, adjacent pronoun answers stay available', () => {
    const { chat, bank } = longScene();
    chat[8].mes = 'Where is the sapphire?';
    chat[9].mes = 'It is in the boot.';
    chat.at(-1).mes = 'Mara?';
    assert.doesNotMatch(assemble(bank, chat, budget).text, /Original #/);
    const report = assemble(bank, chat, budget, 'sapphire');
    assert.match(report.text, /in the boot/);
    assert.doesNotMatch(report.text, /Original #999/);
});
