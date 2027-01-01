import test from 'node:test';
import assert from 'node:assert/strict';
import { layers, blockedSources, continuity, timelineDraft } from '../layers.js';
import { blank, checkpoint, edit, repair, signature, validateImport } from '../memory.js';
import { assemble, episodeRows } from '../recall.js';
import { parseTimeline } from '../timeline.js';
import { instructions } from '../story.js';
import { hierarchy } from '../hierarchy.js';

const limits = { story: 1600, recall: 1200, total: 2800 };

// A local move was recorded as a transfer after the opening exchanges.
// The first explicit focus happens even later.
function conversation() {
    const chat = Array.from({ length: 49 }, (_, i) => ({ name: i % 2 ? 'Writer' : 'Pair',
        is_user: i % 2 === 1, mes: 'The wind rises. ' + i }));
    chat[2].mes = 'The lighthouse signal is two green flares.';
    chat[5].mes = 'The password is ivy.';
    chat[11].mes = 'Jo promises to deliver the blue parcel.';
    chat[12].mes = 'The seal lies in the old chest.';
    chat[19].mes = 'They walk into the harbour.';
    chat[24].mes = 'The childhood accident happened in winter.';
    chat[28].mes = 'The seal is now in the locker.';
    const events = [[0, 12], [13, 21], [22, 30], [31, 32], [33, 36]].map(([from, to]) => ({
        from, to, changes: {}, text: 'Keeping watch ' + from, arc: 'Watch',
    }));
    const seal = { source: 12, kind: 'possession', subject: 'Jo', key: 'seal', value: 'old chest', world: 'Earth' };
    events[0].timeline = parseTimeline('[12] | clock | Earth | Day 5 09:00');
    events[0].changes = { 'Open threads': 'Keep the beacon lit.' };
    events[0].facts = [
        { source: 5, kind: 'knowledge', subject: 'Jo', key: 'password', value: 'ivy', world: 'Earth', knownBy: ['Jo'] },
        { source: 11, kind: 'promise', subject: 'Jo', key: 'delivery', value: 'blue parcel', world: 'Earth', authority: 'dialogue' },
        seal,
    ];
    events[1].timeline = parseTimeline('[19] | travel | Earth | Harbour | Jo, Mara | Map\n[19] | elapsed | Jo | 20m');
    events[2].timeline = parseTimeline('[24] | flashback | Earth | Childhood\n[26] | focus | Harbour | Pier | -\n[27] | advance | Harbour | 20m');
    events[2].facts = [{ ...seal, source: 28, value: 'locker', world: 'Harbour' }];
    events[4].changes = { Scene: 'Jo and Mara are watching the waves.' };
    const bank = { ...blank(), hashes: chat.slice(0, 37).map(signature), events };
    const recall = (b, actor = '') => assemble(b, chat, { ...limits, actor },
        'Lighthouse signal, password, seal, and delivery?', episodeRows(b).map(r => r.id));
    return { chat, bank, recall };
}

test('one world restores local evidence across a false transfer and is reversible without reprocessing', () => {
    const { chat, bank, recall } = conversation();
    const before = structuredClone(bank);
    const normal = recall(bank);
    assert.doesNotMatch(normal.text, /green flares|blue parcel|beacon lit|old chest/);
    assert.ok(normal.inactiveSources.includes(2));
    assert.ok(hierarchy(bank).campaign.mixed);

    const joined = { ...bank, singleWorld: true };
    const view = layers(joined);
    assert.equal(view.timeline.worlds.length, 1);
    assert.equal(view.timeline.worlds[0].time, 'Day 5 09:20');
    assert.equal(view.timeline.worlds[0].place, 'Pier');
    assert.equal(view.timeline.items[0].world, 'Earth');
    assert.equal(view.timeline.people[0].elapsed, '20m');
    assert.equal(view.timeline.worldAt(0), 'Earth');
    assert.equal(hierarchy(joined).campaign.mixed, false);
    assert.equal(view.hierarchy.campaign.mixed, false);
    const recovered = recall(joined);
    for (const pattern of [/green flares/, /blue parcel/, /locker/, /beacon lit/, /ivy/]) assert.match(recovered.text, pattern);
    assert.doesNotMatch(recovered.text, /old chest|childhood accident/);
    assert.ok(recovered.covered && recovered.tokens <= limits.total);
    assert.ok(!recovered.inactiveSources.includes(2));
    assert.ok(recovered.inactiveSources.includes(12) && recovered.inactiveSources.includes(24));
    assert.doesNotMatch(recall(joined, 'Mara').text, /ivy/);
    assert.ok(blockedSources(joined, 'campaign', true, 'Mara').has(5));
    assert.equal(timelineDraft(joined), timelineDraft(bank));
    assert.deepEqual(validateImport(JSON.parse(JSON.stringify(joined)), chat), joined);
    assert.throws(() => validateImport({ ...joined, singleWorld: 'no' }, chat));
    assert.deepEqual(bank, before);
    assert.deepEqual(recall(bank), normal);
    assert.ok(hierarchy(bank).campaign.mixed);
    const request = instructions(checkpoint(joined), '', '[37] Writer: Still here.', 360, continuity(joined, 'Jo'));
    assert.match(request.system, /ONE world/);
    assert.doesNotMatch(request.system, /\| travel \|/);
});

test('corrections, regional rules and a branch respect the selected timeline', () => {
    const { bank, chat, recall } = conversation();
    bank.singleWorld = true;
    bank.events[3].facts = [
        { source: 31, kind: 'canon', world: 'Earth/Pier', subject: 'Pier', key: 'fee', value: 'one bronze' },
        { source: 32, kind: 'canon', world: 'Harbour/Gate', subject: 'Gate', key: 'fee', value: 'two silver' },
    ];
    const seal = layers(bank).facts.find(f => f.key === 'seal');
    const corrected = edit(bank, '', checkpoint(bank), [{ ...seal, value: 'vault' }]);
    assert.match(recall(corrected).text, /vault/);
    assert.match(recall(corrected).text, /one bronze/);
    assert.doesNotMatch(recall(corrected).text, /old chest|locker|two silver/);
    chat.length = 22;
    assert.ok(repair(corrected, chat));
    assert.equal(corrected.singleWorld, true);
    assert.equal(layers(corrected).timeline.worlds[0].place, 'Harbour');
    assert.match(recall(corrected).text, /old chest/);
    assert.doesNotMatch(recall(corrected).text, /vault|locker/);
});

test('saving pins and other sections never republishes an earlier private scene', () => {
    const { bank } = conversation();
    bank.events[0].timeline = parseTimeline('0 | focus | Earth | Hill | -');
    bank.events[0].changes.Scene = 'Jo knows the password ivy.';
    bank.events[4].changes = {};
    bank.singleWorld = true;
    const edited = edit(bank, 'Watch', { ...checkpoint(bank), Cast: 'Jo and Mara' });
    const saved = edit(edited, 'Watch the sky', checkpoint(edited));
    assert.deepEqual(saved.events.at(-1).changes, { Cast: 'Jo and Mara' });
    assert.match(checkpoint(saved, 'Jo').Scene, /ivy/);
    assert.equal(checkpoint(saved, 'Mara').Scene, undefined);
    assert.deepEqual(checkpoint({ ...saved, singleWorld: false }, 'Mara'), { Cast: 'Jo and Mara' });
});

test('editing implicit canon retains the original world after disabling one world', () => {
    const { bank, chat } = conversation();
    bank.events[1].facts = [{ source: 20, kind: 'canon', subject: 'Harbour', key: 'currency', value: 'bronze' }];
    bank.singleWorld = true;
    const coin = layers(bank).facts.find(f => f.key === 'currency');
    assert.equal(coin.world, 'Harbour');
    const saved = edit(bank, '', checkpoint(bank), [{ ...coin, value: 'silver' }]);
    const restored = validateImport({ ...saved, singleWorld: false }, chat);
    assert.deepEqual(layers(restored).facts.filter(f => f.key === 'currency').map(f => [f.world, f.value]),
        [['Harbour', 'silver']]);
});

test('a time jump recorded at both locations advances the shared clock only once', () => {
    const { bank } = conversation();
    bank.events[2].timeline.push(...parseTimeline('27 | advance | Earth | 1200s\n28 | advance | Earth | 20m'));
    const joined = layers({ ...bank, singleWorld: true });
    assert.equal(joined.timeline.worlds[0].time, 'Day 5 09:40');
    assert.equal(layers(bank).timeline.worlds[1].time, 'unknown +20m');
});
