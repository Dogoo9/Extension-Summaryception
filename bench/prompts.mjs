// Usage: node bench/prompts.mjs OUTPUT_DIRECTORY [PATH_TO_5_8]
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { instructions } from '../story.js';
import { passage } from '../memory.js';
import { assemble } from '../recall.js';
import { initial, longScene, partial, questions } from './scenes.js';

const [, , directory, old] = process.argv;
if (!directory) throw new Error('Supply an output directory for synthetic prompts.');
mkdirSync(directory, { recursive: true });
function save(file, system, prompt) {
    writeFileSync(resolve(directory, file + '.sys'), system);
    writeFileSync(resolve(directory, file + '.txt'), prompt);
}

function recall(file, memory) {
    const system = 'Use only the supplied memory to answer eight story questions. Answer briefly, numbered 1 to 8. If something is missing, write unknown. Do not guess.';
    save(file, system, memory + '\n\n' + questions.map((q, i) => i + 1 + '. ' + q).join('\n'));
}

const input = instructions({}, '', passage(initial, 0, initial.length - 1), 440);
save('compact6', input.system, input.prompt);
const { bank, chat } = longScene();
recall('recall6', assemble(bank, chat, { story: 2000, recall: 2000, total: 4000 }).text);
if (old) {
    const { runtime } = await import(pathToFileURL(resolve(old, 'tests/runtime-helper.js')));
    const config = { turnsPerSummary: 4, stateBlockEnabled: true, compactRP: true, scaleCompactRP: true, contextBudget: 8092 };
    const r = runtime(config);
    r.ctx.maxContext = 65536;
    r.ctx.chat = structuredClone(initial);
    r.respond(async (_, system, prompt) => {
        save(r.requests.length === 1 ? 'compact5' : 'state5', system, prompt);
        return 'Test output.';
    });
    await r.api.summarizeOneBatch(r.api.getAssistantTurns(r.ctx.chat));
    const baseline = runtime({ ...config, keywordRecall: true });
    baseline.ctx.maxContext = 65536;
    baseline.ctx.chat = structuredClone(chat);
    const store = baseline.api.getChatStore();
    store.summarizedUpTo = 999;
    store.layers = [[], [{ id: 'merged', text: partial, turnRange: [0, 999] }]];
    store.archive = bank.events.map((e, i) => ({ id: 'source' + i, text: e.text, turnRange: [e.from, e.to] }));
    store.stateHistory = [{ through: 999, text: partial }];
    recall('recall5', baseline.api.assembleSummaryBlock());
}
