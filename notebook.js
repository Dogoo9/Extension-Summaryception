// User-authored Markdown for the active bank. AGPL-3.0
import { livingNotebook } from './facts.js';
import { targetIsCurrent } from './run.js';
import { persistMemoryDatabaseChange } from './store.js';
import { updateInjection } from './injection.js';
import { state } from './state.js';
import { getSettings } from './settings.js';

const notebookHtml = `
    <details class="sc-notebook">
        <summary><strong>Memory notebook</strong><span class="sc-notebook-status" aria-live="polite"></span></summary>
        <h4>Living notebook</h4>
        <pre class="sc-living"></pre>
        <h4>Personal notes</h4>
        <p>Write lasting facts for this bank. Saved notes stay through rollbacks and go into the prompt together if they fit after pins and the newest summary.</p>
        <textarea class="text_pole sc-notebook-text" rows="6" aria-label="Memory notebook in Markdown" placeholder="## Relationships&#10;- Mara owes Ivo a favor."></textarea>
        <div class="sc-notebook-actions">
            <button class="menu_button sc-notebook-save" type="button">Save notes</button>
            <button class="menu_button sc-notebook-revert" type="button">Revert</button>
            <button class="menu_button sc-notebook-load" type="button">Open .md</button>
            <input type="file" hidden accept=".md,.markdown,.txt,text/markdown,text/plain">
            <button class="menu_button sc-notebook-export" type="button">Download .md</button>
        </div>
    </details>`;

function bindNotebook(overlay, target, refreshDatabaseView) {
    const panel = overlay.querySelector('.sc-notebook');
    const editor = panel.querySelector('textarea');
    const file = panel.querySelector('input');
    const save = panel.querySelector('.sc-notebook-save');
    const revert = panel.querySelector('.sc-notebook-revert');
    const download = panel.querySelector('.sc-notebook-export');
    const store = target.store;
    let saved = store.notebookMarkdown;
    editor.value = saved;
    let saving = false;
    const dirty = () => editor.value !== saved;
    const current = () => overlay.isConnected && targetIsCurrent(target);
    const update = () => {
        panel.querySelector('.sc-living').textContent = livingNotebook(store, target.chat)
            || 'Enable extraction or run Backfill in Structured memories.';
        const report = state.registeredInjectionReport;
        const status = saving ? 'Saving…' : dirty() ? 'Unsaved draft' : !saved.trim() ? 'Add notes'
            : !getSettings().enabled ? 'Injection disabled' : report?.notebookIncluded ? 'Registered'
                : report?.notebookOmitted ? 'Over budget · saved only' : 'Saved';
        panel.querySelector('.sc-notebook-status').textContent = editor.value
            ? `${status} · ~${Math.ceil(editor.value.length / 4)} tokens` : status;
        save.disabled = revert.disabled = !dirty() || saving;
        download.disabled = !editor.value;
    };
    editor.addEventListener('input', update);
    revert.addEventListener('click', () => {
        editor.value = saved;
        update();
    });
    save.addEventListener('click', async () => {
        if (!current() || saving || !dirty()) return;
        if (store.notebookMarkdown !== saved) {
            toastr.warning('Saved notes changed. Download your draft and reopen the database before editing.', 'Summaryception');
            return;
        }
        const value = editor.value;
        saving = true;
        update();
        store.notebookMarkdown = value;
        try {
            await persistMemoryDatabaseChange();
            saved = value;
            if (current()) refreshDatabaseView();
        } catch (error) {
            if (store.notebookMarkdown === value) store.notebookMarkdown = saved;
            if (targetIsCurrent(target)) updateInjection();
            toastr.error(`Could not save notes. Your draft is still in the editor. ${error.message}`, 'Summaryception');
        } finally {
            saving = false;
            update();
        }
    });
    panel.querySelector('.sc-notebook-load').addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
        const selected = file.files[0];
        file.value = '';
        if (!selected) return;
        try {
            const text = await selected.text();
            if (!current() || saving) return;
            if (editor.value && !confirm('Replace the notebook draft with this file? Review it before saving.')) return;
            editor.value = text;
            update();
            editor.focus();
        } catch (error) {
            toastr.error(`Could not open the file. ${error.message}`, 'Summaryception');
        }
    });
    download.addEventListener('click', () => {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([editor.value], { type: 'text/markdown;charset=utf-8' }));
        link.download = 'memory.md';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
    update();
    return {
        dirty, update,
        append(text) {
            if (!current()) return;
            panel.open = true;
            editor.value = [editor.value.trimEnd(), text.trim()].filter(Boolean).join('\n\n');
            update();
            editor.focus();
            editor.setSelectionRange(editor.value.length, editor.value.length);
            panel.scrollIntoView?.({ block: 'nearest' });
        },
    };
}

export {
    bindNotebook,
    notebookHtml,
};
