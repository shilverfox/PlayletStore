import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_RING_MAX_BYTES,
  DEFAULT_RING_MAX_ENTRIES,
  EncryptedRingLogger,
  InMemoryEncryptedLogStorage,
  RemoteLogPullCoordinator,
  createDefaultLogCipher,
} from "@foundation/observability";
import * as ringLoggerSubpath from "@foundation/observability/ring-logger";

test("exports: ring-logger symbols are exported from both root and ./ring-logger subpath", () => {
  assert.equal(ringLoggerSubpath.EncryptedRingLogger, EncryptedRingLogger);
  assert.equal(
    ringLoggerSubpath.InMemoryEncryptedLogStorage,
    InMemoryEncryptedLogStorage,
  );
  assert.equal(
    ringLoggerSubpath.RemoteLogPullCoordinator,
    RemoteLogPullCoordinator,
  );
  assert.equal(DEFAULT_RING_MAX_ENTRIES, 500);
  assert.equal(DEFAULT_RING_MAX_BYTES, 256 * 1024);
});

test("EncryptedRingLogger: enforces circular eviction on maxEntries and maxBytes", () => {
  // 1. maxEntries circular eviction
  const entryBounded = new EncryptedRingLogger({
    maxEntries: 5,
    maxBytes: 64 * 1024,
    sessionEpoch: 1,
  });

  for (let i = 1; i <= 12; i++) {
    entryBounded.log("info", "player", `playback event #${i}`, { index: i });
  }

  assert.equal(entryBounded.size, 5);
  const kept = entryBounded.getEntries();
  assert.deepEqual(
    kept.map((e) => e.seq),
    [8, 9, 10, 11, 12],
  );
  assert.equal(kept[0].message, "playback event #8");
  assert.equal(kept[4].message, "playback event #12");
  assert.equal(kept[0].sessionEpoch, 1);

  // 2. maxBytes circular eviction
  const byteLimit = 900;
  const byteBounded = new EncryptedRingLogger({
    maxEntries: 100,
    maxBytes: byteLimit,
    sessionEpoch: 1,
  });

  for (let i = 1; i <= 20; i++) {
    byteBounded.log("debug", "network", `chunk-${i}-${"x".repeat(120)}`, {
      chunk: i,
    });
  }

  assert.ok(byteBounded.size > 0, "should retain at least one recent entry");
  assert.ok(byteBounded.size < 20, "should evict older entries to stay under maxBytes");
  assert.ok(
    byteBounded.byteSize <= byteLimit,
    `expected byteSize ${byteBounded.byteSize} <= ${byteLimit}`,
  );
  const byteEntries = byteBounded.getEntries();
  assert.equal(
    byteEntries[byteEntries.length - 1].metadata.chunk,
    20,
    "most recent entry must be preserved",
  );
});

test("EncryptedRingLogger: redacts secrets and tokens before encryption and disk persistence", () => {
  const storage = new InMemoryEncryptedLogStorage();
  const capturedPlaintexts = [];
  const baseCipher = createDefaultLogCipher("test-device-key-001");

  const logger = new EncryptedRingLogger({
    storage,
    encrypt(plaintext) {
      capturedPlaintexts.push(plaintext);
      return baseCipher.encrypt(plaintext);
    },
    decrypt(ciphertext) {
      return baseCipher.decrypt(ciphertext);
    },
    sessionEpoch: 1,
  });

  const jwt =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJhbGljZSJ9.signature12345";

  const logged = logger.log(
    "error",
    "auth",
    `Refresh failed Authorization: Bearer super_secret_bearer_999 token=inline_tok_777 at_alice_access_123 ${jwt}`,
    {
      authorization: "Bearer header_secret_456",
      accessToken: "at_alice_secret_abc",
      refreshToken: "rt_alice_secret_def",
      password: "my_super_password_123",
      apiKey: "sk_live_key_987",
      safeEpisodeId: "ep-42",
      nested: {
        cookie: "sid=secret_cookie_val",
        note: "copied rt_nested_refresh_555 into note",
        playletId: "pl-1001",
      },
    },
  );

  // Check returned entry
  assert.equal(logged.metadata.safeEpisodeId, "ep-42");
  assert.equal(logged.metadata.nested.playletId, "pl-1001");
  assert.equal(logged.metadata.authorization, "[REDACTED]");
  assert.equal(logged.metadata.accessToken, "[REDACTED]");
  assert.equal(logged.metadata.refreshToken, "[REDACTED]");
  assert.equal(logged.metadata.password, "[REDACTED]");
  assert.equal(logged.metadata.apiKey, "[REDACTED]");
  assert.equal(logged.metadata.nested.cookie, "[REDACTED]");

  const forbiddenSecrets = [
    "super_secret_bearer_999",
    "inline_tok_777",
    "at_alice_access_123",
    "signature12345",
    "header_secret_456",
    "at_alice_secret_abc",
    "rt_alice_secret_def",
    "my_super_password_123",
    "sk_live_key_987",
    "secret_cookie_val",
    "rt_nested_refresh_555",
  ];

  // Verify plaintext passed to encrypt() already has zero secrets
  assert.equal(capturedPlaintexts.length, 1);
  const preEncryptPlaintext = capturedPlaintexts[0];
  for (const secret of forbiddenSecrets) {
    assert.ok(
      !preEncryptPlaintext.includes(secret),
      `pre-encryption buffer must not contain secret: ${secret}`,
    );
  }

  // Verify raw ciphertext on disk is opaque and contains zero secrets or plaintext
  const persistedCiphertext = storage.load();
  assert.ok(persistedCiphertext && persistedCiphertext.startsWith("enc:v1:"));
  assert.ok(
    !persistedCiphertext.includes("ep-42"),
    "ciphertext must not expose plaintext fields",
  );
  for (const secret of forbiddenSecrets) {
    assert.ok(
      !persistedCiphertext.includes(secret),
      `persisted ciphertext must not contain secret: ${secret}`,
    );
  }

  // Verify reloaded entries also contain zero secrets
  const reloaded = new EncryptedRingLogger({
    storage,
    cipher: baseCipher,
  }).reload();
  assert.equal(reloaded.length, 1);
  const reloadedJson = JSON.stringify(reloaded);
  for (const secret of forbiddenSecrets) {
    assert.ok(
      !reloadedJson.includes(secret),
      `reloaded entries must not contain secret: ${secret}`,
    );
  }
  assert.equal(reloaded[0].metadata.safeEpisodeId, "ep-42");
});

test("EncryptedRingLogger: crash-safe reload() recovers exact trailing logs", () => {
  const disk = new InMemoryEncryptedLogStorage();
  const key = "device-keystore-aes-key";

  const beforeCrash = new EncryptedRingLogger({
    maxEntries: 4,
    storage: disk,
    encryptionKey: key,
    sessionEpoch: 3,
  });

  beforeCrash.info("boot", "host started");
  beforeCrash.info("feed", "loaded shelf", { count: 20 });
  beforeCrash.warn("player", "buffer stall", { stallMs: 420 });
  beforeCrash.error("player", "decoder timeout", { episodeId: "ep-9" });
  beforeCrash.error("crash", "fatal signal SIGSEGV", { signal: "SIGSEGV" });

  // Simulate process crash: original instance is gone, create brand new instance on same storage
  const afterRestart = new EncryptedRingLogger({
    maxEntries: 4,
    storage: disk,
    encryptionKey: key,
  });

  const recovered = afterRestart.reload();
  assert.equal(recovered.length, 4);
  assert.equal(afterRestart.sessionEpoch, 3);
  assert.deepEqual(
    recovered.map((e) => e.seq),
    [2, 3, 4, 5],
  );
  assert.equal(recovered[0].tag, "feed");
  assert.equal(recovered[3].message, "fatal signal SIGSEGV");
  assert.deepEqual(recovered[3].metadata, { signal: "SIGSEGV" });

  // Subsequent logs continue monotonically from recovered seq
  const next = afterRestart.info("boot", "recovered after crash");
  assert.equal(next.seq, 6);
  assert.equal(next.sessionEpoch, 3);
});

test("EncryptedRingLogger: clearForUserSwitch(2) wipes alice logs from memory and storage", () => {
  const storage = new InMemoryEncryptedLogStorage();
  const logger = new EncryptedRingLogger({
    storage,
    encryptionKey: "shared-device-key",
    sessionEpoch: 1,
  });

  logger.info("profile", "alice opened VIP billing", { user: "alice" });
  logger.warn("payment", "alice card retry", { orderId: "ord-alice-1" });
  assert.equal(logger.size, 2);
  assert.ok(storage.load() !== null);

  // Account switch from alice (epoch 1) -> bob (epoch 2)
  logger.clearForUserSwitch(2);

  assert.equal(logger.size, 0);
  assert.equal(logger.sessionEpoch, 2);
  assert.deepEqual(logger.getEntries(), []);
  assert.equal(storage.load(), null, "persisted encrypted storage must be wiped");

  // Reloading after clearForUserSwitch recovers nothing from alice
  const reloadedAfterSwitch = new EncryptedRingLogger({
    storage,
    encryptionKey: "shared-device-key",
  }).reload();
  assert.deepEqual(reloadedAfterSwitch, []);

  // Bob logs start cleanly in epoch 2 with seq 1
  const bobEntry = logger.info("feed", "bob opened home", { user: "bob" });
  assert.equal(bobEntry.sessionEpoch, 2);
  assert.equal(bobEntry.seq, 1);

  const bobJson = JSON.stringify(logger.getEntries());
  assert.ok(!bobJson.includes("alice"), "zero alice data may remain after switch");
  assert.ok(!bobJson.includes("ord-alice-1"));
});

test("RemoteLogPullCoordinator: enforces expiry, strict user match, and uploads scrubbed slices & feedback", async () => {
  const fixedNow = new Date("2026-11-27T10:00:00.000Z");
  let activeUserId = "user-alice";

  const logger = new EncryptedRingLogger({
    maxEntries: 20,
    sessionEpoch: 4,
    now: () => fixedNow,
  });

  logger.info("app", "alice launch", { build: "2026.11" });
  logger.warn("net", "retry with Bearer secret_pull_token_111", {
    accessToken: "at_pull_secret_222",
    status: 503,
  });
  logger.error("player", "playback error", { code: "E_HLS_404" });

  const uploadedPayloads = [];
  const coordinator = new RemoteLogPullCoordinator({
    logger,
    getCurrentUserId: () => activeUserId,
    now: () => fixedNow,
    transport: {
      async upload(payload) {
        uploadedPayloads.push(payload);
      },
    },
  });

  // 1. Rejects expired directive
  const expiredRes = await coordinator.handlePullDirective({
    pullId: "pull-expired-1",
    targetUserId: "user-alice",
    maxEntries: 10,
    expiresAt: "2026-11-27T09:59:59.000Z",
    reason: "stale support ticket",
  });
  assert.equal(expiredRes.ok, false);
  assert.equal(expiredRes.code, "E_LOG_PULL_EXPIRED");
  assert.equal(expiredRes.pullId, "pull-expired-1");
  assert.equal(uploadedPayloads.length, 0);

  // 2. Rejects cross-account directive (bob's directive while alice is logged in)
  const mismatchRes = await coordinator.handlePullDirective({
    pullId: "pull-bob-2",
    targetUserId: "user-bob",
    maxEntries: 10,
    expiresAt: "2026-11-27T11:00:00.000Z",
    reason: "bob ticket",
  });
  assert.equal(mismatchRes.ok, false);
  assert.equal(mismatchRes.code, "E_LOG_PULL_USER_MISMATCH");
  assert.equal(uploadedPayloads.length, 0);

  // 3. Rejects directive when user is anonymous / logged out
  activeUserId = null;
  const anonRes = await coordinator.handlePullDirective({
    pullId: "pull-anon-3",
    targetUserId: "user-alice",
    maxEntries: 10,
    expiresAt: "2026-11-27T11:00:00.000Z",
  });
  assert.equal(anonRes.ok, false);
  assert.equal(anonRes.code, "E_LOG_PULL_USER_MISMATCH");
  assert.equal(uploadedPayloads.length, 0);

  // 4. Succeeds for matching authenticated user and uploads scrubbed slice
  activeUserId = "user-alice";
  const okRes = await coordinator.handlePullDirective({
    pullId: "pull-alice-4",
    targetUserId: "user-alice",
    maxEntries: 2,
    expiresAt: "2026-11-27T11:00:00.000Z",
    reason: "investigate HLS 404",
  });
  assert.deepEqual(okRes, {
    ok: true,
    pullId: "pull-alice-4",
    uploadedCount: 2,
  });
  assert.equal(uploadedPayloads.length, 1);

  const pullPayload = uploadedPayloads[0];
  assert.equal(pullPayload.kind, "remote_pull");
  assert.equal(pullPayload.pullId, "pull-alice-4");
  assert.equal(pullPayload.userId, "user-alice");
  assert.equal(pullPayload.sessionEpoch, 4);
  assert.equal(pullPayload.reason, "investigate HLS 404");
  assert.equal(pullPayload.entries.length, 2);
  assert.deepEqual(
    pullPayload.entries.map((e) => e.seq),
    [2, 3],
  );

  const pullSerialized = JSON.stringify(pullPayload);
  assert.ok(!pullSerialized.includes("secret_pull_token_111"));
  assert.ok(!pullSerialized.includes("at_pull_secret_222"));

  // 5. User feedback submission with scrubbed recent logs
  const fbRes = await coordinator.submitUserFeedback({
    summary: "Video froze on episode 9 (copied Bearer fb_secret_tok_333)",
    contact: "alice@example.com",
    includeRecentLogs: true,
  });
  assert.equal(fbRes.ok, true);
  assert.equal(fbRes.uploadedCount, 3);
  assert.equal(uploadedPayloads.length, 2);

  const fbPayload = uploadedPayloads[1];
  assert.equal(fbPayload.kind, "user_feedback");
  assert.equal(fbPayload.userId, "user-alice");
  assert.equal(fbPayload.feedback.contact, "alice@example.com");
  assert.ok(!fbPayload.feedback.summary.includes("fb_secret_tok_333"));
  assert.equal(fbPayload.entries.length, 3);

  const fbSerialized = JSON.stringify(fbPayload);
  assert.ok(!fbSerialized.includes("secret_pull_token_111"));
  assert.ok(!fbSerialized.includes("at_pull_secret_222"));
  assert.ok(!fbSerialized.includes("fb_secret_tok_333"));
});
