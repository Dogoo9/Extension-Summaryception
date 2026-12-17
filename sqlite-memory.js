// Per-user server plugin requests. Keep explicit backups separate from autosaves.
import { captureMemoryTarget, targetIsCurrent } from './run.js';

let writeQueue = Promise.resolve();
const lastWrite = new WeakMap();

async function sqliteFacts(target, rows, automatic = false) {
    const ctx = SillyTavern.getContext();
    const chat = ctx.chatId ?? ctx.getCurrentChatId?.();
    if (!chat) throw new Error('Open a saved chat first.');
    const owner = ctx.groupId != null ? ['group', ctx.groupId] : ['card', ctx.characters[ctx.characterId]?.avatar];
    if (owner[1] == null) throw new Error('Missing chat owner.');
    const bank = JSON.stringify(automatic ? [owner, chat, target.key, 'auto'] : [owner, chat, target.key]);
    const body = JSON.stringify({ bank, rows, snapshot: true, hashes: rows ? target.store.factHashes : undefined });
    const headers = ctx.getRequestHeaders();
    const send = async () => {
        const response = await fetch('/api/plugins/summaryception-memory/facts', {
            method: 'POST', headers, body, signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw new Error('SQLite unavailable. Check the server plugin and restart SillyTavern.');
        return response.json();
    };
    const job = writeQueue.then(send);
    writeQueue = job.catch(() => {});
    return job;
}

function autoSaveMemory() {
    const target = captureMemoryTarget();
    const { store } = target;
    if (!store.autoSQLite || !targetIsCurrent(target)) return;
    const fingerprint = JSON.stringify([target.key, SillyTavern.getContext().chatId, store.facts, store.factHashes]);
    if (lastWrite.get(store) === fingerprint) return;
    lastWrite.set(store, fingerprint);
    void sqliteFacts(target, store.facts, true).catch(error => {
        if (lastWrite.get(store) !== fingerprint) return;
        lastWrite.delete(store);
        if (targetIsCurrent(target)) toastr.warning('Saved in chat. SQLite autosave failed: ' + error.message);
    });
}

export { sqliteFacts, autoSaveMemory };
