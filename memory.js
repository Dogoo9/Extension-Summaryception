// Append-only event history. Checkpoints contain only the sections that changed.
// A branch can be replayed up to any intact event without another model call.
import { currentStory, validateLayers } from './layers.js';
import { t } from './translate.js';
import { namespace, settings } from './settings.js';
import { messageSignature, firstSourceChange } from './source-signatures.js';
import { sections } from './story.js';

export function eligible(m) {
    return !!m && (!m.is_system || m.extra?.sc_ghosted === true) && !m.is_hidden &&
        !m.extra?.tool_invocations && typeof m.mes === 'string' && !!m.mes.trim();
}

export function signature(m) {
    return (eligible(m) ? 'v' : 'h') + messageSignature(m);
}

export function speaker(m) {
    return m.name || (m.is_user ? 'Player' : 'Assistant');
}

export function passage(chat, from, to) {
    const lines = [];
    for (let i = from; i <= to; i++) {
        if (eligible(chat[i])) lines.push(`[${i}] ${speaker(chat[i])}: ${chat[i].mes.trim()}`);
    }
    return lines.join('\n');
}

export function identity(ctx) {
    const card = ctx.character || ctx.characters?.[ctx.characterId];
    const stable = card?.uuid || card?.character_uuid || card?.id || card?.data?.uuid
        || card?.data?.character_uuid || card?.data?.id || card?.data?.extensions?.sillytavern?.id;
    let avatar = card?.avatar || card?.data?.avatar || '';
    try { avatar = decodeURIComponent(avatar); } catch { /* literal filename */ }
    avatar = avatar.replace(/\\/g, '/').split('/').pop().trim().toLowerCase();
    const key = stable ? 'character:stable:' + encodeURIComponent(stable)
        : avatar ? 'character:file:' + encodeURIComponent(avatar)
            : ctx.characterId != null ? 'character:session:' + ctx.characterId : 'character:unknown';
    return { key, avatar };
}

export function bankKey(ctx) {
    if (!settings(ctx).perCard) return 'chat';
    // ST changes characterId for each speaker. The idle v6 group bank is
    // already scoped to this group's chat metadata, including its branches.
    if (ctx.groupId != null) return 'character:unknown';
    return identity(ctx).key;
}

export function blank() {
    return { version: 8, pinned: '', hashes: [], events: [], legacy: [] };
}

export function checkpoint(bank, actor) {
    return currentStory(bank, actor);
}

function priorBank(ctx, key) {
    const root = ctx.chatMetadata.summaryception;
    if (!root?.memories) {
        // A pre-card bank belongs to the first card which adopts it.
        if (root && key !== 'chat') {
            const owner = ctx.chatMetadata[namespace].legacyOwner ??= key;
            if (owner !== key) return null;
        }
        return root;
    }
    if (key === 'chat') return root.sharedMemory || root.memories[root.activeMemoryKey];
    if (root.memories[key]) return root.memories[key];
    const { avatar } = identity(ctx);
    const aliases = Object.keys(root.memories).filter(k => {
        const a = root.memoryAttachments?.[k];
        return avatar && /^character:\d+$/.test(k) && (a?.avatarFilename || a?.characterAvatar || '').toLowerCase() === avatar;
    });
    return aliases.length === 1 ? root.memories[aliases[0]] : null;
}

// A v5 bank is never modified. Its archive, unmerged summaries, current records
// and notebook are independently usable even if a parent summary lost detail.
export function migrate(old, chat) {
    const bank = blank();
    if (!old) return bank;
    bank.pinned = String(old.notebookMarkdown || '').trim();
    const dirty = firstSourceChange(old.sourceSignatures || [], chat);
    const cutoff = Math.min(old.summarizedUpTo ?? -1, chat.length - 1, dirty < 0 ? Infinity : dirty - 1);
    const active = (old.layers || []).flat();
    const spans = [];
    for (const item of [...active, ...(old.archive || [])]) {
        const text = (typeof item === 'string' ? item : item?.text)?.trim();
        if (!text) continue;
        const [from, to] = item.turnRange || [null, null];
        if (to != null && (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from > to || to > cutoff)) continue;
        if (to != null && chat.slice(from, to + 1).some(m => m.is_hidden || (m.is_system && m.extra?.sc_ghosted !== true))) continue;
        if (to == null && (dirty >= 0 || old.summarizedUpTo >= chat.length)) continue;
        bank.legacy.push({ from, to, text, pinned: !!item.pinned });
        if (to != null && active.includes(item)) spans.push([from, to]);
    }
    // Only suppress originals with known coverage. Unranged notes remain searchable.
    spans.sort((a, b) => a[0] - b[0]);
    for (const [from, to] of spans) {
        if (bank.hashes.length && from > bank.hashes.length) break;
        while (bank.hashes.length < from) bank.hashes.push(null); // previously skipped backlog
        for (let i = from; i <= to; i++) bank.hashes[i] = signature(chat[i]);
    }
    const state = old.stateHistory?.findLast(x => x.through <= cutoff && x.text?.trim());
    if (state && state.through < bank.hashes.length) {
        bank.events.push({ from: 0, to: state.through, changes: { Scene: state.text.trim() }, migrated: true });
    }
    const latest = new Map();
    for (const row of old.facts || []) {
        if (row.source && !row.source.hashes?.every((hash, i) => {
            const m = chat[row.source.start + i];
            return eligible(m) && hash === messageSignature(m);
        })) continue;
        const key = JSON.stringify([row.kind, row.subject, row.slot || row.text].map(s => String(s).trim().toLowerCase()));
        if (!latest.get(key)?.locked || row.locked) latest.set(key, row);
    }
    for (const row of latest.values()) {
        if (!row.active) continue;
        const text = `[${row.kind}] ${row.subject} — ${row.text}`;
        if (row.locked && !row.source) bank.pinned = [bank.pinned, text].filter(Boolean).join('\n');
        else {
            const from = row.source?.start ?? null;
            const to = from === null ? null : from + row.source.hashes.length - 1;
            bank.legacy.push({ from, to, text, record: true, source: row.source?.hashes });
        }
    }
    return bank;
}

export function getBank(ctx) {
    const root = ctx.chatMetadata[namespace] ??= { banks: {} };
    const key = bankKey(ctx);
    return root.banks[key] ??= migrate(priorBank(ctx, key), ctx.chat);
}

export function rewind(bank, index) {
    // Drop a whole compaction if even its final message changed.
    const event = bank.events.find(e => e.text && e.to >= index);
    let cut = Math.min(index, event?.from ?? index);
    // A promoted 5.x summary can span several archived children.
    for (const row of bank.legacy.filter(e => !e.record && e.to != null).sort((a, b) => b.from - a.from)) {
        if (row.from < cut && row.to >= cut) cut = row.from;
    }
    bank.hashes.length = Math.min(bank.hashes.length, cut);
    bank.events = bank.events.filter(e => e.to < cut);
    bank.legacy = bank.legacy.filter(row => row.to != null && row.to < cut);
}

export function repair(bank, chat) {
    const dirty = bank.hashes.findIndex((hash, i) => i >= chat.length || (hash && hash !== signature(chat[i])));
    if (dirty >= 0) rewind(bank, dirty);
    const valid = bank.legacy.filter(row => !row.source || row.source.every((hash, i) => {
        const msg = chat[row.from + i];
        return eligible(msg) && messageSignature(msg) === hash;
    }));
    if (valid.length === bank.legacy.length) return dirty >= 0;
    bank.legacy = valid;
    return true;
}

export function edit(bank, pinned, story, amendments = []) {
    const to = bank.hashes.length - 1;
    const events = bank.events.slice();
    const before = checkpoint(bank);
    const changes = {};
    if (events.at(-1)?.edited && events.at(-1).to === to) {
        const previous = events.pop();
        amendments = [...(previous.amendments || []), ...amendments];
        Object.assign(changes, previous.changes);
    }
    // Copying an unchanged section would reassign its world and audience
    // when switching between a shared timeline and separate worlds.
    for (const key of sections) {
        const value = story[key] || '';
        if (value !== (before[key] || '').trim()) changes[key] = value;
    }
    const entry = { from: to, to, changes, edited: true };
    if (amendments.length) entry.amendments = amendments;
    validateLayers(entry, bank.hashes);
    events.push(entry);
    return { ...bank, version: 8, events, pinned: pinned.trim() };
}

export function validateImport(data, chat) {
    if (![6, 7, 8].includes(data?.version) || typeof data.pinned !== 'string' || !Array.isArray(data.hashes)
        || (data.singleWorld !== undefined && typeof data.singleWorld !== 'boolean')
        || !Array.isArray(data.events) || !Array.isArray(data.legacy)) throw new Error(t`Select a Summaryception 6, 7 or 8 backup.`);
    if (data.hashes.length > chat.length || data.hashes.some((h, i) => h !== null && h !== signature(chat[i]))) {
        throw new Error('The backup belongs to a different history. Import Markdown instead.');
    }
    let last = -1;
    for (const e of data.events) {
        if (!e || !Number.isInteger(e.to) || !Number.isInteger(e.from) || e.from < -1 || e.to < last || e.to < e.from
            || e.to >= data.hashes.length || (e.text != null && typeof e.text !== 'string')
            || (e.text != null && e.from < 0) || !e.changes || typeof e.changes !== 'object' || Array.isArray(e.changes) || Object.entries(e.changes).some(([k, v]) => !sections.includes(k) || typeof v !== 'string')) {
            throw new Error('Invalid event or checkpoint.');
        }
        validateLayers(e, data.hashes);
        last = e.to;
    }
    if (data.hashes.length && data.hashes.at(-1) === null) throw new Error('Invalid source cursor.');
    if (data.legacy.some(e => typeof e?.text !== 'string' || (e.to != null && (!Number.isInteger(e.from)
        || !Number.isInteger(e.to) || e.from < 0 || e.to < e.from || e.to >= chat.length))
        || (e.source != null && !Array.isArray(e.source)))) throw new Error('Invalid imported history.');
    const covered = new Set();
    for (const entry of [...data.events, ...data.legacy]) {
        if (entry.record || !entry.text?.trim() || entry.to == null) continue;
        for (let i = entry.from; i <= entry.to; i++) covered.add(i);
    }
    if (data.hashes.some((hash, i) => hash && !covered.has(i))) throw new Error('Missing source events.');
    return { version: 8, pinned: data.pinned, hashes: data.hashes, events: data.events, legacy: data.legacy,
        ...(data.singleWorld && { singleWorld: true }) };
}
