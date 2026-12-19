import test from 'node:test';
import assert from 'node:assert/strict';
import { context, reply } from './context.js';
import { settings } from '../settings.js';
import { request, cancellable } from '../connection.js';

const run = (ctx, signal = new AbortController().signal) => request(ctx, settings(ctx), { system: 'system', prompt: 'user' }, signal);
const endpoint = () => context({ connectionSource: 'openai', openaiKey: 'test', openaiUrl: 'http://localhost:8080/v1/', openaiModel: 'local' });

test('profile uses a single explicit non-streaming call with cancellation', async () => {
    const ctx = context({ connectionSource: 'profile', connectionProfileId: 'saved' });
    ctx.ConnectionManagerRequestService = { sendRequest(id, messages, limit, options) {
        assert.equal(id, 'saved');
        assert.equal(messages[1].content, 'user');
        assert.equal(limit, 1536);
        assert.equal(options.stream, false);
        assert.ok(options.signal);
        return { content: reply };
    } };
    assert.equal(await run(ctx), reply);
    settings(ctx).connectionProfileId = '';
    await assert.rejects(run(ctx), /profile/);
    assert.equal(ctx.calls.length, 0);
});

test('disabled proxy falls back to the same endpoint with no ST headers', async t => {
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        calls.push([url, options]);
        if (url.startsWith('/proxy/')) return new Response('CORS proxy is disabled', { status: 404 });
        return Response.json({ choices: [{ message: { content: reply } }] });
    });
    assert.equal(await run(endpoint()), reply);
    assert.equal(calls.length, 2);
    assert.equal(calls[1][0], 'http://localhost:8080/v1/chat/completions');
    assert.equal(calls[1][1].headers['X-CSRF-Token'], undefined);
    assert.equal(calls[1][1].headers.Authorization, 'Bearer test');
    assert.equal(JSON.parse(calls[1][1].body).stream, false);
});

test('HTTP and truncation errors do not reroute or retry', async t => {
    const mock = t.mock.method(globalThis, 'fetch', async () => new Response('bad path', { status: 404 }));
    await assert.rejects(run(endpoint()), /404/);
    mock.mock.mockImplementation(async () => Response.json({ choices: [{ finish_reason: 'length', message: { content: reply } }] }));
    await assert.rejects(run(endpoint()), /cut short/);
    assert.equal(mock.mock.callCount(), 2);
});

test('abort skips proxy fallback and a hung host cannot hold the loop', async t => {
    const controller = new AbortController();
    const mock = t.mock.method(globalThis, 'fetch', async () => { controller.abort(); throw new TypeError('aborted'); });
    await assert.rejects(run(endpoint(), controller.signal));
    assert.equal(mock.mock.callCount(), 1);
    await assert.rejects(cancellable(() => new Promise(() => {}), new AbortController().signal, 10), /timed out/);
});
