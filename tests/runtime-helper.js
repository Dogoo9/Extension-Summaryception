import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import jquery from 'jquery';
import * as sources from '../source-signatures.js';
import * as budget from '../memory-budget.js';
import * as names from '../name-check.js';

export function runtime(settings = {}, includeInit = false, vectorBridge = undefined) {
    const dom = new JSDOM(readFileSync(new URL('../settings.html', import.meta.url), 'utf8'), { url: 'https://sillytavern.local/' });
    const $ = jquery(dom.window);
    const requests = [], hides = [], messages = [];
    let respond = async () => 'Summary.';
    const events = new Map();
    const eventTypes = Object.fromEntries(['GENERATE_AFTER_DATA', 'MESSAGE_SENT', 'MESSAGE_RECEIVED', 'CHAT_CHANGED', 'GENERATION_STARTED', 'APP_READY', 'MESSAGE_EDITED', 'MESSAGE_UPDATED', 'MESSAGE_SWIPED', 'MESSAGE_SWIPE_DELETED', 'MESSAGE_DELETED', 'CHARACTER_MESSAGE_RENDERED'].map(name => [name, name]));
    let ctx = {
        chat: [], chatMetadata: {}, extensionSettings: {}, characterId: 0,
        characters: [{ name: 'Mara', avatar: 'mara.png' }, { name: 'Ivo', avatar: 'ivo.png' }],
        name1: 'Alex', name2: 'Mara', extensionPrompts: {},
        eventTypes, eventSource: { on(name, callback) { if (!events.has(name)) events.set(name, []); events.get(name).push(callback); }, async emit(name, ...args) { for (const callback of events.get(name) || []) await callback(...args); } },
        renderExtensionTemplateAsync: async () => '',
        saveSettingsDebounced() {}, async saveMetadata() {}, async saveChat() {},
        setExtensionPrompt(name, value, position, depth, scan, role) { ctx.extensionPrompts[name] = { value, position, depth, scan, role }; },
        async executeSlashCommandsWithOptions(command) {
            hides.push(command);
            // Like SillyTavern's /hide and /unhide: one index or an a-b range; only is_system changes.
            const [start, end = start] = command.split(' ')[1].split('-').map(Number);
            for (let index = start; index <= end; index++) {
                const m = ctx.chat[index];
                if (m) m.is_system = command.startsWith('/hide');
            }
        },
        ConnectionManagerRequestService: { handleDropdown() {} },
    };
    const toaster = Object.fromEntries(['info', 'warning', 'error', 'success'].map(type => [type, text => {
        messages.push({ type, text }); return $('<div><div class="toast-message"></div></div>');
    }])); toaster.clear = () => {};
    const globals = {
        ...sources, ...budget, ...names, $, document: dom.window.document, navigator: dom.window.navigator,
        Option: dom.window.Option, Blob, URL, crypto, AbortController, AbortSignal, DOMException, performance,
        structuredClone, setTimeout, clearTimeout, console: { log() {}, warn() {}, error() {} },
        confirm: () => true, prompt: () => 'Test profile', toastr: toaster,
        VectHareSummaryIndex: vectorBridge,
        SillyTavern: { getContext: () => ctx },
        sendSummarizerRequest: async (...args) => { requests.push(args); return respond(...args); },
        fetchOllamaModels: async () => [], testOpenAIConnection: async () => ({ success: true }),
        populateProfileDropdown: () => true, getConnectionDisplayName: () => 'Test',
        fetch: async () => ({ ok: true, json: async () => [] }),
    };
    // The extension is split into ES modules. Evaluate them as one script (in
    // dependency order, imports/exports removed) so tests can reach internals.
    const modules = ['constants', 'state', 'settings', 'util', 'store', 'ghosting', 'passages', 'run', 'prompt-toggles', 'summarize', 'scene-state', 'semantic-recall', 'facts', 'sqlite-memory', 'auto-memory', 'injection', 'events', 'facts-ui', 'notebook', 'memory-db-ui', 'settings-ui', 'connection-ui', 'index'];
    let code = modules.map(name => readFileSync(new URL(`../${name}.js`, import.meta.url), 'utf8')
        .replace(/import\s*\{[\s\S]*?\}\s*from\s*['"][^'"]+['"];\s*/g, '')
        .replace(/^export\s*\{[\s\S]*?\};\s*$/m, '')).join('\n');
    code = includeInit ? code.replace('(async function init()', 'globalThis.initPromise = (async function init()') : code.split('(async function init()')[0];
    vm.createContext(globals);
    vm.runInContext(code + '\nglobalThis.api = { recallSummaries, showMemoryDatabaseModal, getSettings, getChatStore, getAllMemoryStores, getCharacterMemoryKey, getAssistantTurns, normalizeChatStore, maybeSummarizeTurns, summarizeOneBatch, runCatchup, maybePromoteLayer, beginSummarization, finishSummarization, abortSummarization, buildFullContext, assembleSummaryBlock, updateInjection, onGenerationStarted, onSourceMessageChanged, onMessageReceived, reconcileMemorySources, repairIfBranched, activateCharacterMemoryStore, validateMemoryImport, clearActiveMemory, bindUIEvents, initConnectionUI, updateUI, cleanSummarizerOutput, captureMemoryTarget, targetIsCurrent, onChatChanged, invalidateContextCache, regenerateSnippets, refreshSceneState, editSceneState, sceneStateInput, getMemoryAssemblyOptions, truncateMemoryStore, updateInjectionDebugOverlay, testCurrentConnectionHandler, isMemoryRunning: () => state.isSummarizing };', globals);
    const api = globals.api;
    Object.assign(api.getSettings(), { separateMemoryByCharacterCard: false, verbatimTurns: 2, turnsPerSummary: 3, connectionSource: 'completion', ...settings });
    const click = async (id, event = 'click') => {
        const element = dom.window.document.getElementById(id);
        const handlers = $._data(element, 'events')?.[event] || [];
        for (const handler of handlers) await handler.handler.call(element, { target: element, preventDefault() {} });
    };
    const addTurns = (count, start = 0) => {
        for (let i = start; i < start + count; i++) ctx.chat.push({ is_user: true, name: 'Alex', mes: `Player action ${i}` }, { is_user: false, name: 'Mara', mes: `Reply ${i}` });
    };
    return { setFetch: fn => { globals.fetch = fn; }, api, $, dom, ctx, requests, hides, messages, click, addTurns, events, ready: globals.initPromise,
        respond: fn => { respond = fn; }, switchContext: value => { ctx = value; } };
}
