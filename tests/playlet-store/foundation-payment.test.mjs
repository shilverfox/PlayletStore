import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  InMemoryPaymentKvAdapter,
  PaymentCoordinator,
  PendingReceiptStore,
  createIdempotencyKey,
} from '@foundation/payment';

const ROOT = path.resolve(import.meta.dirname, '../..');
const PAYMENT_PKG_DIR = path.join(ROOT, 'packages/foundation-payment');

test('createIdempotencyKey and anonymous purchase rejection (E_PAYMENT_AUTH_REQUIRED)', async () => {
  assert.equal(createIdempotencyKey('alice', 'vip_monthly'), 'pay:alice:vip_monthly');
  assert.equal(
    createIdempotencyKey('alice', 'episode_unlock', 'ep:12'),
    'pay:alice:episode_unlock:ep:12',
  );

  let createCalls = 0;
  let payCalls = 0;
  const coordinator = new PaymentCoordinator({
    createOrder: async () => {
      createCalls += 1;
      throw new Error('should not be called');
    },
    nativePay: async () => {
      payCalls += 1;
      throw new Error('should not be called');
    },
    verifyReceipt: async () => {
      throw new Error('should not be called');
    },
  });

  // Null userId
  const anonNull = await coordinator.purchase({
    userId: null,
    sessionEpoch: 1,
    skuId: 'vip_monthly',
    platform: 'ios',
  });
  assert.equal(anonNull.ok, false);
  assert.equal(anonNull.state, 'failed');
  assert.equal(anonNull.errorCode, 'E_PAYMENT_AUTH_REQUIRED');

  // Blank userId
  const anonBlank = await coordinator.purchase({
    userId: '   ',
    sessionEpoch: 1,
    skuId: 'vip_monthly',
    platform: 'android',
  });
  assert.equal(anonBlank.ok, false);
  assert.equal(anonBlank.errorCode, 'E_PAYMENT_AUTH_REQUIRED');

  // Zero / negative sessionEpoch
  const invalidEpoch = await coordinator.purchase({
    userId: 'alice',
    sessionEpoch: 0,
    skuId: 'vip_monthly',
    platform: 'harmony',
  });
  assert.equal(invalidEpoch.ok, false);
  assert.equal(invalidEpoch.errorCode, 'E_PAYMENT_AUTH_REQUIRED');

  assert.equal(createCalls, 0);
  assert.equal(payCalls, 0);
});

test('PaymentCoordinator: in-flight idempotency deduplication prevents double-charge on concurrent double-tap', async () => {
  let createOrderCalls = 0;
  let nativePayCalls = 0;
  let verifyReceiptCalls = 0;
  let releaseCreateOrder;
  const createOrderBarrier = new Promise((resolve) => {
    releaseCreateOrder = resolve;
  });

  const coordinator = new PaymentCoordinator({
    createOrder: async (params) => {
      createOrderCalls += 1;
      await createOrderBarrier;
      return {
        orderId: 'ord_vip_001',
        idempotencyKey: params.idempotencyKey,
        skuId: params.skuId,
        userId: params.userId,
        amountCents: 1990,
        status: 'PENDING',
        createdAt: '2026-11-26T00:00:00.000Z',
      };
    },
    nativePay: async (params) => {
      nativePayCalls += 1;
      return {
        ok: true,
        receiptToken: `rcpt_${params.orderId}`,
        platform: params.platform,
      };
    },
    verifyReceipt: async () => {
      verifyReceiptCalls += 1;
      return {
        ok: true,
        status: 'FULFILLED',
        tierUpgradedTo: 'vip',
      };
    },
  });

  // Fire 2 rapid concurrent taps for the exact same (userId, skuId, scopeKey)
  const tap1 = coordinator.purchase({
    userId: 'alice',
    sessionEpoch: 1,
    skuId: 'vip_monthly',
    scopeKey: 'plan:monthly',
    platform: 'ios',
  });
  const tap2 = coordinator.purchase({
    userId: 'alice',
    sessionEpoch: 1,
    skuId: 'vip_monthly',
    scopeKey: 'plan:monthly',
    platform: 'ios',
  });

  releaseCreateOrder();
  const [res1, res2] = await Promise.all([tap1, tap2]);

  assert.equal(createOrderCalls, 1, 'createOrder must only run once');
  assert.equal(nativePayCalls, 1, 'nativePay must only charge once');
  assert.equal(verifyReceiptCalls, 1, 'verifyReceipt must only run once');
  assert.deepEqual(res1, {
    ok: true,
    state: 'fulfilled',
    orderId: 'ord_vip_001',
    tierUpgradedTo: 'vip',
  });
  assert.deepEqual(res2, res1);
  assert.equal(coordinator.pendingReceiptStore.size, 0);
});

test('PaymentCoordinator: crash / network-drop pending-receipt recovery persists before verify and drains on recovery', async () => {
  const sharedKv = new InMemoryPaymentKvAdapter();
  const storeBeforeCrash = new PendingReceiptStore({ kv: sharedKv });

  let verifyAttempt = 0;
  let storeSizeDuringVerify = -1;

  const coordinatorBeforeCrash = new PaymentCoordinator({
    receiptStore: storeBeforeCrash,
    createOrder: async (params) => ({
      orderId: 'ord_ep_008',
      idempotencyKey: params.idempotencyKey,
      skuId: params.skuId,
      userId: params.userId,
      amountCents: 300,
      status: 'PENDING',
      playletId: params.playletId,
      episode: params.episode,
      createdAt: '2026-11-26T00:00:00.000Z',
    }),
    nativePay: async (params) => ({
      ok: true,
      receiptToken: `sk2_rcpt_${params.orderId}`,
      platform: 'ios',
    }),
    verifyReceipt: async () => {
      verifyAttempt += 1;
      // Receipt MUST already be persisted in PendingReceiptStore BEFORE verifyReceipt runs
      storeSizeDuringVerify = storeBeforeCrash.listForSession('alice', 1).length;
      throw new Error('ECONNRESET: network dropped mid-verification');
    },
  });

  const initialResult = await coordinatorBeforeCrash.purchase({
    userId: 'alice',
    sessionEpoch: 1,
    skuId: 'episode_unlock',
    scopeKey: 'playlet_1:ep8',
    playletId: 'playlet_1',
    episode: 8,
    platform: 'ios',
  });

  assert.equal(verifyAttempt, 1);
  assert.equal(storeSizeDuringVerify, 1, 'Receipt must be durably enqueued BEFORE verifyReceipt');
  assert.equal(initialResult.ok, false);
  assert.equal(initialResult.state, 'pending_recovery');
  assert.equal(initialResult.orderId, 'ord_ep_008');
  assert.equal(storeBeforeCrash.listForSession('alice', 1).length, 1);

  // Simulate app restart with a brand new PendingReceiptStore & PaymentCoordinator over the same KV
  const storeAfterRestart = new PendingReceiptStore({ kv: sharedKv });
  assert.equal(storeAfterRestart.listForSession('alice', 1).length, 1);

  const replayedReceipts = [];
  const coordinatorAfterRestart = new PaymentCoordinator({
    receiptStore: storeAfterRestart,
    createOrder: async () => {
      throw new Error('createOrder should not be called during recovery');
    },
    nativePay: async () => {
      throw new Error('nativePay should not be called during recovery');
    },
    verifyReceipt: async (receipt) => {
      replayedReceipts.push(receipt);
      return {
        ok: true,
        status: 'FULFILLED',
        unlockedEpisodeKey: 'playlet_1:ep8',
      };
    },
  });

  const recovered = await coordinatorAfterRestart.recoverPendingReceipts('alice', 1);
  assert.equal(recovered.length, 1);
  assert.deepEqual(recovered[0], {
    ok: true,
    state: 'fulfilled',
    orderId: 'ord_ep_008',
    unlockedEpisodeKey: 'playlet_1:ep8',
  });
  assert.equal(replayedReceipts.length, 1);
  assert.equal(replayedReceipts[0].receiptToken, 'sk2_rcpt_ord_ep_008');
  assert.equal(storeAfterRestart.listForSession('alice', 1).length, 0);
  assert.equal(storeAfterRestart.size, 0);
});

test('PendingReceiptStore & PaymentCoordinator: strict cross-account isolation and epoch revocation', async () => {
  const store = new PendingReceiptStore();

  assert.equal(
    store.enqueue({
      orderId: 'ord_bob_1',
      idempotencyKey: 'pay:bob:vip_monthly',
      skuId: 'vip_monthly',
      userId: 'bob',
      sessionEpoch: 2,
      receiptToken: 'bob_secret_receipt',
      platform: 'android',
      createdAt: '2026-11-26T00:00:00.000Z',
    }),
    true,
  );
  assert.equal(
    store.enqueue({
      orderId: 'ord_alice_1',
      idempotencyKey: 'pay:alice:episode_unlock:ep9',
      skuId: 'episode_unlock',
      userId: 'alice',
      sessionEpoch: 1,
      receiptToken: 'alice_secret_receipt',
      platform: 'ios',
      createdAt: '2026-11-26T00:00:00.000Z',
    }),
    true,
  );

  // Alice (epoch 1) NEVER sees Bob's receipt, nor can Alice see Bob's receipt under epoch 2
  assert.equal(store.listForSession('alice', 1).length, 1);
  assert.equal(store.listForSession('alice', 1)[0].orderId, 'ord_alice_1');
  assert.equal(store.listForSession('alice', 2).length, 0);

  // Bob (epoch 2) NEVER sees Alice's receipt
  assert.equal(store.listForSession('bob', 2).length, 1);
  assert.equal(store.listForSession('bob', 2)[0].orderId, 'ord_bob_1');

  // Coordinator recovery for Alice only replays Alice's receipt, never Bob's
  const replayedForAlice = [];
  const coordinator = new PaymentCoordinator({
    receiptStore: store,
    createOrder: async () => {
      throw new Error('unused');
    },
    nativePay: async () => {
      throw new Error('unused');
    },
    verifyReceipt: async (receipt) => {
      replayedForAlice.push(receipt.userId);
      return { ok: true, status: 'FULFILLED' };
    },
  });
  await coordinator.recoverPendingReceipts('alice', 1);
  assert.deepEqual(replayedForAlice, ['alice']);
  assert.equal(store.listForSession('bob', 2).length, 1);

  // revokeEpoch(2) purges Bob's stale epoch 2 receipt
  assert.equal(store.revokeEpoch(2), 1);
  assert.equal(store.listForSession('bob', 2).length, 0);
  assert.equal(store.size, 0);

  // Enqueue receipts for bob (epoch 3) and alice (epoch 4), then switch to alice (epoch 4)
  store.enqueue({
    orderId: 'ord_bob_3',
    idempotencyKey: 'pay:bob:vip',
    skuId: 'vip',
    userId: 'bob',
    sessionEpoch: 3,
    receiptToken: 'bob_rcpt_3',
    platform: 'harmony',
    createdAt: '2026-11-26T00:00:00.000Z',
  });
  store.enqueue({
    orderId: 'ord_alice_4',
    idempotencyKey: 'pay:alice:vip',
    skuId: 'vip',
    userId: 'alice',
    sessionEpoch: 4,
    receiptToken: 'alice_rcpt_4',
    platform: 'ios',
    createdAt: '2026-11-26T00:00:00.000Z',
  });

  const purgedOnSwitch = store.clearForUserSwitch('alice', 4);
  assert.equal(purgedOnSwitch, 1);
  assert.equal(store.listForSession('bob', 3).length, 0);
  assert.equal(store.listForSession('alice', 4).length, 1);

  // Logout (null nextUserId) clears all remaining receipts
  assert.equal(store.clearForUserSwitch(null, 0), 1);
  assert.equal(store.size, 0);
});

test('dist/ outputs exist and Android Kotlin & HarmonyOS ArkTS native adapter contracts match', () => {
  for (const rel of [
    'dist/index.js',
    'dist/index.d.ts',
    'dist/types.js',
    'dist/types.d.ts',
    'dist/pending-receipt-store.js',
    'dist/pending-receipt-store.d.ts',
    'dist/payment-coordinator.js',
    'dist/payment-coordinator.d.ts',
  ]) {
    assert.ok(fs.existsSync(path.join(PAYMENT_PKG_DIR, rel)), `Missing built artifact: ${rel}`);
  }

  const kt = fs.readFileSync(
    path.join(
      PAYMENT_PKG_DIR,
      'android/src/main/java/org/foundation/payment/FoundationPaymentAdapter.kt',
    ),
    'utf8',
  );
  assert.match(kt, /package org\.foundation\.payment/);
  assert.match(kt, /interface PaymentBillingAdapter/);
  assert.match(kt, /class FoundationPaymentAdapter/);
  assert.match(kt, /GOOGLE_PLAY_BILLING/);
  assert.match(kt, /fun launchPurchase\(request:\s*NativePayRequest\)/);
  assert.match(kt, /fun revokeSession\(epoch:\s*Long\)/);
  assert.match(kt, /E_PAYMENT_AUTH_REQUIRED/);

  const ets = fs.readFileSync(
    path.join(PAYMENT_PKG_DIR, 'harmony/src/main/ets/FoundationPaymentAdapter.ets'),
    'utf8',
  );
  assert.match(ets, /import\s*\{\s*iap\s*\}\s*from\s*'@kit\.IAPKit'/);
  assert.match(ets, /export class FoundationPaymentAdapter/);
  assert.match(ets, /iap\.createPurchase/);
  assert.match(ets, /iap\.finishPurchase/);
  assert.match(ets, /revokeSession\(epoch:\s*number\)/);
  assert.match(ets, /E_PAYMENT_AUTH_REQUIRED/);
});

test('iOS FoundationPaymentAdapter.mm compiles cleanly with clang++ -Wall -Wextra -Werror (macOS + iOS Simulator) and passes runtime assertions', () => {
  const macSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'macosx'], {
    encoding: 'utf8',
  }).trim();
  const simSdk = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'iphonesimulator'], {
    encoding: 'utf8',
  }).trim();

  const iosDir = path.join(PAYMENT_PKG_DIR, 'ios');
  const adapterMm = path.join(iosDir, 'FoundationPaymentAdapter.mm');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foundation-payment-ios-test-'));

  try {
    // 1. iOS Simulator SDK compile check with -Wall -Wextra -Werror
    const simObj = path.join(tmpDir, 'FoundationPaymentAdapter.sim.o');
    execFileSync(
      'clang++',
      [
        '-std=c++17',
        '-fobjc-arc',
        '-Wall',
        '-Wextra',
        '-Werror',
        '-target',
        'arm64-apple-ios17.0-simulator',
        '-isysroot',
        simSdk,
        '-I',
        iosDir,
        '-c',
        adapterMm,
        '-o',
        simObj,
      ],
      { stdio: 'pipe' },
    );
    assert.ok(fs.existsSync(simObj));

    // 2. macOS SDK compile + execute runtime verification harness
    const harnessMm = path.join(tmpDir, 'harness.mm');
    const binaryPath = path.join(tmpDir, 'payment_adapter_test');
    fs.writeFileSync(
      harnessMm,
      `#import "FoundationPaymentAdapter.h"
#include <cassert>
#include <iostream>

int main() {
  @autoreleasepool {
    FSPPaymentAdapter *adapter = [[FSPPaymentAdapter alloc] initWithChannel:FSPPaymentChannelStoreKit2];
    assert(adapter.lastState == FSPPaymentOrderStateIdle);
    assert(adapter.pendingReceiptCount == 0);

    // 1. Anonymous purchase rejected with FSPPaymentErrorAuthRequired
    NSError *err = nil;
    NSString *receipt = [adapter purchaseWithOrderId:@"ord_anon"
                                      idempotencyKey:@"pay:anon:vip"
                                               skuId:@"vip_monthly"
                                         amountCents:1990
                                              userId:nil
                                        sessionEpoch:1
                                               error:&err];
    assert(receipt == nil);
    assert(err != nil);
    assert(err.code == FSPPaymentErrorAuthRequired);
    assert([err.userInfo[@"errorCode"] isEqualToString:@"E_PAYMENT_AUTH_REQUIRED"]);
    assert(adapter.lastState == FSPPaymentOrderStateFailed);

    // 2. Alice purchase under epoch 1
    err = nil;
    NSString *aliceReceipt = [adapter purchaseWithOrderId:@"ord_alice_1"
                                           idempotencyKey:@"pay:alice:vip_monthly"
                                                    skuId:@"vip_monthly"
                                              amountCents:1990
                                                   userId:@"alice"
                                             sessionEpoch:1
                                                    error:&err];
    assert(aliceReceipt != nil);
    assert(err == nil);
    assert(adapter.lastState == FSPPaymentOrderStateVerifying);
    assert(adapter.pendingReceiptCount == 1);

    // Idempotent replay for same orderId returns identical receipt without duplicating
    NSString *aliceReplay = [adapter purchaseWithOrderId:@"ord_alice_1"
                                          idempotencyKey:@"pay:alice:vip_monthly"
                                                   skuId:@"vip_monthly"
                                             amountCents:1990
                                                  userId:@"alice"
                                            sessionEpoch:1
                                                   error:&err];
    assert([aliceReplay isEqualToString:aliceReceipt]);
    assert(adapter.pendingReceiptCount == 1);

    // 3. Cross-account isolation: Bob cannot see Alice's pending receipt
    assert([adapter pendingReceiptsForUserId:@"bob" sessionEpoch:1].count == 0);
    assert([adapter pendingReceiptsForUserId:@"alice" sessionEpoch:1].count == 1);

    // Bob purchase under epoch 2
    NSString *bobReceipt = [adapter purchaseWithOrderId:@"ord_bob_2"
                                         idempotencyKey:@"pay:bob:ep8"
                                                  skuId:@"episode_unlock"
                                            amountCents:300
                                                 userId:@"bob"
                                           sessionEpoch:2
                                                  error:&err];
    assert(bobReceipt != nil);
    assert(adapter.pendingReceiptCount == 2);
    assert([adapter pendingReceiptsForUserId:@"bob" sessionEpoch:2].count == 1);
    assert([adapter pendingReceiptsForUserId:@"alice" sessionEpoch:2].count == 0);

    // 4. Revoke epoch 1 -> purges Alice's receipt, preserves Bob's epoch 2 receipt
    NSUInteger revoked = [adapter revokeSessionEpoch:1];
    assert(revoked == 1);
    assert(adapter.pendingReceiptCount == 1);
    assert([adapter pendingReceiptsForUserId:@"alice" sessionEpoch:1].count == 0);
    assert([adapter pendingReceiptsForUserId:@"bob" sessionEpoch:2].count == 1);

    // 5. Finish Bob's transaction -> drains queue
    assert([adapter finishTransactionForOrderId:@"ord_bob_2"]);
    assert(adapter.pendingReceiptCount == 0);
    assert(adapter.lastState == FSPPaymentOrderStateFulfilled);
  }
  std::cout << "IOS_PAYMENT_ADAPTER_OK" << std::endl;
  return 0;
}
`,
    );

    execFileSync(
      'clang++',
      [
        '-std=c++17',
        '-fobjc-arc',
        '-Wall',
        '-Wextra',
        '-Werror',
        '-isysroot',
        macSdk,
        '-I',
        iosDir,
        adapterMm,
        harnessMm,
        '-framework',
        'Foundation',
        '-o',
        binaryPath,
      ],
      { stdio: 'pipe' },
    );

    const output = execFileSync(binaryPath, { encoding: 'utf8' }).trim();
    assert.equal(output, 'IOS_PAYMENT_ADAPTER_OK');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
