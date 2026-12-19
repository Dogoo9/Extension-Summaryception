import { initial } from '../bench/scenes.js';
import { settings } from '../settings.js';

export const reply = '## Event\nMara hid the brass key.\n## Scene\nAt North Quay.\n## Possessions\nKey in teapot.\n## End';

export function context(options = {}) {
    const callbacks = new Map();
    const ctx = {
        chat: structuredClone(initial), chatId: 'first', chatMetadata: {}, maxContext: 65536,
        characters: [{ avatar: 'Mara.png' }, { avatar: 'Ivo.png' }], characterId: 0,
        extensionPrompts: {}, extensionSettings: {}, calls: [], saves: 0,
        getCurrentChatId: () => ctx.chatId,
        setExtensionPrompt(name, value, position, depth, scan, role) {
            ctx.extensionPrompts[name] = { value, position, depth, scan, role };
        },
        async getTokenCountAsync(text) { return Math.ceil(text.length / 4); },
        async generateRaw(data) { ctx.calls.push(data); return reply; },
        saveSettingsDebounced() {},
        async saveMetadata() { ctx.saves++; },
        getRequestHeaders: () => ({ 'X-CSRF-Token': 'local-only' }),
        eventTypes: new Proxy({}, { get: (t, k) => k }),
        eventSource: {
            on(name, fn) { callbacks.set(name, fn); },
            emit(name, ...args) { return callbacks.get(name)?.(...args); },
        },
    };
    Object.assign(settings(ctx), options);
    return ctx;
}

export function core(chat) {
    return chat.filter(m => !m.is_system).map((m, index) => ({ ...m, index }));
}
