import test from 'node:test';
import assert from 'node:assert/strict';
import { voyage, evaluate } from '../bench/long-roleplay.js';
import { repair, validateImport } from '../memory.js';

for (const length of [1000, 2500, 5000]) {
    test(length + ' messages retain beliefs, corrections, completed promises and each signet move', () => {
        const fixture = voyage(length, true);
        fixture.bank = validateImport(JSON.parse(JSON.stringify(fixture.bank)), fixture.chat);
        const missing = [];
        for (const probe of fixture.probes) {
            const { report, hit, budget } = evaluate(fixture, probe, 1200);
            assert.ok(report.tokens <= budget.total);
            if (['Named', 'Item only', 'Correction'].includes(probe.group)) {
                assert.doesNotMatch(report.text, probe.obsolete, probe.query);
            }
            if (probe.group === 'Item only') {
                assert.equal((report.text.match(/\[possession · #\d+\] [^\n]+ signet/g) || []).length, 1);
            }
            if (!hit) missing.push(probe.query);
        }
        assert.deepEqual(missing, []);
    });
}

test('a branch before the moves restores the old location and invalidates the cached update', () => {
    const fixture = voyage(1000, true);
    const jade = fixture.probes.find(probe => probe.group === 'Named');
    assert.match(evaluate(fixture, jade, 600).report.text, /boathouse/);
    fixture.chat.length = 500;
    assert.equal(repair(fixture.bank, fixture.chat), true);
    const { report } = evaluate(fixture, jade, 600);
    assert.match(report.text, /cupboard/);
    assert.doesNotMatch(report.text, /boathouse/);
});

test('the named owner and signet lead to the pronoun reply without stored facts', () => {
    const fixture = voyage(1000, false);
    const named = fixture.probes.filter(probe => probe.group === 'Named');
    assert.equal(named.length, 20);
    for (const probe of named) assert.ok(evaluate(fixture, probe, 1200).hit, probe.query);
});

test('asking about an earlier arc or former location brings back the historical evidence', () => {
    const fixture = voyage(1000, true);
    const read = query => evaluate(fixture, { query, required: [] }, 600).report.text;
    const arc = read('What happened during Departure?');
    assert.match(arc, /Departure[^\n]+arrangements by the water/);
    assert.match(arc, /Island crossing/);
    const history = read('Where did Mara originally put the jade signet, before moving it?');
    assert.match(history, /cupboard/);
    assert.match(history, /boathouse/);
});
