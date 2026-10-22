/** Public synthetic retained snapshots and counterexamples, never credentials
 * or runtime inputs. Expected outcomes are reviewed fixtures, not a JS codec. */
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const destination = new URL(
  "../test-cases/session-payload-v3.json",
  import.meta.url,
);
const appId = "com.boilerplate";
const installation = "installation-a";
const environment = "development";
const domains = ["debug", "image", "storage", "network"];
const digest = "a".repeat(64);
const clone = (value) => structuredClone(value);
const enrollment = (startGeneration) =>
  Object.fromEntries(
    domains.map((domain) => [
      domain,
      {
        coverageId: `coverage-${domain}`,
        environment,
        startGeneration,
      },
    ]),
  );
const identity = (generation = 3, accountId = "synthetic-account-a") => ({
  installation,
  appId,
  environment,
  accountId,
  generation,
});
const fence = (generation = 3, revision = 3) => ({
  installation,
  bootId: "boot-a",
  realmId: "realm-a",
  environment,
  generation,
  revision,
});
const publicState = (
  authenticated = true,
  generation = authenticated ? 3 : 0,
) => ({
  fence: fence(generation),
  accountId: authenticated ? "synthetic-account-a" : null,
  phase: authenticated ? "authenticated" : "anonymous",
  cleanupPending: false,
  expiresAt: authenticated ? 4102444800000 : null,
});
function head(domain, generation) {
  return {
    formatVersion: 3,
    domain,
    installation,
    appId,
    revision: 0,
    environments: {
      [environment]: {
        coverageId: `coverage-${domain}`,
        startGeneration: generation,
        retiredThrough: generation - 1,
      },
    },
    live: [],
    legacy: [],
    references:
      domain === "debug" ? { handoffEscrow: null } : { legacyNegative: null },
  };
}
function snapshots(authenticated = true) {
  const state = publicState(authenticated),
    generation = state.fence.generation;
  const common = {
    credentials: authenticated
      ? { accessToken: "synthetic-access", expiresAt: state.expiresAt }
      : null,
    pending: null,
    lifecycle: {
      formatVersion: 3,
      producerClosedThrough: generation - 1,
      enrollment: enrollment(generation),
      candidates: [],
      candidateAuthorization: null,
      cleanupConfirmation: null,
      migration: null,
    },
    debugHead: head("debug", generation),
    networkHead: head("network", generation),
    lifecycleReceipts: [],
  };
  return {
    android: { schema: 3, state, ...clone(common), receipts: [] },
    ios: {
      formatVersion: 3,
      fence: clone(state.fence),
      phase: state.phase,
      accountId: state.accountId,
      expiresAt: state.expiresAt,
      ...clone(common),
      refresh: null,
      receipts: {},
      order: [],
    },
  };
}
const stateOf = (value, platform) =>
  platform === "android"
    ? value.state
    : {
        fence: value.fence,
        phase: value.phase,
        accountId: value.accountId,
        expiresAt: value.expiresAt,
        cleanupPending: value.pending !== null && !value.pending.acked,
      };
function transition(acknowledged = false, retained = false) {
  const result = snapshots(true);
  for (const [platform, value] of Object.entries(result)) {
    const previous = publicState(true, 2);
    const pending = {
      ticket: "ticket-3",
      intent: "switch",
      cleanupPrevious: previous,
    };
    const boot = retained ? "old-boot" : "boot-a",
      realm = retained ? "old-realm" : "realm-a";
    value.credentials = null;
    if (platform === "android") {
      Object.assign(value.state, {
        phase: "transitioning",
        accountId: null,
        expiresAt: null,
        cleanupPending: !acknowledged,
      });
      value.pending = {
        kind: "transition",
        ...pending,
        ownerBoot: boot,
        ownerRealm: realm,
        acknowledged,
      };
    } else {
      Object.assign(value, {
        phase: "transitioning",
        accountId: null,
        expiresAt: null,
      });
      value.pending = {
        ...pending,
        bootId: boot,
        realmId: realm,
        acked: acknowledged,
      };
    }
  }
  return result;
}
function reference(platform) {
  const sourceSessionCipherHash = "c".repeat(64),
    sourceSetDigest = "d".repeat(64);
  const sourceFloors =
    platform === "android"
      ? {
          platform,
          network: { version: 1, digest: sourceSetDigest },
          debug: null,
          commit: { version: 3, digest: sourceSessionCipherHash },
        }
      : {
          platform,
          sessionProtected: {
            formatVersion: 1,
            version: 3,
            digest: sourceSessionCipherHash,
            transactionId: "12345678-1234-1234-1234-123456789ABC",
          },
          sessionFileAnchor: {
            payload: {
              formatVersion: 2,
              installation,
              revision: 2,
              digest: sourceSessionCipherHash,
              phase: "committed",
            },
            tag: Buffer.alloc(32).toString("base64"),
          },
        };
  return {
    sourceVersion: 2,
    sourceSessionCipherHash,
    sourceSetDigest,
    sourceCount: 3,
    sourceFloors,
    formatVersion: 1,
    purpose: "network-legacy-negative-v3",
    installation,
    appId,
    domain: "network",
    assetId: "12345678-1234-1234-1234-123456789abc",
    cipherHash: "e".repeat(64),
  };
}

const cases = [];
function add(name, accepted, pair) {
  cases.push({ name, accepted, ...pair });
}
function vary(name, accepted, source, modify) {
  const pair = clone(source);
  for (const [platform, value] of Object.entries(pair)) modify(value, platform);
  add(name, accepted, pair);
}
const authenticated = snapshots(true),
  anonymous = snapshots(false),
  pending = transition(),
  acked = transition(true);
add("anonymous-first-generation", true, anonymous);
add("authenticated-current", true, authenticated);
add("pending-cleanup", true, pending);
add("acknowledged-transition", true, acked);
add("retained-previous-owner-pending", true, transition(false, true));
vary(
  "expired-stored-credentials-remain-loadable",
  true,
  authenticated,
  (v, p) => {
    v.credentials.expiresAt = 1;
    if (p === "android") v.state.expiresAt = 1;
    else v.expiresAt = 1;
  },
);
vary("zero-stored-expiry-is-uint", true, authenticated, (v, p) => {
  v.credentials.expiresAt = 0;
  if (p === "android") v.state.expiresAt = 0;
  else v.expiresAt = 0;
});
vary("refresh-token-presence", true, authenticated, (v) => {
  v.credentials.refreshToken = "synthetic-refresh";
});
vary("authenticated-refresh-pending", true, authenticated, (v, p) => {
  if (p === "android")
    v.pending = {
      kind: "refresh",
      ticket: "refresh-3",
      ownerBoot: "boot-a",
      ownerRealm: "realm-a",
      deadline: 4102444800000,
    };
  else
    v.refresh = {
      ticket: "refresh-3",
      bootId: "boot-a",
      realmId: "realm-a",
      deadline: 4102444800000,
    };
});
vary("prepared-candidate-with-private-commitment", true, acked, (v) => {
  const target = identity(3, "synthetic-account-b");
  v.lifecycle.candidates = [{ ticket: "ticket-3", identity: target }];
  v.lifecycle.candidateAuthorization = {
    ticket: "ticket-3",
    identity: clone(target),
    credentialCommitment: digest,
    admitted: Object.fromEntries(domains.map((d) => [d, `coverage-${d}`])),
  };
});
vary("current-network-resource", true, authenticated, (v) => {
  v.networkHead.live = [
    { identity: identity(), status: "prepared", payload: {} },
  ];
});
vary("retained-pre-enrollment-legacy-resource", true, authenticated, (v) => {
  v.debugHead.legacy = [
    {
      identity: identity(2),
      status: "retiring",
      payload: { sessions: [] },
      sourceVersion: 2,
      sourceDigest: digest,
    },
  ];
});
vary("immutable-legacy-network-reference", true, authenticated, (v, p) => {
  v.networkHead.references.legacyNegative = reference(p);
});
vary("publishing-retained-migration", true, authenticated, (v, p) => {
  const ref = reference(p);
  v.networkHead.references.legacyNegative = ref;
  v.lifecycle.migration = {
    id: "migration-3",
    phase: "publishing",
    sourceDigests: { network: "c".repeat(64) },
    targetDigests: { network: "f".repeat(64) },
    completedDomains: ["network"],
    legacyNetworkAsset: clone(ref),
  };
});
vary("combined-v2-and-v3-receipts", true, authenticated, (v, p) => {
  const state = stateOf(v, p);
  const entry = {
    requestHash: digest,
    receipt: {
      operationId: "legacy-op",
      status: "committed",
      code: "OK",
      state: clone(state),
      ticket: null,
    },
  };
  if (p === "android") v.receipts = [entry];
  else {
    v.receipts = { "legacy-op": entry };
    v.order = ["legacy-op"];
  }
  v.lifecycleReceipts = [
    {
      operationId: "ensure-op",
      requestCommitment: digest,
      result: {
        protocolVersion: 3,
        operationId: "ensure-op",
        fence: clone(state.fence),
        state: clone(state),
        status: "ready",
        enrollment: clone(v.lifecycle.enrollment),
      },
    },
  ];
});
vary("historical-environment-head-slot", true, authenticated, (v) => {
  for (const domain of ["debug", "network"])
    v[`${domain}Head`].environments.staging = {
      coverageId: `old-${domain}`,
      startGeneration: 0,
      retiredThrough: 1,
    };
});

vary("unknown-top-level-field", false, authenticated, (v) => {
  v.unknown = true;
});
vary("missing-lifecycle-field", false, authenticated, (v) => {
  delete v.lifecycle;
});
vary("wrong-platform-version", false, authenticated, (v, p) => {
  v[p === "android" ? "schema" : "formatVersion"] = 2;
});
vary("old-network-array-in-new-branch", false, authenticated, (v) => {
  v.networkRetirements = [];
});
vary("old-debug-registry-in-new-branch", false, authenticated, (v) => {
  v.debugRegistry = null;
});
vary("anonymous-secret-mismatch", false, anonymous, (v) => {
  v.credentials = clone(authenticated.android.credentials);
});
vary("authenticated-missing-credentials", false, authenticated, (v) => {
  v.credentials = null;
});
vary("credential-expiry-mismatch", false, authenticated, (v) => {
  v.credentials.expiresAt--;
});
vary("credential-unknown-field", false, authenticated, (v) => {
  v.credentials.secret = "synthetic";
});
vary("empty-refresh-token", false, authenticated, (v) => {
  v.credentials.refreshToken = "";
});
vary("null-refresh-token", false, authenticated, (v) => {
  v.credentials.refreshToken = null;
});
vary("token-with-space", false, authenticated, (v) => {
  v.credentials.accessToken = "bad token";
});
vary("token-over-16384", false, authenticated, (v) => {
  v.credentials.accessToken = "a".repeat(16385);
});
vary("wrong-installation", false, authenticated, (v, p) => {
  (p === "android" ? v.state.fence : v.fence).installation =
    "foreign-installation";
});
vary("boolean-generation", false, authenticated, (v, p) => {
  (p === "android" ? v.state.fence : v.fence).generation = true;
});
vary("fractional-revision", false, authenticated, (v, p) => {
  (p === "android" ? v.state.fence : v.fence).revision = 3.5;
});
vary("unsafe-generation", false, authenticated, (v, p) => {
  (p === "android" ? v.state.fence : v.fence).generation = 9007199254740992;
});
vary("unknown-environment", false, authenticated, (v, p) => {
  (p === "android" ? v.state.fence : v.fence).environment = "qa";
});
vary("unicode-account", false, authenticated, (v, p) => {
  if (p === "android") v.state.accountId = "用户";
  else v.accountId = "用户";
});
vary("lifecycle-unknown-field", false, authenticated, (v) => {
  v.lifecycle.unknown = 1;
});
vary("closed-current-generation", false, authenticated, (v) => {
  v.lifecycle.producerClosedThrough = 3;
});
vary("watermark-below-minus-one", false, authenticated, (v) => {
  v.lifecycle.producerClosedThrough = -2;
});
vary("fifth-native-enrollment-domain", false, authenticated, (v) => {
  v.lifecycle.enrollment.query = clone(v.lifecycle.enrollment.debug);
});
vary("duplicate-enrollment-coverage", false, authenticated, (v) => {
  v.lifecycle.enrollment.image.coverageId =
    v.lifecycle.enrollment.debug.coverageId;
});
vary("foreign-lifecycle-enrollment-environment", false, authenticated, (v) => {
  v.lifecycle.enrollment.debug.environment = "staging";
});
vary("candidate-without-pin", false, acked, (v) => {
  v.lifecycle.candidateAuthorization = {
    ticket: "ticket-3",
    identity: identity(),
    credentialCommitment: digest,
    admitted: {},
  };
});
vary("head-wrong-compiled-app", false, authenticated, (v) => {
  v.debugHead.appId = "foreign.app";
});
vary("head-wrong-domain", false, authenticated, (v) => {
  v.networkHead.domain = "image";
});
vary("head-unknown-field", false, authenticated, (v) => {
  v.debugHead.unknown = {};
});
vary("head-unknown-environment", false, authenticated, (v) => {
  v.networkHead.environments.qa = clone(v.networkHead.environments.development);
});
vary("head-current-coverage-mismatch", false, authenticated, (v) => {
  v.debugHead.environments.development.coverageId = "foreign-coverage";
});
vary("head-retired-watermark-before-coverage", false, authenticated, (v) => {
  v.networkHead.environments.development.retiredThrough = 1;
});
vary("network-resource-unknown-payload", false, authenticated, (v) => {
  v.networkHead.live = [
    { identity: identity(), status: "prepared", payload: { unknown: true } },
  ];
});
vary("network-resource-foreign-identity", false, authenticated, (v) => {
  v.networkHead.live = [
    {
      identity: { ...identity(), appId: "foreign.app" },
      status: "prepared",
      payload: {},
    },
  ];
});
vary("network-resource-unknown-status", false, authenticated, (v) => {
  v.networkHead.live = [
    { identity: identity(), status: "pending", payload: {} },
  ];
});
vary("network-resource-duplicate-identity", false, authenticated, (v) => {
  const row = { identity: identity(), status: "prepared", payload: {} };
  v.networkHead.live = [row, clone(row)];
});
vary("debug-payload-not-session-array", false, authenticated, (v) => {
  v.debugHead.live = [
    { identity: identity(), status: "prepared", payload: { sessions: {} } },
  ];
});
vary("legacy-row-missing-provenance", false, authenticated, (v) => {
  v.networkHead.legacy = [
    { identity: identity(2), status: "retiring", payload: {} },
  ];
});
vary("network-reference-foreign-installation", false, authenticated, (v, p) => {
  const ref = reference(p);
  ref.installation = "foreign";
  v.networkHead.references.legacyNegative = ref;
});
vary("network-reference-over-12000", false, authenticated, (v, p) => {
  const ref = reference(p);
  ref.sourceCount = 12001;
  v.networkHead.references.legacyNegative = ref;
});
vary("network-reference-wrong-platform", false, authenticated, (v, p) => {
  v.networkHead.references.legacyNegative = reference(
    p === "android" ? "ios" : "android",
  );
});
vary("network-reference-upper-digest", false, authenticated, (v, p) => {
  const ref = reference(p);
  ref.cipherHash = "A".repeat(64);
  v.networkHead.references.legacyNegative = ref;
});
vary("migration-unknown-field", false, authenticated, (v) => {
  v.lifecycle.migration = {
    id: "migration-3",
    phase: "preparing",
    sourceDigests: {},
    targetDigests: {},
    completedDomains: [],
    legacyNetworkAsset: null,
    unknown: true,
  };
});
vary("migration-completed-without-bindings", false, authenticated, (v) => {
  v.lifecycle.migration = {
    id: "migration-3",
    phase: "publishing",
    sourceDigests: {},
    targetDigests: {},
    completedDomains: ["network"],
    legacyNetworkAsset: null,
  };
});
vary("pending-unknown-intent", false, pending, (v) => {
  v.pending.intent = "login";
});
vary("pending-previous-generation-not-older", false, pending, (v) => {
  v.pending.cleanupPrevious.fence.generation = 3;
});
vary("pending-ack-not-boolean", false, pending, (v, p) => {
  v.pending[p === "android" ? "acknowledged" : "acked"] = 1;
});
vary("android-and-ios-pending-fields-mixed", false, pending, (v, p) => {
  v.pending[p === "android" ? "bootId" : "ownerBoot"] = "boot-a";
});
vary("receipt-hidden-credentials", false, authenticated, (v, p) => {
  const state = stateOf(v, p);
  v.lifecycleReceipts = [
    {
      operationId: "op",
      requestCommitment: digest,
      result: {
        protocolVersion: 3,
        operationId: "op",
        fence: clone(state.fence),
        state: clone(state),
        status: "ready",
        enrollment: clone(v.lifecycle.enrollment),
        credentials: clone(authenticated.android.credentials),
      },
    },
  ];
});
vary("receipt-invalid-request-commitment", false, authenticated, (v, p) => {
  const state = stateOf(v, p);
  v.lifecycleReceipts = [
    {
      operationId: "op",
      requestCommitment: "public-unbounded-string",
      result: {
        protocolVersion: 3,
        operationId: "op",
        fence: clone(state.fence),
        state: clone(state),
        status: "ready",
        enrollment: clone(v.lifecycle.enrollment),
      },
    },
  ];
});
vary("receipt-operation-id-mismatch", false, authenticated, (v, p) => {
  const state = stateOf(v, p);
  v.lifecycleReceipts = [
    {
      operationId: "op",
      requestCommitment: digest,
      result: {
        protocolVersion: 3,
        operationId: "other-op",
        fence: clone(state.fence),
        state: clone(state),
        status: "ready",
        enrollment: clone(v.lifecycle.enrollment),
      },
    },
  ];
});

vary("historical-ensure-blocked-receipt", true, authenticated, (v, p) => {
  const state = stateOf(v, p);
  v.lifecycleReceipts = [
    {
      operationId: "ensure-blocked",
      requestCommitment: digest,
      result: {
        protocolVersion: 3,
        operationId: "ensure-blocked",
        fence: clone(state.fence),
        state: clone(state),
        status: "blocked",
        reason: "capacity",
        domains: ["network"],
      },
    },
  ];
});
vary("historical-prepare-candidate-receipt", true, authenticated, (v, p) => {
  v.lifecycleReceipts = [
    {
      operationId: "prepare-op",
      requestCommitment: digest,
      result: {
        protocolVersion: 3,
        identity: identity(),
        currentFence: clone(stateOf(v, p).fence),
        transitionTicket: "ticket-3",
        operationId: "prepare-op",
        status: "prepared",
      },
    },
  ];
});
vary("historical-native-ack-receipt", true, authenticated, (v, p) => {
  const currentFence = fence(3, 2);
  const state = {
    fence: fence(3, 3),
    accountId: null,
    phase: "transitioning",
    cleanupPending: false,
    expiresAt: null,
  };
  v.lifecycleReceipts = [
    {
      operationId: "ack-op",
      requestCommitment: digest,
      result: {
        protocolVersion: 3,
        previousIdentity: identity(2),
        currentFence,
        cleanupTicket: "ticket-3",
        operationId: "ack-op",
        status: "acknowledged",
        state,
        confirmations: Object.fromEntries(
          domains.map((d) => [
            d,
            { coverageId: `coverage-${d}`, headRevision: 0, basis: "physical" },
          ]),
        ),
      },
    },
  ];
  (p === "android" ? v.state.fence : v.fence).revision = 4;
});
const ownedDebug = snapshots(true);
for (const v of Object.values(ownedDebug)) {
  v.debugHead.live = [
    {
      identity: identity(),
      status: "prepared",
      payload: {
        sessions: [
          {
            debugSessionId: "synthetic-session",
            moduleId: "synthetic-module",
            namespace: "debug/synthetic-session/synthetic-module",
            owner: {
              moduleId: "synthetic-module",
              sessionId: "synthetic-session",
            },
            creatorRealmId: "realm-a",
            executionRealmId: null,
            stages: ["staging/modules-debug-v2-synthetic-stage"],
            repairs: [
              {
                journal: "journals/debug-v2-synthetic-repair.json",
                stage: "staging/modules-debug-v2-synthetic-stage",
                target: `installed/debug/synthetic-session/synthetic-module/${digest}`,
                quarantine: "quarantine/debug-v2-synthetic-repair",
              },
            ],
            handoff: null,
          },
        ],
      },
    },
  ];
}
add("debug-owned-session-and-repair", true, ownedDebug);
for (const [name, modify] of [
  [
    "debug-traversal-namespace",
    (s) => {
      s.namespace = "debug/../synthetic-module";
    },
  ],
  [
    "debug-owner-unknown-field",
    (s) => {
      s.owner.unknown = true;
    },
  ],
  [
    "debug-repair-unregistered-stage",
    (s) => {
      s.repairs[0].stage = "staging/modules-debug-v2-foreign";
    },
  ],
  [
    "debug-repair-foreign-target",
    (s) => {
      s.repairs[0].target = `installed/debug/foreign/module/${digest}`;
    },
  ],
  [
    "debug-repair-foreign-quarantine",
    (s) => {
      s.repairs[0].quarantine = "quarantine/debug-v2-foreign";
    },
  ],
  [
    "debug-duplicate-stage-reference",
    (s) => {
      s.stages.push(s.stages[0]);
    },
  ],
])
  vary(name, false, ownedDebug, (v) => {
    modify(v.debugHead.live[0].payload.sessions[0]);
  });
for (const name of [
  "credentials",
  "pending",
  "receipts",
  "debugHead",
  "networkHead",
  "lifecycleReceipts",
])
  vary(`missing-required-${name}`, false, authenticated, (v) => {
    delete v[name];
  });
vary("missing-required-platform-state", false, authenticated, (v, p) => {
  delete v[p === "android" ? "state" : "fence"];
});
vary("missing-required-platform-version", false, authenticated, (v, p) => {
  delete v[p === "android" ? "schema" : "formatVersion"];
});
vary("missing-required-platform-specific", false, authenticated, (v, p) => {
  if (p === "android") delete v.state.cleanupPending;
  else delete v.refresh;
});

const escrowPair = clone(ownedDebug);
for (const v of Object.values(escrowPair)) {
  const source = v.debugHead.live[0];
  source.identity = identity(2);
  source.status = "completed";
  source.sourceVersion = 2;
  source.sourceDigest = digest;
  source.payload.sessions[0].stages = [];
  source.payload.sessions[0].repairs = [];
  v.debugHead.live = [];
  v.debugHead.legacy = [source];
  const link =
    "foundation-debug://session?url=https%3A%2F%2Fsynthetic.invalid%2Fsession";
  v.debugHead.references.handoffEscrow = {
    sourceIdentity: identity(2),
    targetGeneration: 3,
    restoreTicket: "ticket-3",
    eligibleIdentity: identity(),
    debugSessionId: "synthetic-session",
    moduleId: "synthetic-module",
    namespace: "debug/synthetic-session/synthetic-module",
    link,
    digest: createHash("sha256").update(link).digest("hex"),
    expiresAt: 4102444800000,
  };
}
add("retained-exact-source-handoff-escrow", true, escrowPair);
vary("escrow-source-row-missing", false, escrowPair, (v) => {
  v.debugHead.legacy = [];
});
vary("escrow-source-session-mismatch", false, escrowPair, (v) => {
  const e = v.debugHead.references.handoffEscrow;
  e.debugSessionId = "foreign-session";
  e.namespace = "debug/foreign-session/synthetic-module";
});
vary("escrow-link-digest-mismatch", false, escrowPair, (v) => {
  v.debugHead.references.handoffEscrow.digest = "0".repeat(64);
});
const receiptPair = cases.find((c) => c.name === "combined-v2-and-v3-receipts");
vary(
  "ready-receipt-enrollment-wrong-environment",
  false,
  { android: receiptPair.android, ios: receiptPair.ios },
  (v) => {
    v.lifecycleReceipts[0].result.enrollment.debug.environment = "staging";
  },
);
vary(
  "ready-receipt-duplicate-coverage",
  false,
  { android: receiptPair.android, ios: receiptPair.ios },
  (v) => {
    v.lifecycleReceipts[0].result.enrollment.image.coverageId =
      "coverage-debug";
  },
);
const ackPair = cases.find((c) => c.name === "historical-native-ack-receipt");
vary(
  "ack-receipt-duplicate-coverage",
  false,
  { android: ackPair.android, ios: ackPair.ios },
  (v) => {
    v.lifecycleReceipts[0].result.confirmations.image.coverageId =
      "coverage-debug";
  },
);

const historicalEnvironment = snapshots(true);
for (const v of Object.values(historicalEnvironment)) {
  v.networkHead.environments.staging = {
    coverageId: "historical-network",
    startGeneration: 1,
    retiredThrough: 1,
  };
  v.networkHead.live = [
    {
      identity: { ...identity(2), environment: "staging" },
      status: "retiring",
      payload: {},
    },
  ];
}
add(
  "historical-environment-resource-before-current-generation",
  true,
  historicalEnvironment,
);
vary(
  "historical-environment-future-coverage",
  false,
  historicalEnvironment,
  (v) => {
    Object.assign(v.networkHead.environments.staging, {
      startGeneration: 999,
      retiredThrough: 998,
    });
    v.networkHead.live = [];
  },
);
vary(
  "historical-environment-unclosed-watermark",
  false,
  historicalEnvironment,
  (v) => {
    v.networkHead.environments.staging.retiredThrough = 3;
    v.networkHead.live = [];
  },
);
vary(
  "historical-environment-future-live-resource",
  false,
  historicalEnvironment,
  (v) => {
    v.networkHead.live[0].identity.generation = 999;
  },
);
vary(
  "historical-environment-future-legacy-resource",
  false,
  historicalEnvironment,
  (v) => {
    const row = v.networkHead.live[0];
    row.identity.generation = 999;
    row.sourceVersion = 2;
    row.sourceDigest = digest;
    v.networkHead.live = [];
    v.networkHead.legacy = [row];
  },
);

const fixture = {
  formatVersion: 1,
  purpose: "test-only-session-v3-retained-codec",
  appId,
  installation,
  boundary:
    "Public synthetic objects only; accepted means structurally retained and budget-valid, never authenticated, current, recovered, ready or sidecar/HMAC verified.",
  cases,
};
const rendered = JSON.stringify(fixture, null, 2) + "\n";
if (process.argv.includes("--check")) {
  if (readFileSync(destination, "utf8") !== rendered)
    throw new Error("Session v3 fixture drift");
} else writeFileSync(destination, rendered);
console.log(
  JSON.stringify({
    cases: cases.length,
    accepted: cases.filter((c) => c.accepted).length,
    rejected: cases.filter((c) => !c.accepted).length,
  }),
);
