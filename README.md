# Summaryception 8

Summaryception keeps recent dialogue in the prompt and retrieves earlier events, facts and quotes from the chat. Each world has its own story checkpoint and clock. The browser builds larger summaries from saved events and keeps a link to each original passage.

## Start here

1. Reload SillyTavern and open **Extensions → Summaryception**. This version uses the extension activation hooks available in SillyTavern 1.20.2.
2. Check **Settings → Compaction model**. Choose the current connection, a saved profile or an OpenAI-compatible endpoint. Direct endpoint keys are saved in SillyTavern settings. Connection profiles can keep credentials managed by the host.
3. Open **Tools → One passage** to try a compaction. **Catch up** repeats until recent dialogue fits its target or only the last two replies remain. Each passage costs a generation. Stop discards an unfinished result, though the provider may finish the request.
4. Open **Overview → Open memory**. **Story** holds the current world and pinned notes. **Facts** shows current records, unverified claims and past values. **Timeline** shows clocks and transfers. **History** lets you browse summaries and search original dialogue.
5. Use **Inspect prompt** for the preview and last generation. Check whether SillyTavern included the registered memory in the assembled request. Some templates omit or transform extension prompts.

Pause stops automatic compaction and keeps recall active. In groups, all speakers share one memory for the chat and automatic compaction waits for the group to finish.

## How the layers work

Each compaction uses one generation. The model receives numbered dialogue, pins, the previous story and a bounded selection of recent context and relevant facts. It returns an episode caption, changes to the story and optional titles, facts and timeline entries.

| Level | Content |
| --- | --- |
| 0 · Dialogue | SillyTavern messages, addressed by their zero-based indices |
| 1 · Episode | A saved caption, range of source messages and updates from one passage |
| 2 · Scene | Up to four episodes sharing a title or two untitled episodes |
| 3 · Chapter | Up to three scenes in the same arc |
| 4 · Arc | A continuous run of chapters in the same storyline. An untitled arc covers up to eight episodes. |
| 5 · Campaign | A bounded overview drawn from the arcs |

Levels 2–5 are extracts. Each level selects the opening, outcome and distinctive developments from the level below. Repetition receives less room. Brief summaries can omit details. Search and source links still reach the original dialogue. The browser rebuilds these levels from the event log after an edit, swipe, import or branch change. This uses no extra model requests.

Ask “What happened during Departure?” to recall a named arc. Ask “Where did Mara originally leave the key?” to include superseded evidence. Name the earlier world for a past visit, or ask for “the story so far” to span worlds. These English cues affect retrieval. The memory preview shows the actual text sent for the current query.

## Worlds, clocks and travellers

If the story stays in one universe but a move across town was recorded as a world change, open `/sc-db` → **Timeline**, tick **One world for this chat** and choose **Save memory**. Earlier locations and the opening turns become eligible for recall on one clock. This reuses the existing records without another model call. Regional rules, flashbacks and character knowledge still apply.

The option starts off. Leave it off for genuine dimension transfers. Switching it off again replays the original timeline with separate clocks. If only one transfer is wrong in a multi-world story, correct that row with **Edit timeline** instead.

**Timeline → Edit timeline** replaces the timeline on save. Use the source number from the original passage. The following example starts at the dock, sends Mara and a key to Vale, and brings Mara home alone.

```text
[0] | focus | Earth | Dock | Day 5 09:00
[1] | present | Earth | Mara, Jo
[2] | travel | Earth | Vale | Mara | brass key
[3] | focus | Vale | Hall | Day 1 11:00
[4] | advance | Vale | 3d
[4] | elapsed | Mara | 3d
[5] | travel | Vale | Earth | Mara | -
[5] | advance | Earth | 10m
[5] | focus | Earth | Dock | -
```

Earth now reads Day 5 09:10. Vale reads Day 4 11:00. Mara has experienced three days. Jo stayed on Earth and the key was last seen in Vale. The extension never infers a clock ratio. A traveller's elapsed time tracks explicit durations. It cannot establish their age on its own.

- `focus` sets the active world. A dash clears the place or retains the last clock. `clock` sets a world's time without moving the scene.
- `advance` adds a duration to a world, and `elapsed` adds one to a person. Examples include `10m`, `3d 2h` and `1y 2mo`. Standard 24-hour times, numbered days and ISO dates support arithmetic. Custom calendars and calendar years or months retain their labels with an offset.
- `present` records named people in a world. `travel` changes focus and moves the named people and objects. Add a focus entry for a known arrival location. Other locations are last sightings.
- `[6] | flashback | Earth | childhood` marks message 6 as historical. That message's clock, transfer and fact updates cannot replace present state. Keep a present update on a different message if possible.

When continuing an older chat, check the first recorded world. Earlier messages without a world remain in History. Once a world is known, ordinary recall excludes unplaced original passages and local rules. If you know where the story began, add a focus entry to the first saved passage.

## Characters, claims and canon

Each fact has a message number, kind, subject, key and value. Optional fields describe scope, basis and who knows it.

```text
[1] | canon | Magic | fuel | sunlight | Earth | narration | -
[3] | canon | Magic | fuel | moonlight | Vale | observation | -
[3] | knowledge | Mara@Earth | password | lily | * | narration | Mara
[4] | physical | Mara@Vale | eyes | violet | * | observation | -
[5] | state | Jo | health | ill | - | rumour | -
```

The same subject, kind, key and scope update one record. Stable names like `Mara@Earth` and `Mara@Vale` distinguish counterparts. Character details follow the person by default. A canon entry defaults to the world at its source. A regional rule such as `Earth/Dock` takes priority over the world rule at the dock. Use `*` for a universal fact. Pinned notes apply in every world.

The model can record identity, physical condition, state of mind, knowledge, beliefs, relationships, possessions, promises, history, presence, other state and canon. Dialogue, rumours and inferences stay separate from established world facts. A character's belief or knowledge can still be recorded as their own. Ask about a rumour or disputed claim to include it with a label. Clear a current value in **Facts** to retire it or correct it and save. Edit **Story** too if the prose repeats an error.

Spoken promises and relationship statements can appear in ordinary recall as **reported**. For short follow-ups, Summaryception checks the current scene, open threads and recent dialogue for clues. It can also match a distinctive detail in the value of a record, such as the flower someone promised to bring.

When a group speaker is identified, the extension filters private facts and their sources for that speaker. A single card can narrate multiple characters and receives labelled knowledge. Treat these labels as roleplay guidance. Live dialogue, pins, generated prose, other extensions and misattributed sources can still reveal secrets.

Ordinary dialogue can omit the timeline. Summaryception accepts common no-change markers, Markdown tables and explicit durations such as `10 minutes`. It skips malformed optional rows with a count in Overview when the passage still has a usable update. Review the saved passage in **History** and correct missing clocks in **Timeline**.

An incomplete story, invalid timeline source or broken transfer or flashback leaves the passage available for another attempt. This protects the active world and present state. A valid citation proves that a message exists. Check important details against the source, especially after changing models.

## Budgets

| Setting | Fresh installation | Suggested trial at 32k with a large cast |
| --- | ---: | ---: |
| Recent dialogue | 12,000 | 4,000 |
| Story and pins | 2,000 | 1,600 |
| Earlier evidence | 2,000 | 1,200 |
| Shared with VectHare | 3,800 | 3,800 |

Targets are in tokens. The recent target scales down to 40% of the context and includes a small margin before automatic compaction. A long exchange can exceed the target. Summaryception scales its story and evidence allowances proportionally to fit one eighth of context and the shared limit. The shared limit itself scales down to one sixth of context. The tokenizer checks the assembled memory when available. Previews use a four-characters-per-token estimate.

Preview and compaction use the active API's context setting. During generation, SillyTavern's prompt allowance takes precedence when available.

VectHare 2.3.1-alpha uses the remaining allowance for cached and new lore, recalled dialogue and its semantic World Info. Duplicate evidence and superseded sources may be skipped. Set **Shared with VectHare** to 0 for separate limits. Character cards, native World Info, system prompts, formatting and the reply need additional space.

Optional **Enable and sync** sends event captions and the latest search query to VectHare's embedding provider. A caption can contain sensitive facts. Dialogue lookup and character records work without this index. **Remove index** removes its vector collection. VectHare has separate options for indexing chats and searching lore with the current story.

## Visibility and recovery

**Settings → Compacted messages** has three modes.

- **Hide in SillyTavern** marks covered messages as hidden from generation. The chat retains their text and may show a ghost icon. Summaryception tracks its own flags, leaves user-hidden messages alone and skips attachments and tool calls. A manual unhide keeps that message visible.
- **Remove from prompt only** filters SillyTavern's temporary generation copy.
- **Keep in prompt** leaves original messages available to the host alongside memory.

Turning Summaryception off releases its flags in the open chat. If a measured prompt fails after the host already filtered the originals, generation stops and releases the flags for a retry. **Before uninstalling**, choose prompt-only mode and open and save each previously ghosted chat. The extension cannot release persisted flags in unopened chats while uninstalled. Applying a manual hide to an already ghosted message gives no distinct signal to SillyTavern.

**Tools → Back up JSON** includes saved sources by reference, event history, arcs, records and pins. Keep the original chat separately. Restore verifies the message signatures and accepts v6, v7 and v8 backups. **Save memory.md** exports the active world's story and pins. The full log stays in JSON. **Clear this memory** clears the current bank and releases its messages.

The v6 metadata key and optional vector index identity are retained. Earlier events stay readable and untitled events are grouped for browsing. New compactions can add facts, titles and timeline entries. Existing summaries are not automatically regenerated. Supported 5.x summaries, notebook and records can migrate on first access. The older SQLite helper is retained for installations that symlink it. The browser never invokes that helper. Back up before downgrading.

Commands include `/sc-status`, `/sc-preview`, `/sc-injected` and `/sc-db`.

## Verification

Run `npm ci`, `npm test` and `node bench/long-roleplay.mjs` in this directory. The [benchmark notes](bench/README.md) explain what the synthetic checks cover. Retrieval can miss paraphrases, confuse ambiguous names or expose a secret to the wrong character. Check the saved source when accuracy matters.

Based on Lodactio's Summaryception and the Dogoo9 fork. Licensed under AGPL-3.0.
