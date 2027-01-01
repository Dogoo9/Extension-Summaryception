import test from 'node:test';
import assert from 'node:assert/strict';
import { context, core, reply } from './context.js';
import { Engine } from '../engine.js';
import { layers } from '../layers.js';
import { checkpoint, getBank, validateImport } from '../memory.js';
import { parseUpdate } from '../story.js';
import { parseTimeline } from '../timeline.js';

const answer = rows => reply.replace('## End', '## Timeline\n' + rows + '\n## End');

test('ordinary dialogue accepts omitted and empty timeline sections without clearing memory', () => {
    for (const marker of ['', '-', '—', '- None.', 'No changes.', '(unchanged)', 'N/A', 'No timeline events']) {
        assert.deepEqual(parseUpdate(answer(marker)), parseUpdate(reply), marker);
    }
});

test('model tables, missing trailing clock and explicit duration units produce canonical records', () => {
    const raw = answer([
        '| Source | Action | World | Value |',
        '| :--- | :--- | --- | ---: |',
        '| [#0] | FOCUS | Earth | Dock |',
        '| [1] | clock | Earth | 09:00 |',
        '| [1] | present | Earth | Mara, Jo |',
        '| [2] | advance | Earth | 1 hour 10 minutes |',
        '- [3] | elapsed | Mara | 1 month 3 days 5mins',
        '## Facts',
        '| [3] | state | Jo | role | guard | - | narration | Jo |',
    ].join('\n'));
    const result = parseUpdate(raw);
    assert.deepEqual(result.timeline, parseTimeline([
        '0 | focus | Earth | Dock | -',
        '1 | clock | Earth | 09:00',
        '1 | present | Earth | Mara, Jo',
        '2 | advance | Earth | 1h 10m',
        '3 | elapsed | Mara | 1mo 3d 5m',
    ].join('\n')));
    assert.deepEqual(result.facts[0].knownBy, ['Jo']);
    assert.equal(result.skippedTimeline, undefined);
    assert.throws(() => parseTimeline('0 | focus | Earth | Dock'), /timeline/);
    assert.throws(() => parseTimeline('0 | advance | Earth | sometime'), /timeline/);
});

test('a bad optional row does not throw away the story or a valid clock and never triggers a retry', async () => {
    const ctx = context();
    ctx.generateRaw = async input => {
        ctx.calls.push(input);
        return answer([
            '[0] | focus | Earth | Dock | 09:00',
            '[1] | advance | Earth | a little while',
            '[2] | advance | Earth | 10 minutes',
            '[3] | event | Two people meet.',
            '## Facts',
            '[3] | possession | Mara | key | blue teapot',
            '[99] | state | Mara | mood | tired',
        ].join('\n'));
    };
    const engine = new Engine(() => ctx);
    engine.activate();
    await engine.compact();
    assert.equal(engine.failure, '');
    assert.equal(ctx.calls.length, 1);
    assert.equal(ctx.saves, 1);
    assert.match(engine.info, /Skipped timeline entries · 2/);
    assert.match(engine.info, /Skipped 1 invalid facts/);
    const bank = validateImport(structuredClone(getBank(ctx)), ctx.chat);
    assert.equal(checkpoint(bank).Scene, 'At North Quay.');
    assert.equal(layers(bank).timeline.worlds[0].time, '09:10');
    assert.equal(layers(bank).facts[0].value, 'blue teapot');
    assert.doesNotMatch(JSON.stringify(bank), /little while|Two people meet|tired/);
    assert.equal(engine.ghosted, 4);
});

test('an unnamed world or free-form timeline preserves a valid scene without inventing an entry', () => {
    for (const row of ['[1] | focus | - | Quay | Evening', 'The two of them are talking.', '[1] | present | Unknown | Jo, Mara']) {
        const result = parseUpdate(answer(row));
        assert.equal(result.skippedTimeline, 1);
        assert.equal(result.timeline, undefined);
        assert.equal(result.changes.Scene, 'At North Quay.');
    }
    assert.throws(() => parseUpdate('## Event\nWalk.\n## Timeline\nnonsense\n## End'), /No valid/);
});

test('a broken crossing or flashback keeps the passage live and identifies the line without echoing private text', async () => {
    const ctx = context();
    const engine = new Engine(() => ctx);
    engine.activate();
    for (const line of ['[1] | travel | Earth | Vale | - | -', '[n] | flashback | Earth | childhood']) {
        ctx.generateRaw = async () => answer('[0] | focus | Earth | Dock | 09:00\n' + line);
        await engine.compact();
        assert.match(engine.failure, /timeline.*line 2/);
        assert.doesNotMatch(engine.failure, /Vale|childhood/);
        assert.equal(ctx.saves, 0);
        assert.equal(getBank(ctx).hashes.length, 0);
        assert.equal(core(ctx.chat).length, ctx.chat.length);
    }
});
