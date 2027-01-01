import { voyage, evaluate } from './long-roleplay.js';

for (const length of [1000, 2500, 5000]) {
    for (const structured of [false, true]) {
        const fixture = voyage(length, structured);
        for (const recall of [600, 1200, 2600]) {
            const groups = {};
            let tokens = 0, staleOnly = 0, mixed = 0;
            for (const question of fixture.probes) {
                const result = evaluate(fixture, question, recall);
                const group = groups[question.group] ??= { hits: 0, total: 0 };
                group.hits += result.hit;
                group.total++;
                tokens += result.report.tokens;
                staleOnly += result.staleOnly;
                mixed += result.mixed;
            }
            const hits = Object.fromEntries(Object.entries(groups).map(([name, g]) => [name, g.hits + '/' + g.total]));
            console.log(JSON.stringify({ messages: length, structured, recall, hits, staleOnly, mixed,
                meanEstimatedTokens: Math.round(tokens / fixture.probes.length) }));
        }
    }
}
