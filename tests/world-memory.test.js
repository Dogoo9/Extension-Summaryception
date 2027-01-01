import test from 'node:test';
import assert from 'node:assert/strict';
import { context, core } from './context.js';
import { Engine } from '../engine.js';
import { layers, replaceTimeline, timelineDraft } from '../layers.js';
import { blank, checkpoint, edit, getBank, repair, signature, validateImport } from '../memory.js';
import { assemble, episodeRows } from '../recall.js';
import { parseUpdate } from '../story.js';
import { parseTimeline } from '../timeline.js';

const budget = { story: 800, recall: 400, total: 1200 };
const cross = [
    `## Event
Mara waits at the dock.
## Scene title
Departure
## Scene
Mara waits on Earth.
## Canon
Magic needs sunlight.
## Timeline
[0] | focus | Earth | Dock | Day 5 09:00
[1] | present | Earth | Mara, Jo
## Facts
[1] | canon | Magic | fuel | sunlight
[1] | identity | Mara | job | locksmith | * | narration
## End`,
    `## Event
Moonlight powers magic in Vale.
## Scene title
Vale
## Scene
Mara arrives in Vale.
## Canon
Magic needs moonlight.
## Timeline
[2] | travel | Earth | Vale | Mara | Key
[3] | focus | Vale | Hall | Day 1 11:00
## Facts
[3] | canon | Magic | fuel | moonlight | - | observation
## End`,
    `## Event
Mara returns from moonlight to sunlight.
## Scene
Mara returns alone.
## Timeline
[4] | advance | Vale | 3d
[4] | elapsed | Mara | 3d
[5] | travel | Vale | Earth | Mara | -
[5] | advance | Earth | 10m
## End`,
];

test('one call per crossing passage restores the right canon after compaction, reload and rewind', async () => {
    const ctx = context({ recent: 4000 });
    ctx.chat = ['On Earth.', 'Sunlight powers magic.', 'Cross over.', 'Moonlight powers magic.',
        'Three days pass.', 'Leaving moonlight, she returns.', 'Where is Mara?', 'Here.', 'Who has the key?', 'I wonder.']
        .map((mes, i) => ({ name: i % 2 ? 'Mara' : 'Jo', mes, is_user: !(i % 2), extra: { token_count: 950 } }));
    const engine = new Engine(() => ctx);
    engine.activate();
    ctx.generateRaw = async ({ prompt }) => {
        ctx.calls.push(JSON.parse(prompt));
        return cross[ctx.calls.length - 1];
    };
    await engine.compact();
    await engine.compact();
    assert.equal(checkpoint(getBank(ctx)).Canon, 'Magic needs moonlight.');
    await engine.compact();
    assert.equal(engine.failure, '');
    assert.equal(ctx.calls.length, 3);
    assert.equal(ctx.calls[1].continuity.scene, 'Departure');
    assert.match(ctx.calls[2].continuity.clocks, /Active world · Vale/);
    assert.equal(engine.ghosted, 6);
    const bank = validateImport(JSON.parse(JSON.stringify(getBank(ctx))), ctx.chat);
    const query = 'What powers magic and where are Mara and the key?';
    const vectorIds = episodeRows(bank).map(r => r.id);
    const home = assemble(bank, ctx.chat, budget, query, vectorIds);
    assert.match(home.text, /Day 5 09:10/);
    assert.match(home.text, /Mara @ Earth · experienced 3d/);
    assert.match(home.text, /Key @ Vale/);
    assert.match(home.text, /Magic needs sunlight/);
    assert.match(home.text, /locksmith/);
    assert.doesNotMatch(home.text, /moonlight/i);
    assert.ok([2, 3, 4, 5].every(i => home.inactiveSources.includes(i)));
    const past = assemble(bank, ctx.chat, budget, 'What happened in Vale before Mara returned?', vectorIds);
    assert.match(past.text, /moonlight/);
    assert.match(past.text, /Magic needs sunlight/);
    const recap = assemble(bank, ctx.chat, budget, 'Recap the campaign across all worlds.');
    assert.ok(recap.sources.some(s => s.startsWith('Campaign #')));
    assert.match(recap.text, /moonlight/);

    const corrected = replaceTimeline(bank, timelineDraft(bank).replace('10m', '15m'), ctx.chat);
    assert.equal(layers(corrected).timeline.worlds[0].time, 'Day 5 09:15');
    assert.equal(layers(bank).timeline.worlds[0].time, 'Day 5 09:10');
    ctx.chat[5].mes = 'We stay in Vale.';
    assert.ok(repair(corrected, ctx.chat));
    assert.equal(layers(corrected).timeline.world, 'Vale');
    assert.equal(checkpoint(corrected).Canon, 'Magic needs moonlight.');
    assert.doesNotMatch(assemble(corrected, ctx.chat, budget, query, vectorIds).text, /sunlight|experienced 3d/i);
});

function fixture(...rows) {
    const chat = rows.map(e => ({ name: 'Narrator', mes: e.text }));
    const events = rows.map((e, i) => ({ from: i, to: i, changes: {}, ...e }));
    const bank = validateImport({ ...blank(), events, hashes: chat.map(signature) }, chat);
    return { bank, chat };
}

test('same-world counterparts, partial corrections and mixed v7/v8 scopes stay distinct', () => {
    const eyes = { kind: 'physical', subject: 'Mara@Earth', key: 'eyes', value: 'amber', source: 0 };
    const key = { ...eyes, kind: 'possession', key: 'seal', value: 'old chest' };
    const { bank, chat } = fixture(
        { text: 'Mara@Earth has amber eyes. Seal in the old chest.', facts: [eyes, key] },
        { text: 'Mara@Vale has violet eyes.', facts: [{ ...eyes, subject: 'Mara@Vale', value: 'violet', source: 1 }] },
        { text: 'Mara@Earth moved the seal.', facts: [{ ...key, value: 'flask', source: 2, world: '*' }] },
    );
    const report = assemble(bank, chat, budget, 'Where is the seal? What colour are Mara@Earth’s eyes?', episodeRows(bank).map(r => r.id));
    assert.match(report.text, /amber/);
    assert.match(report.text, /flask/);
    assert.doesNotMatch(report.text, /old chest|violet/);
    assert.deepEqual(report.inactiveSources.sort(), [0, 1]);
    assert.equal(layers(bank).history[1].until, 2);
    assert.equal(layers(bank).facts.length, 3);
});

test('rumours and flashbacks leave present facts intact, with an explicit claims lookup', () => {
    const health = { kind: 'physical', subject: 'Jo', key: 'ankle', source: 0, value: 'healed', authority: 'narration' };
    const { bank, chat } = fixture(
        { text: 'Jo has healed.', changes: { Scene: 'In the hall.' }, facts: [health], timeline: parseTimeline('0 | focus | Earth | Hall | 12:00') },
        { text: 'Rumour of a sprain.', facts: [{ ...health, source: 1, value: 'sprained', authority: 'rumour' }] },
        { text: 'Childhood fracture.', changes: { Scene: 'At school.' }, timeline: parseTimeline('2 | flashback | Earth | childhood'),
            facts: [{ ...health, source: 2, value: 'fractured' }] },
    );
    const view = layers(bank);
    assert.equal(view.facts[0].value, 'healed');
    assert.equal(view.conflicts.length, 1);
    assert.equal(view.history.at(-1).status, 'historical');
    assert.equal(checkpoint(bank).Scene, 'In the hall.');
    const ask = query => assemble(bank, chat, budget, query).text;
    assert.doesNotMatch(ask('How is Jo’s ankle?'), /sprain|fracture/);
    assert.match(ask('What rumour concerns Jo’s ankle?'), /rumour · disputed.*sprained/);
    assert.match(ask('What happened to Jo in the childhood flashback?'), /fracture/);
});

test('a focus makes older unlocated canon uncertain and an unknown place clears regional rules', () => {
    const law = { kind: 'canon', subject: 'Magic', key: 'law', source: 0, value: 'forbidden' };
    const { bank, chat } = fixture(
        { text: 'Magic is forbidden.', facts: [law] },
        { text: 'Magic requires a permit.', timeline: parseTimeline('1 | focus | Earth | Port | 11:00'),
            facts: [{ ...law, value: 'permit', source: 1, world: 'Earth/Port' }] },
        { text: 'Elsewhere.', timeline: parseTimeline('2 | focus | Earth | - | -') },
    );
    const ask = () => assemble(bank, chat, budget, 'Which magic law applies?').text;
    assert.doesNotMatch(ask(), /permit|forbidden/);
    chat.pop();
    repair(bank, chat);
    assert.match(ask(), /permit/);
    assert.doesNotMatch(ask(), /forbidden/);
    chat.pop();
    repair(bank, chat);
    assert.match(ask(), /forbidden/);
});

test('group privacy covers biographies, headings, timelines, shared evidence, pin edits and a speaker switch', async () => {
    const ctx = context();
    ctx.groupId = 'group';
    ctx.characters[0].name = 'Mara';
    ctx.characters[1].name = 'Jo';
    ctx.chat[1].mes = 'Mara knows the password honeybee.';
    ctx.chat[6].mes = 'What password did Mara know before?';
    ctx.generateRaw = async () => `## Event
Mara learns honeybee.
## Arc
The honeybee code
## Scene
The code is honeybee.
## Timeline
[0] | focus | Earth | Dock | Day 5 09:00
[1] | elapsed | Mara | 3d
## Facts
[1] | knowledge | Mara | password | honeybee | * | narration | Mara
## End`;
    const engine = new Engine(() => ctx);
    engine.activate();
    await engine.compact();
    assert.equal(engine.failure, '');
    const bank = getBank(ctx);
    const edited = edit(bank, 'Stay in character.', checkpoint(bank));
    await engine.save(engine.target(), edited);
    assert.match(engine.report.text, /honeybee/);
    ctx.characterId = 1;
    engine.beforeGeneration();
    assert.doesNotMatch(engine.report.text, /honeybee|3d/);
    const input = core(ctx.chat);
    await engine.intercept(input, 32768);
    assert.doesNotMatch(ctx.extensionPrompts.summaryception.value, /honeybee|3d/);
    assert.ok(engine.promptBudget(input).inactiveSources.includes(1));
    ctx.characterId = 0;
    engine.beforeGeneration();
    assert.match(engine.report.text, /honeybee/);
    let abort = false;
    ctx.getTokenCountAsync = async () => {
        ctx.characterId = 1;
        return 200;
    };
    await engine.intercept(core(ctx.chat), 32768, 'normal', value => { abort = value; });
    assert.ok(abort);
    assert.doesNotMatch(ctx.extensionPrompts.summaryception.value, /honeybee|3d/);
    assert.equal(engine.ghosted, 0);
});

test('malformed and hidden timeline sources leave the passage live and fail backup validation', async () => {
    const ctx = context();
    ctx.chat[0].is_hidden = true;
    const engine = new Engine(() => ctx);
    engine.activate();
    for (const source of [0, 5]) {
        ctx.generateRaw = async () => cross[0].replace('[0]', '[' + source + ']');
        await engine.compact();
        assert.match(engine.failure, /Invalid memory record/);
        assert.equal(getBank(ctx).events.length, 0);
        assert.equal(engine.ghosted, 0);
    }
    assert.throws(() => parseUpdate(cross[0].replace('[0]', '[n]')), /timeline.*line 1/);
    assert.throws(() => parseUpdate(cross[0].replace('## End', '## Timeline\nNone\n## End')), /repeated/);
    const { bank, chat } = fixture({ text: 'Time passed.', timeline: parseTimeline('0 | elapsed | Mara | 3d') });
    bank.events[0].timeline[0].world = 789;
    assert.throws(() => validateImport(bank, chat), /Invalid memory record/);
});

test('regional exceptions win locally and a casual sequence of actions does not recall superseded rules', () => {
    const law = { kind: 'canon', subject: 'Magic', key: 'law', value: 'forbidden' };
    const { bank, chat } = fixture(
        { text: 'Magic is forbidden.', facts: [{ ...law, source: 0, world: '*' }] },
        { text: 'The law requires a licence.', timeline: parseTimeline('1 | focus | Earth | Port | 12:00'),
            facts: [{ ...law, value: 'licence', source: 1, world: 'Earth' }] },
        { text: 'Port allows free use.', facts: [{ ...law, value: 'free use', source: 2, world: 'Earth/Port' }] },
        { text: 'At the gate.', timeline: parseTimeline('3 | focus | Earth | Gate | -') },
    );
    const ask = () => assemble(bank, chat, budget, 'I open the first window then try magic during the campaign.').text;
    assert.match(ask(), /licence/);
    assert.doesNotMatch(ask(), /forbidden|free use/);
    chat.pop();
    repair(bank, chat);
    assert.match(ask(), /free use/);
    assert.doesNotMatch(ask(), /licence|forbidden/);
});
