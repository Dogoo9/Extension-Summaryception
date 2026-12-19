# Summaryception 6

A compact story memory for SillyTavern. The extension keeps recent dialogue live, maintains an editable Markdown checkpoint and looks up original messages when earlier details come back into play. It uses no external service for text search.

## Start here

1. Reload SillyTavern, open a chat and expand **Extensions → Summaryception**.
2. In **Settings**, check the compaction connection. Use the current SillyTavern connection, a saved profile or an OpenAI-compatible chat completions endpoint. The direct endpoint setting stores the key in SillyTavern settings. Connection profiles can keep credentials managed by the host.
3. **Overview → Open memory** shows the pinned notes, editable story and event history. Put essential rules and facts in Pinned. Search a distinctive word and expand an event to read the original dialogue. Numbers are zero-based chat message IDs.
4. Leave automatic compaction on or pause it and use **Tools → One passage**. For a long existing chat, **Catch up** repeats until the target is met or only two replies remain. Stop discards an unfinished request. The current SillyTavern generator can continue running in the background.
5. **Inspect prompt** shows the current preview, the last registered generation block, the number of messages omitted from that prompt copy and whether the block was found in the assembled request. A custom prompt template can omit or transform extensions.

Pausing keeps recall active. Switching the extension off disables both memory injection and prompt trimming. **Keep compacted turns in the prompt** leaves every original in the prompt copy, subject to SillyTavern’s usual context limit.

## How it works

| Target at 65,536 context | Default | What counts |
| --- | ---: | --- |
| Recent dialogue | 12,000 tokens | Cached message token counts when available, otherwise an estimate including speaker overhead |
| Story and pins | 2,000 tokens | Writer notes first, then current scene, cast, relationships, possessions, open threads and canon |
| Earlier evidence | 2,000 tokens | Dated events and excerpts from original messages, including labels |

At these defaults the automatic trigger is approximately 14,000 recent tokens. Each new assistant reply can start one compaction of roughly 3,000 older tokens. The latest two assistant replies stay live. An indivisible exchange can exceed the batch target. New chats don't need a model call at startup. The targets scale down on smaller contexts. The memory block is capped at one eighth of the context and recent dialogue at 40%. The rest is available for the character card, lore, other extensions and generation. Other prompt components and the model’s own limit can still crowd out history.

Each compaction sends the selected dialogue, pinned notes and current story to the configured model. A single reply supplies a short event and replacement text for changed sections. The model cannot edit pins. Incomplete replies, changed sources and interrupted jobs leave the passage pending. The extension stores section changes with their source range in the chat's metadata, under `summaryception6`. Edits, swipes and branches rewind affected and later checkpoints on the next source check. Pins survive. Manual story edits belong to their checkpoint.

At generation time the extension searches the compacted dialogue and event text using terms in the latest player message and recent scene. It downweights frequent words, supplements questions with adjacent answers and labels the evidence in chronological order. A small, opt-in VectHare integration can add semantic matches from event summaries. Its provider receives eligible event text and the latest search query. Original passages, private record rows and the pins field are excluded from the index. A generated event can itself mention sensitive facts. Disable or remove that index in Settings. Local search works without VectHare.

The assembled block includes wrapper overhead. The host tokenizer is used at generation time when available, with a four-characters-per-token fallback. The drawer reports shortened stories, estimates and over-budget pins. Only a registered block containing story or evidence allows trimming the temporary prompt copy. System, hidden and tool messages are excluded from compaction. Attachments remain in the prompt copy. Summaryception never adds new hide flags. The original conversation stays in SillyTavern.

## Files, backups and upgrading

- **Save memory.md** downloads the current editable story and pins. **Open Markdown** opens a draft for review. Use the existing headings or import freeform notes into Pinned. The live copy is saved with this chat. No background file writer is needed.
- **Back up JSON** includes pins, checkpoints, event history and source signatures for the current bank. **Restore JSON** checks sources against the open chat. Back up the chat separately for the actual original dialogue. **Clear this memory** clears only that bank.
- Existing 5.x settings and memory stay in their original namespaces. Known ranges, archived summaries, current records, the notebook and the last valid state are read on first access. Unknown ranges do not suppress originals. Previously hidden messages tagged by Summaryception are released when the chat opens. Ordinary user-hidden messages stay hidden. The normal chat save persists these changes. Old direct connections other than OpenAI-compatible endpoints are paused for a new selection. Lower configured budgets can carry forward.
- There are no recursive summary layers, extra fact-extraction passes, name-based retries or custom HTTP templates in 6. The standalone `summaryception-memory.mjs` exists for installations that already symlink the 5.x SQLite plugin. The 6.x browser code never calls it. Existing SQLite-only backups require the old extension for recovery.
- To downgrade, restore the previous extension files and reload SillyTavern. 5.x reads the original metadata. New story changes do not flow back to it. Save Markdown first if needed.

The slash commands are `/sc-status`, `/sc-preview` for the current story, `/sc-injected` for registered memory and `/sc-db` for the editor.

## Limits and verification

Summarization is lossy. An event may omit a relationship or invent a detail. A model that sees a secret may still give it to the wrong character. Lexical matching favors distinctive words and whitespace-separated languages. It can miss paraphrases and pronoun-only questions. Keep indispensable facts pinned, check the original ranges and correct the story if needed. The chat file grows with event history. No technique here makes model context unlimited.

Run `npm ci` and `npm test` from the extension directory for the offline tests. See [the reproducible RP benchmark](bench/README.md) for model, timing, prompt costs, limitations and repeat instructions.

Based on Lodactio's Summaryception and the Dogoo9 fork. Licensed under AGPL-3.0.
