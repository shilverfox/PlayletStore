import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { createNativeIntegrity, type NativeIntegrityBinding, SecurityError } from './src/index.ts';
const scope = 'a'.repeat(64);
test('integrity adapter binds scope and exact Unicode bytes; tampering is rejected', async () => {
  const key = randomBytes(32);
  const mac = (s: string, p: string) => createHmac('sha256', key).update(`foundation-release-state-v1\0test.app\0${s}\0${p}`).digest('base64');
  const native: NativeIntegrityBinding = {
    seal: async (s, p) => mac(s, p),
    verifySeal: async (s, p, tag) => mac(s, p) === tag,
  };
  const a = createNativeIntegrity(native, scope), b = createNativeIntegrity(native, 'b'.repeat(64));
  const value = '{"module":"中文😀","revision":1}', tag = await a.seal(value);
  assert.equal(await a.verify(value, tag), true);
  assert.equal(await a.verify(value + ' ', tag), false);
  assert.equal(await b.verify(value, tag), false);
});
test('native integrity preflight rejects malformed scope, Unicode, size and noncanonical tag', async () => {
  let calls = 0;
  const binding: NativeIntegrityBinding = { seal: async () => { calls++; return Buffer.alloc(32).toString('base64'); }, verifySeal: async () => { calls++; return true; } };
  assert.throws(() => createNativeIntegrity(binding, '../key'));
  const adapter = createNativeIntegrity(binding, scope);
  await assert.rejects(adapter.seal('\ud800'));
  await assert.rejects(adapter.seal('😀'.repeat(262145)));
  for (const tag of ['A'.repeat(43) + '==', 'A'.repeat(42) + 'B=', 'A'.repeat(44), 'A'.repeat(42) + '_='])
    await assert.rejects(adapter.verify('data', tag));
  assert.equal(calls, 0);
  assert.equal((await adapter.seal('x'.repeat(1048576))).length, 44);
  assert.equal(calls, 1);
});
test('integrity failure exposes no key or native payload; malformed results never succeed', async () => {
  const binding: NativeIntegrityBinding = { seal: async () => { throw Error('secret-key-or-payload'); }, verifySeal: async () => 'true' as unknown as boolean };
  const adapter = createNativeIntegrity(binding, scope);
  await assert.rejects(adapter.seal('secret-payload'), e => e instanceof SecurityError && e.code === 'integrity-unavailable' && e.cause === undefined && !String(e).includes('secret'));
  await assert.rejects(adapter.verify('payload', Buffer.alloc(32).toString('base64')));
  binding.seal = async () => 'invalid';
  await assert.rejects(adapter.seal('payload'));
  binding.verifySeal = async () => { throw Error('secret'); };
  await assert.rejects(adapter.verify('payload', Buffer.alloc(32).toString('base64')), e => e instanceof SecurityError && e.code === 'integrity-unavailable');
});
