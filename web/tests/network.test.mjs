import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithDeadline } from '../src/lib/network.ts';

test('retries a dropped response body once and preserves JSON and status', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response('{"count":75}', {status: 206}));
  mock.mock.mockImplementationOnce(async () => new Response(new ReadableStream({
    start(controller) { controller.error(new TypeError('truncated')); }
  })));
  const response = await fetchWithDeadline('https://example.test/data');
  assert.equal(response.status, 206);
  assert.deepEqual(await response.json(), {count:75});
  assert.equal(mock.mock.callCount(), 2);
});

test('caps retries even if the upstream stays unavailable', async t => {
  const mock = t.mock.method(globalThis,'fetch',async () => new Response(null, {status:503}));
  assert.equal((await fetchWithDeadline('https://example.test/data')).status,503);
  assert.equal(mock.mock.callCount(),2);
});

test('does not repeat a write or retry a cancelled read', async t => {
  const mock = t.mock.method(globalThis,'fetch',async () => { throw new TypeError('connection reset'); });
  await assert.rejects(fetchWithDeadline('https://example.test/donations',{method:'POST'}), /Check the latest status/);
  assert.equal(mock.mock.callCount(),1);
  await assert.rejects(fetchWithDeadline('https://example.test/data',{signal:AbortSignal.abort()}));
  assert.equal(mock.mock.callCount(),2);
});
