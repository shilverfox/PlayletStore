import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  HostResourcesV3,
  HostQueryClientV3,
} from '@foundation/session/host-v3';
import { NetworkClient } from '@foundation/network';
import { narrowV3Resources } from '../src/foundation/host-resources-v3.ts';

function fixture() {
  let live = true;
  const query: HostQueryClientV3 = {
    async cancelQueries() {},
    clear() {},
    getQueryCache: () => ({ getAll: () => [] }),
    getMutationCache: () => ({ getAll: () => [] }),
  };
  const identity = {
    installation: 'i',
    appId: 'app',
    environment: 'development',
    generation: 1,
    accountId: 'account',
  } as const;
  const fence = {
    installation: 'i',
    bootId: 'existing-boot',
    realmId: 'existing-realm',
    environment: 'development',
    generation: 1,
    revision: 2,
  } as const;
  const checkpoint = () => {
    if (!live) throw Error('closed');
  };
  const controller = new AbortController();
  let downloads = 0;
  const network = new NetworkClient({
    context: () => ({
      environmentId: 'development',
      moduleId: 'test',
      sessionId: 'test',
      baseUrl: 'https://example.test/',
    }),
    transport: async () => ({ status: 200, headers: {}, body: 'ok' }),
  });
  const source: HostResourcesV3<HostQueryClientV3> = {
    resourceProtocol: 3,
    identity,
    identityKey: 'existing-key',
    signal: controller.signal,
    query,
    network,
    captureFence() {
      checkpoint();
      return fence;
    },
    captureCurrent() {
      checkpoint();
      return { protocolVersion: 3, identity, fence };
    },
    ownDisposable(resource) {
      return {
        async dispose() {
          await resource.dispose();
        },
      };
    },
    async ownNetwork() {
      throw Error('unexercised');
    },
    async openStorage() {
      throw Error('unexercised');
    },
    transfers: {
      downloader: {
        async download() {
          throw Error('unexercised');
        },
        async downloadWithResult() {
          downloads++;
          return {
            requestId: 'r',
            handle: 'actual-port-handle',
            size: 2,
            sha256: 'a'.repeat(64),
          };
        },
      },
      uploader: {
        async upload() {
          throw Error('unexercised');
        },
        async pickFile() {
          throw Error('unexercised');
        },
      },
      async releaseTransfer() {},
    },
  };
  return {
    source,
    close() {
      live = false;
      controller.abort();
    },
    downloads: () => downloads,
  };
}
test('narrow V3 projection exposes only portable guarantees and rejects retired tickets', async () => {
  const f = fixture(),
    resources = narrowV3Resources(f.source);
  assert.equal(resources.resourceProtocol, 'lite-1');
  assert.deepEqual(Object.keys(resources.identity).sort(), [
    'environment',
    'generation',
    'installation',
  ]);
  for (const field of [
    'captureFence',
    'captureCurrent',
    'lease',
    'revision',
    'session',
  ])
    assert.equal(field in resources, false);
  const ticket = resources.capture();
  resources.assertCurrent(ticket);
  assert.deepEqual(ticket.realm, {
    processNonce: 'existing-boot',
    realmId: 'existing-realm',
  });
  f.close();
  assert.throws(() => resources.assertCurrent(ticket), /closed|stale/);
  await assert.rejects(
    resources.request({ path: 'x', method: 'GET' }),
    /closed|stale/,
  );
});
test('narrow transfer and disposal forward to the original ports', async () => {
  const f = fixture(),
    resources = narrowV3Resources(f.source);
  const value = await resources.transfer({
    url: 'https://example.test/x',
    expectedSize: 2,
    signal: f.source.signal,
  });
  assert.equal(value.handle, 'actual-port-handle');
  assert.equal(f.downloads(), 1);
  let disposed = 0;
  await resources
    .ownDisposable({
      dispose() {
        disposed++;
      },
    })
    .dispose();
  assert.equal(disposed, 1);
});
