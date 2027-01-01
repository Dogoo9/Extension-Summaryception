import { factId, layers } from './layers.js';
import { t as tr } from './translate.js';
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
    const arc = el('arc');
    const subject = el('subject');
    const edits = new Map();
    const check = () => {
        if (!engine.current(target)) {
            status.textContent = 'Memory changed. Copy any edits, then reopen this window.';
            el('save').disabled = true;
            results.replaceChildren();
            el('facts').replaceChildren();
            return false;
        }
        return true;
    };
    const count = () => {
        status.textContent = 'About ' + estimate(pins.value + story.value).toLocaleString() + ' tokens';
    };
    const showFacts = () => {
        if (!check()) return;
        const list = el('facts');
        list.replaceChildren();
        const facts = layers(target.bank).facts.filter(f => f.subject === subject.value);
        if (!facts.length) list.textContent = tr`No character or canon facts saved.`;
        for (const f of facts) {
            const row = document.createElement('div');
            row.className = 'sc-fact';
            const label = document.createElement('label');
            label.textContent = f.kind + ' · ' + f.key;
            const input = document.createElement('input');
            input.className = 'text_pole';
            input.maxLength = 400;
            const key = factId(f);
            input.value = edits.get(key)?.value ?? f.value;
            input.oninput = () => {
                if (input.value.trim() === f.value) edits.delete(key);
                else edits.set(key, { ...f, value: input.value.trim() });
                count();
            };
            const source = document.createElement('details');
            const caption = document.createElement('summary');
            caption.textContent = tr`Source #${f.source}`;
            const body = document.createElement('p');
            source.ontoggle = () => {
                if (source.open && check()) body.textContent = passage(target.ctx.chat, f.source, f.source);
            };
            source.append(caption, body);
            label.append(input);
            row.append(label, source);
            list.append(row);
        }
    };
    subject.onchange = showFacts;
    const search = () => {
        if (!check()) return;
        const q = el('search').value.trim().toLowerCase();
        results.replaceChildren();
        const chapter = arc.value ? layers(target.bank).arcs[Number(arc.value)] : null;
        const events = new Map(target.bank.events.filter(e => e.text).map(e => [e.to, e]));
        const rows = episodeRows(target.bank).sort((a, b) => (b.to ?? -1) - (a.to ?? -1));
        const matches = rows.filter(r => {
            if (chapter && (r.to == null || r.to < chapter.from || r.to > chapter.to)) return false;
            const e = events.get(r.to);
            return !q || [r.text, e?.arc, ...Object.values(e?.changes || {})].some(x => x?.toLowerCase().includes(q))
                || (r.to != null && passage(target.ctx.chat, r.from, r.to).toLowerCase().includes(q));
        });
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
                    const event = events.get(r.to);
                    const changes = event?.text === r.text ? markdown(event.changes) : '';
                    const original = r.to == null ? 'No source range was recorded.' : passage(target.ctx.chat, r.from, r.to);
                    body.textContent = [changes, original].filter(Boolean).join('\n\n');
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
        edits.clear();
        const { facts, arcs } = layers(t.bank);
        const names = [...new Set(facts.map(f => f.subject))].sort((a, b) => a.localeCompare(b));
        subject.replaceChildren(...names.map(name => new Option(name, name)));
        subject.disabled = !names.length;
        el('records').open = false;
        showFacts();
        arc.replaceChildren(new Option(tr`All arcs`, ''), ...arcs.map((a, i) =>
            new Option('#' + a.from + '–' + a.to + ' · ' + (a.title || a.first.slice(0, 60)), String(i))));
        arc.disabled = !arcs.length;
        el('history').open = false;
        el('save').disabled = false;
        results.replaceChildren();
        count();
        if (draft) status.textContent = 'Review before replacing the story and pins.';
        dialog.showModal();
        dialog.scrollTop = 0;
    };
    arc.onchange = search;
    el('search').oninput = search;
    el('history').ontoggle = () => { if (el('history').open) search(); };
    pins.oninput = story.oninput = count;
    el('close').onclick = () => dialog.close();
    el('save').onclick = async () => {
        if (!check()) return;
        try {
            if (engine.job) throw new Error('Stop compaction before saving edits.');
            const next = edit(target.bank, pins.value, readStory(story.value), [...edits.values()]);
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
    action('backup', t => download('summaryception-' + t.bank.version + '.json', JSON.stringify(t.bank, null, 2), 'application/json'));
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
