import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiteControlNetwork } from '../src/foundation/host-control-network-lite.ts';
function fixture() {
  const ticket = {
    identity: {
      installation: 'install',
      environment: 'development' as const,
      generation: 1,
    },
    realm: { processNonce: 'process', realmId: 'realm' },
  };
  const controller = new AbortController();
  const calls: unknown[] = [];
  const cancelled: unknown[] = [];
  const resources = {
    signal: controller.signal,
    capture: () => ticket,
    assertCurrent: () => {
      if (controller.signal.aborted) throw Error('stale');
    },
  };
  const native = {
    controlRequest: async (input: unknown) => {
      calls.push(input);
      return { status: 200, headers: {}, bodyText: '{}' };
    },
    cancelNetworkRequest: async (input: unknown) => {
      cancelled.push(input);
    },
  };
  const network = createLiteControlNetwork(() => resources as never, native);
  return { native, network, ticket, controller, calls, cancelled };
}
test('Lite control transport forwards external audience headers to the real compiled-policy port with a current ticket', async () => {
  const f = fixture(),
    transport = f.network.create('host-configuration', 4096);
  await transport(
    {
      requestId: 'get-policy',
      url: 'https://config.example/v1',
      method: 'GET',
      headers: { Authorization: 'Bearer external-audience' },
    },
    new AbortController().signal,
  );
  const value = f.calls[0] as Record<string, unknown>;
  assert.equal(value.ticket, f.ticket);
  assert.equal(value.moduleId, 'host-configuration');
  assert.equal(value.maxResponseBytes, 4096);
  assert.deepEqual(value.headers, {
    Authorization: 'Bearer external-audience',
  });
  await transport.dispose();
});
test('Lite control transport rejects Session credential marker before native IO and closes on identity retirement', async () => {
  const f = fixture(),
    transport = f.network.create('host-upgrade', 4096),
    request = {
      requestId: 'upgrade',
      url: 'https://upgrade.example',
      method: 'GET',
      headers: {},
    };
  await assert.rejects(
    transport(
      { ...request, nativeSession: true },
      new AbortController().signal,
    ),
    /native-token-forbidden/,
  );
  assert.equal(f.calls.length, 0);
  f.controller.abort();
  await assert.rejects(
    transport(request, new AbortController().signal),
    /closed/,
  );
  await transport.dispose();
});
test('Lite control cancellation waits for the actual native drain and cannot publish a late response', async () => {
  const f = fixture();
  let complete!: (value: {
      status: number;
      headers: Record<string, string>;
      bodyText: string;
    }) => void,
    drain!: () => void;
  f.native.controlRequest = async (input) => {
    f.calls.push(input);
    return new Promise((done) => (complete = done));
  };
  f.native.cancelNetworkRequest = async (input) => {
    f.cancelled.push(input);
    await new Promise<void>((done) => (drain = done));
  };
  const transport = f.network.create('host-configuration', 100),
    controller = new AbortController();
  const request = transport(
    {
      requestId: 'held',
      url: 'https://config.example',
      method: 'GET',
      headers: {},
    },
    controller.signal,
  );
  controller.abort();
  complete({ status: 200, headers: {}, bodyText: '{}' });
  let settled = false;
  const rejected = assert.rejects(request, /cancelled/).then(() => {
    settled = true;
  });
  await new Promise((done) => setImmediate(done));
  assert.equal(settled, false);
  drain();
  await rejected;
  assert.equal(f.cancelled.length, 1);
  await transport.dispose();
});
