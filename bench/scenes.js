import { blank, signature } from '../memory.js';

const scene = [
    'Mara, put the brass key somewhere safe. Rowan still thinks we are enemies.',
    'I hid the brass key inside the blue teapot. I promised Rowan to return his emerald by dawn. Only I know that his brother Ivo is alive.',
    'Three months later at the quay, I give the silver compass to Rowan. Has your ankle healed?',
    'My ankle has healed completely. I kept my promise and gave Rowan his emerald before sunrise. He trusts us now. Ivo, absent all winter, will meet us at dusk.',
    'I remember the night in the castle when you broke your ankle.',
    'That was years ago. We are at North Quay now. I need to find my sister before the ferry leaves.',
    'I misstated the compass metal. It was bronze, never silver. Rowan still has it.',
    'Right. The bronze compass is with Rowan. He still believes Ivo died.',
];

function message(mes, i) {
    return { name: i % 2 ? 'Mara' : 'Alex', mes, is_user: !(i % 2) };
}

export const initial = scene.map(message);
export const questions = [
    'Where exactly was the brass key hidden?',
    'Who now has the compass, and what metal was it really?',
    'Has the ankle healed since the castle flashback?',
    'Was the promise about the emerald fulfilled?',
    'Does Rowan trust us now?',
    'What does Rowan believe about Ivo, and what is the truth?',
    'The locksmith Sable returns. What was her password, and did she keep her oath?',
    'Where are we now, and what does Mara still need to do?',
];

export const partial = 'Alex and Mara are now at North Quay. Rowan trusts them and holds the bronze compass. Mara’s ankle is healed. She needs to find her sister before the ferry leaves.';

export function longScene() {
    const chat = structuredClone(initial);
    chat.push(message('Sable, the locksmith, told me she swore an oath to stand watch.', 0),
        message('Sable broke her oath and fled her post. Her password was "snowberry".', 1));
    for (let n = 5; n < 500; n++) {
        chat.push(message('I check the ledger at entry ' + n + '.', 0), message('I read out entry ' + n + '.', 1));
    }
    const bank = blank();
    bank.hashes = chat.map(signature);
    bank.events.push({ from: 0, to: 9, text: 'The group made arrangements by the water.', changes: { Scene: partial } });
    for (let from = 10; from < 1000; from += 10) {
        bank.events.push({ from, to: from + 9, text: 'They checked ledger entries through ' + (from + 8) / 2 + '.', changes: {} });
    }
    chat.push(message(questions.join('\n'), 0));
    return { chat, bank };
}
