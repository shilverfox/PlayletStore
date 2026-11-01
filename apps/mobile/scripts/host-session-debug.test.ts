import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';

import { ModuleScope } from '@foundation/core';
import { createDebugLink } from '../../../packages/foundation-debug/src/index.ts';
import { NativeModuleStorage } from '../../../packages/foundation-module-runtime/src/native-storage.ts';
import { NodeModuleStorage } from '../../../packages/foundation-module-runtime/src/node.ts';
import type { SessionFence } from '@foundation/session/fenced-v2';
import {
  createDurableHostSessionDebugProvider,
  type NativeDebugIdentityBinding,
} from '../src/foundation/host-session-debug.ts';
import {
  hostSessionIdentityKey,
  type HostSessionIdentity,
} from '../src/foundation/host-session.ts';

/** Deliberate native registry producer model. Actual controller, filesystem,
 * NativeModuleStorage pre-create hook and OS flock are used. No device, secure
 * storage, Session native gate or native implementation proof is claimed. */
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'debug-identity-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const files = new NodeModuleStorage(root);
  let fence: SessionFence = {
    installation: 'installation',
    bootId: 'boot',
    realmId: 'realm-1',
    environment: 'development',
    generation: 4,
    revision: 8,
  };
  const identity: HostSessionIdentity = {
    installation: 'installation',
    appId: 'test.app',
    environment: 'development',
    accountId: 'account-a',
    generation: 4,
  };
  type Session = {
    sessionId: string;
    namespace: string;
    stages: string[];
    repairs: {
      journal: string;
      stage: string;
      target: string;
      quarantine: string;
    }[];
    handoff: { link: string; digest: string; expiresAt: number } | null;
    executionRealm: string | null;
  };
  type Record = {
    identity: HostSessionIdentity;
    retired: boolean;
    complete: boolean;
    sessions: Session[];
  };
  const trace: string[] = [];
  let previous: HostSessionIdentity | undefined;
  let unknownLegacy = false;
  let failReload = false;
  const run = <T>(work: (rows: Record[]) => Promise<T>): Promise<T> =>
    files.withExclusiveLock(async () => {
      const raw = await files.readText('pointers/debug-model.json');
      if (raw === null && unknownLegacy) throw new Error('migration-required');
      const rows = raw === null ? [] : (JSON.parse(raw) as Record[]);
      const result = await work(rows);
      await files.writeTextAtomic(
        'pointers/debug-model.json',
        JSON.stringify(rows),
      );
      return result;
    });
  const receipt = (target: HostSessionIdentity, status: string) => ({
    protocolVersion: 2,
    identity: target,
    status,
  });
  const lookup = (rows: Record[], target: HostSessionIdentity) => {
    const row = rows.find(
      (value) =>
        hostSessionIdentityKey(value.identity) ===
        hostSessionIdentityKey(target),
    );
    if (!row) throw new Error('mapping-required');
    return row;
  };
  const assertCurrent = (target: HostSessionIdentity, input: SessionFence) => {
    assert.deepEqual(input, fence);
    assert.equal(target.generation, fence.generation);
  };
  const binding: NativeDebugIdentityBinding = {
    async getIdentityCapabilities() {
      return {
        protocolVersion: 2,
        durableIdentityCleanup: true,
        sessionFence: true,
        legacyInventory: true,
      };
    },
    async prepareIdentity(input) {
      return run(async (rows) => {
        assertCurrent(input.identity, input.fence);
        const existing = rows.find(
          (value) =>
            hostSessionIdentityKey(value.identity) ===
            hostSessionIdentityKey(input.identity),
        );
        if (existing?.retired) throw new Error('identity-retired');
        if (!existing)
          rows.push({
            identity: input.identity,
            retired: false,
            complete: false,
            sessions: [],
          });
        trace.push('prepare');
        return receipt(input.identity, 'prepared');
      });
    },
    async registerIdentitySession(input) {
      return run(async (rows) => {
        assertCurrent(input.identity, input.fence);
        const row = lookup(rows, input.identity);
        if (row.retired) throw new Error('identity-retired');
        for (const other of rows)
          if (
            other !== row &&
            !other.complete &&
            other.sessions.some((value) => value.namespace === input.namespace)
          )
            throw new Error('namespace-conflict');
        if (
          !row.sessions.some(
            (value) => value.sessionId === input.debugSessionId,
          )
        )
          row.sessions.push({
            sessionId: input.debugSessionId,
            namespace: input.namespace,
            stages: [],
            repairs: [],
            handoff: null,
            executionRealm: null,
          });
        trace.push('register');
        return {
          ...receipt(input.identity, 'registered'),
          debugSessionId: input.debugSessionId,
          namespace: input.namespace,
        };
      });
    },
    async registerIdentityStage(input) {
      return run(async (rows) => {
        assertCurrent(input.identity, input.fence);
        const row = lookup(rows, input.identity);
        if (row.retired) throw new Error('identity-retired');
        const session = row.sessions.find(
          (value) =>
            value.sessionId === input.debugSessionId &&
            value.namespace === input.namespace,
        );
        if (!session) throw new Error('session-mapping-required');
        await assert.rejects(fs.stat(path.join(root, input.stage)), {
          code: 'ENOENT',
        });
        if (!session.stages.includes(input.stage))
          session.stages.push(input.stage);
        trace.push('stage-before-mkdir');
        return {
          ...receipt(input.identity, 'registered'),
          debugSessionId: input.debugSessionId,
          namespace: input.namespace,
          stage: input.stage,
        };
      });
    },
    async registerIdentityRepair(input) {
      return run(async (rows) => {
        assertCurrent(input.identity, input.fence);
        const row = lookup(rows, input.identity);
        if (row.retired) throw new Error('identity-retired');
        const session = row.sessions.find(
          (value) =>
            value.sessionId === input.debugSessionId &&
            value.namespace === input.namespace,
        );
        if (!session || !session.stages.includes(input.stage))
          throw new Error('stage-mapping-required');
        await assert.rejects(fs.stat(path.join(root, input.journal)), {
          code: 'ENOENT',
        });
        await assert.rejects(fs.stat(path.join(root, input.quarantine)), {
          code: 'ENOENT',
        });
        const repair = {
          journal: input.journal,
          stage: input.stage,
          target: input.target,
          quarantine: input.quarantine,
        };
        if (!session.repairs.some((value) => value.journal === input.journal))
          session.repairs.push(repair);
        trace.push('repair-before-journal');
        return {
          ...receipt(input.identity, 'registered'),
          debugSessionId: input.debugSessionId,
          namespace: input.namespace,
          ...repair,
        };
      });
    },
    async registerIdentityHandoff(input) {
      return run(async (rows) => {
        assertCurrent(input.identity, input.fence);
        const row = lookup(rows, input.identity);
        if (row.retired) throw new Error('identity-retired');
        const session = row.sessions.find(
          (value) =>
            value.sessionId === input.debugSessionId &&
            value.namespace === input.namespace,
        );
        if (!session) throw new Error('session-mapping-required');
        assert.equal(
          createHash('sha256').update(input.link).digest('hex'),
          input.digest,
        );
        session.handoff = {
          link: input.link,
          digest: input.digest,
          expiresAt: input.expiresAt,
        };
        trace.push('handoff-persisted');
        return {
          ...receipt(input.identity, 'registered'),
          debugSessionId: input.debugSessionId,
          namespace: input.namespace,
        };
      });
    },
    async clearIdentityHandoff(input) {
      return run(async (rows) => {
        assertCurrent(input.identity, input.fence);
        const row = lookup(rows, input.identity),
          session = row.sessions.find(
            (s) =>
              s.sessionId === input.debugSessionId &&
              s.namespace === input.namespace,
          );
        if (!session) throw new Error('session-mapping-required');
        if (row.retired && !row.complete) throw new Error('identity-retired');
        if (!row.complete && session.handoff) {
          if (session.handoff.digest !== input.digest)
            throw new Error('handoff-digest-conflict');
          session.handoff = null;
        }
        trace.push('handoff-cleared');
        return {
          ...receipt(input.identity, 'cleared'),
          debugSessionId: input.debugSessionId,
          namespace: input.namespace,
        };
      });
    },
    async consumeIdentityHandoff(input) {
      return run(async (rows) => {
        assertCurrent(input.identity, input.fence);
        const raw = await files.readText(
          'pointers/debug-eligible-escrow-model.json',
        );
        if (raw === null)
          return { ...receipt(input.identity, 'empty'), handoff: null };
        const escrow = JSON.parse(raw);
        assert.deepEqual(escrow.identity, input.identity);
        const row = lookup(rows, input.identity);
        if (row.retired) throw new Error('identity-retired');
        await fs.rm(
          path.join(root, 'pointers/debug-eligible-escrow-model.json'),
        );
        trace.push('handoff-consumed');
        return {
          ...receipt(input.identity, 'consumed'),
          handoff: escrow.handoff,
        };
      });
    },
    async markIdentityExecuting(input) {
      return run(async (rows) => {
        assertCurrent(input.identity, input.fence);
        const row = lookup(rows, input.identity);
        if (row.retired) throw new Error('identity-retired');
        const session = row.sessions.find(
          (value) =>
            value.sessionId === input.debugSessionId &&
            value.namespace === input.namespace,
        );
        if (!session) throw new Error('session-mapping-required');
        session.executionRealm = fence.realmId;
        trace.push('persist-executing');
        return {
          ...receipt(input.identity, 'executing'),
          debugSessionId: input.debugSessionId,
          namespace: input.namespace,
        };
      });
    },
    async beginIdentityCleanup(input) {
      return run(async (rows) => {
        const row = lookup(rows, input.identity);
        if (!row.retired) assert.deepEqual(input.identity, previous);
        row.retired = true;
        trace.push('retire-first');
        return receipt(input.identity, 'pending');
      });
    },
    async completeIdentityCleanup(input) {
      return run(async (rows) => {
        const row = lookup(rows, input.identity);
        assert.equal(row.retired, true);
        if (row.complete) return receipt(input.identity, 'completed');
        for (const session of row.sessions) {
          for (const prefix of ['installed', 'pointers'])
            await fs.rm(path.join(root, prefix, session.namespace), {
              recursive: true,
              force: true,
            });
          for (const repair of session.repairs)
            for (const handle of [repair.journal, repair.quarantine])
              await fs.rm(path.join(root, handle), {
                recursive: true,
                force: true,
              });
          session.handoff = null;
          for (const stage of session.stages)
            await fs.rm(path.join(root, stage), {
              recursive: true,
              force: true,
            });
        }
        trace.push('exact-native-cleanup');
        if (
          row.sessions.some((value) => value.executionRealm === fence.realmId)
        )
          return receipt(input.identity, 'restart-required');
        row.complete = true;
        return receipt(input.identity, 'completed');
      });
    },
  };
  const provider = await createDurableHostSessionDebugProvider(binding, {
    appId: 'test.app',
    environment: 'development',
  });
  const storage = new NativeModuleStorage(
    {
      async mkdir(value) {
        trace.push('mkdir');
        await fs.mkdir(path.join(root, value), { recursive: true });
      },
      removeTree: (value) =>
        fs.rm(path.join(root, value), { recursive: true, force: true }),
      moveDirectory: async (source, target) => {
        await fs.mkdir(path.dirname(path.join(root, target)), {
          recursive: true,
        });
        await fs.rename(path.join(root, source), path.join(root, target));
      },
      readText: (value) => files.readText(value),
      writeTextAtomic: (value, text) => files.writeTextAtomic(value, text),
      inspectFile: async (value) => {
        const stat = await fs.stat(path.join(root, value));
        return {
          size: stat.size,
          sha256: createHash('sha256')
            .update(await fs.readFile(path.join(root, value)))
            .digest('hex'),
        };
      },
      listChildren: (value) => files.listChildren(value),
      acquireModuleLock: async () => 'unused',
      releaseModuleLock: async () => {},
    },
    () => `debug-v2-${randomUUID()}`,
    {
      beforeCreateStage: provider.beforeCreateStage(identity, () => fence),
      beforeCreateRepair: provider.beforeCreateRepair(identity, () => fence),
    },
  );
  const owner = new ModuleScope({
    moduleId: 'debug-host',
    sessionId: 'owned-controller',
  });
  t.after(() => owner.dispose());
  const controller = provider.createController(identity, () => fence, {
    host: {
      appId: 'test.app',
      platform: 'android',
      runtimeId: 'runtime',
      sdkVersion: '1.0.0',
      enabled: true,
    },
    owner,
    trustedSessionOrigins: ['https://debug.test'],
    trustedArtifactOrigins: ['https://artifact.test'],
    async fetchJson(url) {
      trace.push(url.includes('envelope') ? 'fetch-artifact' : 'fetch-session');
      return {
        url,
        value: url.includes('envelope')
          ? { manifest: { moduleId: 'demo', routes: ['App'] }, signature: {} }
          : {
              schemaVersion: 1,
              sessionId: 'session-a',
              mode: 'bundle',
              appId: 'test.app',
              moduleId: 'demo',
              platform: 'android',
              runtimeId: 'runtime',
              sdkVersionRange: '*',
              expiresAt: Date.now() + 60_000,
              entryRoute: 'App',
              artifactManifestUrl: 'https://artifact.test/envelope',
            },
      };
    },
    artifactBaseUrl: () => 'https://artifact.test/artifact/',
    async install(_artifact, _base, input) {
      const namespace = `debug/${input.debugSessionId}/demo`;
      const stage = await storage.createStage(
        namespace,
        'sha256:' + 'a'.repeat(64),
      );
      await fs.writeFile(
        path.join(root, stage, 'bundle.js'),
        'REAL-FS-FIXTURE',
      );
      await fs.mkdir(path.join(root, 'installed', namespace), {
        recursive: true,
      });
      await fs.writeFile(
        path.join(root, 'installed', namespace, 'fixture.js'),
        'owned',
      );
      trace.push('install');
      return namespace;
    },
    async execute() {
      trace.push('execute');
    },
    async cleanup(namespace) {
      trace.push('controller-cleanup');
      await fs.rm(path.join(root, 'installed', namespace), {
        recursive: true,
        force: true,
      });
    },
    async reload() {
      trace.push('reload-requested');
      if (failReload) throw Error('reload-unavailable');
    },
  });
  return {
    root,
    files,
    identity,
    binding,
    provider,
    controller,
    storage,
    trace,
    captureFence: () => fence,
    retire() {
      previous = identity;
      fence = { ...fence, generation: 5, revision: fence.revision + 1 };
    },
    coldRealm() {
      fence = { ...fence, realmId: 'realm-2', revision: fence.revision + 1 };
    },
    unknownLegacy() {
      unknownLegacy = true;
    },
    reloadFailure(value: boolean) {
      failReload = value;
    },
  };
}
const link = createDebugLink('https://debug.test/session?token=fixture');

test('controller durably registers session before artifact HTTP, stage before mkdir, execution realm before execute', async (t) => {
  const f = await fixture(t);
  await f.controller.open(link);
  assert.ok(f.trace.indexOf('prepare') < f.trace.indexOf('fetch-session'));
  assert.ok(f.trace.indexOf('register') < f.trace.indexOf('fetch-artifact'));
  assert.ok(f.trace.indexOf('stage-before-mkdir') < f.trace.indexOf('mkdir'));
  assert.ok(f.trace.indexOf('persist-executing') < f.trace.indexOf('execute'));
  await f.controller.close();
});

test('executed same realm cannot ACK; cold new realm replays old receipt without touching a rebound same namespace', async (t) => {
  const f = await fixture(t);
  await f.controller.open(link);
  f.retire();
  await assert.rejects(
    f.provider.closeIdentity(f.identity, new AbortController().signal),
    /restart-required/,
  );
  assert.ok(
    f.trace.indexOf('retire-first') < f.trace.indexOf('controller-cleanup'),
  );
  assert.ok(f.trace.includes('reload-requested'));
  f.coldRealm();
  await f.provider.closeIdentity(f.identity, new AbortController().signal);
  const next = {
    ...f.identity,
    accountId: 'account-b',
    generation: f.captureFence().generation,
  };
  await f.provider.prepareIdentity(
    next,
    f.captureFence(),
    new AbortController().signal,
  );
  await f.binding.registerIdentitySession({
    protocolVersion: 2,
    identity: next,
    fence: f.captureFence(),
    debugSessionId: 'session-a',
    moduleId: 'demo',
    namespace: 'debug/session-a/demo',
    owner: { moduleId: 'debug-host', sessionId: 'new-controller' },
  });
  await fs.mkdir(path.join(f.root, 'installed/debug/session-a/demo'), {
    recursive: true,
  });
  await fs.writeFile(
    path.join(f.root, 'installed/debug/session-a/demo/retained.js'),
    'new-account',
  );
  await f.provider.closeIdentity(f.identity, new AbortController().signal);
  assert.equal(
    await fs.readFile(
      path.join(f.root, 'installed/debug/session-a/demo/retained.js'),
      'utf8',
    ),
    'new-account',
  );
});

test('unknown legacy/missing old mapping is blocked; neither fetch nor clear-all is used', async (t) => {
  const f = await fixture(t);
  f.unknownLegacy();
  await assert.rejects(f.controller.open(link));
  assert.equal(f.trace.includes('fetch-session'), false);
  await assert.rejects(
    f.provider.closeIdentity(f.identity, new AbortController().signal),
    /migration-required/,
  );
  assert.equal(f.trace.includes('exact-native-cleanup'), false);
});

test('missing bridge and wrong/extra receipt metadata fail closed', async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    createDurableHostSessionDebugProvider(undefined!, {
      appId: 'test.app',
      environment: 'development',
    }),
    /unsupported/,
  );
  f.binding.prepareIdentity = async (input) => ({
    protocolVersion: 2,
    identity: { ...input.identity, generation: 99 },
    status: 'prepared',
  });
  await assert.rejects(
    f.provider.prepareIdentity(
      f.identity,
      f.captureFence(),
      new AbortController().signal,
    ),
    /receipt/,
  );
});

test('real NativeModuleStorage repair registers exact journal and quarantine before writing or moving either', async (t) => {
  const f = await fixture(t);
  await f.controller.open(link);
  const namespace = 'debug/session-a/demo',
    id = 'sha256:' + 'a'.repeat(64),
    body = 'replacement';
  const stage = await f.storage.createStage(namespace, id),
    target = `installed/${namespace}/${'a'.repeat(64)}`;
  await fs.writeFile(path.join(f.root, stage, 'index.bundle'), body);
  await fs.writeFile(
    path.join(f.root, stage, 'signed-artifact.json'),
    JSON.stringify({
      manifest: {
        files: [
          {
            path: 'index.bundle',
            size: Buffer.byteLength(body),
            sha256: createHash('sha256').update(body).digest('hex'),
          },
        ],
      },
    }),
  );
  await fs.mkdir(path.join(f.root, target), { recursive: true });
  await fs.writeFile(
    path.join(f.root, target, 'index.bundle'),
    'corrupt-existing',
  );
  await f.storage.commitStage(stage, namespace, id);
  assert.ok(f.trace.includes('repair-before-journal'));
  assert.equal(
    await fs.readFile(path.join(f.root, target, 'index.bundle'), 'utf8'),
    body,
  );
  const rows = JSON.parse(
    (await f.files.readText('pointers/debug-model.json'))!,
  );
  assert.equal(rows[0].sessions[0].repairs.length, 1);
  assert.equal(
    await f.files.readText(rows[0].sessions[0].repairs[0].journal),
    null,
  );
  assert.equal(
    await fs.readFile(
      path.join(
        f.root,
        rows[0].sessions[0].repairs[0].quarantine,
        'index.bundle',
      ),
      'utf8',
    ),
    'corrupt-existing',
  );
  await f.controller.close();
});

test('handoff persists before reload and consumes an explicitly modeled eligible escrow once', async (t) => {
  const f = await fixture(t);
  await f.controller.open(link);
  const handoff = {
    debugSessionId: 'session-a',
    moduleId: 'demo',
    namespace: 'debug/session-a/demo',
    link,
    digest: createHash('sha256').update(link).digest('hex'),
    expiresAt: Date.now() + 60000,
  };
  const owner = { moduleId: 'debug-host', sessionId: 'owned-controller' },
    signal = new AbortController().signal;
  await f.provider.registerHandoff(
    f.identity,
    f.captureFence,
    owner,
    handoff,
    signal,
  );
  const rows = JSON.parse(
    (await f.files.readText('pointers/debug-model.json'))!,
  );
  assert.equal(rows[0].sessions[0].handoff.digest, handoff.digest);
  // This test supplies the native eligibility producer explicitly; native restore,
  // account validation and escrow eligibility are covered by production native tests.
  await f.files.writeTextAtomic(
    'pointers/debug-eligible-escrow-model.json',
    JSON.stringify({ identity: f.identity, handoff }),
  );
  assert.deepEqual(
    await f.provider.consumeHandoff(f.identity, f.captureFence, owner, signal),
    handoff,
  );
  assert.equal(
    await f.provider.consumeHandoff(f.identity, f.captureFence, owner, signal),
    null,
  );
  f.binding.consumeIdentityHandoff = async (input) => ({
    protocolVersion: 2,
    identity: input.identity,
    status: 'empty',
    handoff,
  });
  await assert.rejects(
    f.provider.consumeHandoff(f.identity, f.captureFence, owner, signal),
    /receipt/,
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    f.provider.registerHandoff(
      f.identity,
      f.captureFence,
      owner,
      handoff,
      controller.signal,
    ),
  );
  await f.controller.close();
});

test('repair and handoff methods are mandatory; malformed repair receipt cannot acknowledge persistence', async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    createDurableHostSessionDebugProvider(
      { ...f.binding, registerIdentityRepair: undefined! },
      { appId: 'test.app', environment: 'development' },
    ),
    /unsupported/,
  );
  await assert.rejects(
    createDurableHostSessionDebugProvider(
      { ...f.binding, clearIdentityHandoff: undefined! },
      { appId: 'test.app', environment: 'development' },
    ),
    /unsupported/,
  );
  await f.controller.open(link);
  f.binding.registerIdentityRepair = async (input) => ({
    ...input,
    status: 'registered',
    secret: 'unexpected',
  });
  await assert.rejects(
    f.provider.beforeCreateRepair(f.identity, f.captureFence)(
      'debug/session-a/demo',
      {
        journal: 'journals/debug-v2-r.json',
        stage: 'staging/modules-debug-v2-s',
        target: `installed/debug/session-a/demo/${'a'.repeat(64)}`,
        quarantine: 'quarantine/debug-v2-r',
      },
    ),
  );
  await f.controller.close();
});

test('uncertain native begin still closes actual realm controller but never proceeds to native cleanup ACK', async (t) => {
  const f = await fixture(t);
  await f.controller.open(link);
  f.binding.beginIdentityCleanup = async () => {
    throw new Error('native-retirement-observer-failed');
  };
  await assert.rejects(
    f.provider.closeIdentity(f.identity, new AbortController().signal),
    /observer-failed/,
  );
  assert.ok(f.trace.includes('controller-cleanup'));
  assert.ok(f.trace.includes('reload-requested'));
  assert.equal(f.trace.includes('exact-native-cleanup'), false);
});

test('explicit handoff clear persists exact digest; stale clear cannot erase a newer saved handoff or accept an uncertain result', async (t) => {
  const f = await fixture(t);
  await f.controller.open(link);
  const owner = { moduleId: 'debug-host', sessionId: 'owned-controller' },
    signal = new AbortController().signal;
  const first = {
    debugSessionId: 'session-a',
    moduleId: 'demo',
    namespace: 'debug/session-a/demo',
    link,
    digest: createHash('sha256').update(link).digest('hex'),
    expiresAt: Date.now() + 60000,
  };
  await f.provider.registerHandoff(
    f.identity,
    f.captureFence,
    owner,
    first,
    signal,
  );
  await assert.rejects(
    f.provider.clearHandoff(
      f.identity,
      f.captureFence,
      owner,
      { ...first, digest: '0'.repeat(64) },
      signal,
    ),
    /conflict/,
  );
  await f.provider.clearHandoff(
    f.identity,
    f.captureFence,
    owner,
    first,
    signal,
  );
  await f.provider.clearHandoff(
    f.identity,
    f.captureFence,
    owner,
    first,
    signal,
  );
  const rows = () =>
    f.files
      .readText('pointers/debug-model.json')
      .then((raw) => JSON.parse(raw!));
  assert.equal((await rows())[0].sessions[0].handoff, null);
  const nextLink = createDebugLink(
      'https://debug.test/session?token=next-fixture',
    ),
    next = {
      ...first,
      link: nextLink,
      digest: createHash('sha256').update(nextLink).digest('hex'),
    };
  await f.provider.registerHandoff(
    f.identity,
    f.captureFence,
    owner,
    next,
    signal,
  );
  await assert.rejects(
    f.provider.clearHandoff(f.identity, f.captureFence, owner, first, signal),
    /conflict/,
  );
  assert.equal((await rows())[0].sessions[0].handoff.digest, next.digest);
  f.binding.clearIdentityHandoff = async (input) => ({
    protocolVersion: 2,
    identity: input.identity,
    debugSessionId: input.debugSessionId,
    namespace: input.namespace,
    status: 'registered',
  });
  await assert.rejects(
    f.provider.clearHandoff(f.identity, f.captureFence, owner, next, signal),
    /receipt/,
  );
  await f.controller.close();
});

test('only exact native E_RESTART_REQUIRED reaches actual DebugSessionController as reload-required before execute', async (t) => {
  for (const code of ['E_RESTART_REQUIRED', 'E_DEBUG_OWNER']) {
    const f = await fixture(t);
    f.binding.markIdentityExecuting = async () => {
      throw Object.assign(new Error('native execution rejected'), { code });
    };
    const expected =
      code === 'E_RESTART_REQUIRED'
        ? 'reload-required'
        : 'debug-session-failed';
    await assert.rejects(
      f.controller.open(link),
      (error: unknown) =>
        error instanceof Error && 'code' in error && error.code === expected,
    );
    assert.equal(f.controller.snapshot().errorCode, expected);
    assert.equal(
      f.controller.snapshot().status,
      code === 'E_RESTART_REQUIRED' ? 'reload-required' : 'error',
    );
    assert.equal(f.trace.includes('execute'), false);
    await f.controller.close();
  }
});

function gate<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function prepareOnly(f: Awaited<ReturnType<typeof fixture>>) {
  await f.provider.prepareIdentity(
    f.identity,
    f.captureFence(),
    new AbortController().signal,
  );
  await f.binding.registerIdentitySession({
    protocolVersion: 2,
    identity: f.identity,
    fence: f.captureFence(),
    debugSessionId: 'session-a',
    moduleId: 'demo',
    namespace: 'debug/session-a/demo',
    owner: { moduleId: 'debug-host', sessionId: 'owned-controller' },
  });
}
for (const outcome of ['success', 'failure'] as const)
  test(`timed-out stage original ${outcome} remains owned until exact retirement drains`, async (t) => {
    const f = await fixture(t);
    await prepareOnly(f);
    const entered = gate(),
      late = gate();
    const original = f.binding.registerIdentityStage;
    f.binding.registerIdentityStage = async (input) => {
      const receipt = await original(input);
      entered.resolve();
      await late.promise;
      if (outcome === 'failure') throw Error('late-native-observer-failure');
      return receipt;
    };
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const originalFence = f.captureFence();
    const stage = f.provider.beforeCreateStage(f.identity, () => originalFence);
    const registration = stage(
      'debug/session-a/demo',
      'staging/modules-debug-v2-late',
    );
    const rejected = assert.rejects(registration, /host-session-debug-timeout/);
    await entered.promise;
    t.mock.timers.tick(5000);
    await rejected;
    await assert.rejects(
      stage('debug/session-a/demo', 'staging/modules-debug-v2-new'),
      /retiring/,
    );
    f.retire();
    let done = false;
    const retirement = f.provider
      .closeIdentity(f.identity, new AbortController().signal)
      .then(() => {
        done = true;
      });
    await new Promise<void>((r) => setImmediate(r));
    assert.equal(done, false);
    assert.equal(f.trace.includes('exact-native-cleanup'), false);
    late.resolve();
    await retirement;
    assert.ok(f.trace.includes('exact-native-cleanup'));
    // The captured old factory cannot turn a late reply into a new producer.
    await assert.rejects(
      stage('debug/session-a/demo', 'staging/modules-debug-v2-after'),
      /retiring/,
    );
    const next = {
      ...f.identity,
      accountId: 'account-b',
      generation: f.captureFence().generation,
    };
    await f.provider.prepareIdentity(
      next,
      f.captureFence(),
      new AbortController().signal,
    );
    assert.equal(f.trace.filter((x) => x === 'stage-before-mkdir').length, 1);
  });

test('native begin observer timeout closes controllers but cannot complete before its actual receipt', async (t) => {
  const f = await fixture(t);
  await prepareOnly(f);
  f.retire();
  const entered = gate(),
    late = gate();
  const original = f.binding.beginIdentityCleanup;
  let calls = 0;
  f.binding.beginIdentityCleanup = async (input) => {
    calls++;
    const receipt = await original(input);
    entered.resolve();
    await late.promise;
    return receipt;
  };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const closing = f.provider.closeIdentity(
    f.identity,
    new AbortController().signal,
  );
  const rejected = assert.rejects(closing, /host-session-debug-timeout/);
  await entered.promise;
  t.mock.timers.tick(5000);
  await rejected;
  await new Promise<void>((r) => setImmediate(r));
  assert.equal(f.controller.snapshot().status, 'closed');
  assert.equal(f.trace.includes('exact-native-cleanup'), false);
  const join = f.provider.closeIdentity(
    f.identity,
    new AbortController().signal,
  );
  late.resolve();
  await join;
  assert.equal(
    calls,
    1,
    'join the exact in-flight begin, do not reissue after timeout',
  );
  assert.equal(f.trace.filter((x) => x === 'exact-native-cleanup').length, 1);
});

test('V3 settle waits the raw controller close after observer timeout, blocking old factories', async (t) => {
  const f = await fixture(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await f.controller.open(link);
  const entered = gate(),
    late = gate();
  const original = f.controller.close.bind(f.controller);
  let closeCalls = 0;
  f.controller.close = async () => {
    closeCalls++;
    await original();
    entered.resolve();
    await late.promise;
  };
  const closing = f.provider.settleControllers(
    f.identity,
    new AbortController().signal,
  );
  const rejected = assert.rejects(closing, /host-session-debug-timeout/);
  await entered.promise;
  t.mock.timers.tick(5000);
  await rejected;
  await assert.rejects(
    f.provider.beforeCreateStage(f.identity, f.captureFence)(
      'debug/session-a/demo',
      'staging/modules-debug-v2-blocked',
    ),
    /retiring/,
  );
  let done = false;
  const join = f.provider
    .settleControllers(f.identity, new AbortController().signal)
    .then(() => {
      done = true;
    });
  await new Promise<void>((r) => setImmediate(r));
  assert.equal(done, false);
  assert.equal(
    closeCalls,
    1,
    'an observer timeout never redispatches a pending close',
  );
  late.resolve();
  await join;
  assert.equal(closeCalls, 1);
  assert.equal(
    f.trace.includes('exact-native-cleanup'),
    false,
    'V3 native retirement remains owned by the lifecycle coordinator',
  );
});

test('observer abort does not abandon original registration or acknowledge cleanup early', async (t) => {
  const f = await fixture(t);
  const entered = gate(),
    late = gate();
  const original = f.binding.prepareIdentity;
  f.binding.prepareIdentity = async (input) => {
    const receipt = await original(input);
    entered.resolve();
    await late.promise;
    return receipt;
  };
  const lifetime = new AbortController();
  const preparing = f.provider.prepareIdentity(
    f.identity,
    f.captureFence(),
    lifetime.signal,
  );
  const rejected = assert.rejects(preparing, /cancelled/);
  await entered.promise;
  lifetime.abort();
  await rejected;
  f.retire();
  let done = false;
  const closing = f.provider
    .closeIdentity(f.identity, new AbortController().signal)
    .then(() => {
      done = true;
    });
  await new Promise<void>((r) => setImmediate(r));
  assert.equal(done, false);
  late.resolve();
  await closing;
});

test('retirement reaches pending fixed point and a local drain never substitutes for native cleanup', async (t) => {
  const f = await fixture(t);
  await prepareOnly(f);
  const handoff = {
    debugSessionId: 'session-a',
    moduleId: 'demo',
    namespace: 'debug/session-a/demo',
    link,
    digest: createHash('sha256').update(link).digest('hex'),
    expiresAt: Date.now() + 60000,
  };
  const owner = { moduleId: 'debug-host', sessionId: 'owned-controller' };
  await f.provider.registerHandoff(
    f.identity,
    f.captureFence,
    owner,
    handoff,
    new AbortController().signal,
  );
  const entered = gate(),
    late = gate();
  const originalClear = f.binding.clearIdentityHandoff;
  f.binding.clearIdentityHandoff = async (input) => {
    const receipt = await originalClear(input);
    entered.resolve();
    await late.promise;
    return receipt;
  };
  const originalClose = f.controller.close.bind(f.controller);
  let clearing: Promise<void> | undefined;
  f.controller.close = async () => {
    await originalClose();
    // This native negative-only cleanup outlives the close callback itself.
    clearing = f.provider.clearHandoff(
      f.identity,
      f.captureFence,
      owner,
      handoff,
      new AbortController().signal,
    );
    void clearing.catch(() => {});
  };
  let localDone = false;
  const local = f.provider
    .settleControllers(f.identity, new AbortController().signal)
    .then(() => {
      localDone = true;
    });
  await entered.promise;
  await new Promise<void>((r) => setImmediate(r));
  assert.equal(
    localDone,
    false,
    'new raw native work cannot escape a one-time snapshot',
  );
  f.retire();
  const native = f.provider.closeIdentity(
    f.identity,
    new AbortController().signal,
  );
  assert.equal(f.trace.includes('exact-native-cleanup'), false);
  late.resolve();
  await local;
  await clearing;
  await native;
  assert.ok(f.trace.includes('retire-first'));
  assert.ok(
    f.trace.includes('exact-native-cleanup'),
    'local-only settle is not a native cleanup ACK',
  );
});

test('explicit retirement retry may retry a truly rejected Core close after reload recovers', async (t) => {
  const f = await fixture(t);
  await f.controller.open(link);
  f.reloadFailure(true);
  await assert.rejects(
    f.provider.settleControllers(f.identity, new AbortController().signal),
    /cleanup-incomplete/,
  );
  assert.equal(f.controller.snapshot().status, 'reload-required');
  assert.equal(f.trace.filter((x) => x === 'reload-requested').length, 1);
  // The first raw close has actually rejected. This is an explicit later
  // attempt, not a redispatch caused by an observer timeout.
  f.reloadFailure(false);
  await f.provider.settleControllers(f.identity, new AbortController().signal);
  assert.equal(f.controller.snapshot().status, 'closed');
  assert.equal(f.trace.filter((x) => x === 'reload-requested').length, 2);
});

test('resolved invalid receipt quarantines positive producers until exact native retirement', async (t) => {
  const f = await fixture(t);
  const original = f.binding.prepareIdentity;
  let calls = 0;
  f.binding.prepareIdentity = async (input) => {
    calls++;
    const receipt = await original(input);
    return calls === 1
      ? {
          ...(receipt as object),
          identity: { ...input.identity, generation: 99 },
        }
      : receipt;
  };
  await assert.rejects(
    f.provider.prepareIdentity(
      f.identity,
      f.captureFence(),
      new AbortController().signal,
    ),
    /receipt/,
  );
  await assert.rejects(
    f.provider.prepareIdentity(
      f.identity,
      f.captureFence(),
      new AbortController().signal,
    ),
    /retiring/,
  );
  assert.equal(
    calls,
    1,
    'invalid resolved receipt cannot permit a second positive dispatch',
  );
  f.retire();
  await f.provider.closeIdentity(f.identity, new AbortController().signal);
  assert.ok(
    f.trace.includes('exact-native-cleanup'),
    'negative retirement still accepts only its real receipt',
  );
  const next = {
    ...f.identity,
    accountId: 'account-b',
    generation: f.captureFence().generation,
  };
  await f.provider.prepareIdentity(
    next,
    f.captureFence(),
    new AbortController().signal,
  );
  assert.equal(
    calls,
    2,
    'a separate new identity has its own authorization context',
  );
});

test('explicit native rejection retains its existing retry semantics without receipt quarantine', async (t) => {
  const f = await fixture(t);
  const original = f.binding.prepareIdentity;
  let calls = 0;
  f.binding.prepareIdentity = async (input) => {
    calls++;
    if (calls === 1)
      throw Object.assign(new Error('known-native-rejection'), {
        code: 'E_DEBUG_OWNER',
      });
    return original(input);
  };
  await assert.rejects(
    f.provider.prepareIdentity(
      f.identity,
      f.captureFence(),
      new AbortController().signal,
    ),
    /known-native-rejection/,
  );
  await f.provider.prepareIdentity(
    f.identity,
    f.captureFence(),
    new AbortController().signal,
  );
  assert.equal(calls, 2);
});
