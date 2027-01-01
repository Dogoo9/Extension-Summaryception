import test from 'node:test';
import assert from 'node:assert/strict';
import { continuity } from '../layers.js';
import { blank, signature, validateImport } from '../memory.js';
import { assemble } from '../recall.js';
import { parseTimeline } from '../timeline.js';

const budget = { story: 1600, recall: 1200, total: 2800 };
const promise = { source: 1, kind: 'promise', subject: 'Mara', key: 'delivery', value: 'Bring the hyacinth by dawn' };

// A single narrator card voices two characters. Neither appears by name in
// the last eleven messages, so the scene has to resolve a short follow-up.
function fixture(facts, scene = 'Mara and Jo wait at the inn.', timeline = []) {
    const chat = Array.from({ length: 49 }, (_, i) => ({
        name: i % 2 ? 'The Twins' : 'Alex', is_user: i % 2 === 0,
        mes: i % 2 ? 'They watch the door.' : 'I nod.',
    }));
    chat[1].mes = 'Mara promises to bring it by morning.';
    const events = [
        { from: 0, to: 9, text: 'Preparations begin.', changes: {}, facts },
        { from: 10, to: 19, text: 'They leave.', changes: {} },
        { from: 20, to: 29, text: 'They stop to rest.', changes: {} },
        { from: 30, to: 37, text: 'They wait.', changes: { Scene: scene }, timeline },
    ];
    const bank = validateImport({ ...blank(), events, hashes: chat.slice(0, 38).map(signature) }, chat);
    return { bank, ask: (query, actor) => assemble(bank, chat, { ...budget, actor }, query).text };
}

test('a shared card carries scene-specific facts into the next reply and compaction', () => {
    const { bank, ask } = fixture([promise, { ...promise, subject: 'Lio', source: 3, value: 'Take the ferry' }]);
    const reply = ask('I look at them expectantly.');
    const next = continuity(bank, '[38] Alex: I nod.\n[39] The Twins: They wait.');
    for (const text of [reply, next?.facts.join('\n') || '']) {
        assert.match(text, /hyacinth/);
        assert.doesNotMatch(text, /ferry/);
    }
});

test('a clue in a value or a request for commitments works without a character or key', () => {
    const { ask } = fixture([promise], 'The inn is quiet.');
    assert.match(ask('What about the hyacinth?'), /by dawn/);
    assert.match(ask('Any outstanding promises?'), /hyacinth/);
});

test('reported commitments and relationships retain attribution, audience and corrections', () => {
    const spoken = { ...promise, authority: 'dialogue' };
    const { ask } = fixture([
        spoken,
        { ...spoken, source: 3, value: 'Bring the orchid by noon', knownBy: ['Jo'] },
        { ...spoken, source: 5, kind: 'relationship', key: 'trust', value: 'Trusts the ferryman' },
        { ...spoken, source: 6, key: 'debt', value: 'Pay the ransom', authority: 'rumour' },
        { ...spoken, source: 7, key: 'return', value: 'Return the ruby', status: 'disputed' },
    ]);
    const text = ask('I nod.', 'Jo');
    assert.match(text, /reported[^\n]*orchid/);
    assert.match(text, /reported[^\n]*ferryman/);
    assert.doesNotMatch(text, /hyacinth|ransom|ruby/);
    assert.doesNotMatch(ask('What did Mara promise?', 'Lio'), /orchid|hyacinth|ransom|ruby/);
});

test('a lone clock admits matching personal records before a focus is set', () => {
    const { ask } = fixture([
        { ...promise, world: 'Earth' },
        { ...promise, source: 3, world: 'Vale', value: 'Visit the oracle' },
    ], 'They wait.', parseTimeline('31 | clock | Earth | 09:00'));
    const text = ask('What did Mara promise?');
    assert.match(text, /hyacinth/);
    assert.doesNotMatch(text, /oracle/);
});

test('a flashback within a passage preserves the later present-day scene', () => {
    const { ask } = fixture([], 'The ferry docks at noon.', parseTimeline('31 | flashback | Earth | childhood'));
    assert.match(ask('I nod.'), /ferry docks at noon/);
});
