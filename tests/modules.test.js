import test from 'node:test';
import assert from 'node:assert/strict';

// The runtime tests evaluate the modules as one concatenated script, which
// cannot catch a missing export. Load the real ES module graph so a broken
// import fails here instead of in SillyTavern.
test('extension modules link as real ES modules', async () => {
    const previous = globalThis.SillyTavern;
    // init() runs on import; park it on a template render that never resolves.
    const context = {
        extensionSettings: {}, eventTypes: {}, saveSettingsDebounced() {},
        eventSource: { on() {} }, renderExtensionTemplateAsync: () => new Promise(() => {}),
    };
    globalThis.SillyTavern = { getContext: () => context };
    try {
        for (const name of ['constants', 'state', 'settings', 'util', 'store', 'ghosting', 'passages', 'run', 'prompt-toggles', 'summarize', 'scene-state', 'semantic-recall', 'injection', 'events', 'notebook', 'memory-db-ui', 'settings-ui', 'connection-ui', 'index']) {
            await assert.doesNotReject(import(`../${name}.js`), name);
        }
        assert.ok(context.extensionSettings.summaryception, 'index.js ran init() with linked modules');
    } finally {
        globalThis.SillyTavern = previous;
    }
});

test('the real settings module renders the memory preview and inspector', async () => {
    const { runtime } = await import('./runtime-helper.js');
    const r = runtime({ injectionTemplate: '{{summary}}' });
    r.api.getChatStore().layers = [['Memory from the active bank']];
    const previous = { SillyTavern: globalThis.SillyTavern, $: globalThis.$, document: globalThis.document, Option: globalThis.Option };
    Object.assign(globalThis, { SillyTavern: { getContext: () => r.ctx }, $: r.$, document: r.dom.window.document, Option: r.dom.window.Option });
    try {
        const { updateUI } = await import('../settings-ui.js');
        updateUI();
        assert.equal(r.$('#sc_preview').val(), 'Memory from the active bank');
        assert.match(r.$('#sc_injection_inspector').text(), /Registered/);
    } finally {
        Object.assign(globalThis, previous);
        r.dom.window.close();
    }
});
