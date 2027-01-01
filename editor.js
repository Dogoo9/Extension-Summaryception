import { factId, layers, replaceTimeline, timelineDraft } from './layers.js';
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

function node(tag, text = '', className = '') {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = text;
    return element;
}

// Bound the initial DOM even on chats with thousands of episodes.
function page(list, rows, render, check, empty = '') {
    list.replaceChildren();
    if (!rows.length) {
        if (empty) list.append(node('small', empty, 'sc-hint'));
        return;
    }
    let offset = 0;
    const button = node('button', tr`Show more`, 'menu_button');
    button.type = 'button';
    const more = list.tagName === 'UL' ? node('li') : button;
    if (more !== button) more.append(button);
    const append = () => {
        more.remove();
        const batch = rows.slice(offset, offset + 24);
        list.append(...batch.map(render));
        offset += batch.length;
        if (offset < rows.length) list.append(more);
    };
    button.onclick = () => { if (check()) append(); };
    append();
}

function disclosure(caption, content, check) {
    const details = node('details', '', 'sc-source');
    const body = node('p');
    details.append(node('summary', caption), body);
    details.ontoggle = () => {
        body.textContent = details.open && details.isConnected && check() ? content() : '';
    };
    return details;
}

function factCard(f, edits, source, count) {
    const row = node('div', '', 'sc-fact');
    const label = node(edits ? 'label' : 'strong', [f.subject, f.kind, f.key].join(' · '));
    row.append(label);
    if (!edits) {
        row.append(node('div', f.value || tr`Removed`));
    } else {
        const key = factId(f);
        const input = node('input', '', 'text_pole');
        input.maxLength = 400;
        input.value = edits.get(key)?.value ?? f.value;
        input.oninput = () => {
            if (input.value.trim() === f.value) edits.delete(key);
            else edits.set(key, { ...f, value: input.value.trim() });
            count();
        };
        label.append(input);
    }
    const scope = f.world === '*' ? tr`All worlds` : f.world;
    const validity = edits ? tr`Current` : f.until != null ? tr`Replaced at #${f.until}` : '';
    const meta = [scope, validity, f.status, f.authority, f.writer && tr`Edited`];
    row.append(node('small', meta.filter(Boolean).join(' · '), 'sc-hint'));
    if (f.knownBy?.length) row.append(node('small', tr`Known by ${f.knownBy.join(', ')}`, 'sc-hint'));
    row.append(source(f.source));
    return row;
}

function showTimeline(el, timeline, source, check) {
    const worlds = new Map(timeline.worlds.map(w => [w.name, { ...w, people: [], items: [] }]));
    for (const person of timeline.people) {
        if (!person.world && !worlds.has('')) worlds.set('', { people: [], items: [] });
        worlds.get(person.world).people.push(person.elapsed ? tr`${person.name} (${person.elapsed} elapsed)` : person.name);
    }
    for (const item of timeline.items) worlds.get(item.world).items.push(item.name);
    const current = timeline.world && worlds.get(timeline.world);
    if (current) worlds.delete(timeline.world);
    const cards = current ? [current, ...worlds.values()] : [...worlds.values()];
    page(el('worlds'), cards, w => {
        const active = w === current;
        const card = node('div', '', active ? 'sc-fact sc-current' : 'sc-fact');
        const heading = node('div', '', 'sc-between');
        heading.append(node('strong', active ? tr`Current world · ${w.name}` : w.name || tr`Unknown world`),
            node('span', w.time || tr`Time unknown`));
        card.append(heading);
        if (w.place) card.append(node('small', w.place, 'sc-hint'));
        if (w.people.length) card.append(node('div', tr`People · ${w.people.join(', ')}`));
        if (w.items.length) card.append(node('div', tr`Items · ${w.items.join(', ')}`));
        return card;
    }, check, tr`No worlds recorded yet.`);
    el('log_title').hidden = !timeline.log.length;
    page(el('log'), timeline.log.slice().reverse(), r => source(r.source, r.text), check);
}

function choices(select, options, all) {
    select.replaceChildren(new Option(all, ''), ...options.map((choice, index) =>
        new Option('#' + choice.from + '–' + choice.to + ' · ' + (choice.title || choice.summary.slice(0, 60)), String(index))));
    select.disabled = !options.length;
    select.parentElement.hidden = !options.length;
}

// Keep dialogue lookups local to the open editor. Resolve the original text
// lazily on the first search or when a result is expanded.
function historyBrowser(target, hierarchy, el, check) {
    const { bank, ctx } = target;
    const arc = el('arc');
    const chapter = el('chapter');
    const scene = el('scene');
    const search = el('search');
    let rows;
    function show() {
        if (!check()) return;
        const chosenArc = hierarchy.arcs[arc.value];
        const chosenChapter = chosenArc?.children[chapter.value];
        const chosenScene = chosenChapter?.children[scene.value];
        const scope = chosenScene || chosenChapter || chosenArc;
        const overview = scope || hierarchy.campaign;
        el('overview_text').textContent = [overview.world, overview.summary].filter(Boolean).join(' · ');
        const q = search.value.trim().toLowerCase();
        if (!rows) {
            const events = new Map(bank.events.filter(e => e.text).map(e => [e.to, e]));
            rows = episodeRows(bank).sort((a, b) => (b.to ?? -1) - (a.to ?? -1));
            for (const row of rows) {
                const event = events.get(row.to);
                if (event?.text === row.text) row.event = event;
            }
        }
        const matches = rows.filter(r => {
            if (scope && (r.to == null || r.to < scope.from || r.to > scope.to)) return false;
            if (!q) return true;
            const e = r.event;
            r.searchable ??= [r.text, e?.arc, e?.scene, ...Object.values(e?.changes || {})].join('\n').toLowerCase();
            if (r.searchable.includes(q)) return true;
            if (r.to == null) return false;
            r.original ??= passage(ctx.chat, r.from, r.to).toLowerCase();
            return r.original.includes(q);
        });
        page(el('results'), matches, r => {
            const label = r.to == null ? tr`Imported note` : '#' + r.from + '–' + r.to;
            return disclosure(label + ' · ' + r.text, () => {
                const changes = r.event?.changes ? markdown(r.event.changes) : '';
                const original = r.to == null ? tr`No source range was recorded.` : passage(ctx.chat, r.from, r.to);
                return [changes, original].filter(Boolean).join('\n\n');
            }, check);
        }, check, q ? tr`No matching events.` : tr`No saved events yet.`);
    }
    choices(arc, hierarchy.arcs, tr`All arcs`);
    choices(chapter, [], tr`All chapters`);
    choices(scene, [], tr`All scenes`);
    arc.onchange = () => {
        choices(chapter, hierarchy.arcs[arc.value]?.children || [], tr`All chapters`);
        chapter.onchange();
    };
    chapter.onchange = () => {
        choices(scene, hierarchy.arcs[arc.value]?.children[chapter.value]?.children || [], tr`All scenes`);
        show();
    };
    search.value = '';
    search.oninput = scene.onchange = show;
    return show;
}

export function bindEditor(engine, el, action, tabs) {
    const dialog = node('dialog', '', 'sc-settings');
    dialog.setAttribute('aria-labelledby', 'sc_editor_title');
    dialog.append(el('editor'));
    document.body.append(dialog);
    el('editor').hidden = false;
    const pins = el('pins');
    const story = el('story');
    const draftRows = el('timeline_draft');
    const singleWorld = el('single_world');
    const status = el('edit_status');
    const subject = el('subject');
    const validity = el('validity');
    const factSearch = el('fact_search');
    const edits = new Map();
    const loaded = new Set();
    let target, view, originalRows, originalStory, showHistory;
    const clearDetails = () => {
        for (const id of ['results', 'facts', 'worlds', 'log', 'overview_text', 'conflict_list', 'warning_list']) {
            el(id).replaceChildren();
        }
        el('search').oninput = el('arc').onchange = el('chapter').onchange = el('scene').onchange = showHistory = null;
    };
    const check = () => {
        if (engine.current(target)) return true;
        status.textContent = tr`Memory changed. Copy any edits, then reopen this window.`;
        el('save').disabled = true;
        clearDetails();
        return false;
    };
    const count = () => {
        if (!check()) return;
        status.textContent = tr`Story and pins · about ${estimate(pins.value + story.value).toLocaleString()} tokens`;
    };
    const source = (index, text = '') => disclosure(tr`Source #${index}` + (text ? ' · ' + text : ''),
        () => passage(target.ctx.chat, index, index), check);
    const showFacts = () => {
        if (!check()) return;
        const active = validity.value === 'active';
        const records = active ? view.facts : validity.value === 'claims' ? view.claims : view.history.filter(
            f => f.until != null || f.status === 'historical' || f.status === 'retired');
        el('fact_help').hidden = !active;
        const q = factSearch.value.trim().toLowerCase();
        const matches = records.filter(f => {
            if (subject.value && subject.value !== f.subject) return false;
            if (!q) return true;
            const value = active ? edits.get(factId(f))?.value ?? f.value : f.value;
            return [f.subject, f.key, f.kind, value, f.world, f.status, f.authority, f.knownBy, '#' + f.source]
                .join(' ').toLowerCase().includes(q);
        }).reverse();
        page(el('facts'), matches, f => factCard(f, active ? edits : null, source, count), check,
            q || !active || subject.value ? tr`No matching facts.` : tr`No character or canon facts saved.`);
    };
    const select = tabs(dialog, id => {
        if (id === 'notes' || loaded.has(id) || !check()) return;
        loaded.add(id);
        if (id === 'records') showFacts();
        if (id === 'timeline') showTimeline(el, view.timeline, source, check);
        if (id === 'history') showHistory();
    });
    const notices = (group, list, messages) => {
        el(group).open = false;
        el(group).hidden = !messages.length;
        page(el(list), messages, text => node('li', text), check);
    };
    const open = (t, draft) => {
        if (!t || !engine.current(t)) throw new Error('Chat changed. Reopen memory.');
        target = t;
        view = layers(t.bank);
        singleWorld.checked = t.bank.singleWorld === true;
        originalStory = markdown(checkpoint(t.bank));
        pins.value = draft?.pinned ?? t.bank.pinned;
        story.value = draft?.story ?? originalStory;
        story.placeholder = sections.map(s => '## ' + s).join('\n\n');
        edits.clear();
        loaded.clear();
        const names = [...new Set(view.history.map(f => f.subject))].sort((a, b) => a.localeCompare(b));
        subject.replaceChildren(new Option(tr`All subjects`, ''), ...names.map(name => new Option(name, name)));
        subject.disabled = !names.length;
        validity.value = 'active';
        factSearch.value = '';
        originalRows = undefined;
        draftRows.value = '';
        el('edit_timeline').open = el('timeline_examples').open = false;
        notices('conflicts', 'conflict_list', view.conflicts);
        notices('warnings', 'warning_list', view.timeline.warnings);
        showHistory = historyBrowser(t, view.hierarchy, el, check);
        el('save').disabled = false;
        count();
        if (draft) status.textContent = 'Review before replacing the story and pins.';
        select(el('tab_story'));
        dialog.showModal();
        for (const panel of dialog.querySelectorAll('[role=tabpanel]')) panel.scrollTop = 0;
    };
    subject.onchange = validity.onchange = factSearch.oninput = showFacts;
    const timelineEditor = el('edit_timeline');
    timelineEditor.ontoggle = () => {
        if (!dialog.open || !timelineEditor.open || originalRows !== undefined || !check()) return;
        draftRows.value = originalRows = timelineDraft(target.bank);
    };
    pins.oninput = story.oninput = draftRows.oninput = count;
    el('close').onclick = () => dialog.close();
    dialog.onclose = () => {
        if (dialog.open) return;
        clearDetails();
        edits.clear();
        target = view = originalRows = originalStory = undefined;
        pins.value = story.value = draftRows.value = factSearch.value = el('search').value = '';
        for (const select of dialog.querySelectorAll('select:not(#sc_validity)')) select.replaceChildren();
    };
    el('save').onclick = async () => {
        if (!check()) return;
        try {
            if (engine.job) throw new Error('Stop compaction before saving edits.');
            let next = target.bank;
            if (pins.value !== next.pinned || story.value !== originalStory || edits.size) {
                next = edit(next, pins.value, readStory(story.value), [...edits.values()]);
            }
            if (originalRows !== undefined && draftRows.value !== originalRows) {
                next = replaceTimeline(next, draftRows.value, target.ctx.chat);
                if (originalRows && !next.events.some(e => e.timeline?.length)
                    && !confirm(tr`Remove all timeline events from this memory?`)) return;
            }
            if (singleWorld.checked !== Boolean(next.singleWorld)) {
                next = { ...next, version: 8, singleWorld: singleWorld.checked };
                if (!singleWorld.checked) delete next.singleWorld;
            }
            el('save').disabled = true;
            if (next !== target.bank) await engine.save(target, next);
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
