// Legacy 5.x server plugin for existing installations. AGPL-3.0
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

const FACT_LIMIT = 500;
const factKinds = ['Fact', 'Character anchor', 'Relationship', 'Belief', 'Promise', 'Event', 'Location', 'Inventory', 'Injury', 'Secret', 'Open thread', 'Development'];

function validFacts(rows) {
    return Array.isArray(rows) && rows.length <= FACT_LIMIT && rows.every(row =>
        factKinds.includes(row?.kind) && typeof row.active === 'boolean'
        && (row.slot == null || (typeof row.slot === 'string' && row.slot.length <= 150))
        && (row.locked == null || typeof row.locked === 'boolean')
        && [row.subject, row.text].every(value => typeof value === 'string' && value.trim() && value.length <= 1000)
        && (row.source == null || (Number.isSafeInteger(row.source.start) && row.source.start >= 0
            && Array.isArray(row.source.hashes) && row.source.hashes.length > 0 && row.source.hashes.length <= 40
            && row.source.hashes.every(hash => typeof hash === 'string' && /^[a-z0-9]+\.[a-z0-9]+$/.test(hash)))));
}

export const info = { id: 'summaryception-memory', name: 'Summaryception', description: 'Per-user structured memory backups' };

export function init(router) {
    router.post('/facts', (req, res) => {
        const root = req.user?.directories?.root;
        if (!root) return res.sendStatus(403);
        const { bank, rows, hashes = [], snapshot } = req.body || {};
        if (!Array.isArray(hashes) || !hashes.every(h => typeof h === 'string' && /^[a-z0-9]+\.[a-z0-9]+$/.test(h))
            || typeof bank !== 'string' || !bank || bank.length > 4096 || (rows !== undefined && !validFacts(rows))) {
            return res.sendStatus(400);
        }
        const db = new DatabaseSync(join(root, 'summaryception.sqlite3'));
        try {
            db.exec(`CREATE TABLE IF NOT EXISTS facts (
                bank TEXT, position INTEGER, kind TEXT, subject TEXT, detail TEXT,
                active INTEGER, source TEXT, PRIMARY KEY(bank, position))`);
            db.exec('CREATE TABLE IF NOT EXISTS checkpoints (bank TEXT PRIMARY KEY, hashes TEXT, properties TEXT)');
            if (rows !== undefined) {
                db.exec('BEGIN IMMEDIATE');
                const add = db.prepare('INSERT INTO facts VALUES (?, ?, ?, ?, ?, ?, ?)');
                db.prepare('DELETE FROM facts WHERE bank = ?').run(bank);
                rows.forEach((row, i) => add.run(bank, i, row.kind, row.subject, row.text,
                    Number(row.active), JSON.stringify(row.source ?? null)));
                const properties = rows.map(({ slot, locked }) => ({ slot, locked }));
                db.prepare('INSERT OR REPLACE INTO checkpoints VALUES (?, ?, ?)').run(bank,
                    JSON.stringify(hashes), JSON.stringify(properties));
                db.exec('COMMIT');
                return res.json({ saved: rows.length });
            }
            const records = db.prepare('SELECT * FROM facts WHERE bank = ? ORDER BY position').all(bank);
            const checkpoint = db.prepare('SELECT * FROM checkpoints WHERE bank = ?').get(bank);
            const properties = JSON.parse(checkpoint?.properties || '[]');
            const restored = records.map((row, i) => ({
                ...properties[i],
                kind: row.kind, subject: row.subject, text: row.detail,
                active: Boolean(row.active), source: JSON.parse(row.source),
            }));
            return res.json(snapshot ? { rows: restored, hashes: JSON.parse(checkpoint?.hashes || '[]') } : restored);
        } finally {
            db.close();
        }
    });
}
