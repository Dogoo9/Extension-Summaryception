import test from 'node:test';
import assert from 'node:assert/strict';
import { hierarchy, searchHierarchy, campaignRequest, mentionsWorld } from '../hierarchy.js';
import { parseTimeline, timeline } from '../timeline.js';

function episode(index, text, arc = '', scene = '', rows = '') {
    return { from: index * 2, to: index * 2 + 1, text, arc, scene, timeline: parseTimeline(rows), changes: {} };
}

test('six levels preserve source links and distinct developments inside an arc', () => {
    const bank = { events: Array.from({ length: 60 }, (_, i) => episode(i,
        i === 27 ? 'The navigator finally recovered the sapphire compass.' : 'The crew stood watch.',
        i < 48 ? 'Journey' : 'Homecoming', 'Watch ' + Math.floor(i / 3))) };
    const before = JSON.stringify(bank);
    const tree = hierarchy(bank);
    assert.equal(tree.episodes.length, 60);
    assert.equal(tree.scenes.length, 20);
    assert.equal(tree.arcs.length, 2);
    assert.equal(tree.campaign.count, 60);
    assert.equal(tree.campaign.children[0], tree.arcs[0]);
    assert.equal(tree.arcs[0].children[0], tree.chapters[0]);
    assert.equal(tree.chapters[0].children[0], tree.scenes[0]);
    assert.equal(tree.scenes[0].children[0], tree.episodes[0]);
    const source = tree.episodes[27].children[0];
    assert.deepEqual([source.level, source.from, source.to], [0, 54, 55]);
    for (const root of [tree.arcs[0], tree.campaign]) {
        assert.match(root.summary, /sapphire compass/);
        assert.equal(root.summary.match(/crew stood watch/g).length, 1);
        assert.equal(root.points.find(p => /sapphire/.test(p.text)).from, 54);
    }
    assert.equal(JSON.stringify(bank), before);
    assert.equal(hierarchy(bank), tree);
});

test('untitled legacy episodes group by range. Writer edits have no dialogue nodes', () => {
    const events = Array.from({ length: 10 }, (_, i) => episode(i, 'Ledger record ' + i));
    events.push({ from: 19, to: 19, edited: true, changes: { Scene: 'Writer edit' } });
    const tree = hierarchy({ events });
    assert.deepEqual(tree.arcs.map(n => [n.from, n.to, n.count]), [[0, 15, 8], [16, 19, 2]]);
    assert.equal(tree.campaign.count, 10);
    assert.equal(searchHierarchy(tree, 'Tell me something unrelated.', 500), '');
    const empty = hierarchy({ events: [] });
    assert.equal(searchHierarchy(empty, 'Recap the campaign', 500), '');
    assert.deepEqual(empty.campaign.children, []);
});

test('world transfers, flashbacks and unknown earlier sources stay outside the active recap', () => {
    const events = [
        episode(0, 'A rumour from an unknown place.', 'Origins'),
        episode(1, 'Jo is working on the dock.', 'The harbour', 'Dock', '[2] | focus | Earth | Dock | 09:00'),
        episode(2, 'A portal from Earth to the Vale.', 'Voyage', '', '[4] | travel | Earth | Vale | Mara | Key'),
        episode(3, 'The oracle performs forbidden magic.', 'Voyage'),
        episode(4, 'Mara returns to Earth.', 'Voyage', '', '[8] | travel | Vale | Earth | Mara | Key'),
        episode(5, 'Mara remembers the earlier duel.', 'Homecoming', '', '[10] | flashback | Earth | childhood'),
        episode(6, 'The ship is now ready.', 'Homecoming'),
    ];
    const clock = timeline(events);
    const tree = hierarchy({ events }, clock);
    assert.equal(tree.world, 'Earth');
    assert.equal(tree.campaign.mixed, true);
    assert.equal(tree.episodes[5].historical, true);
    const current = searchHierarchy(tree, 'Give me a campaign recap', 900);
    assert.match(current, /ship is now ready/);
    assert.match(current, /working on the dock/);
    assert.doesNotMatch(current, /oracle|magic|portal|earlier duel|unknown place|returns to Earth/);
    assert.equal(searchHierarchy(tree, 'What happened on the Voyage?', 400), '');
    assert.equal(searchHierarchy(tree, 'What happened on the Voyage?', 900, { historical: true }), '');
    const previous = searchHierarchy(tree, 'What happened on the Voyage to the Vale?', 900, { historical: true });
    assert.match(previous, /forbidden magic/);
    const overview = searchHierarchy(tree, 'Tell me the story so far.', 900, { historical: true });
    assert.match(overview, /Campaign #0–13/);
    assert.match(overview, /portal/);
    assert.match(overview, /earlier duel/);
    const blocked = searchHierarchy(tree, 'Recap across worlds', 900, { historical: true, blocked: new Set([6]) });
    assert.doesNotMatch(blocked, /forbidden magic/);
    const elsewhere = searchHierarchy(tree, 'Give me a campaign recap', 900, { world: 'VALE' });
    assert.match(elsewhere, /oracle/);
    assert.doesNotMatch(elsewhere, /working on the dock/);
});

test('whole world names grant historical access, while partial names do not', () => {
    assert.ok(mentionsWorld('We came from NEW   AVALON.', 'New Avalon'));
    assert.ok(!mentionsWorld('A hearth fire.', 'Earth'));
    assert.ok(!mentionsWorld('Avalonian rulers.', 'Avalon'));
    assert.ok(!mentionsWorld('The unknown world.', ''));
    assert.ok(campaignRequest('across all worlds'));
    assert.ok(!campaignRequest('When was the last recap?'));
});

test('short recap budgets preserve arc openings and valid JSON with quoted speech', () => {
    const events = Array.from({ length: 40 }, (_, i) => episode(i,
        i === 0 ? 'The group made arrangements by the water.' : 'Routine duty aboard ship during watch ' + i + '.',
        'Departure'));
    const short = searchHierarchy(hierarchy({ events }), 'What happened during Departure?', 120);
    assert.match(short, /Departure[^\n]+arrangements by the water/);
    assert.ok(short.length <= 120);
    const speech = hierarchy({ events: [episode(0, '"Stay!" '.repeat(16), 'Reunion')] });
    const line = searchHierarchy(speech, 'Recap Reunion', 75);
    assert.ok(line.length > 0 && line.length <= 75);
    assert.match(JSON.parse(line.split(' · ')[1]), /"Stay!"/);
});

test('explicit titles and blocklists respect scope across every level and budget', () => {
    const events = [
        episode(0, 'Mara hid the ring.', 'Crossing', 'Dock'),
        episode(1, 'The toll was 33 gold.', 'Crossing', 'Bridge'),
        episode(2, 'Jo found the ring.', 'Crossing', 'Beach'),
    ];
    const tree = hierarchy({ events });
    const request = 'What happened during Crossing?';
    const full = searchHierarchy(tree, request, 400);
    assert.match(full, /Arc #0–5 · "Crossing/);
    assert.ok(full.indexOf('Mara hid') < full.indexOf('33 gold'));
    assert.ok(full.indexOf('33 gold') < full.indexOf('Jo found'));
    const filtered = searchHierarchy(tree, request, 400, { blocked: new Set([3, 50]) });
    assert.doesNotMatch(filtered, /33 gold/);
    assert.match(filtered, /Jo found/);
    for (const max of [0, 1, 19, 21, 52, 67, 110, 300]) {
        const snippet = searchHierarchy(tree, request, max);
        assert.ok(snippet.length <= max);
        for (const line of snippet.split('\n').filter(Boolean)) JSON.parse(line.split(' · ')[1]);
    }
});

test('rewound events cannot reappear in cached recursive summaries', () => {
    const bank = { events: [episode(0, 'Open the door.', 'Hearth'), episode(1, 'Steal the coin.', 'Hearth')] };
    const before = hierarchy(bank);
    assert.match(before.campaign.summary, /coin/);
    bank.events = bank.events.slice(0, 1);
    const after = hierarchy(bank);
    assert.doesNotMatch(after.campaign.summary, /coin/);
    assert.doesNotMatch(searchHierarchy(after, 'Recap Hearth', 512), /coin/);
    bank.events.push(episode(1, 'Close the door.', 'Hearth'));
    assert.match(hierarchy(bank).campaign.summary, /Close/);
});

test('large repeated casts produce bounded extracts and one pointer for each original passage', () => {
    const events = Array.from({ length: 1000 }, (_, i) => episode(i,
        'Task ' + i + ', ' + 'A detailed exchange. '.repeat(50), 'First watch', 'On deck'));
    const tree = hierarchy({ events });
    assert.equal(tree.campaign.count, events.length);
    assert.ok(tree.campaign.summary.length <= 960);
    assert.ok(tree.scenes.every(node => node.summary.length <= 420));
    const text = searchHierarchy(tree, 'Recap the whole campaign.', 256);
    assert.ok(text.length > 0 && text.length <= 256);
});

test('omitted headings retain the public scene until a change, explicit end or transfer', () => {
    const bank = { events: [
        episode(0, 'Boarding.', 'Voyage', 'Pier', '[0] | focus | Earth | Pier | 09:00'),
        { from: 2, to: 3, text: 'Waiting on deck.' },
        { from: 4, to: 5, text: 'They leave port.', scene: 'Open sea' },
        { from: 6, to: 7, text: 'They arrive.', arc: '' },
        episode(4, 'Another day.', 'Watch', 'Dock'),
        { from: 10, to: 11, text: 'A portal opens.', timeline: parseTimeline('[10] | travel | Earth | Vale | Jo') },
    ] };
    const view = hierarchy(bank);
    assert.deepEqual(view.arcs.map(a => [a.title, a.count]), [['Voyage', 3], ['', 1], ['Watch', 1], ['', 1]]);
    assert.deepEqual(view.scenes.slice(0, 2).map(s => [s.title, s.count]), [['Pier', 2], ['Open sea', 1]]);
});
