import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ScopedStorage } from '../../../packages/foundation-storage/src/index.ts';
import { createNodeStorageBinding } from '../../../packages/foundation-storage/src/node.ts';

test(
  'actual Storage FS transactions exhaust lifetime identity targets after 256 same-account generations',
  {
    skip: process.env.FOUNDATION_NATIVE_DEBUG_IDENTITY_TESTS !== '1',
  },
  async (t) => {
    const root = await mkdtemp(
      path.join(tmpdir(), 'storage-retention-capacity-'),
    );
    t.after(() => rm(root, { recursive: true, force: true }));
    const options = {
      binding: createNodeStorageBinding(root),
      scope: {
        appId: 'app',
        environment: 'development',
        accountId: 'account-a',
        moduleId: 'anchor',
      },
      schema: {
        version: 1,
        dataClassification: 'non-sensitive',
        validate: (value) => value,
      },
      digest: async (value) => createHash('sha256').update(value).digest('hex'),
      id: randomUUID,
    };
    let firstTarget;
    for (let generation = 1; generation <= 256; generation++) {
      const store = await ScopedStorage.open(options);
      const target = await store.prepareSessionIdentity({
        installation: 'installation-a',
        environment: 'development',
        accountId: 'account-a',
        generation,
      });
      if (!firstTarget) firstTarget = target;
      store.dispose();
      const receipt = await ScopedStorage.clearAccountTransaction(
        options,
        target,
      );
      assert.equal(receipt.status, 'completed');
      assert.equal(receipt.oldEpoch, target.expectedEpoch);
    }
    const store = await ScopedStorage.open(options);
    await assert.rejects(
      store.prepareSessionIdentity({
        installation: 'installation-a',
        environment: 'development',
        accountId: 'account-a',
        generation: 257,
      }),
      { code: 'identity-target-limit' },
    );
    store.dispose();
    // Another permitted transaction ID cannot evade the independent receipt cap.
    const accounts = path.join(root, 'pointers/storage-accounts');
    const [name] = await readdir(accounts);
    const ledger = JSON.parse(
      await readFile(path.join(accounts, name), 'utf8'),
    );
    await assert.rejects(
      ScopedStorage.clearAccountTransaction(options, {
        transactionId: 'unrelated-next-cleanup',
        expectedEpoch: ledger.epoch,
      }),
      { code: 'cleanup-receipt-limit' },
    );
    const replay = await ScopedStorage.clearAccountTransaction(
      options,
      firstTarget,
    );
    assert.equal(replay.status, 'completed');
    const observation = {
      testScope:
        'actual ScopedStorage, NodeModuleStorage real files and Python flock; no Android/iOS secure storage or device claim',
      completedSameAccountGenerations: 256,
      identityTargets: Object.keys(ledger.identityTargets).length,
      cleanupReceipts: Object.keys(ledger.cleanupReceipts).length,
      firstBlockedPrepareGeneration: 257,
      prepareError: 'identity-target-limit',
      independentTransactionError: 'cleanup-receipt-limit',
      oldCompletedReplayStillWorks: replay.status === 'completed',
      pendingCleanup: ledger.pendingCleanup,
    };
    if (process.env.FOUNDATION_STORAGE_CAPACITY_RESULT)
      await writeFile(
        process.env.FOUNDATION_STORAGE_CAPACITY_RESULT,
        JSON.stringify(observation, null, 2) + '\n',
      );
    console.log(JSON.stringify(observation));
  },
);
