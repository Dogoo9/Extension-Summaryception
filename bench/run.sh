#!/usr/bin/env bash
# CPU benchmark for an Artemis / Gemma 4 GGUF with reasoning closed.
set -eu
model="$1"
out=$(mktemp -d)
node "$(dirname "$0")/prompts.mjs" "$out" "${2:-}"
printf 'Synthetic prompts, output and timing logs in %s\n' "$out"
for name in compact5 state5 compact7 recall5 recall7; do
    [[ -f "$out/$name.sys" ]] || continue
    prefix="$out/$name"
    max=520
    if [[ "$name" == compact7 ]]; then max=1536; fi
    printf '<|turn>system\n%s<turn|>\n<|turn>user\n%s<turn|>\n<|turn>model\n<|channel>thought\n<channel|>\n' \
        "$(cat "$prefix.sys")" "$(cat "$prefix.txt")" > "$prefix.raw"
    SECONDS=0
    nice -n 10 "${LLAMA_COMPLETION:-llama-completion}" -no-cnv -m "$model" -t 8 -ngl 0 -c 4096 \
        --no-warmup --simple-io --no-display-prompt --temp 0 -n "$max" -f "$prefix.raw" > "$prefix.final" 2> "$prefix.log"
    printf '%s took %s seconds\n' "$name" "$SECONDS"
    grep -E 'prompt eval time| eval time =| total time =' "$prefix.log"
    cat "$prefix.final"
done
