// Synthetic group roleplay. All answer keys and stored events are authored here.
// No user data, embedding service, inference server or chat persistence is used.
import { blank, signature } from '../memory.js';
import { assemble } from '../recall.js';
import { defaults, limits } from '../settings.js';
import { initial, questions } from './scenes.js';

const crew = 'Mara Tamsin Vera Imogen Elio Tess Petra Joel Nate Cora Jace Ruth Clara Otto Basil Noel Nora Anya Helen Sam'.split(' ');
const styles = 'jade pearl amber ruby ivory coral onyx sapphire silver gold copper iron glass ebony pewter obsidian quartz marble crystal opal'.split(' ');
const first = 'cupboard dresser grate well barn tent stable hallway crate barrel basket kiln trunk hutch hearth attic altar bookcase fountain locker'.split(' ');
const last = 'boathouse cellar loft larder mantel counter till vault wardrobe desk balcony tower studio courtyard hold wheelhouse cabinet carriage bunk haystack'.split(' ');
const work = [
    'I spend an hour walking along the deck and trying to untangle the nets while the gulls circle above the crew.',
    'The rope catches on a hook and I cannot get it loose. Could you find one of the deckhands?',
    'One rower falls asleep at his oar. I nudge him awake and offer to take the next watch.',
    'Our captain is drawing new charts in the galley. I should ask when we will reach the islands.',
];

const probe = (group, query, required, obsolete) => ({ group, query, required, obsolete });
const fact = (source, kind, subject, key, value) => ({ source, kind, subject, key, value });

/**
 * Create the same source history with and without authored character records.
 * @param {number} messages Number of past messages, a multiple of 100.
 * @param {boolean} structured Include source-linked records and arc titles.
 */
export function voyage(messages, structured) {
    if (!Number.isInteger(messages) || messages < 1000 || messages % 100) throw new Error('Use a multiple of 100 starting at 1000.');
    const chat = structuredClone(initial);
    const bank = blank();
    const probes = [
        probe('Belief', questions[5], [/Rowan[^\n]*believes Ivo died/i, /Ivo is alive/i]),
        probe('Return', questions[6], [/snowberry/i, /broke her oath/i]),
        probe('Correction', questions[1], [/Rowan[^\n]*bronze compass|bronze compass[^\n]*Rowan/i], /silver compass/i),
        probe('Promise', questions[3], [/emerald before sunrise/i]),
        probe('Flashback', questions[2], [/ankle has healed/i], /broke your ankle/i),
    ];
    function say(name, mes) {
        chat.push({ name, mes, is_user: name === 'Alex' });
    }
    function episode(text, arc, facts = []) {
        const changes = chat.length === 10 ? { Scene: 'The crew has departed North Quay for the islands.' } : {};
        const entry = { from: chat.length - 10, to: chat.length - 1, text, changes };
        if (structured) Object.assign(entry, { facts, arc });
        bank.events.push(entry);
    }

    say('Alex', 'The locksmith Sable swore to stand watch. Do you remember her password?');
    say('Mara', 'Sable broke her oath and fled her post. Her password was snowberry.');
    episode('The group made arrangements by the water.', 'Departure', [
        fact(1, 'state', 'Ivo', 'life', 'Ivo is alive. Only Mara knows.'),
        fact(1, 'promise', 'Mara', 'emerald', 'Promised to return the emerald to Rowan by dawn.'),
        fact(2, 'possession', 'Rowan', 'compass', 'Received a silver compass.'),
        fact(3, 'promise', 'Mara', 'emerald', 'Returned the emerald before sunrise.'),
        fact(3, 'state', 'Mara', 'injury', 'Her ankle has healed.'),
        fact(7, 'possession', 'Rowan', 'compass', 'Rowan has the bronze compass.'),
        fact(7, 'belief', 'Rowan', 'Ivo', 'Rowan believes Ivo died.'),
        fact(9, 'promise', 'Sable', 'watch', 'Sable broke her oath.'),
        fact(9, 'state', 'Sable', 'password', 'snowberry'),
    ]);
    for (const [i, name] of crew.entries()) {
        // Require the right character and new location together, even in the item-only case.
        const current = [new RegExp(name + '[^\\n]*\\b' + last[i] + '\\b', 'i')];
        const old = new RegExp('\\b' + first[i] + '\\b', 'i');
        probes.push(probe('Named', 'Where is ' + name + '’s ' + styles[i] + ' signet now?', current, old),
            probe('Item only', 'Where is the ' + styles[i] + ' signet now?', current, old));
    }
    while (chat.length < messages) {
        const from = chat.length;
        const moved = from >= messages / 2;
        const offset = from - (moved ? messages / 2 : 10);
        const facts = [];
        for (let i = 0; i < 5; i++) {
            const turn = from / 2 + i;
            const j = offset / 2 + i;
            if (j < crew.length) {
                const name = crew[j];
                const item = styles[j] + ' signet';
                const place = moved ? last[j] : first[j];
                say('Alex', name + (moved ? ', have you moved your signet?' : ', where will you hide your signet?'));
                const action = moved ? 'I moved it to the ' + place : 'I hid my ' + item + ' in the ' + place;
                say(name, action + '. ' + work[turn % work.length]);
                facts.push(fact(chat.length - 1, 'possession', name, item, (moved ? 'Moved to the ' : 'Hidden in the ') + place + '.'));
            } else {
                const name = crew[turn % crew.length];
                say('Alex', name + ', how are things going on watch ' + turn + '?');
                say(name, turn % 35 === 0 ? 'I compared the signatures of Ivo and Rowan in old ledger ' + turn + '.' :
                    work[turn % work.length] + ' It is watch ' + turn + '.');
            }
        }
        const text = facts.length ? 'Five crew members ' + (moved ? 'moved' : 'hid') + ' their signets.' :
            from % 70 === 0 ? 'The crew compared the signatures of Ivo and Rowan in ledger ' + from / 2 + '.' :
                'Routine duty aboard ship during watch ' + from / 2 + '.';
        episode(text, moved ? 'Island crossing' : 'Departure', facts);
    }
    bank.hashes = chat.map(signature);
    return { bank, chat, probes };
}

/**
 * Inspect the evidence sent by the real prompt assembler for a single probe.
 * @param {ReturnType<typeof voyage>} fixture Synthetic voyage
 * @param {ReturnType<typeof probe>} question One recall question
 * @param {number} recall Evidence allowance
 */
export function evaluate(fixture, question, recall) {
    const budget = limits({ ...defaults, story: 1400, recall }, 32768);
    // Use the same chat object between turns, as the host does. Include
    // the live player question so the recent-scene pass sees it too.
    fixture.chat.push({ name: 'Alex', is_user: true, mes: question.query });
    let report;
    try {
        report = assemble(fixture.bank, fixture.chat, budget);
    } finally {
        fixture.chat.pop();
    }
    const hit = question.required.every(re => re.test(report.text));
    const old = Boolean(question.obsolete?.test(report.text));
    return { hit, staleOnly: old && !hit, mixed: old && hit, report, budget };
}
