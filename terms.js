// Shared vocabulary for evidence and structured detail lookup.
const stop = new Set(('the a an and or if for are is was were of what how when who did does do am i me he she it they us ' +
    'them their these those we you your his her him its our this that with have has had been there where why about ' +
    'now then still again please tell remind remember which exactly last next into at as in on so out to from by my can ' +
    'will should would could but not be up some just any like more all off back').split(' '));

export function terms(text) {
    const words = text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]{2,}/gu) || [];
    return new Set(words.filter(w => !stop.has(w)).map(w =>
        /^(believes|believed|beliefs?|believing)$/.test(w) ? 'believe' : w));
}
