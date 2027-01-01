# Summaryception 7

Summaryception keeps recent dialogue in the prompt, saves a scene checkpoint and searches earlier events and messages. Story arcs, character records and original messages share a timeline. Local search runs in the browser.

## Start here

1. Reload SillyTavern and open **Extensions → Summaryception**. This version uses the extension activation hooks available in SillyTavern 1.20.2.
2. Check **Settings → Compaction model**. Choose the current connection, a saved profile or an OpenAI-compatible endpoint. Direct endpoint keys are saved in SillyTavern settings. Connection profiles can keep credentials managed by the host.
3. Open **Tools → One passage** to try a compaction. **Catch up** repeats until recent dialogue fits its target or only the last two replies remain. Each passage costs a generation. Stop discards an unfinished result, though the provider may finish the request.
4. Open **Overview → Open memory**. Review the story, correct character facts, and put must-keep rules in Pinned. Expand a source to check its original wording. Clearing a fact value removes it from current records on save. Edit the story too if it repeats the error.
5. Use **Inspect prompt** for the preview and last generation. Check whether SillyTavern included the registered memory in the assembled request. Some templates omit or transform extension prompts.

Pause stops automatic compaction and keeps recall active. In groups, all speakers share one memory for the chat and automatic compaction waits for the group to finish.

## What goes into memory

Each successful compaction saves one event covering a range of zero-based message IDs. The model receives the numbered passage, pins, previous story, current arc and a limited selection of related records in one request.

| Layer | What is saved | How it is used |
| --- | --- | --- |
| Dialogue | Original SillyTavern messages | Recent dialogue and relevant short quotations, including nearby answers |
| Episodes | Event captions, source ranges and changed story sections | Searchable events and checkpoints for edits and branches |
| Characters | State, beliefs, relationships, possessions and promises | Current values for the people and topics in the scene |
| Arcs | Storyline title and linked episodes | Consecutive episodes with the same title form a chapter. A matching older chapter can recall its opening and latest event. |
| Canon | World facts, the Canon section and writer pins | Persistent rules. Pins have first claim on space. |

Every character or canon update cites a passage message. A new value for the same kind, subject and key supersedes the previous value. Beliefs stay separate from world facts. Ordinary recall skips superseded original messages when they support no other current fact. Questions about the past can retrieve them. A retcon or a swipe rewinds affected events and replays the remaining records. A different spelling of a key may create a second record.

A malformed or truncated story leaves the original passage available. Invalid optional fact rows are omitted with a warning when there is a usable update. Review **Characters and canon** after changing models. A valid message number proves the source exists, but the model can still misinterpret it.

## Budgets

| Setting | Fresh installation | Suggested trial at 32k with a large cast |
| --- | ---: | ---: |
| Recent dialogue | 12,000 | 4,000 |
| Story and pins | 2,000 | 1,600 |
| Earlier evidence | 2,000 | 1,200 |
| Shared with VectHare | 3,800 | 3,800 |

Targets are in tokens. The recent target scales down to 40% of the context and includes a small margin before automatic compaction. A long exchange can exceed the target. Summaryception scales its story and evidence allowances proportionally to fit one eighth of context and the shared limit. The shared limit itself scales down to one sixth of context. The tokenizer checks the assembled memory when available. Previews use a four-characters-per-token estimate.

VectHare 2.3.1-alpha uses the remaining allowance for cached and new lore, recalled dialogue and its semantic World Info. Duplicate evidence and superseded sources may be skipped. Set **Shared with VectHare** to 0 for separate limits. Character cards, native World Info, system prompts, formatting and the reply need additional space.

Optional **Enable and sync** sends event captions and the latest search query to VectHare's embedding provider. A caption can contain sensitive facts. Dialogue lookup and character records work without this index. **Remove index** removes its vector collection. VectHare has separate options for indexing chats and searching lore with the current story.

## Visibility and recovery

**Settings → Compacted messages** has three modes.

- **Hide in SillyTavern** marks covered messages as hidden from generation. The chat retains their text and may show a ghost icon. Summaryception tracks its own flags, leaves user-hidden messages alone and skips attachments and tool calls. A manual unhide keeps that message visible.
- **Remove from prompt only** filters SillyTavern's temporary generation copy.
- **Keep in prompt** leaves original messages available to the host alongside memory.

Turning Summaryception off releases its flags in the open chat. If a measured prompt fails after the host already filtered the originals, generation stops and releases the flags for a retry. **Before uninstalling**, choose prompt-only mode and open and save each previously ghosted chat. The extension cannot release persisted flags in unopened chats while uninstalled. Applying a manual hide to an already ghosted message gives no distinct signal to SillyTavern.

**Tools → Back up JSON** includes saved sources by reference, event history, arcs, records and pins. Keep the original chat separately. Restore verifies the message signatures and accepts v6 and v7 backups. **Save memory.md** exports the editable story and pins. The full log stays in JSON. **Clear this memory** clears the current bank and releases its messages.

The v6 metadata key and optional vector index identity are retained. Earlier events stay readable and untitled events are grouped for browsing. New compactions create records and named arcs. Existing summaries are not automatically regenerated. Supported 5.x summaries, notebook and records can migrate on first access. The older SQLite helper is retained for installations that symlink it. The browser never invokes that helper. Back up before downgrading.

Commands include `/sc-status`, `/sc-preview`, `/sc-injected` and `/sc-db`.

## Verification

Run `npm ci`, `npm test` and `node bench/long-roleplay.mjs` in this directory. The [benchmark notes](bench/README.md) explain what the synthetic checks cover. Retrieval can miss paraphrases, confuse ambiguous names or expose a secret to the wrong character. Check the saved source when accuracy matters.

Based on Lodactio's Summaryception and the Dogoo9 fork. Licensed under AGPL-3.0.
