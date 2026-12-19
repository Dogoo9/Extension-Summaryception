import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('SQLite isolates banks, rejects malformed replacements and clears snapshots', async t => {
    if (!process.getBuiltinModule?.('node:sqlite')) return t.skip('Requires node:sqlite');
    const { init } = await import('../summaryception-memory.mjs');
    const root = mkdtempSync(join(tmpdir(), 'sc-test-'));
    t.after(() => rmSync(root, { recursive: true }));
    let request;
    init({ post(path, fn) {
        request = (bank, rows) => fn({ body: { bank, rows }, user: { directories: { root } } },
            { json: data => data, sendStatus: code => code });
    } });
    const rows = [{ kind: 'Promise', subject: 'Mara', text: "Don't leave", active: false, source: null }];
    assert.equal(request('a', rows).saved, 1);
    assert.equal(request('a', [{}]), 400);
    assert.deepEqual(request('b'), []);
    assert.deepEqual(request('a'), rows);
    request('a', []);
    assert.deepEqual(request('a'), []);
});
