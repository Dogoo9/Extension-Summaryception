import { factEntries } from './facts.js';
/**
 * Summaryception — budgeted memory block and registration with setExtensionPrompt
 * AGPL-3.0
 */

import { rankSemanticMatches, refreshSemanticRecall } from './semantic-recall.js';
import {
    assembleBudgetedMemory,
    createMeter,
    memoryLimits,
    focusFacts,
    rankKeywordMatches,
    assembleBudgetedMemoryAsync,
} from './memory-budget.js';
import {
    EXTENSION_PROMPT_ROLES,
    EXTENSION_PROMPT_TYPES,
    INJECTION_POSITION_LABELS,
    LOG_PREFIX,
    MODULE_NAME,
    TUNING,
    defaultSettings,
} from './constants.js';
import {
    state,
} from './state.js';
import {
    getSettings,
    log,
    saveSettings,
} from './settings.js';
import {
    getChatStore,
    injectionReports,
    saveChatStore,
    snippetText,
} from './store.js';
import {
    reconcileMemorySources,
} from './ghosting.js';
import {
    estimateTokens,
    updateInjectionInspector,
} from './settings-ui.js';
import {
    sceneStateInjectionText,
} from './scene-state.js';
import {
    captureMemoryTarget,
    captureTransaction,
    transactionIsCurrent,
} from './run.js';

function getMemoryAssemblyOptions() {
    const s = getSettings();
    const store = getChatStore();
    const snippets = [];
    for (let i = store.layers.length - 1; i >= 0; i--) snippets.push(...(store.layers[i] || []));
    const deepest = store.layers.findLastIndex(layer => layer?.length);
    const canonicalCount = deepest >= 0 ? store.layers[deepest].length : 0;
    // Keep previews local. Older ST tokenizers can make synchronous HTTP
    // requests for each candidate. Measure the assembled block on generation.
    const { chat, maxContext } = SillyTavern.getContext();
    const meter = createMeter(memoryLimits(s, maxContext));
    const narrative = snippets.map((sn, order) => ({
        id: sn.id, text: snippetText(sn), order, pinned: Boolean(sn.pinned), canonical: order < canonicalCount,
    }));
    const facts = factEntries(store, chat);
    const query = (s.keywordRecall || s.compactRP)
        ? chat?.findLast(msg => msg.is_user && !msg.is_system && !msg.is_hidden)?.mes : '';
    if (query) rankKeywordMatches(narrative, query);
    if (s.compactRP && query) rankKeywordMatches(facts, query);
    rankSemanticMatches([...narrative, ...facts], store);
    narrative.push(...(s.compactRP ? focusFacts(facts, query, chat) : facts));
    const notes = store.notebookMarkdown.trim();
    if (notes) narrative.unshift({
        text: `<reference_notes>\n${notes}\n</reference_notes>`, order: -1, notebook: true,
    });
    // The current-state block goes first and is chosen before any snippet.
    const stateText = sceneStateInjectionText(store, meter);
    if (stateText) narrative.unshift({ text: stateText, order: -2, pinned: true, state: true });
    return {
        narrative, compact: Boolean(s.compactRP), activeFactCount: facts.length,
        template: s.injectionTemplate || defaultSettings.injectionTemplate,
        meter,
    };
}

// Re-rendering a message (including deletion during regeneration) must
// not overwrite a measured selection with a fresh character estimate.
function currentInjectionReport() {
    const options = getMemoryAssemblyOptions();
    const measured = injectionReports.get(getChatStore());
    if (measured && measured.key === JSON.stringify(options)) return measured.report;
    return assembleBudgetedMemory(options);
}

function assembleSummaryBlock() {
    return currentInjectionReport().text;
}

async function measureInjection() {
    const sequence = ++state.injectionMeasurementSequence;
    updateInjection();
    const ctx = SillyTavern.getContext();
    const tokenizer = typeof ctx.getTokenCountAsync === 'function' ? ctx.getTokenCountAsync : ctx.getTokenCount;
    if (!getSettings().enabled || typeof tokenizer !== 'function' || getSettings().contextBudgetUnit === 'characters') return;
    const target = captureMemoryTarget();
    const transaction = captureTransaction(target, target.store.summarizedUpTo);
    const options = getMemoryAssemblyOptions();
    const key = JSON.stringify(options);
    const configuration = injectionConfigurationKey();
    const report = await assembleBudgetedMemoryAsync(options, text => tokenizer.call(ctx, text));
    if (sequence !== state.injectionMeasurementSequence || !transactionIsCurrent(transaction)
        || configuration !== injectionConfigurationKey() || key !== JSON.stringify(getMemoryAssemblyOptions())) return;
    injectionReports.set(target.store, { key, report });
    setSummaryceptionExtensionPrompt(report.text, report);
}

function getInjectionPositionValue(position) {
    switch (position) {
        case 'in_chat':
            return EXTENSION_PROMPT_TYPES.IN_CHAT;
        case 'before_prompt':
            return EXTENSION_PROMPT_TYPES.BEFORE_PROMPT;
        case 'in_prompt':
        default:
            return EXTENSION_PROMPT_TYPES.IN_PROMPT;
    }
}

function getInjectionRoleValue(role) {
    return EXTENSION_PROMPT_ROLES[role] ?? EXTENSION_PROMPT_ROLES.system;
}

function getInjectionDepthValue(settings) {
    const parsed = Number(settings.injectionDepth);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
    return defaultSettings.injectionDepth;
}

function getInjectionDebugSummary(value, position, depth, scan, role) {
    return {
        chars: value?.length || 0,
        position,
        positionLabel: INJECTION_POSITION_LABELS[getSettings().injectionPosition] || 'Prompt',
        depth,
        scan,
        role,
        roleLabel: getSettings().injectionRole || 'system',
    };
}

function injectionConfigurationKey() {
    const s = getSettings();
    return JSON.stringify([s.enabled, s.contextBudget, s.contextBudgetUnit, s.injectionTemplate,
        s.injectionPosition, s.injectionDepth, s.injectionRole, s.injectionScan, s.keywordRecall, s.compactRP, s.stateBlockEnabled, s.stateBlockTokenLimit]);
}

// SillyTavern emits GENERATE_AFTER_DATA for both text and chat completions.
// Inspect locally without changing generation data or retaining the chat.
function checkAssembledPrompt(data, dryRun) {
    const report = state.registeredInjectionReport;
    if (dryRun || !report?.text || !getSettings().enabled) return;
    const prompt = data?.prompt;
    if (typeof prompt !== 'string' && !Array.isArray(prompt)) return;
    const normalize = text => text.replace(/\s+/gu, ' ').trim();
    const needle = normalize(report.text);
    if (!needle) return;
    const contents = typeof prompt === 'string' ? [prompt] : prompt.flatMap(message => {
        const parts = message?.content;
        return Array.isArray(parts) ? parts.map(part => part?.text) : [parts];
    });
    const found = contents.some(text => typeof text === 'string' && normalize(text).includes(needle));
    state.promptCheck = found ? 'Memory found in the last assembled prompt.'
        : 'No exact match in the last assembled prompt. Check Prompt Inspector for formatting changes or omissions. Try In Chat if your main prompt is disabled.';
    $('.sc-prompt-check').text(state.promptCheck);
    updateInjectionDebugOverlay();
}

function updateInjectionDebugOverlay() {
    let panel = document.getElementById('sc_injection_debug_overlay');
    if (!getSettings().injectionDebugOverlay) { panel?.remove(); return; }
    if (!panel) {
        panel = document.createElement('section');
        panel.id = 'sc_injection_debug_overlay';
        panel.className = 'sc-injection-debug-overlay';
        panel.setAttribute('aria-label', 'Summaryception injection debug overlay');
        panel.innerHTML = `<div class="sc-debug-header"><strong>Summaryception · Injection Debug</strong><button type="button" class="menu_button sc-debug-close" aria-label="Close injection debug overlay">×</button></div>
            <p class="sc-hint">Live registered memory block. Use SillyTavern's Prompt Inspector to inspect the complete final prompt.</p>
            <div class="sc-debug-metadata"></div><pre class="sc-debug-text"></pre>`;
        panel.querySelector('.sc-debug-close').addEventListener('click', () => {
            getSettings().injectionDebugOverlay = false;
            saveSettings();
            $('#sc_injection_debug_overlay_enabled').prop('checked', false);
            panel.remove();
        });
        document.body.appendChild(panel);
    }
    const registered = SillyTavern.getContext().extensionPrompts?.[MODULE_NAME];
    const value = registered?.value || '';
    const report = state.registeredInjectionReport;
    panel.querySelector('.sc-debug-metadata').textContent = [
        `Position ${registered?.position ?? 'unregistered'} · depth ${registered?.depth ?? '—'} · role ${registered?.role ?? '—'} · World Info scan ${registered?.scan ? 'on' : 'off'}`,
        `${value.length} characters · ${report?.measuredTokens != null ? `${report.measuredTokens} measured tokens` : `~${estimateTokens(value)} estimated tokens`}`,
        state.promptCheck,
        report ? `Budget: ${report.meterLabel}. ${report.omittedSnippets} snippets omitted (still stored).` : '',
    ].filter(Boolean).join('\n');
    // Never interpret model/user memory text as markup.
    panel.querySelector('.sc-debug-text').textContent = value || '(No Summaryception injection registered)';
}

function setSummaryceptionExtensionPrompt(value, report = null) {
    const ctx = SillyTavern.getContext();
    const s = getSettings();

    if (typeof ctx.setExtensionPrompt !== 'function') {
        throw new Error('SillyTavern setExtensionPrompt API is not available. Update SillyTavern or reload the page.');
    }

    const position = getInjectionPositionValue(s.injectionPosition);
    const depth = getInjectionDepthValue(s);
    const scan = Boolean(s.injectionScan);
    const role = getInjectionRoleValue(s.injectionRole);

    ctx.setExtensionPrompt(MODULE_NAME, value || '', position, depth, scan, role);
    if (!value || state.registeredInjectionReport?.text !== value) state.promptCheck = '';
    state.registeredInjectionReport = report;
    try {
        updateInjectionInspector(value);
        updateInjectionDebugOverlay();
    } catch (error) {
        log('Could not render injection diagnostics:', error);
    }

    const registered = ctx.extensionPrompts?.[MODULE_NAME];
    if (registered && registered.value !== String(value || '')) {
        console.warn(LOG_PREFIX, 'Extension prompt registry did not retain the expected value.', registered);
    }

    return getInjectionDebugSummary(value || '', position, depth, scan, role);
}

function updateInjection() {
    try {
        if (reconcileMemorySources()) {
            // Reconciliation is synchronous; persist without delaying prompt assembly.
            saveChatStore().catch(error => log('Could not persist source repair:', error));
        }
        const s = getSettings();

        refreshSemanticRecall();
        if (!s.enabled) {
            const info = setSummaryceptionExtensionPrompt('');
            log('Injection cleared because Summaryception is disabled:', info);
            return false;
        }

        const report = currentInjectionReport();
        const info = setSummaryceptionExtensionPrompt(report.text, report);
        log('Injection updated:', info);
        return Boolean(report.text);
    } catch (e) {
        // Never leave a previous bank's memory registered if assembly fails.
        try { setSummaryceptionExtensionPrompt(''); } catch { /* host API unavailable */ }
        console.error(LOG_PREFIX, 'updateInjection error:', e);
        toastr.error(`Summary injection failed: ${e.message || e}`, 'Summaryception', { timeOut: TUNING.toastError });
        return false;
    }
}

export {
    assembleSummaryBlock,
    checkAssembledPrompt,
    getInjectionDepthValue,
    measureInjection,
    setSummaryceptionExtensionPrompt,
    updateInjection,
    updateInjectionDebugOverlay,
};
