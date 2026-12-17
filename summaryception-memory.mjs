// Optional SillyTavern server plugin. Install by symlink. AGPL-3.0
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { validFacts } from './facts.js';

export const info = { id: 'summaryception-memory', name: 'Summaryception', description: 'Per-user structured memory backups' };

export function init(router) {
    router.post('/facts', (req, res) => {
        const root = req.user?.directories?.root;
        if (!root) return res.sendStatus(403);
        const { bank, rows } = req.body || {};
        if (typeof bank !== 'string' || !bank || bank.length > 4096 || (rows !== undefined && !validFacts(rows))) {
            return res.sendStatus(400);
        }
        const db = new DatabaseSync(join(root, 'summaryception.sqlite3'));
        try {
            db.exec(`CREATE TABLE IF NOT EXISTS facts (
                bank TEXT, position INTEGER, kind TEXT, subject TEXT, detail TEXT,
                active INTEGER, source TEXT, PRIMARY KEY(bank, position))`);
            if (rows !== undefined) {
                db.exec('BEGIN IMMEDIATE');
                const add = db.prepare('INSERT INTO facts VALUES (?, ?, ?, ?, ?, ?, ?)');
                db.prepare('DELETE FROM facts WHERE bank = ?').run(bank);
                rows.forEach((row, i) => add.run(bank, i, row.kind, row.subject, row.text,
                    Number(row.active), JSON.stringify(row.source ?? null)));
                db.exec('COMMIT');
                return res.json({ saved: rows.length });
            }
            const records = db.prepare('SELECT * FROM facts WHERE bank = ? ORDER BY position').all(bank);
            return res.json(records.map(row => ({
                kind: row.kind, subject: row.subject, text: row.detail,
                active: Boolean(row.active), source: JSON.parse(row.source),
            })));
        } finally {
            db.close();
        }
    });
}
