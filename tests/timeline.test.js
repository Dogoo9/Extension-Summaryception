import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTimeline, parseTimeline, timeline, timelineText, validTimelineEntry } from '../timeline.js';

const episode = text => ({ timeline: parseTimeline(text) });
const start = episode(`[1] | focus | Earth | Dock | Day 5 09:00
[2] | present | Earth | Jo, Mara
[3] | travel | Earth | Vale | Mara | brass key, diary`);
const away = episode(`[4] | advance | Earth | 10m
[5] | advance | Vale | 3d
[6] | elapsed | Mara | 3d`);
const back = episode(`[7] | flashback | Earth | Childhood
[8] | travel | Vale | Earth | Mara | diary`);

test('world clocks, people, possessions and elapsed time survive a round trip independently', () => {
    const events = [start, away, back];
    const snapshot = JSON.stringify(events);
    const view = timeline(events);
    assert.equal(view.world, 'Earth');
    assert.deepEqual(view.worlds.map(w => [w.name, w.time]),
        [['Earth', 'Day 5 09:10'], ['Vale', 'unknown +3d']]);
    assert.deepEqual(view.people.map(p => [p.name, p.world, p.elapsed]),
        [['Jo', 'Earth', ''], ['Mara', 'Earth', '3d']]);
    assert.deepEqual(view.items.map(i => [i.name, i.world]), [['brass key', 'Vale'], ['diary', 'Earth']]);
    assert.equal(view.warnings.length, 0);
    assert.equal(view.worldAt(0), '');
    assert.equal(view.worldAt(2), 'Earth');
    assert.equal(view.worldAt(3), 'Vale');
    assert.equal(view.worldAt(4), 'Vale');
    assert.equal(view.worldAt(1000), 'Earth');
    assert.equal(JSON.stringify(events), snapshot);
    const branched = timeline([start]);
    assert.equal(branched.world, 'Vale');
    assert.equal(branched.worlds[0].time, 'Day 5 09:00');
    assert.equal(branched.worlds[1].time, '');
    assert.equal(branched.people[1].elapsed, '');
    assert.equal(branched.items[1].world, 'Vale');
});

test('a labelled flashback cannot move a person or change a present clock, even within the same source', () => {
    const memory = episode(`[9] | focus | Earth | Old mill | Day 1 10:00
[9] | travel | Vale | Earth | Mara
[9] | flashback | Earth | childhood`);
    const view = timeline([start, memory]);
    assert.ok(view.flashbacks.has(9));
    assert.equal(view.worldAt(9), 'Earth');
    assert.equal(view.worldAt(10), 'Vale');
    assert.equal(view.world, 'Vale');
    assert.equal(view.worlds[0].time, 'Day 5 09:00');
    assert.equal(view.worlds[0].place, 'Dock');
    assert.equal(view.people[1].world, 'Vale');
    assert.equal(view.log.at(-1).type, 'flashback');
});

test('clock arithmetic crosses midnight, supports explicit dates and preserves unknown calendars', () => {
    const view = timeline([episode(`[1] | focus | Earth | - | 2024-02-28 23:59
[2] | advance | EARTH | 90s
[3] | focus | Vale | Library | Day 4 22:00
[4] | advance | Vale | 2h 5m
[5] | clock | Forest | Harvest 3
[6] | advance | Forest | 2y
[7] | advance | Forest | 1mo
[8] | elapsed | Player | 7d
[9] | elapsed | player | 1w 2m
[9] | elapsed | player | 1w 2m`)]);
    assert.deepEqual(view.worlds.map(w => w.time), ['2024-02-29 00:00:30', 'Day 5 00:05', 'Harvest 3 +2y 1mo']);
    assert.equal(view.people[0].elapsed, '14d 2m');
    assert.equal(view.people[0].world, '');
    assert.equal(view.world, 'Vale');
});

test('conflicting travel reports keep a trace and distinguish named counterparts', () => {
    const contradiction = episode('[9] | travel | Earth | Beyond | Mara, Mara (Beyond) | brass key');
    const view = timeline([start, contradiction]);
    assert.equal(view.warnings.length, 2);
    assert.match(view.warnings[0], /#9.*Mara.*Earth.*Vale/);
    assert.match(view.warnings[1], /brass key/);
    assert.equal(view.people.length, 3);
    assert.equal(view.people[2].name, 'Mara (Beyond)');
    assert.match(timelineText(view, 600), /Conflict/);
});

test('source-linked records round trip through editor text and reject malformed fields', () => {
    const rows = [...start.timeline, ...away.timeline, ...back.timeline,
        ...parseTimeline(' - #12 | clock | Earth | Dusk\n13 | travel | Earth | Vale | Jo')];
    assert.deepEqual(parseTimeline(formatTimeline(rows)), rows);
    assert.deepEqual(parseTimeline('None'), []);
    assert.deepEqual(parseTimeline(), []);
    assert.ok(rows.every(validTimelineEntry));
    assert.equal(validTimelineEntry(null), false);
    assert.equal(validTimelineEntry({ ...rows[0], source: -1 }), false);
    for (const bad of [
        '[2] | teleport | Earth', '1 | elapsed | Mara | -3d', '1 | elapsed | Mara | 3dxyz',
        '[2] | advance | Earth | later', '1 | advance | Earth | 2m | 1m',
        '[3] | travel | Earth | Vale | - | -', '[3] | travel | Earth | Vale | Mara,',
        '[1] | focus | Earth | Dock', '[-1] | present | Earth | Mara',
    ]) assert.throws(() => parseTimeline(bad), /timeline/);
});

test('the timeline block has a hard length bound and prioritises queried characters', () => {
    const names = Array.from({ length: 23 }, (_, i) => 'Crew' + i);
    const crew = episode('10 | present | Vale | ' + names.join(', '));
    const view = timeline([start, away, back, crew]);
    const query = 'When did Crew22 return?';
    const short = timelineText(view, 56, query);
    assert.match(short, /Active world · Earth/);
    assert.match(short, /Crew22 @ Vale/);
    assert.doesNotMatch(short, /Crew1 @/);
    assert.match(timelineText(view, 600, query), /Vale → Earth/);
    for (const size of [0, 10, 27, 64, 96, 180]) assert.ok(timelineText(view, size, query).length <= size);
    assert.equal(timelineText(timeline([]), 500), '');
});
