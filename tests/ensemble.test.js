import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, repair, signature, validateImport } from '../memory.js';
import { assemble, episodeRows } from '../recall.js';
import { defaults, limits } from '../settings.js';
import { parseTimeline } from '../timeline.js';

test('a 23-person crossing keeps local rules, counterparts and direct quotes distinct after a branch', () => {
    const cast = ['Mara@Earth', ...Array.from({ length: 22 }, (_, i) => 'Guard' + i)];
    const chat = Array.from({ length: 1200 }, (_, i) => i % 2
        ? { name: cast[(i >> 1) % cast.length], mes: 'All clear at the gate.' }
        : { name: 'Alex', is_user: true, mes: 'Report for watch ' + i / 2 + '.' });
    const saved = blank();
    for (let from = 0; from < chat.length; from += 10) {
        saved.events.push({ from, to: from + 9, text: 'Another patrol.', changes: {}, facts: [] });
    }
    function record(source, kind, subject, key, value) {
        chat[source].mes = subject + ' / ' + key + ' — ' + value;
        saved.events[Math.floor(source / 10)].facts.push({ source, kind, subject, key, value });
    }
    saved.events[0].timeline = parseTimeline('0 | focus | Earth | Port | 09:00\n1 | present | Earth | ' + cast.join(', '));
    record(1, 'canon', 'Magic', 'fuel', 'sunlight');
    record(3, 'physical', 'Mara@Earth', 'eyes', 'amber');
    record(19, 'possession', 'Guard21', 'seal', 'old chest');
    chat[27].mes = 'The countersign is hilltop.';
    saved.events[30].timeline = parseTimeline('300 | travel | Earth | Vale | ' + cast.join(', '));
    record(301, 'canon', 'Magic', 'fuel', 'moonlight');
    record(303, 'physical', 'Mara@Vale', 'eyes', 'violet');
    chat[317].mes = 'The countersign is riverbed.';
    saved.events[31].text = 'The new countersign is riverbed.';
    saved.events[80].timeline = parseTimeline('800 | travel | Vale | Earth | ' + cast.join(', '));
    record(1001, 'possession', 'Guard21', 'seal', 'silver flask');
    saved.hashes = chat.map(signature);
    const bank = validateImport(JSON.parse(JSON.stringify(saved)), chat);
    const budget = limits({ ...defaults, story: 360, recall: 240 }, 32768);
    const vectors = [episodeRows(bank)[31].id];
    function ask(query) {
        const report = assemble(bank, chat, budget, query, vectors);
        assert.ok(report.covered && report.tokens <= budget.total);
        return report.text;
    }

    const home = ask('What are the countersign, magic fuel and eye colour of Mara@Earth?');
    assert.match(home, /Original #27 .*hilltop/);
    assert.match(home, /Magic .*sunlight/);
    assert.match(home, /Mara@Earth .*amber/);
    assert.doesNotMatch(home, /riverbed|moonlight|violet/);
    const seal = ask('Where is Guard21’s seal?');
    assert.match(seal, /Guard21 .*silver flask/);
    assert.doesNotMatch(seal, /old chest/);

    chat.length = 800;
    assert.equal(repair(bank, chat), true);
    const away = ask('What are the countersign, magic fuel and eye colour of Mara@Vale?');
    assert.match(away, /Original #317 .*riverbed/);
    assert.match(away, /Magic .*moonlight/);
    assert.match(away, /Mara@Vale .*violet/);
    assert.doesNotMatch(away, /hilltop|sunlight|amber|silver flask/);
    assert.match(ask('Where is Guard21’s seal?'), /Guard21 .*old chest/);
});
