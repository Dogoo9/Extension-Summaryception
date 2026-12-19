import { blank, checkpoint, edit, passage, validateImport } from './memory.js';
import { markdown, readStory, sections } from './story.js';
import { episodeRows, estimate } from './recall.js';

const boundary = '\n\n<!-- summaryception:story -->\n\n';

export function exportMarkdown(bank) {
    return '## Pinned\n' + bank.pinned + boundary + markdown(checkpoint(bank)) + '\n';
}

export function importMarkdown(file) {
    const text = file.replace(/\r\n/g, '\n');
    const cut = text.lastIndexOf(boundary);
    if (cut >= 0) return { pinned: text.slice(0, cut).replace(/^## Pinned\n/, '').trim(), story: text.slice(cut + boundary.length).trim() };
    try {
        readStory(text);
        return { pinned: '', story: text.trim() };
    } catch {
        return { pinned: text.trim(), story: '' };
    }
}

function download(name, data, mime) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([data], { type: mime }));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

export function bindEditor(engine, el, action) {
    const dialog = document.createElement('dialog');
    dialog.className = 'sc-settings';
    dialog.setAttribute('aria-labelledby', 'sc_editor_title');
    dialog.append(el('editor'));
    document.body.append(dialog);
    el('editor').hidden = false;
    let target;
    const pins = el('pins');
    const story = el('story');
    const status = el('edit_status');
    const results = el('results');
    const check = () => {
        if (!engine.current(target)) {
            status.textContent = 'Memory changed. Copy any edits, then reopen this window.';
            el('save').disabled = true;
            results.replaceChildren();
            return false;
        }
        return true;
    };
    const count = () => {
        status.textContent = 'About ' + estimate(pins.value + story.value).toLocaleString() + ' tokens';
    };
    const search = () => {
        if (!check()) return;
        const q = el('search').value.trim().toLowerCase();
        results.replaceChildren();
        const rows = episodeRows(target.bank).sort((a, b) => (b.to ?? -1) - (a.to ?? -1));
        const matches = rows.filter(r => !q || r.text.toLowerCase().includes(q) || (r.to != null &&
            passage(target.ctx.chat, r.from, r.to).toLowerCase().includes(q)));
        let start = 0;
        const show = () => {
            const page = matches.slice(start, start + 30);
            for (const r of page) {
                const details = document.createElement('details');
                const summary = document.createElement('summary');
                const label = r.to == null ? 'Imported note' : '#' + r.from + '–' + r.to;
                summary.textContent = label + ' · ' + r.text;
                details.append(summary);
                const body = document.createElement('p');
                details.append(body);
                details.ontoggle = () => {
                    if (!check() || !details.open) return;
                    body.textContent = r.to == null ? 'No source range was recorded.' : passage(target.ctx.chat, r.from, r.to);
                };
                results.append(details);
            }
            start += page.length;
            if (start < matches.length) {
                const more = document.createElement('button');
                more.textContent = 'Show more';
                more.className = 'menu_button';
                more.onclick = () => { more.remove(); if (check()) show(); };
                results.append(more);
            }
        };
        if (!matches.length) results.textContent = q ? 'No matching events.' : 'No saved events yet.';
        show();
    };
    const open = (t, draft) => {
        if (!t || !engine.current(t)) throw new Error('Chat changed. Reopen memory.');
        target = t;
        pins.value = draft?.pinned ?? t.bank.pinned;
        story.value = draft?.story ?? markdown(checkpoint(t.bank));
        story.placeholder = sections.map(s => '## ' + s).join('\n\n');
        el('search').value = '';
        el('history').open = false;
        el('save').disabled = false;
        results.replaceChildren();
        count();
        if (draft) status.textContent = 'Review before replacing the story and pins.';
        dialog.showModal();
        dialog.scrollTop = 0;
    };
    el('search').oninput = search;
    el('history').ontoggle = () => { if (el('history').open) search(); };
    pins.oninput = story.oninput = count;
    el('close').onclick = () => dialog.close();
    el('save').onclick = async () => {
        if (!check()) return;
        try {
            if (engine.job) throw new Error('Stop compaction before saving edits.');
            const next = edit(target.bank, pins.value, readStory(story.value));
            el('save').disabled = true;
            await engine.save(target, next);
            dialog.close();
        } catch (error) {
            el('save').disabled = false;
            status.textContent = error.message;
        }
    };
    action('view_database', t => open(t));
    action('export_md', t => download('memory.md', exportMarkdown(t.bank), 'text/markdown'));
    action('backup', t => download('summaryception-6.json', JSON.stringify(t.bank, null, 2), 'application/json'));
    for (const [id, field] of [['import_md', 'md'], ['restore', 'json']]) {
        action(id, t => {
            const input = el(field);
            input.value = '';
            input.onchange = async () => {
                const file = input.files[0];
                if (!file) return;
                try {
                    const text = await file.text();
                    if (!engine.current(t)) throw new Error('Chat changed while reading the file.');
                    if (field === 'md') return open(t, importMarkdown(text));
                    const next = validateImport(JSON.parse(text), t.ctx.chat);
                    if (confirm('Replace the current story, pins and event history with this backup?')) await engine.save(t, next);
                } catch (error) {
                    engine.failure = error.message;
                    engine.refresh();
                }
            };
            input.click();
        });
    }
    action('clear', async t => {
        if (confirm('Clear this bank’s story, pins and events? The original conversation and any 5.x memory will stay in the chat.')) {
            await engine.save(t, blank());
        }
    });
    return () => { if (dialog.open) check(); };
}
