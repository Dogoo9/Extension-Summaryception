// Message ownership survives chat saves. SillyTavern's is_system applies to
// the whole message while its extra object belongs to the selected swipe.
import { eligible, signature } from './memory.js';

const ownedSwipes = new WeakMap();

/**
 * Shared by physical ghosting and the prompt-copy fallback.
 * @param {ChatMessage} message
 * @returns {boolean}
 */
export function canGhost(message) {
    if (!eligible(message)) return false;
    const extra = message.extra;
    if (extra != null && (typeof extra !== 'object' || Array.isArray(extra))) return false;
    if (Boolean(message.is_system) !== (extra?.sc_ghosted === true)) return false;
    return !extra?.sc_unhidden && !extra?.isSmallSys && !extra?.swipe_tool_calls?.length
        && !extra?.file && !extra?.files?.length && !extra?.media?.length
        && !extra?.image && !extra?.image_swipes?.length && !extra?.video;
}

function coverage(bank, chat) {
    const hashes = bank?.hashes;
    if (!Array.isArray(hashes) || !hashes.length || hashes.length > chat.length) return null;
    if (hashes.some((h, i) => h && (!chat[i] || h !== signature(chat[i])))) return null;

    // Even a restored or shortened chat must keep its latest two replies.
    let end = chat.length;
    let replies = 0;
    while (end && replies < 2) {
        const m = chat[--end];
        if (eligible(m) && !m.is_user) replies++;
    }
    const mask = new Uint8Array(Math.min(end, hashes.length));
    const { events = [], legacy = [] } = bank;
    if (!Array.isArray(events) || !Array.isArray(legacy)) return null;
    for (const row of [...events, ...legacy]) {
        const { from, to, text, record } = row ?? {};
        if (record || typeof text !== 'string' || !text.trim() || !Number.isInteger(from) || !Number.isInteger(to)) continue;
        if (from >= 0 && from <= to && to < hashes.length) mask.fill(1, from, to + 1);
    }
    return mask;
}

/**
 * Apply only the coverage of a registered memory block. Passing null releases
 * owned flags. The engine saves the flags together with the chat metadata.
 * @param {object} ctx SillyTavern context for the active chat
 * @param {object|null} bank Validated memory bank or null
 * @returns {number} Number of messages currently ghosted by Summaryception
 */
export function syncGhosts(ctx, bank) {
    const chat = ctx?.chat;
    if (!Array.isArray(chat)) return 0;
    if (ctx.chatId && ctx.getCurrentChatId && ctx.chatId !== ctx.getCurrentChatId()) return 0;
    const mask = coverage(bank, chat);
    const changed = new Set();
    let count = 0;
    for (let i = 0; i < chat.length; i++) {
        const m = chat[i];
        if (!m) continue;
        const swipe = Number.isInteger(m.swipe_id) ? m.swipe_info?.[m.swipe_id] : null;
        const syncSwipe = swipe && typeof swipe === 'object' && (swipe.extra == null || typeof swipe.extra === 'object');
        const owned = m.extra?.sc_ghosted === true;
        if (mask?.[i] && bank.hashes[i] && canGhost(m)) {
            if (!owned) {
                (m.extra ??= {}).sc_ghosted = true;
                m.is_system = true;
                changed.add(i);
            }
            if (syncSwipe && swipe.extra?.sc_ghosted !== true) (swipe.extra ??= {}).sc_ghosted = true;
            ownedSwipes.set(m, m.swipe_id);
            count++;
        } else if (owned || (ownedSwipes.has(m) && ownedSwipes.get(m) !== m.swipe_id)) {
            if (!m.is_system && owned) {
                // /unhide changes only is_system. Respect that choice on future prompts.
                m.extra.sc_unhidden = true;
                if (syncSwipe) (swipe.extra ??= {}).sc_unhidden = true;
            } else if (m.is_system && !m.is_hidden && !m.extra?.tool_invocations && !m.extra?.isSmallSys) {
                m.is_system = false;
                changed.add(i);
            }
            if (owned) delete m.extra.sc_ghosted;
            if (Array.isArray(m.swipe_info)) {
                for (const info of m.swipe_info) delete info?.extra?.sc_ghosted;
            }
            ownedSwipes.delete(m);
        }
    }
    if (changed.size) {
        // Only a small part of a long chat may be rendered.
        for (const el of globalThis.document?.querySelectorAll?.('#chat .mes[mesid]') ?? []) {
            const i = Number(el.getAttribute('mesid'));
            if (changed.has(i)) el.setAttribute('is_system', String(chat[i].is_system));
        }
        if (changed.has(chat.length - 1)) ctx.swipe?.refresh?.();
    }
    return count;
}
