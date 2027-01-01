// The same parsers also run in the offline benchmark.
export function t(strings, ...values) {
    const tag = globalThis.SillyTavern?.getContext?.().t;
    return tag ? tag(strings, ...values) : String.raw(strings, ...values);
}
