import assert from "node:assert/strict";
import test from "node:test";
import {
  AnalyticsTracker,
  ExposureDeduplicator,
  createHttpBatchSink,
} from "../../packages/foundation-analytics/dist/index.js";

const VIDEO_PLAY_SCHEMA = {
  name: "video_play",
  requiredProps: {
    dramaId: "string",
    episode: "number",
    isVip: "boolean",
  },
  optionalProps: {
    source: "string",
  },
};

test("Consent gate blocks tracking/flushing before consent and clears queue on revoke", async () => {
  const sentBatches = [];
  const sink = {
    name: "memory",
    async sendBatch(events) {
      sentBatches.push(events);
    },
  };

  const tracker = new AnalyticsTracker({
    userId: "u_alice",
    sessionEpoch: 1,
    schemas: [VIDEO_PLAY_SCHEMA],
    sinks: [sink],
  });

  // Defaults to consentGranted = false
  assert.equal(tracker.isConsentGranted(), false);

  const r1 = tracker.track("video_play", {
    dramaId: "d_100",
    episode: 1,
    isVip: false,
  });
  assert.equal(r1.accepted, false);
  assert.equal(r1.reason, "E_CONSENT_REQUIRED");

  const r2 = tracker.trackPageView("home");
  assert.equal(r2.accepted, false);
  assert.equal(r2.reason, "E_CONSENT_REQUIRED");

  const r3 = tracker.enterPage("home");
  assert.equal(r3.accepted, false);
  assert.equal(r3.reason, "E_CONSENT_REQUIRED");

  const r4 = tracker.leavePage("home");
  assert.equal(r4.accepted, false);
  assert.equal(r4.reason, "E_CONSENT_REQUIRED");

  const blockedFlush = await tracker.flush();
  assert.equal(blockedFlush.blockedReason, "E_CONSENT_REQUIRED");
  assert.equal(blockedFlush.flushedCount, 0);
  assert.equal(sentBatches.length, 0);
  assert.equal(tracker.getQueueSize(), 0);

  // Grant consent and queue events
  tracker.setConsentGranted(true);
  assert.equal(tracker.isConsentGranted(), true);

  const ok = tracker.track("video_play", {
    dramaId: "d_100",
    episode: 1,
    isVip: true,
  });
  assert.equal(ok.accepted, true);
  assert.equal(tracker.getQueueSize(), 1);

  // Revoke consent -> immediately clears queued events
  tracker.setConsentGranted(false);
  assert.equal(tracker.isConsentGranted(), false);
  assert.equal(tracker.getQueueSize(), 0);

  const afterRevokeFlush = await tracker.flush();
  assert.equal(afterRevokeFlush.blockedReason, "E_CONSENT_REQUIRED");
  assert.equal(sentBatches.length, 0);
});

test("Strict schema validation and automatic PII / secret scrubbing", () => {
  const tracker = new AnalyticsTracker({
    userId: "u_alice",
    sessionEpoch: 1,
    consentGranted: true,
    schemas: [
      VIDEO_PLAY_SCHEMA,
      {
        name: "auth_audit",
        requiredProps: {
          action: "string",
          token: "string",
        },
      },
    ],
  });

  // Unregistered event rejected
  const unregistered = tracker.track("unknown_event", { foo: "bar" });
  assert.equal(unregistered.accepted, false);
  assert.equal(unregistered.reason, "E_SCHEMA_VALIDATION_FAILED");

  // Missing required property rejected
  const missingReq = tracker.track("video_play", {
    dramaId: "d_1",
    episode: 2,
  });
  assert.equal(missingReq.accepted, false);
  assert.equal(missingReq.reason, "E_SCHEMA_VALIDATION_FAILED");

  // Wrong property type rejected
  const wrongType = tracker.track("video_play", {
    dramaId: "d_1",
    episode: "2",
    isVip: false,
  });
  assert.equal(wrongType.accepted, false);
  assert.equal(wrongType.reason, "E_SCHEMA_VALIDATION_FAILED");

  // NaN number rejected
  const nanProp = tracker.track("video_play", {
    dramaId: "d_1",
    episode: Number.NaN,
    isVip: false,
  });
  assert.equal(nanProp.accepted, false);
  assert.equal(nanProp.reason, "E_SCHEMA_VALIDATION_FAILED");

  // Undeclared non-sensitive property rejected
  const undeclared = tracker.track("video_play", {
    dramaId: "d_1",
    episode: 2,
    isVip: false,
    extraUnknown: "nope",
  });
  assert.equal(undeclared.accepted, false);
  assert.equal(undeclared.reason, "E_SCHEMA_VALIDATION_FAILED");

  // Valid event with sensitive PII/secret keys -> sensitive keys stripped automatically
  const scrubbed = tracker.track("video_play", {
    dramaId: "d_200",
    episode: 5,
    isVip: true,
    source: "feed",
    token: "tok_secret_123",
    password: "hunter2",
    authorization: "Bearer xyz",
    secret: "s3cr3t",
    refreshToken: "rt_999",
    accessToken: "at_888",
    phone: "13800138000",
    idCard: "110101199001011234",
  });
  assert.equal(scrubbed.accepted, true);
  assert.deepEqual(scrubbed.event.properties, {
    dramaId: "d_200",
    episode: 5,
    isVip: true,
    source: "feed",
  });
  assert.equal("token" in scrubbed.event.properties, false);
  assert.equal("password" in scrubbed.event.properties, false);
  assert.equal("authorization" in scrubbed.event.properties, false);
  assert.equal("secret" in scrubbed.event.properties, false);
  assert.equal("refreshToken" in scrubbed.event.properties, false);
  assert.equal("accessToken" in scrubbed.event.properties, false);
  assert.equal("phone" in scrubbed.event.properties, false);
  assert.equal("idCard" in scrubbed.event.properties, false);

  // Required string prop that is sensitive gets masked instead of leaking raw secret
  const maskedReq = tracker.track("auth_audit", {
    action: "refresh",
    token: "raw_bearer_token",
  });
  assert.equal(maskedReq.accepted, true);
  assert.equal(maskedReq.event.properties.token, "[REDACTED]");
});

test("PV and dwell tracking emits $page_view and $page_leave with dwellMs", () => {
  let clock = 10_000;
  const tracker = new AnalyticsTracker({
    userId: "u_alice",
    sessionEpoch: 3,
    consentGranted: true,
    now: () => clock,
  });

  const enterRes = tracker.enterPage("drama_detail", { referrer: "home" });
  assert.equal(enterRes.accepted, true);
  assert.equal(enterRes.event.name, "$page_view");
  assert.equal(enterRes.event.properties.pageName, "drama_detail");
  assert.equal(enterRes.event.properties.referrer, "home");

  clock += 4_250;
  const leaveRes = tracker.leavePage("drama_detail");
  assert.equal(leaveRes.accepted, true);
  assert.equal(leaveRes.event.name, "$page_leave");
  assert.equal(leaveRes.event.properties.pageName, "drama_detail");
  assert.equal(leaveRes.event.properties.dwellMs, 4_250);
  assert.equal(
    leaveRes.event.properties.pageSessionId,
    enterRes.event.properties.pageSessionId,
  );
});

test("ExposureDeduplicator enforces >= 50% ratio, >= 1000ms dwell, dedupes, and resets", () => {
  const firedItems = [];
  const exposure = new ExposureDeduplicator({
    minVisibleRatio: 0.5,
    minDwellMs: 1000,
    sessionEpoch: 1,
    pageSessionId: "ps_1",
    onExposure: (res) => firedItems.push(res),
  });

  // < 50% visibility ignored
  assert.equal(exposure.updateVisibility("card_1", 0.49, 1000).fired, false);
  assert.equal(exposure.updateVisibility("card_1", 0.49, 2500).fired, false);

  // >= 50% starts dwell timer at t=3000, < 1000ms does not fire
  assert.equal(exposure.updateVisibility("card_1", 0.6, 3000).fired, false);
  assert.equal(exposure.updateVisibility("card_1", 0.7, 3999).fired, false);

  // Dipping below 50% resets dwell timer
  assert.equal(exposure.updateVisibility("card_1", 0.2, 4000).fired, false);
  assert.equal(exposure.updateVisibility("card_1", 0.8, 4100).fired, false);
  assert.equal(exposure.updateVisibility("card_1", 0.8, 5099).fired, false);

  // Sustained >= 1000ms fires once
  const hit = exposure.updateVisibility("card_1", 0.8, 5100);
  assert.equal(hit.fired, true);
  assert.equal(hit.deduplicated, false);
  assert.equal(hit.dwellMs, 1000);
  assert.equal(exposure.hasExposed("card_1"), true);

  // Repeat ticks in same sessionEpoch + pageSessionId are deduplicated
  const repeat = exposure.updateVisibility("card_1", 1.0, 8000);
  assert.equal(repeat.fired, false);
  assert.equal(repeat.deduplicated, true);
  assert.equal(firedItems.length, 1);

  // resetPage allows re-exposure on new page session
  exposure.resetPage("ps_2");
  assert.equal(exposure.hasExposed("card_1"), false);
  assert.equal(exposure.updateVisibility("card_1", 0.5, 9000).fired, false);
  assert.equal(exposure.updateVisibility("card_1", 0.5, 10000).fired, true);
  assert.equal(firedItems.length, 2);

  // resetForUserSwitch clears dedupe state and bumps epoch
  exposure.resetForUserSwitch(2, "ps_3");
  assert.equal(exposure.getSessionEpoch(), 2);
  assert.equal(exposure.hasExposed("card_1"), false);
  assert.equal(exposure.updateVisibility("card_1", 0.9, 11000).fired, false);
  assert.equal(exposure.updateVisibility("card_1", 0.9, 12000).fired, true);
  assert.equal(firedItems.length, 3);
});

test("Bounded batch queue, offline sink failure re-queue, and retry on reconnect", async () => {
  let online = false;
  const receivedBatches = [];

  const httpSink = createHttpBatchSink({
    name: "ingest-http",
    endpoint: "https://analytics.example.com/v1/batch",
    headers: { "x-app": "playlet-store" },
    fetchImpl: async (_url, init) => {
      if (!online) {
        return { ok: false, status: 503, statusText: "Service Unavailable" };
      }
      const parsed = JSON.parse(init.body);
      receivedBatches.push(parsed.events);
      return { ok: true, status: 200 };
    },
  });

  const tracker = new AnalyticsTracker({
    userId: "u_alice",
    sessionEpoch: 1,
    consentGranted: true,
    maxQueueSize: 5,
    batchSize: 2,
    schemas: [VIDEO_PLAY_SCHEMA],
    sinks: [httpSink],
  });

  // Queue 6 events with maxQueueSize = 5 -> oldest (episode 1) evicted
  for (let ep = 1; ep <= 6; ep += 1) {
    const res = tracker.track("video_play", {
      dramaId: "d_bound",
      episode: ep,
      isVip: false,
    });
    assert.equal(res.accepted, true);
  }
  assert.equal(tracker.getQueueSize(), 5);
  assert.deepEqual(
    tracker.getQueuedEvents().map((e) => e.properties.episode),
    [2, 3, 4, 5, 6],
  );

  // Flush while offline -> all 5 fail and are re-queued in order
  const failedFlush = await tracker.flush();
  assert.equal(failedFlush.flushedCount, 0);
  assert.equal(failedFlush.failedCount, 5);
  assert.equal(failedFlush.remainingCount, 5);
  assert.equal(receivedBatches.length, 0);

  // Reconnect and flush -> delivered in batches of 2 (2, 2, 1)
  online = true;
  const retryFlush = await tracker.flush();
  assert.equal(retryFlush.flushedCount, 5);
  assert.equal(retryFlush.failedCount, 0);
  assert.equal(retryFlush.remainingCount, 0);
  assert.deepEqual(
    receivedBatches.map((b) => b.map((e) => e.properties.episode)),
    [[2, 3], [4, 5], [6]],
  );
});

test("User switch (alice -> bob) guarantees zero cross-account attribution leakage (online & offline)", async () => {
  let online = true;
  const delivered = [];
  const sink = {
    name: "audit-sink",
    async sendBatch(events) {
      if (!online) {
        throw new Error("offline");
      }
      delivered.push(...events);
    },
  };

  const tracker = new AnalyticsTracker({
    userId: "u_alice",
    sessionEpoch: 1,
    consentGranted: true,
    schemas: [VIDEO_PLAY_SCHEMA],
    sinks: [sink],
  });

  // Alice tracks an event and exposes a card
  tracker.track("video_play", { dramaId: "d_alice", episode: 1, isVip: true });
  assert.equal(tracker.exposure.updateVisibility("card_shared", 0.8, 1000).fired, false);
  assert.equal(tracker.exposure.updateVisibility("card_shared", 0.8, 2100).fired, true);
  assert.equal(tracker.exposure.hasExposed("card_shared"), true);

  // Online switch: alice -> bob flushes alice's events with u_alice + epoch 1 and resets exposure
  const onlineSwitch = await tracker.switchUser("u_bob", 2);
  assert.equal(onlineSwitch.flushedCount, 1);
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].userId, "u_alice");
  assert.equal(delivered[0].sessionEpoch, 1);
  assert.equal(delivered[0].properties.dramaId, "d_alice");

  // ExposureDeduplicator was reset for Bob
  assert.equal(tracker.exposure.getSessionEpoch(), 2);
  assert.equal(tracker.exposure.hasExposed("card_shared"), false);

  // Now simulate offline switch: bob -> charlie
  online = false;
  tracker.track("video_play", { dramaId: "d_bob", episode: 2, isVip: false });
  const offlineSwitch = await tracker.switchUser("u_charlie", 3);
  assert.equal(offlineSwitch.flushedCount, 0);
  assert.equal(offlineSwitch.failedCount, 1);
  assert.equal(offlineSwitch.remainingCount, 1);

  // Charlie tracks a new event while Bob's failed event is still queued
  tracker.track("video_play", { dramaId: "d_charlie", episode: 3, isVip: true });
  assert.equal(tracker.getQueueSize(), 2);

  // Reconnect and flush: Bob's event MUST keep u_bob + epoch 2, Charlie's MUST have u_charlie + epoch 3
  online = true;
  const finalFlush = await tracker.flush();
  assert.equal(finalFlush.flushedCount, 2);
  assert.equal(finalFlush.remainingCount, 0);

  const bobEvt = delivered.find((e) => e.properties.dramaId === "d_bob");
  const charlieEvt = delivered.find((e) => e.properties.dramaId === "d_charlie");
  assert.ok(bobEvt);
  assert.ok(charlieEvt);
  assert.equal(bobEvt.userId, "u_bob");
  assert.equal(bobEvt.sessionEpoch, 2);
  assert.equal(charlieEvt.userId, "u_charlie");
  assert.equal(charlieEvt.sessionEpoch, 3);
});
