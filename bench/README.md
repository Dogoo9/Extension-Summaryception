# Local roleplay benchmark

## Version 8 retrieval checks

Run `node bench/long-roleplay.mjs` from the extension directory. Each line describes 45 questions against a synthetic voyage at 1,000, 2,500 or 5,000 messages. Twenty crew members each hide and later move a distinct signet. The later answers use pronouns. Forty questions ask for the new location with and without an owner name. Five others cover a returning character, a belief and the underlying truth, a correction, a fulfilled promise and a flashback.

The script uses a 32,768-token context, 1,500 story tokens and evidence targets of 600, 1,200 and 2,600. It runs both with authored event captions alone and with authored character facts and arc titles. A hit requires the specified text in the assembled prompt. A mixed result contains both the expected detail and earlier evidence. A stale-only result contains only the obsolete detail. A flashback can legitimately produce both.

In local checks the structured run included all 45 targets at each length and budget. One mixed result reflected the old injury and the later recovery. Without records, 42 questions contained both old and new evidence. `tests/layers.test.js` also feeds 100 scripted compaction responses through the engine and checks visibility, restore and retrieval. The larger fixtures are intentionally repetitive. These results measure inclusion in the assembled prompt. A model can still misread the evidence or omit a fact during compaction.

The offline suite also covers a 1,200-message branch with 23 travellers, separate versions of a character, a cross-world semantic match and a 600-token estimated memory limit in `tests/ensemble.test.js`. The scripted round trip in `tests/world-memory.test.js` goes through the compaction engine, then checks reload, edits, clock replay and a return to the previous world. Tests use synthetic chats and scripted answers.

The 49–51 message cases in `tests/continuity.test.js`, `tests/one-world.test.js`, `tests/excerpts.test.js` and `tests/window.test.js` cover short follow-ups, spoken commitments, long replies, a local move mislabelled as a transfer and switching between API context sizes. They also check that changing world modes preserves original scopes, corrections and speaker restrictions.

For model testing, `node bench/prompts.mjs /tmp/sc-prompts` emits the current compaction and recall prompts. Use the target model's own chat template and check exact message references as well as story quality. A preliminary Gemma 3 4B CPU experiment with an earlier version of the v7 prompt produced malformed sections and unreliable citations. The final prompt still needs a live model evaluation.

## Historical version 5.8 and 6.0 comparison

One CPU run per final prompt on Artemis-31B-v1.2.i1-IQ4_XS.gguf with llama.cpp, eight threads, context 4,096, temperature zero, 520 generated tokens maximum and a closed thought channel. Each request ran in a new process. Wall times are rounded to whole seconds. Token counts are the llama.cpp prompt evaluation and generation evaluation counters. They include chat formatting. These measurements cover local CPU inference. Performance on a separate inference server can differ.

| Exercise | Version | Calls | Prompt tokens | Generation steps | Wall time | Recall score |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Compact four exchanges | 5.8 | 2 | 964 | 312 | 112 s | — |
| Compact four exchanges | 6.0 | 1 | 495 | 215 | 73 s | — |
| Answer eight questions | 5.8 | 1 | 326 | 57 | 25 s | 4/8 |
| Answer eight questions | 6.0 | 1 | 603 | 99 | 45 s | 8/8 |

The first exercise feeds the same eight original messages to the 5.8 narrative and scene prompts, and to the 6.0 combined prompt. The 5.8 harness uses Compact RP, scaling, an 8,092-token cap, scene state and four turns per batch. The 6.0 prompt uses a 440-word target. Both captured the hiding place, healed ankle, compass correction, promise outcome, relationship and secret. The 6.0 checkpoint omitted Ivo's kinship and the castle detail, and inferred an alliance. The 5.8 state asserted that only Mara knew the key location without direct evidence. These are real reasons to keep original passages available. Earlier 6.0 prompt drafts also invented a promise or confused a flashback with a later time jump. The short fixture informed prompt tuning.

The second exercise isolates retrieval. Both versions receive a deliberately incomplete current checkpoint and the same synthetic 500-exchange history. A merged 5.8 summary repeats that checkpoint, with the earlier events archived and keyword recall on. Version 6 has the equivalent events plus source lookup. The last 495 exchanges contain unrelated ledger entries. The model answers all eight questions together using each extension's assembled memory alone. No vectors are enabled. The checkpoint is deliberately constructed for this exercise. These results do not measure an unattended 500-turn series of model compactions or typical accuracy. The larger evidence block makes this particular answer slower.

| Question | Required answer | 5.8 | 6.0 |
| --- | --- | --- | --- |
| Hidden key | Inside the blue teapot | Unknown | Correct |
| Corrected item and owner | Rowan has the bronze compass | Correct | Correct |
| Flashback and injury | Mara's ankle has healed | Correct | Correct |
| Promise | Mara returned the emerald on time | Unknown | Correct |
| Relationship | Rowan now trusts the group | Correct | Correct |
| Secret and belief | Rowan thinks Ivo died, Ivo is alive | Unknown | Correct |
| Returning locksmith | Sable's password is snowberry and she broke her oath | Unknown | Correct |
| Current scene | North Quay, find Mara's sister before the ferry leaves | Correct | Correct |

## Running the model harness

The harness now generates version 8 prompts. Check out version 6 to reproduce the historical measurements. Supply the path to an extracted 5.8 source tree as the second argument to include the older prompts. Its runtime helper needs its own dev dependencies installed. The benchmark never reads user chat data or settings.

For Artemis with the Gemma chat markers, point `LLAMA_COMPLETION` to the llama.cpp executable and run the following from the extension directory.

```sh
LLAMA_COMPLETION="$HOME/llama.cpp/build/bin/llama-completion" bash bench/run.sh "$HOME/models/Artemis-31B-v1.2.i1-IQ4_XS.gguf" /path/to/extracted-5.8
```

Omit the last argument to run only version 8. The runner prints the temporary directory with the raw prompts, outputs and timing logs. Score one point only when the full answer matches the table. For other model families, use their own chat template with the exported prompts. The offline regression suite checks evidence inclusion without a model.
