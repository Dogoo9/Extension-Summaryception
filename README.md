# 🧠 Summaryception

This fork tracks [Lodactio's upstream Summaryception](https://github.com/Lodactio/Extension-Summaryception) while adding flexible connection and memory-management features. It preserves upstream's normal setup and usage while adding KoboldCPP, generic completion, and custom HTTP sources; reusable connection profiles; configurable injection placement; a memory database viewer; and per-character memory banks.

### Layered Recursive Memory for SillyTavern

> Layered narrative memory with a configurable context budget. Compression is lossy; continuity depends on the model, prompts, and budget.

Summaryception is a non-destructive, context-aware memory system for [SillyTavern](https://github.com/SillyTavern/SillyTavern) that replaces brute-force context stuffing with intelligent layered summarization. It keeps your most recent turns verbatim while compressing older conversation into ultra-compact summary snippets — organized in recursive layers with configurable depth and injection limits.

---

## ✨ The Problem

Every roleplayer hits the same wall:

| Approach | What happens |
|---|---|
| **No summary** | Context fills up → hard truncation → everything before the cutoff is **gone forever** |
| **Basic summarization** | Lossy single summary → important details vanish → you compensate by keeping 20+ verbatim turns → context still bloats |
| **More verbatim turns** | 20 turns × 1,500 tokens = 30k tokens of mostly atmospheric prose the LLM has to process → attention degrades → coherence drops anyway |

The conventional wisdom — *"keep more raw turns"* — is a band-aid for bad compression.

## 💡 The Solution

Summaryception compresses older prose into concise narrative deltas. Repeated compression can lose detail; original chat messages remain available for review and rebuilding.

A context-aware summarizer prompt examines each batch of turns against what's *already been summarized*, outputting only the **narrative delta** — new plot points, state changes, character decisions. The aim is less repetition while retaining useful changes; this is not a guarantee of complete recall.

**Real example** — 3 turns, ~5,200 raw tokens, compressed to:

> *Alina kisses Lodactio; he reciprocates; she grows to human size, straddling him; she squeezes his crotch and intends to undo his pants.*

This illustrates the compact format. Token counts and retained details vary by tokenizer and summarizer; compression ratios do not establish recall accuracy.

Because each snippet receives a budgeted selection of previous snippets, it can avoid some repetition over time — the summarizer doesn't re-establish characters, settings, or relationships that are already recorded. Early snippets might be 40 tokens. By snippet 10, you're seeing 15-token summaries.

---

## 🔄 How It Works

```
YOUR CHAT (e.g., 200 turns)
│
│  Turns 1-180: Ghosted (hidden from LLM, still readable by you)
│  Turns 181-200: Kept VERBATIM (10 most recent assistant turns)
│
│  The ghosted turns have been compressed into:
│
│  ┌──────────────────────────────────────────┐
│  │  LAYER 2 (Deep Memory)                   │
│  │  Ultra-compressed summaries of Layer 1   │
│  │  Each covers ~27 turns                   │
│  ├──────────────────────────────────────────┤
│  │  LAYER 1 (Meta-Summaries)                │
│  │  Compressed summaries of Layer 0         │
│  │  Each covers ~9 turns                    │
│  ├──────────────────────────────────────────┤
│  │  LAYER 0 (Turn Summaries)                │
│  │  Direct summaries of conversation turns  │
│  │  Each covers ~3 turns                    │
│  ├──────────────────────────────────────────┤
│  │  VERBATIM TURNS (most recent 10)         │
│  │  Sent word-for-word to the LLM           │
│  └──────────────────────────────────────────┘
│
│  Total context: ~12k tokens
│  Narrative coverage: compressed, with possible losses
```

### The "Ception" — Recursive Layer Promotion

When a layer fills up (default: 30 snippets), the oldest snippets are promoted to the next deeper layer:

1. **Seed promotion** — The very first time a deeper layer opens, the oldest snippet is promoted **directly** as a seed, no LLM call, preserving maximum information as the foundation for that layer.
2. **Subsequent promotions** — Additional overflow snippets (default: 3 at a time) are summarized together against the destination layer's existing content (including the seed) as prior context.
3. **Cascade** — If the destination layer also fills up, the process repeats, creating Layer 2, Layer 3, etc.

Each layer increases the turn range represented by a snippet, at the cost of another lossy summarization pass. Promotions retain source ranges so edited or branched histories can be repaired.

---

## 📊 The Math

*Using ~70 tokens per snippet as a working median. Actual snippets range from ~30 tokens (late-layer, minimal delta) to ~100 tokens (early context establishment). Your results will vary based on narrative density.*

### Default Settings (30 snippets/layer, 3 turns/batch, 3 snippets/promotion)

Each promotion merges 3 snippets into 1, so each layer multiplies turn coverage by 3×.

| Layer | Snippets | Turns per Snippet | Total Turns Covered | ~Tokens |
|---|---|---|---|---|
| Verbatim | 10 turns | — | 10 | ~7,000 |
| Layer 0 | 30 | 3 | 90 | ~2,100 |
| Layer 1 | 30 | 9 | 270 | ~2,100 |
| Layer 2 | 30 | 27 | 810 | ~2,100 |
| Layer 3 | 30 | 81 | 2,430 | ~2,100 |
| Layer 4 | 30 | 243 | 7,290 | ~2,100 |
| **Total** | — | — | **~10,900 represented turns** | **~17,500 tokens** |

> Theoretical represented ranges, not measured detail retention. The configured injection budget may omit stored snippets.

### Conservative Estimate (smaller snippets at deeper layers)

In practice, deeper layers produce shorter snippets as they compress already-compressed material. A more realistic breakdown:

| Layer | Snippets | Turns per Snippet | ~Tokens/Snippet | ~Layer Tokens |
|---|---|---|---|---|
| Verbatim | 10 turns | — | — | ~7,000 |
| Layer 0 | 30 | 3 | ~80 | ~2,400 |
| Layer 1 | 30 | 9 | ~70 | ~2,100 |
| Layer 2 | 30 | 27 | ~60 | ~1,800 |
| Layer 3 | 30 | 81 | ~50 | ~1,500 |
| Layer 4 | 30 | 243 | ~40 | ~1,200 |
| **Total** | — | — | — | **~16,000 tokens** |

> These figures are illustrative capacity estimates rather than measured continuity results. The raw conversation? Roughly **15–25 million tokens.** That's a compression ratio approaching **1,000:1**.

Actual context use depends on passage length, selected memories, tokenizer, wrappers, and the active SillyTavern preset.

---

## 👻 Non-Destructive Ghost Mode

Summaryception never deletes your messages. Summarized turns are **ghosted** — hidden from the LLM context but fully visible and readable in your chat UI. Scroll up anytime to read the original prose.

- 👻 Ghosted messages show a system icon in the chat
- Clear Memory unghosts everything it hid. Each hidden message carries Summaryception's own marker, which is the only record of ownership: messages you hid yourself are never touched, and a message whose unhide fails stays marked so Clear or Repair can retry it
- Consecutive messages are hidden and unhidden with one range command, so long chats clear quickly
- Your chat file is never modified destructively

---

## 🧭 Current State (optional)

Turn on **Track current state** (Memory tab) to keep a short record of how things stand right now, next to the layered summaries:

```
Where/when: The Gilded Inn, late evening
Present: Alex (cloak torn, left arm bandaged); Mara (travel clothes, uneasy)
Situation: Negotiating with the innkeeper for a room
Open threads: The stolen map; Mara's promise to meet her brother at dawn
```

- **Rewritten whole after each summarized batch** by one extra short summarizer call: the previous record plus what was just summarized. It is never updated per reply, and a backlog catch-up updates it once at the end. Nothing is merged or tracked by ID, so a poor update is simply replaced by the next one.
- **As of the last summarized message.** The block says so, and that later messages take precedence. Those later messages are still in the chat verbatim.
- **Injected first, inside the memory budget**, with its own size cap (**Current state size**, default 250 estimated tokens). A longer state loses lines from the end.
- **Rolls back with your chat.** Each memory bank keeps its last 6 versions, each tagged with the last message it covers. Editing, swiping or deleting an older message drops the versions built from it. If none are left, the block is empty until the next batch. Clear Memory removes it.
- **Correct it by hand** in Memory Database (**Edit State**). The next update starts from your text. **Update Now** rebuilds it immediately, for example after turning the feature on in an existing chat.
- A failed state update never affects the saved summaries or hidden messages.
- Off by default. The headings live in the **Current state prompt** (Prompts tab), which you can edit.

---

## 🧹 Summarizer Prompt Isolation

Direct HTTP sources send only the summary prompts. Default uses SillyTavern's raw generation path; if a prompt manager is exposed, its toggles are restored after the request. Connection Profile requests use the supported numeric token-limit argument and disable creative preset/instruct formatting while retaining the profile's endpoint, model, and credentials.

Stop and timeouts abort direct HTTP and profile requests. Default mode uses SillyTavern's native generation-stop event, which can also cancel concurrent raw generation from other extensions. Avoid overlapping background raw generations on that source.

---

## 🔁 Context-Aware Incremental Summaries

This is the core innovation. The summarizer prompt receives:

| Variable | Contents |
|---|---|
| `{{player_name}}` | Your active persona name |
| `{{context_str}}` | **Budgeted existing summaries** — everything already recorded |
| `{{story_txt}}` | The new passage to summarize |

The instruction: *write bullets only for what the passage adds to the prior context, preserving names, facts, decisions and open threads.*

Possible behavior (model-dependent):
- **Snippet 1** has to establish characters, setting, relationships (~80–100 tokens)
- **Snippet 5** only records new events — characters and setting are established (~50–70 tokens)
- **Snippet 10** is pure narrative delta — just what changed (~30–50 tokens)
- **Layer promotions** work the same way — each deeper layer summarizes against its own existing content

The prompt requests a compact delta; models can still omit facts, repeat content, or make mistakes.

---

## 🛡️ Resilient API Handling

- **Exponential backoff** with jitter for rate limits (429) and server errors (500/502/503/504)
- **Retry-After header** respected when the server provides one
- Retries up to 5 times with delays from 2s → 60s
- **Failed batches are never ghosted** — turns stay visible for the next attempt
- Network errors, timeouts, and empty responses are all handled gracefully

---

## 📦 Backlog Detection

Opening an existing chat with 100+ messages? Summaryception detects the backlog and offers you a choice:

| Option | What it does |
|---|---|
| **Process Entire Backlog** | Summarizes everything with a cancelable progress bar |
| **Skip Backlog** | Ignores old turns, only tracks new ones going forward |
| **Just One Batch** | Processes a single batch now, handles the rest incrementally |

Progress is saved continuously — cancel anytime and pick up where you left off.

---

## ⚙️ Configuration

All settings are adjustable from the SillyTavern Extensions panel:

| Setting | Default | Description |
|---|---|---|
| Verbatim Turns | 10 | Recent assistant turns kept word-for-word |
| Turns per Batch | 6 | Oldest turns summarized together per trigger |
| Strict Verbatim Window | Off | Off: summarize only once a full batch is past the verbatim limit (window floats between Verbatim and Verbatim + Batch − 1), giving one call per batch and fewer prompt-prefix changes for backend caches. On: summarize every turn past the limit immediately |
| Snippets per Layer | 30 | Max snippets before promoting to next layer |
| Snippets per Promotion | 5 | How many snippets merge on promotion |
| Max Layers | 5 | Maximum recursion depth |
| Archive Merged Snippets | On | Keep merged snippets in a read-only archive with stable ids (parent `childIds`, child `parentId`); edits that invalidate a merged snippet restore its unaffected children |
| Check Names on Promotion | On | Before saving a merged snippet, verify names from its inputs survived; retry once listing the missing ones, else keep it and mark it lossy. New batch summaries are checked against Protected Names only and retried once if one is missing |
| Protected Names | (empty) | Names (one per line or comma-separated) that batch summaries and promotions must keep whenever they appear in their source |

The settings panel keeps the status and everyday controls (on, paused, Summarize Now, Stop, Memory Database, Clear Memory) at the top, with the rest on tabs: Timing, Memory, Connection, Prompts, Injection and Tools. The panel reopens on the last tab used.

**Paused** cancels pending summarization and blocks new summaries, regeneration, scene updates, fact suggestions and backfill. Saved memory stays in the prompt. You can still edit records and notes by hand. Uncheck **Paused** to resume on the next reply, or uncheck it and choose **Summarize Now** to catch up immediately.


## 🃏 Per-Character Memory Banks

Summaryception can keep memory separated by the active character card inside each chat. When **Separate memory per character card** is enabled, the extension stores the current card's summaries in its own memory bank under the chat metadata. Switching to another card in the same chat selects that card's bank, so injected summaries, the snippet browser, exports, imports, and `/sc-status` all operate on the active card's memory.

Existing single-bank memories are migrated automatically to the currently active card the first time the feature is used. Banks now retain a card identity record (stable SillyTavern card identifier when available, normalized avatar/card filename, display name, and former keys). Legacy numeric-id banks are migrated only when their saved attachment matches the active card; ambiguous matches remain separate and are called out in the database viewer and exports.

When an ambiguous migration preserves obsolete numeric banks, open **Memory Database** to export and delete banks individually, or choose **Clean Up Legacy Banks** to delete every inactive `character:<number>` bank after one confirmation. The active card bank and shared chat bank are protected from deletion; use **Clear Memory** (top of the panel) when you intend to reset the active bank.

### Limitations

- SillyTavern message hiding is still a chat-level operation. Summaryception will unghost the previous card's tracked messages and re-ghost the active card's tracked range when the active card changes, but two character banks cannot hide conflicting ranges at the same time.
- The character key prefers SillyTavern's persistent card identifier, then a normalized avatar/card filename. The positional character id is used only as a session-local last resort. Replacing a card file can therefore intentionally create a new bank.
- This is designed for separating Summaryception memories; it does not isolate SillyTavern's own chat file, lorebooks, or other extensions' metadata.

---

## 🔌 Connection Settings

Summaryception can use different backends for summarization, independent of your main chat connection:

| Source | Description |
|---|---|
| **Default** | Uses SillyTavern's active connection — simplest setup |
| **OpenAI Compatible** | Direct endpoint with URL, API key, and model — bypasses all ST formatting |
| **Ollama** | Local Ollama instance with model browser |
| **Connection Profile** | Uses the profile endpoint/model/auth with preset and instruct formatting disabled |
| **KoboldCPP** | Direct `/v1/completions` access with configurable instruct prefix and suffix |
| **Completion API** | Generic completion endpoint with API key, model, and prompt wrappers |
| **Custom HTTP JSON** | User-defined headers, request-body template, and response JSON path |

> Use the same local model if GPU residency is limited. Direct sources support request-specific cancellation; choose a response limit large enough to finish extraction, especially for reasoning models.

Fork connection settings can be saved as named profiles, updated, duplicated, and restored independently of SillyTavern's own Connection Profiles. Direct-source temperature, timeout, and stop-sequence controls are saved with each profile.

---

## 🗂️ Built-in Tools

- **Layer Stats** — Live view of snippet counts per layer, active character-card bank, and ghosted message count
- **Injection Preview** — See the selected memory block and whether it matches the registered text
- **Injection Debug Overlay** — Opt-in floating view of the live registered block and its budget
- **Regenerate Summaries** — Regenerate latest/all snippets from originals, including promoted source ranges
- **Injection Inspector** — Verify the registered position, depth, role, and injected text
- **Memory Database Viewer** — Search every character bank, edit, pin or regenerate snippets, roll memory back from a snippet, export a bank, and inspect its raw JSON. Pinned snippets skip layer merges and are selected first for the injection budget
- **Verbatim Token Limit** — Summarizes earlier when recent messages exceed an estimated token limit, always keeping the newest two replies
- **Export/Import** — Save and restore the active memory bank as JSON
- **Summarize Now** — Manually trigger summarization; automatic/backlog processing preserves the verbatim window, while explicit single-batch force can summarize within it
- **Stop / Cancel Backlog** — Abort the active run; completed backlog batches stay saved
- **Repair Hidden Messages** — Repair Summaryception-owned visibility while preserving manually hidden messages
- **Saved Custom Prompts** — Save, load, delete, import, and export prompt text
- **Reset Settings** — Reset settings while preserving chat memory and saved profiles/prompts
- **Slash Commands** — `/sc-status`, `/sc-preview`, `/sc-db`, `/sc-clear`

---

## 📥 Installation

### Requirements

- **SillyTavern 1.16.0+** (release or staging). Older versions use an incompatible `generateRaw` signature and will not work correctly.

### From SillyTavern UI
1. Open **Extensions** → **Install Extension**
2. Paste: `https://github.com/Lodactio/Extension-Summaryception`
3. Click Install
4. Find **🧠 Summaryception** in Extensions settings

### Manual
```bash
cd SillyTavern/data/default-user/extensions/third-party/
git clone https://github.com/Lodactio/Extension-Summaryception
```
Restart SillyTavern and enable the extension.

---

## Narrative Memory and Compatibility

Fact tracking has been removed: no fact extraction, catch-up calls, snapshot injection, or pin/correction controls remain. Older banks and imports still retain their narrative snippets, source ranges, signatures, and visibility ownership; retired `structuredState`, `lastFactBatch`, and snippet `recall` metadata are discarded during normalization. Export with the old version first if you want to keep those retired records.

Edits, swipes, deletions, and branches invalidate affected summaries across every bank. Original messages remain available for rebuilding. Budget selection retains whole snippets, counts injection wrappers, and leaves omitted snippets in storage. Generation uses SillyTavern's available tokenizer; previews may use a labeled four-characters-per-token estimate.

### Cancellation and Regeneration

**Cancel Backlog** appears beside a progress bar while processing and in the progress toast. **Stop** also cancels batches, retries, promotions, and regeneration. Already committed batches finish saving their message visibility; later batches do not start. Use **Summarize Now** to resume from the saved cutoff. **Cancel** in the initial backlog dialog closes it without skipping or summarizing history.

Select **Latest summary** or **All summaries**, then **Regenerate Summaries** to use the current prompt on the original source messages. Each snippet also has a regenerate control, including promoted snippets with retained source ranges. Earlier context is bounded by the configured budget and excludes future summaries. Bulk regeneration stages replacements in chronological order and only commits after every response succeeds; cancellation or a model failure keeps the originals. It preserves layer structure, source ranges, and message visibility. Older snippets without source ranges can still be edited manually. A promoted snippet can cover a large original passage; if the backend rejects that input, the old summary is kept.

### Memory notebook and archive search

Open **Memory Database → Memory notebook** to keep facts that should survive summarization, such as a house rule, a character’s real name or a promise. Each bank has its own notebook. **Save notes** stores the text in the chat metadata alongside the summaries. The summarizer never rewrites it.

- **Open .md** loads a local file into a draft. Review it before saving because saved text can be sent to your model. **Download .md** exports the editor contents, including unsaved edits, as `memory.md`. Files are exchanged manually. The extension does not watch your filesystem.
- **Search** filters individual memories and opens matching layers. Choose **Archive** to find an original detail after a merge. **Add to notebook draft** copies an archived snippet from the active bank for review. Edit it down to the fact you need, then save. The archived original stays intact.
- **Registered summaries** shows which summaries made it into the extension’s current block. **Pinned** shows protected summaries even when they did not fit. Use **Refresh** after a background update. Bank metadata and exports are under **Bank details and export**. Full database backups are under **Backups and maintenance**.
- The current state, pins and newest summary have first priority. The extension then tries to fit the complete notebook inside the same budget before selecting keyword matches and other history. If it fits, the notebook appears in `<reference_notes>` before the narrative. An oversized notebook stays saved and the panel flags it.
- Source edits and rollbacks keep your hand-written notes. Review them after changing the story. **Clear Memory** removes the active bank’s notebook too. JSON bank exports include the notebook. Importing an older bank without one replaces the current notes with an empty notebook.

### Compact RP for small context windows

Turn on **Memory → Compact RP** to prioritize the current cast and relevant events. It starts off. The panel shows the effective limits and how many active records reached the registered block. Turning it off restores the usual selection and budget settings. Summaries already written stay saved.

| SillyTavern window | Memory cap including wrapper | Recent chat target |
| --- | ---: | ---: |
| 2,048 tokens | 256 | ~819 tokens |
| 4,096 tokens | 512 | ~1,638 tokens |
| 8,192 tokens | 1,024 | ~3,276 tokens |

Memory gets up to one eighth of the window, capped at 1,024 tokens. A missing window size uses 4,096. A lower manual limit still wins. Character budgets use four characters per token. The same memory limit bounds prior summary context sent to the summarizer. Recent chat targets 40% of the window and keeps your lower word-for-word limit or a disabled limit. This can trigger more frequent summarization. Long messages, character cards, other extensions and reply space can still exceed the window. Check the final prompt in SillyTavern.

- Use consistent names in structured records. Asking “What did Mara and Ivo learn at the tribunal?” promotes those subjects and related events. The last four visible messages also supply recent names and speakers. Aliases and pronouns can miss. The latest visible user message supplies local keywords even when the separate keyword setting is off.
- Current state gets up to a third of the memory cap, trimmed by whole lines. Pins, the newest summary and your whole notebook still take priority. Keep them short. Compact RP initially leaves half the remaining space for up to two matching summaries, then lets records use leftover space. Matching records share a subject heading and keep their types. The stored records and optional VectHare index stay intact.
- For a large cast, give each recurring character a short anchor and track changing properties in stable slots. A bank holds 500 records including previous versions. Review capacity in **Structured memories**. Automatic extraction looks for returning subjects before filling its prior-record list with recent entries.
- Compact RP runs locally and adds no model call to rank memories. The optional VectHare integration can contribute semantic hits. Its separate lore and chat injections have their own budgets.

### Keyword recall

Under **Injection**, enable **Prioritize memories matching my latest message** to give older details a chance to return when the memory budget fills up. The option defaults to off. After current state, pins, the newest snippet and any notebook, Summaryception tries to fit up to two matching snippets before filling the remaining space as usual. Selected memories stay in chronological order.

The search uses whole words of at least three letters or digits from the last 2,000 characters of your latest visible message. It favors terms that appear in fewer snippets and skips some common English words. Only active snippets in the current bank are eligible. Scoring runs locally without an embedding service or VectHare.

### Optional VectHare semantic recall

Install the matching [Dogoo9 VectHare fork](https://github.com/Dogoo9/VectHare) with summary indexing support. Configure its embedding provider and storage backend, open a chat, then select **Summaryception → Injection → VectHare semantic recall → Enable and sync**. Enable each bank and provider configuration separately. Without the bridge, normal Summaryception selection still works.

- **What leaves the bank** — Sync sends active summary text through VectHare to your configured embedding provider and vector store. Search uses the last 2,000 characters of your latest visible user message. The structured memory switch can also include current records. Raw messages, archived summaries, personal notes and current state stay out of this index. VectHare’s separate original-message recall and summary-context features retain their own settings.
- **How recall works** — Summaryception searches after the outgoing message arrives. It combines semantic and optional keyword rankings, giving extra weight to agreement. Up to two matches get priority after pins, current state, the newest summary and notebook. Results come from the active bank in chronological order and fit inside the existing budget. Search times out after 2.5 seconds. Provider outages fall back to regular selection.
- **How to check it** — Use **Test Registration**, then open **Memory Database → Registered summaries**. Included semantic matches are labeled **VectHare match**. When every summary already fits, priorities can change without changing the prompt.
- **Maintenance** — Sync runs in the background after bank changes. **Sync now** retries interrupted work and reconciles edited or removed summaries. **Remove index** turns off recall and deletes this bank’s index for the current provider without deleting local memory. Clearing the bank also requests removal when the matching bridge is available. Remove old indexes before switching providers, renaming a chat or uninstalling. Other configurations and unavailable stores may retain their copies.

### Checking an injection

1. Open **Injection → Test Registration**. This uses the same budget check as generation, including the wrapper. Before measurement, token previews use an estimate of four characters per token. The inspector reports omitted snippets even when the block is empty.
2. Generate a reply. On SillyTavern versions that expose `GENERATE_AFTER_DATA`, the inspector and **Show live injection overlay** check for the registered block in the assembled prompt. This check ignores whitespace differences and dry runs. It keeps only the result and resets when the block changes.
3. If the check finds no match, inspect the prompt in SillyTavern’s Prompt Inspector. Macro expansion, formatting or other extensions can change the text. For chat completion presets with the main prompt disabled, try **In Chat at depth**. A match describes the prompt at the time of the check. Further processing can still change what reaches the model.

The overlay also shows registration position, depth, role, World Info scanning and token counts. It defaults to off and renders memory as plain text.

### Validation

Run `npm ci` then `npm test` (Node.js 22 or newer). The suite covers request cancellation, saved backlog progress, atomic regeneration, source edits and card/chat switches, preset/custom prompts, overlay escaping and updates, legacy migration, the current-state block (updates, rollback, trimming, editing), message hiding ownership (stale index lists, failed unhides, clearing mid-hide, rollback display), whole-snippet budgets, tokenization/settings races, and connection timeout cleanup. Model responses are mocked; this does not establish real-model summary quality or validate a live SillyTavern installation.

The extension is a set of ES modules; `index.js` lists what each file holds. Shared mutable runtime state (the run lock, abort controller, chat epoch and similar) lives on the single `state` object in `state.js`, because a module cannot reassign another module's bindings. `tests/runtime-helper.js` evaluates the modules as one script in dependency order so tests can reach internals, and `tests/modules.test.js` loads the real module graph so a missing export fails the suite. When adding a module, add it to both lists.

---

## Community Forks

These forks extend Summaryception with specialized features. They use the same internal module name, so **install only one at a time** — your existing settings and per-chat memory will carry over.

### [Per-Character Memory Banks](https://github.com/dogoo9/Extension-Summaryception) by dogoo9

Keeps separate summary memory for each character card in the same chat. Useful for group chats or stories where you switch between characters and don't want their memories bleeding together.

### [Lorebook Ingestion](https://github.com/jeromehbonaparte-star/Extension-Summaryception-Lorebook) by Romuromylus

Automatically extracts stable facts (character traits, locations, items) from summaries and proposes them as World Info entries. Summaries handle events and state changes; lorebook entries handle things that should never be forgotten across layers. Includes a review queue so nothing gets written without your approval.

### [Verdash's Summaryception](https://github.com/vadash/Extension-Summaryception) By Verdash

Highly Polished Summaryception with many requested features by the community and superior context management.

---

## 🤝 Credits

Built with frustration at context limits and love for long-form roleplay.

Thank you to Lodactio for creating this fantastic tool! All credit goes to them for this awesome tool.

If this saves your 500-turn adventure from amnesia, consider starring (https://github.com/Lodactio/Extension-Summaryception) repo. ⭐

---

## 📄 License

AGPL-3.0

### Structured memories and SQLite

Open **Memory Database → Structured memories**. Choose a type, enter a subject and detail, then save. For example, a character anchor for Marcus could say “Deflects personal questions with dry humour.” Records are shared with all speakers in this bank, including beliefs and promises. Do not use them for private character knowledge.

**Suggest from last 6 messages** sends up to six recent chat entries, including hidden entries, to the configured summarizer. Review the suggested draft before saving. It stays linked to those message positions and signatures. A changed or missing source suppresses it until the original messages return. Manual entries survive story edits. Pause an outdated record to preserve its history. Reset draft to start a manual entry.

The bank holds up to 500 records in chat metadata. By default, active records compete individually for space, newest additions first, after pins, the newest summary and the notebook. Reopen the panel to check registration. Records travel with bank exports and are cleared by Clear Memory. VectHare indexes active summaries by default. The separate record switch below adds structured memories.

#### Automatic memory and the living notebook

1. In **Memory Database → Structured memories**, choose an extraction profile. The default uses the summarizer connection. Selecting a SillyTavern Connection Manager profile overrides it for extraction across all banks. Use a model that follows JSON instructions.
2. Enable **Extract after summarising** for the active bank. Choose a frequency from 1 to 10 completed summary batches. The next scheduled run reads all unprocessed messages through the latest summary. Long histories can take many requests. **Backfill chat** starts immediately and includes recent unsummarised messages too. Stop summarization to cancel. Run Backfill again to resume.
3. Open **Memory notebook → Living notebook** to review current records grouped by type. Personal Markdown stays editable and is never rewritten. The living notebook uses the same records as prompt injection, so it doesn't spend tokens a second time. Its full contents can exceed the prompt budget.
4. For semantic recall, enable VectHare sync under Injection, then enable **Send active records** for the bank. Current records including secrets go to the configured embedding provider and vector store, such as Qdrant. Matches get priority among facts. Paused and superseded versions drop out on sync. This does not enforce character knowledge boundaries.

Automatic runs read original chat messages, including Summaryception ghosts, skipping user-hidden messages. Each window covers up to 40 entries. The model sees a limited selection of prior records. Invalid responses leave the last saved checkpoint intact. Review important changes because a model may miss an event or choose a different property name.

The combination of type, subject and property identifies a fact. For example, changing Mara's Location property “home” from Sydney to Perth keeps Sydney as history. A swipe, branch change or rollback removes affected automatic windows and their later dependants. To preserve a correction independently of its sources, edit it, check **Lock against automatic changes** and save. Manual records default to locked. Pausing the latest version hides the property. Deleting it can reveal an older version. The 500-record limit includes historical versions.

#### Optional SQLite recovery copy

On Linux with Node 24 or later and server plugins enabled, run this from the SillyTavern root for the standard extension directory. The link loads code from the extension as a server plugin, so review extension updates before restarting.

```sh
ln -s "$PWD/public/scripts/extensions/third-party/Extension-Summaryception/summaryception-memory.mjs" plugins/summaryception-memory.mjs
```

Restart SillyTavern and reload the browser. **Back up to SQLite** replaces the current chat and bank's structured records in the user's `summaryception.sqlite3`. **Restore from SQLite** replaces just those records in chat metadata after confirmation. Enable **Autosave records to SQLite** for a separate rolling copy of the active bank. It includes extraction progress and locks. Use **Restore autosave** to recover it. Automatic writes run after metadata saves and retry failed writes on the next save. Clear Memory can replace the autosave with an empty copy. Manual backups stay separate. They exclude the notebook, summaries and raw messages. They are keyed by owner, chat ID and bank key, so renames may make them unreachable and reusing the same identifiers can expose an old backup. Clearing or deleting a chat leaves its manual backup intact. To remove a backup, overwrite it with an empty list before deleting the chat. Removing the plugin link and restarting disables SQLite without affecting live records.
