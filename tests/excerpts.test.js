import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, signature } from '../memory.js';
import { assemble } from '../recall.js';

function recallReply(reply, recall = 600) {
    const chat = Array.from({ length: 51 }, (_, i) => ({
        name: i % 2 ? 'Mara' : 'Alex', is_user: !(i % 2), mes: 'We pass door number ' + i + '.',
    }));
    chat[0].mes = 'Can you hide the bracelet?';
    chat[1].mes = reply;
    chat[50].mes = 'What about the bracelet?';
    const events = Array.from({ length: 4 }, (_, i) => ({
        from: i * 10, to: i * 10 + 9, text: 'They continue down the hall.', changes: {},
    }));
    const bank = { ...blank(), hashes: chat.slice(0, 40).map(signature), events };
    const budget = { total: 300 + recall, story: 300, recall };
    const report = assemble(bank, chat, budget);
    assert.ok(report.covered && report.tokens <= budget.total);
    const line = report.text.split('\n').find(s => s.startsWith('Original #1 · '));
    assert.ok(line, report.text);
    const quote = JSON.parse(line.slice('Original #1 · '.length));
    assert.ok(quote.length <= 480);
    return quote;
}

const pause = 'She listens to the rain. '.repeat(40);

test('a 50-message follow-up retains the end of a long pronoun reply within a small allowance', () => {
    // A substring in a different word must not hijack this linked reply.
    const quote = recallReply('Of course. ' + pause + 'She knows a braceletmaker. ' + pause
        + 'She slips it behind the cypress.', 105);
    assert.match(quote, /^Mara: Of course.*….*behind the cypress\.$/);
    assert.doesNotMatch(quote, /braceletmaker/);
});

test('distant mentions of the same item keep both the setup and the move, in order', () => {
    const quote = recallReply(pause + 'She unclasps the bracelet. ' + pause
        + 'She places the bracelet inside the piano. ' + pause);
    assert.match(quote, /^Mara: ….*unclasps the bracelet.*….*bracelet inside the piano.*…$/);
});

test('nearby mentions share one continuous window with room for the outcome', () => {
    const quote = recallReply(pause + 'She lifts the bracelet. ' + 'The rain falls. '.repeat(17)
        + 'The bracelet now lies beneath the floorboards. ' + pause);
    assert.match(quote, /lifts the bracelet[^…]+beneath the floorboards/);
});

test('an early item reference can lead to a pronoun at the end of the same reply', () => {
    const quote = recallReply('She takes the bracelet. ' + pause + 'She sews it into her cloak.');
    assert.match(quote, /takes the bracelet.*….*into her cloak/);
});

test('one central reference stays in context, with host macros neutralized and emoji intact', () => {
    const noise = '🌂'.repeat(400);
    const quote = recallReply(noise + ' The bracelet belongs to {{user}}. ' + noise);
    assert.match(quote, /^Mara: ….*bracelet belongs to.*user.*…$/u);
    assert.doesNotMatch(quote, /\{\{/);
    assert.ok(quote.isWellFormed());
});

test('a recurring topic and an indirect follow-up survive a 50-message conversation', () => {
    const chat = Array.from({ length: 51 }, (_, i) => ({
        name: i % 2 ? 'Mara' : 'Alex', is_user: !(i % 2), mes: 'Watch ' + i,
    }));
    for (let i = 0; i < 18; i++) chat[i].mes = 'We inspect the necklace.';
    chat[17].mes = 'The necklace is set with opals.';
    chat[35].mes = 'A silver coin is tucked inside the shoe.';
    chat[45].mes = 'What about the coin?';
    const bank = { ...blank(), hashes: chat.slice(0, 40).map(signature),
        events: [{ from: 0, to: 39, text: 'A quiet evening.', changes: {} }] };
    const budget = { total: 600, story: 300, recall: 300 };
    assert.match(assemble(bank, chat, budget, 'What about the necklace?').text, /opals/);
    assert.match(assemble(bank, chat, budget, 'Where is it?').text, /silver coin.*shoe/);
});
