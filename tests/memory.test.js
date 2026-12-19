import test from 'node:test';
import assert from 'node:assert/strict';
import { context, reply } from './context.js';
import { signature, getBank, edit, checkpoint, migrate, repair, validateImport, passage } from '../memory.js';
import { settings, limits, defaults } from '../settings.js';
import { markdown, readStory, parseUpdate } from '../story.js';
import { messageSignature } from '../source-signatures.js';
import { importMarkdown, exportMarkdown } from '../editor.js';
import { assemble } from '../recall.js';
import { longScene } from '../bench/scenes.js';

test('one response, partial changes, deliberate removal and no reasoning leakage', () => {
    const body = parseUpdate('<|channel>thought\nhidden<channel|>\n<think>also hidden</think>\n```md\n' + reply + '\n```');
    assert.equal(body.event, 'Mara hid the brass key.');
    assert.deepEqual(body.changes, { Scene: 'At North Quay.', Possessions: 'Key in teapot.' });
    assert.deepEqual(parseUpdate('## Event\nResolved.\n## Open threads\nNone\n## End').changes, { 'Open threads': '' });
    assert.deepEqual(readStory(markdown(body.changes)), body.changes);
});

test('reject truncated or malformed replies before updating memory', () => {
    for (const raw of [null, 'random', reply.slice(0, -6), '<think>' + reply,
        reply.replace('## Scene', '## Pinned'), reply.replace('## Scene', '## Event'),
        reply.replace('At North Quay.', ''), reply.replace('## Possessions', '## Scene')]) {
        assert.throws(() => parseUpdate(raw));
    }
});

test('settings reuse supported connections, preserve a lower cap and pause unsupported ones', () => {
    const old = { enabled: true, pauseSummarization: true, disableGhosting: true, contextBudget: 2048,
        contextBudgetUnit: 'characters', verbatimTokenBudget: 1000, connectionSource: 'openai', openaiUrl: 'http://localhost:8080/v1' };
    const ctx = { extensionSettings: { summaryception: old } };
    const config = settings(ctx);
    assert.equal(config.paused, true);
    assert.equal(config.keepVisible, true);
    assert.equal(config.openaiUrl, old.openaiUrl);
    assert.equal(limits(config, 65000).total, 512);
    assert.equal(config.recent, 1000);
    config.recent = 2000;
    assert.equal(old.verbatimTokenBudget, 1000);
    const unsupported = settings({ extensionSettings: { summaryception: { connectionSource: 'custom' } } });
    assert.equal(unsupported.paused, true);
    assert.equal(unsupported.connectionSource, 'choose');
    assert.equal(limits(defaults, 4096).total, 512);
});

test('migrate a 5.x bank, retaining archive, notes, locks and only current records', () => {
    const ctx = context();
    const old = {
        layers: [[{ text: 'Merged', turnRange: [0, 3] }]],
        archive: [{ text: 'Old event', turnRange: [0, 1], pinned: true }],
        stateHistory: [{ text: 'North Quay', through: 3 }], notebookMarkdown: 'Rule',
        sourceSignatures: ctx.chat.slice(0, 4).map(messageSignature), summarizedUpTo: 3,
        facts: [
            { active: true, kind: 'Fact', subject: 'Mara', text: 'Saved', locked: true },
            { active: true, kind: 'Fact', subject: 'Rowan', text: 'Outdated', slot: 'status' },
            { active: false, kind: 'Fact', subject: 'Rowan', text: 'Retired', slot: 'status' },
            { active: true, kind: 'Fact', subject: 'Mara', text: 'Stale', source: { start: 0, hashes: ['bad'] } },
        ],
    };
    const before = structuredClone(old);
    ctx.chatMetadata.summaryception = { memories: { 'character:file:mara.png': old } };
    const b = getBank(ctx);
    assert.equal(b.hashes.length, 4);
    assert.match(b.pinned, /Rule\n.*Saved/);
    assert.equal(checkpoint(b).Scene, 'North Quay');
    assert.deepEqual(b.legacy.map(r => r.text), ['Merged', 'Old event']);
    assert.match(assemble(b, ctx.chat, limits(defaults, 65536)).text, /Old event/);
    assert.deepEqual(validateImport(JSON.parse(JSON.stringify(b)), ctx.chat), b);
    ctx.characterId++;
    assert.equal(getBank(ctx).pinned, '');
    ctx.chat[3].swipe_id = 2;
    assert.equal(repair(b, ctx.chat), true);
    assert.equal(b.hashes.length, 0);
    assert.equal(b.legacy.length, 0);
    assert.equal(migrate(old, ctx.chat).hashes.length, 0);
    assert.deepEqual(old, before);
});

test('unknown ranges leave originals visible, hidden and tool messages never enter a passage', () => {
    const { chat } = context();
    chat[0].is_system = true;
    chat[1].is_hidden = true;
    chat[2].extra = { tool_invocations: [{}] };
    const old = { layers: [[{ text: 'secret', turnRange: [0, 3] }, 'orphan']], summarizedUpTo: 3 };
    const bank = migrate(old, chat);
    assert.equal(bank.hashes.length, 0);
    assert.deepEqual(bank.legacy.map(e => e.text), ['orphan']);
    assert.equal(passage(chat, 0, 3), '[3] Mara: ' + chat[3].mes);
});

test('checkpoints rewind on edit, visibility changes, deletion or swipe, pins survive', () => {
    for (const change of [chat => { chat[17].mes += 'edited'; }, chat => { chat[17].is_system = true; },
        chat => { chat.length = 17; }, chat => { chat[17].swipe_id = 4; }]) {
        const { bank, chat } = longScene();
        const b = edit(bank, 'rule', { Scene: 'Future' });
        assert.equal(repair(b, chat), false);
        change(chat);
        assert.equal(repair(b, chat), true);
        assert.equal(b.pinned, 'rule');
        assert.equal(b.hashes.length, 10);
        assert.equal(b.events.length, 1);
        assert.doesNotMatch(checkpoint(b).Scene, /Future/);
    }
});

test('Markdown round trip preserves headings inside pinned notes and reviews freeform notes', () => {
    const b = edit(getBank(context()), '## Scene\nLore', { Scene: 'Town', Cast: 'Sam' });
    const draft = importMarkdown(exportMarkdown(b).replaceAll('\n', '\r\n'));
    assert.equal(draft.pinned, b.pinned);
    assert.equal(draft.story, '## Scene\nTown\n\n## Cast\nSam');
    assert.equal(importMarkdown('Plain notes').pinned, 'Plain notes');
    assert.equal(importMarkdown('## Scene\nHarbor').story, '## Scene\nHarbor');
    assert.equal(edit(b, '', {}).events.length, 1);
});

test('reject backup with edited sources, unsupported headings, missing events or bad ranges', () => {
    const { bank, chat } = longScene();
    assert.deepEqual(validateImport(bank, chat), bank);
    assert.throws(() => validateImport({ ...bank, events: [] }, chat));
    assert.throws(() => validateImport({ ...bank, events: [{ from: 0, to: 999, text: 'x', changes: { Pinned: 'x' } }] }, chat));
    assert.throws(() => validateImport({ ...bank, legacy: [{ text: 'x', from: -1, to: 12 }] }, chat));
    chat[3].name = 'Test';
    assert.throws(() => validateImport(bank, chat));
    assert.notEqual(signature(chat[3]), bank.hashes[3]);
});
