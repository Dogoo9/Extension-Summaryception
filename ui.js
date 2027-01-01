import { layers } from './layers.js';
import { t as tr } from './translate.js';
import { bindEditor } from './editor.js';
import { checkpoint } from './memory.js';
import { plan } from './recall.js';
import { clamp, contextWindow, limits, settings } from './settings.js';

const el = id => document.getElementById('sc_' + id);
const set = (id, text) => { el(id).textContent = text; };
const number = n => n.toLocaleString();

function tabs(root, changed) {
    const list = [...root.querySelectorAll('[role=tab]')];
    const select = active => {
        for (const tab of list) {
            const on = tab === active;
            tab.classList.toggle('active', on);
            tab.setAttribute('aria-selected', String(on));
            tab.tabIndex = on ? 0 : -1;
            el(tab.dataset.tab).hidden = !on;
        }
        changed?.(active.dataset.tab);
    };
    for (const [i, tab] of list.entries()) {
        tab.onclick = () => select(tab);
        tab.onkeydown = e => {
            const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: list.length - 1 }[e.key];
            if (next === undefined) return;
            e.preventDefault();
            const active = list[(next + list.length) % list.length];
            select(active);
            active.focus();
        };
    }
    select(list[0]);
    return select;
}

function meter(id, value, max, estimated = true) {
    set(id, (estimated ? '≈ ' : '') + number(value) + ' / ' + number(max));
    el(id + '_bar').max = Math.max(1, max);
    el(id + '_bar').value = value;
}

function configure(engine, root) {
    const config = settings(engine.context());
    const fields = [...root.querySelectorAll('[data-field]')];
    const profile = root.querySelector('[data-field=connectionProfileId]');
    function profiles() {
        const all = engine.context().extensionSettings.connectionManager?.profiles || [];
        profile.replaceChildren(new Option('Select a profile', ''), ...all.map(p => new Option(p.name, p.id)));
        profile.value = config.connectionProfileId;
    }
    profile.onfocus = profiles;
    profiles();
    el('enabled').onclick = event => event.stopPropagation();
    el('enabled').dataset.field = 'enabled';
    el('pause_summarization').dataset.field = 'paused';
    for (const field of [...fields, el('enabled'), el('pause_summarization')]) {
        const key = field.dataset.field;
        if (key === 'visibility') field.value = config.keepVisible ? 'full' : config.ghosting ? 'ghost' : 'prompt';
        else if (field.type === 'checkbox') field.checked = Boolean(config[key]);
        else field.value = config[key] ?? '';
        field.onchange = () => {
            const hidden = engine.ghosted;
            if (key === 'visibility') {
                config.keepVisible = field.value === 'full';
                config.ghosting = field.value === 'ghost';
                engine.recovering = false;
            } else if (field.type === 'checkbox') config[key] = field.checked;
            else if (field.type === 'number') {
                if (field.value !== '') config[key] = clamp(field.value, Number(field.min), Number(field.max));
                field.value = config[key];
            } else config[key] = field.value.trim();
            engine.context().saveSettingsDebounced();
            engine.stop();
            engine.failure = '';
            engine.info = '';
            if (key === 'perCard') engine.activate();
            else engine.preview();
            if (hidden !== engine.ghosted) engine.context().saveMetadataDebounced?.();
        };
    }
}

export function bindUI(engine, root) {
    tabs(root.querySelector('.inline-drawer'));
    configure(engine, root);
    function action(id, task) {
        el(id).onclick = async () => {
            const t = engine.target();
            if (!t) return;
            engine.failure = '';
            try { await task(t); } catch (error) { engine.failure = error.message; }
            engine.refresh();
        };
    }
    const checkEditor = bindEditor(engine, el, action, tabs);
    action('once', () => engine.compact());
    action('catchup', () => engine.compact('catchup'));
    action('stop_summarize', () => engine.stop());
    action('sync', t => {
        const index = engine.vectors.open(t.key);
        if (!index?.enabled) index.enable();
        engine.vectors.sync(t, true);
    });
    action('remove', async t => {
        const index = engine.vectors.open(t.key);
        if (!index?.managed || !confirm('Remove this VectHare index? Events and chat messages will stay here.')) return;
        engine.vectors.stop();
        await index.remove();
    });
    engine.refresh = engine.vectors.refresh = () => {
        const ctx = engine.context();
        const config = settings(ctx);
        const t = engine.target();
        const { report, last, job } = engine;
        const budget = limits(config, contextWindow(ctx));
        const step = t && plan(t.bank, ctx.chat, budget, true);
        const busy = !!job || !!engine.saving;
        const enabled = config.enabled;
        const paused = config.paused;
        const status = !enabled ? 'Disabled' : !t ? 'No chat open' : job ? 'Compacting' : paused ? 'Paused' : 'Active';
        const hint = !enabled ? 'Memory and automatic compaction are off.' : !t ? 'Open a conversation to begin.'
            : paused ? 'Recall stays active. Compact manually in Tools.' : 'Automatic compaction and recall are on.';
        set('status_title', engine.failure ? 'Needs attention' : status);
        set('status_hint', engine.failure || engine.info || hint);
        el('status_hint').classList.toggle('sc-error', !!engine.failure);
        el('status_icon').className = 'fa-solid ' + (engine.failure ? 'fa-triangle-exclamation' : paused ? 'fa-pause' : 'fa-circle-dot');
        const pause = root.querySelector('.sc-pause');
        pause.hidden = !enabled || busy;
        pause.querySelector('i').className = paused ? 'fa-solid fa-play' : 'fa-solid fa-pause';
        pause.querySelector('span').textContent = paused ? 'Resume' : 'Pause';
        el('stop_summarize').hidden = !job;
        meter('usage', report?.tokens || 0, report?.limits.total ?? budget.total, report?.estimated ?? false);
        set('limit_hint', 'Story and pins · ' + number(budget.story) + '   /   Earlier evidence · ' + number(budget.recall));
        meter('live', step?.total || 0, budget.recent);
        set('recent', config.keepVisible ? tr`Compacted messages stay in the prompt.` :
            'Auto-compacts at about ' + number(budget.trigger) + ' tokens.');
        set('count', (t?.bank.events.filter(e => e.text).length || 0) + (t?.bank.legacy.length ? ' + ' + t.bank.legacy.length + ' imported' : ''));
        const view = t && layers(t.bank);
        set('arc_count', number(view?.arcs.length || 0));
        set('fact_count', number(view?.facts.length || 0));
        set('hidden_count', number(engine.ghosted));
        set('sources', report?.sources.length || 0);
        set('omissions', report?.warnings.join(' ') || '');
        el('preview').value = report?.text || 'No memory registered.';
        el('last').value = last?.text || 'No memory sent yet.';
        set('injection_inspector', !last?.text ? 'Waiting for generation.' :
            (last.seen === true ? 'Found in the assembled prompt.' : last.seen === false ? 'Could not verify the memory in the assembled prompt.' : 'Registered with SillyTavern.') +
            ' ' + last.removed + ' original messages left out of the prompt copy.');
        const scene = t && checkpoint(t.bank);
        const through = t?.bank.hashes.length || 0;
        set('scene_through', through ? 'Through #' + (through - 1) : '');
        const local = view?.timeline.worlds.find(w => w.name === view.timeline.world);
        set('world', local ? [local.name, local.place, local.time].filter(Boolean).join(' · ') : '');
        const reviews = [];
        if (view?.conflicts.length) reviews.push(tr`Conflicting facts · ${view.conflicts.length}`);
        if (view?.timeline.warnings.length) reviews.push(tr`Timeline warnings · ${view.timeline.warnings.length}`);
        set('review', reviews.join('  /  '));
        set('checkpoint', [view?.arcs.at(-1)?.title, scene?.Scene, scene?.['Open threads'] && 'Open threads\n' + scene['Open threads']].filter(Boolean).join('\n\n')
            || 'The scene will appear after the first compaction. You can add notes now.');
        for (const id of ['view_database', 'backup', 'restore', 'clear', 'export_md', 'import_md']) el(id).disabled = !t || busy;
        el('once').disabled = !t || !enabled || busy || step.to < 0;
        el('catchup').disabled = el('once').disabled || step.total <= budget.recent;
        set('next', !t || step.to < 0 ? 'Keep the last two replies live. More dialogue is needed.' :
            'Next passage · #' + step.from + '–' + step.to + '. Catch up repeats until recent dialogue fits the target.');
        el('profile').hidden = config.connectionSource !== 'profile';
        el('endpoint').hidden = config.connectionSource !== 'openai';
        const index = t && engine.vectors.open(t.key);
        set('vector_status', !index ? 'VectHare is unavailable for this chat.' : [index.source, index.model,
            index.enabled ? engine.vectors.job?.status || 'Idle' : 'Off'].filter(Boolean).join(' · '));
        set('sync', index?.enabled ? 'Sync now' : 'Enable and sync');
        el('sync').disabled = !enabled || !index || engine.vectors.job?.status === 'Syncing';
        el('remove').disabled = !index?.managed;
        checkEditor();
    };
}
