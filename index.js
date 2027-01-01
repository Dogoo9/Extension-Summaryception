// Summaryception 8 · SillyTavern browser entry point · AGPL-3.0
import { Engine } from './engine.js';
import { bindUI } from './ui.js';
import { checkpoint } from './memory.js';
import { markdown } from './story.js';

const engine = new Engine(() => SillyTavern.getContext());
let active = false;

function commands(ctx) {
    if (!ctx.SlashCommandParser?.addCommandObject || !ctx.SlashCommand?.fromProps) return;
    const add = (name, helpString, callback) => ctx.SlashCommandParser.addCommandObject(
        ctx.SlashCommand.fromProps({ name, helpString, callback }));
    add('sc-status', 'Show memory status for this chat', () => {
        const t = engine.target();
        if (!t) return 'No chat open.';
        const status = !t.config.enabled ? 'Disabled' : t.config.paused ? 'Paused' : 'Active';
        return status + ' · ' + t.bank.hashes.length + ' messages processed · ' + (engine.report?.tokens || 0) + ' memory tokens';
    });
    add('sc-preview', 'Show the current story', () => {
        const t = engine.target();
        return t ? markdown(checkpoint(t.bank)) : '';
    });
    add('sc-injected', 'Show registered memory', () => engine.context().extensionPrompts?.summaryception?.value || '');
    add('sc-db', 'Open the story editor and history', () => {
        document.getElementById('sc_view_database')?.click();
        return '';
    });
}

export async function onActivate() {
    if (active) return;
    active = true;
    const ctx = engine.context();
    const html = await ctx.renderExtensionTemplateAsync('third-party/Extension-Summaryception', 'settings', {});
    const container = document.getElementById('extensions_settings2');
    if (!active) return;
    container.insertAdjacentHTML('beforeend', html);
    globalThis.summaryception_recall = (coreChat, maxSize, abort, type) => engine.intercept(coreChat, maxSize, type, abort);
    globalThis.SummaryceptionMemory = Object.freeze({ promptBudget: core => engine.promptBudget(core) });
    bindUI(engine, container.querySelector('.sc-settings'));
    const types = ctx.eventTypes || ctx.event_types;
    const on = (name, fn) => { if (types[name]) ctx.eventSource.on(types[name], (...args) => active && fn(...args)); };
    on('APP_READY', () => engine.activate());
    on('CHAT_CHANGED', () => engine.activate());
    on('GENERATION_AFTER_COMMANDS', (_type, _options, dry) => {
        if (!dry) engine.beforeGeneration();
    });
    on('GROUP_WRAPPER_STARTED', () => engine.groupStarted());
    on('GROUP_WRAPPER_FINISHED', () => engine.groupFinished());
    on('MESSAGE_RECEIVED', (_, type) => engine.received(type));
    on('GENERATE_AFTER_DATA', (data, dryRun) => engine.inspect(data, dryRun));
    for (const name of ['MESSAGE_EDITED', 'MESSAGE_UPDATED', 'MESSAGE_SWIPED', 'MESSAGE_SWIPE_DELETED', 'MESSAGE_DELETED', 'MESSAGE_SENT']) {
        on(name, () => engine.preview());
    }
    engine.activate();
    commands(ctx);
}

export async function onDisable() {
    active = false;
    delete globalThis.summaryception_recall;
    delete globalThis.SummaryceptionMemory;
    await engine.shutdown();
}
