import test from "node:test";
import assert from "node:assert/strict";
import {
  FencedSessionCoordinator,
  LIFECYCLE_DOMAINS_V3,
} from "./src/fenced-v2.ts";
import type {
  FencedSessionV3Options,
  PublicSessionV2,
  SessionV2Request,
} from "./src/fenced-v2.ts";
import type { NativeDomainLifecycleV3 } from "./src/fenced-v2.ts";

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
function fixture(authenticated = false) {
  let serial = 0,
    attaches = 0,
    querySettled = false;
  let credentials = authenticated
    ? {
        accessToken: "restore-secret",
        refreshToken: "refresh-secret",
        expiresAt: Date.now() + 60000,
      }
    : null;
  let state: PublicSessionV2 = {
    fence: {
      installation: "install",
      bootId: "boot",
      realmId: "realm",
      environment: "production",
      generation: 0,
      revision: 0,
    },
    accountId: authenticated ? "old-account" : null,
    phase: authenticated ? "authenticated" : "anonymous",
    cleanupPending: false,
    expiresAt: credentials?.expiresAt ?? null,
  };
  const trace: string[] = [];
  const receipts = new Map<string, unknown>();
  const life = new Map<string, unknown>();
  const completed = new Set<string>(),
    admitted = new Set<string>();
  let pendingTicket: string | null = null;
  let previous: PublicSessionV2 | undefined;
  let prepared: any = null;
  const modes = {
    rejectPrepare: false,
    rejectRefresh: false,
    unknownRefresh: false,
    losePrepare: false,
    unknownPrepare: false,
    loseEnsure: false,
    noRestoreCandidate: false,
    pendingCleanup: false,
    delayedImage: false,
    badPrepared: false,
    capability: true,
  };
  function fence(input: any) {
    assert.deepEqual(input, state.fence);
  }
  function save(id: string, result: unknown) {
    life.set(id, copy(result));
    if (life.size > 256) life.delete(life.keys().next().value!);
    return result;
  }
  function update(
    patch: Partial<PublicSessionV2>,
    generation = state.fence.generation,
  ) {
    state = {
      ...state,
      ...patch,
      fence: { ...state.fence, generation, revision: state.fence.revision + 1 },
    };
  }
  const native = {
    getCapabilities: async () => ({
      protocolVersion: 2,
      atomicFence: true,
      secureTombstone: true,
      operationReceipts: true,
    }),
    getLifecycleCapabilitiesV3: async () => ({
      protocolVersion: 3,
      coverageRetirement: 1,
      recoverableCommit: 1,
      nativeProducerGate: true,
      nativeCandidateBinding: true,
      nativeCleanupConfirmation: true,
      storageNativeLease: true,
      publicSessionProtocol: 2,
    }),
    attach: async () => {
      attaches++;
      trace.push("attach");
      return copy(state);
    },
    inspect: async (r: any) => {
      trace.push("inspect-v2");
      return copy(receipts.get(r.operationId));
    },
    execute: async (request: SessionV2Request) => {
      fence(request.fence);
      trace.push(request.kind);
      let restore: unknown;
      if (request.kind === "begin") {
        if (!pendingTicket || pendingTicket === "refresh-ticket")
          previous = copy(state);
        if (
          request.intent === "restore" &&
          credentials &&
          !modes.noRestoreCandidate
        )
          restore = {
            accountId: state.accountId,
            credentials: copy(credentials),
          };
        pendingTicket = `ticket-${state.fence.generation + 1}`;
        completed.clear();
        admitted.clear();
        querySettled = false;
        prepared = null;
        update(
          {
            phase: "transitioning",
            cleanupPending: true,
            accountId: null,
            expiresAt: null,
          },
          state.fence.generation + 1,
        );
        credentials = null;
      } else if (request.kind === "acknowledgeCleanup") {
        assert.fail("V3 must never send the legacy completed-array ACK");
      } else if (request.kind === "commit") {
        assert.equal(request.ticket, pendingTicket);
        assert.equal(admitted.size, 4);
        assert.deepEqual(request.credentials, prepared.credentials);
        assert.equal(request.accountId, prepared.identity.accountId);
        credentials = copy(request.credentials) as typeof credentials;
        update({
          accountId: request.accountId,
          phase: request.accountId === null ? "anonymous" : "authenticated",
          expiresAt: request.credentials?.expiresAt ?? null,
          cleanupPending: false,
        });
        pendingTicket = null;
        previous = undefined;
      } else if (request.kind === "fail") {
        assert.equal(request.ticket, pendingTicket);
        update(
          {
            phase: "blocked",
            accountId: null,
            expiresAt: null,
            cleanupPending: true,
          },
          state.fence.generation + 1,
        );
      } else if (request.kind === "beginRefresh") {
        pendingTicket = "refresh-ticket";
        update({});
      } else if (request.kind === "commitRefresh") {
        assert.equal(request.ticket, pendingTicket);
        if (modes.rejectRefresh)
          throw Object.assign(Error("native refresh rejected"), {
            code: "E_AUTHENTICATION_REJECTED",
          });
        if (modes.unknownRefresh) throw Error("transport outcome unknown");
        credentials = copy(request.credentials) as typeof credentials;
        update({ expiresAt: request.credentials.expiresAt });
        pendingTicket = null;
      }
      const receipt = {
        operationId: request.operationId,
        status: "committed",
        code: "OK",
        state: copy(state),
        ticket: pendingTicket,
      };
      receipts.set(request.operationId, copy(receipt));
      const reply = {
        receipt,
        ...(request.kind === "begin"
          ? { cleanupPrevious: copy(previous!) }
          : {}),
        ...(restore ? { restoreCandidate: restore } : {}),
      };
      return reply;
    },
    ensureLifecycleV3: async (r: any) => {
      fence(r.fence);
      trace.push("ensure");
      const result = {
        ...copy(r),
        status: "ready",
        state: copy(state),
        enrollment: Object.fromEntries(
          LIFECYCLE_DOMAINS_V3.map((domain) => [
            domain,
            {
              coverageId: `${domain}-coverage`,
              environment: state.fence.environment,
              startGeneration: 0,
            },
          ]),
        ),
      };
      save(r.operationId, result);
      if (modes.loseEnsure) {
        modes.loseEnsure = false;
        throw Error("lost ensure response");
      }
      return result;
    },
    prepareCandidateV3: async (r: any) => {
      fence(r.currentFence);
      trace.push("prepare");
      assert.equal(state.cleanupPending, false);
      assert.equal(r.transitionTicket, pendingTicket);
      assert.equal(completed.size, 4);
      if (modes.rejectPrepare)
        throw Object.assign(Error("native rejected authentication"), {
          code: "E_AUTHENTICATION_REJECTED",
        });
      prepared = copy(r);
      const { credentials: _secret, ...context } = r;
      const result = {
        ...copy(context),
        status: "prepared",
        ...(modes.badPrepared ? { unexpected: "private-secret" } : {}),
      };
      if (!modes.unknownPrepare) save(r.operationId, result);
      if (modes.losePrepare || modes.unknownPrepare) {
        modes.losePrepare = false;
        throw Error("lost prepare response");
      }
      return result;
    },
    acknowledgeCleanupV3: async (r: any) => {
      fence(r.currentFence);
      trace.push("native-ack");
      assert.equal(completed.size, 4);
      assert.equal(querySettled, true);
      assert.equal(r.cleanupTicket, pendingTicket);
      assert.equal(Object.hasOwn(r, "completed"), false);
      assert.equal(r.query.status, "settled");
      update({ cleanupPending: false });
      const { query: _query, ...context } = r;
      return save(r.operationId, {
        ...copy(context),
        status: "acknowledged",
        state: copy(state),
        confirmations: Object.fromEntries(
          LIFECYCLE_DOMAINS_V3.map((domain) => [
            domain,
            {
              coverageId: `${domain}-coverage`,
              headRevision: 1,
              basis: "covered-empty",
            },
          ]),
        ),
      });
    },
    inspectLifecycleOperationV3: async (r: any) => {
      trace.push("inspect-v3");
      return {
        ...r,
        status: life.has(r.operationId) ? "recorded" : "not-recorded",
        result: copy(life.get(r.operationId) ?? null),
      };
    },
  };
  const domains = Object.fromEntries(
    LIFECYCLE_DOMAINS_V3.map((domain) => [
      domain,
      {
        getLifecycleCapabilitiesV3: async () => ({
          protocolVersion: 3,
          domain,
          coverageRetirement: 1,
          recoverableCommit: 1,
          nativeProducerGate: modes.capability,
        }),
        beginIdentityCleanupV3: async (r: any) => {
          fence(r.currentFence);
          trace.push(`begin-${domain}`);
          return {
            ...copy(r),
            coverageId: `${domain}-coverage`,
            headRevision: 1,
            status: "pending",
            basis: null,
          };
        },
        completeIdentityCleanupV3: async (r: any) => {
          fence(r.currentFence);
          trace.push(`complete-${domain}`);
          if (
            modes.pendingCleanup ||
            (modes.delayedImage && domain === "image")
          ) {
            if (domain === "image") modes.delayedImage = false;
            return {
              ...copy(r),
              coverageId: `${domain}-coverage`,
              headRevision: 1,
              status: "pending",
              basis: null,
            };
          }
          completed.add(domain);
          return {
            ...copy(r),
            coverageId: `${domain}-coverage`,
            headRevision: 1,
            status: "completed",
            basis: "covered-empty",
          };
        },
        admitIdentityV3: async (r: any) => {
          fence(r.candidate.currentFence);
          assert.equal(r.candidate.transitionTicket, pendingTicket);
          assert.deepEqual(r.candidate.identity, prepared.identity);
          trace.push(`admit-${domain}`);
          admitted.add(domain);
          return {
            ...copy(r),
            coverageId: `${domain}-coverage`,
            headRevision: 1,
            status: "admitted",
          };
        },
        inspectRetiredIdentityV3: async () => {
          throw Error("not a cleanup confirmation");
        },
        compactIdentityMetadataV3: async () => {
          throw Error("not used by candidate admission");
        },
      },
    ]),
  ) as Record<(typeof LIFECYCLE_DOMAINS_V3)[number], NativeDomainLifecycleV3>;
  const options: FencedSessionV3Options = {
    native,
    bootId: "boot",
    environment: "production",
    operationId: () => `op-${++serial}`,
    timeoutMs: 200,
    authProvider: {
      validate: async (x) => ({
        ...x.credentials,
        accessToken: `validated-${x.credentials.accessToken}`,
      }),
      refresh: async (x) => ({
        ...x.credentials,
        accessToken: "refreshed",
        expiresAt: Date.now() + 60000,
      }),
    },
    lifecycleV3: {
      appId: "app",
      domains,
      settleQuery: async (context) => {
        trace.push("query-settled");
        querySettled = true;
        return {
          realmId: context.next.fence.realmId,
          cleanupTicket: context.ticket,
          previousIdentity: {
            installation: context.previous.fence.installation,
            appId: "app",
            environment: context.previous.fence.environment,
            accountId: context.previous.accountId,
            generation: context.previous.fence.generation,
          },
          status: "settled",
          mode: "old-realm-settled",
        };
      },
    },
  };
  return {
    options,
    modes,
    native,
    domains,
    trace,
    attaches: () => attaches,
    snapshot: () => copy(state),
    prepared: () => copy(prepared),
  };
}

test("V3 single attach ensures before begin, waits real domain phases and native ACK then admits without producers", async (t) => {
  const f = fixture();
  f.modes.delayedImage = true;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  assert.deepEqual(f.trace, ["attach", "ensure"]);
  assert.throws(() => manager.currentV3(), /stale-session/);
  await manager.restore();
  assert.equal(manager.currentV3().identity.accountId, null);
  assert.equal(f.attaches(), 1);
  assert(f.trace.indexOf("native-ack") > f.trace.lastIndexOf("complete-image"));
  assert(f.trace.indexOf("prepare") > f.trace.indexOf("native-ack"));
  for (const domain of LIFECYCLE_DOMAINS_V3)
    assert(f.trace.indexOf(`admit-${domain}`) < f.trace.indexOf("commit"));
  await manager.switchAccount("account", {
    accessToken: "candidate",
    expiresAt: Date.now() + 60000,
  });
  assert.equal(manager.currentV3().identity.accountId, "account");
  assert.equal(f.prepared().credentials.accessToken, "validated-candidate");
  await manager.refresh();
  assert.equal(manager.getAuthorization(), "Bearer refreshed");
  await manager.logout();
  assert.equal(manager.snapshot().phase, "anonymous");
});

test("V3 requires all domain capabilities before attaching", async () => {
  const f = fixture();
  f.modes.capability = false;
  await assert.rejects(
    FencedSessionCoordinator.createV3(f.options),
    /unsupported/,
  );
  assert.equal(f.attaches(), 0);
  assert.equal(f.trace.includes("begin"), false);
});

test("V3 lost ensure reply queries same operation and never adds a second attach", async (t) => {
  const f = fixture();
  f.modes.loseEnsure = true;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  assert.equal(f.attaches(), 1);
  assert.equal(f.trace.filter((x) => x === "ensure").length, 1);
  assert.equal(f.trace.filter((x) => x === "inspect-v3").length, 1);
  await assert.rejects(
    FencedSessionCoordinator.createV3(f.options),
    /restore-required/,
  );
  assert.equal(f.attaches(), 1);
});

test("V3 lost prepare reply is inspected without resending credentials or changing UUID", async (t) => {
  const f = fixture();
  f.modes.losePrepare = true;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await manager.switchAccount("account", {
    accessToken: "candidate",
    expiresAt: Date.now() + 60000,
  });
  assert.equal(f.trace.filter((x) => x === "prepare").length, 1);
  assert.equal(f.trace.filter((x) => x === "inspect-v3").length, 1);
  assert.equal(manager.snapshot().accountId, "account");
});

test("V3 unknown prepare cannot generate another operation or become anonymous success", async (t) => {
  const f = fixture();
  f.modes.unknownPrepare = true;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await assert.rejects(
    manager.switchAccount("account", {
      accessToken: "candidate",
      expiresAt: Date.now() + 60000,
    }),
    /outcome-unknown/,
  );
  assert.equal(f.trace.includes("commit"), false);
  assert.equal(f.trace.includes("fail"), false);
  const mutations = f.trace.length;
  await assert.rejects(manager.logout(), /outcome-unknown/);
  assert.equal(f.trace.length, mutations);
});

test("V3 restore uses first-reply-only validated secret; missing secret requires explicit reauthentication", async (t) => {
  const restored = fixture(true);
  const a = await FencedSessionCoordinator.createV3(restored.options);
  t.after(() => a.dispose());
  await a.restore();
  assert.equal(a.snapshot().accountId, "old-account");
  assert.equal(a.getAuthorization(), "Bearer validated-restore-secret");
  const missing = fixture(true);
  missing.modes.noRestoreCandidate = true;
  const b = await FencedSessionCoordinator.createV3(missing.options);
  t.after(() => b.dispose());
  await assert.rejects(b.restore(), /restore-required/);
  assert.equal(b.snapshot().phase, "blocked");
  assert.equal(missing.trace.includes("commit"), false);
  await b.switchAccount("old-account", {
    accessToken: "reauthenticated",
    expiresAt: Date.now() + 60000,
  });
  assert.equal(b.snapshot().phase, "authenticated");
});

test("V3 pending physical cleanup never becomes a JS-only ACK", async (t) => {
  const f = fixture();
  f.modes.pendingCleanup = true;
  f.options.timeoutMs = 20;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await assert.rejects(manager.restore(), /cleanup-failed/);
  assert.equal(f.trace.includes("native-ack"), false);
  assert.equal(f.trace.includes("prepare"), false);
});

test("V3 rejects unexpected secret fields and cannot commit a malformed prepare result", async (t) => {
  const f = fixture();
  f.modes.badPrepared = true;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await assert.rejects(
    manager.switchAccount("account", {
      accessToken: "candidate",
      expiresAt: Date.now() + 60000,
    }),
    /invalid-protocol/,
  );
  assert.equal(f.trace.includes("commit"), false);
  assert.equal(JSON.stringify(manager.snapshot()).includes("candidate"), false);
});

test("V3 coordinator receipt diagnostics stay bounded beyond the legacy lifetime operation quota", async (t) => {
  const f = fixture();
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  for (let i = 0; i < 1050; i++) await manager.logout();
  assert.equal(manager.snapshot().phase, "anonymous");
  assert.equal((manager as any).ids.size, 256);
  assert.equal(f.attaches(), 1);
});

test("V3 disposal while Query settles cannot send a late native ACK or candidate", async () => {
  const f = fixture();
  let release!: () => void;
  let started!: () => void;
  const entering = new Promise<void>((resolve) => {
    started = resolve;
  });
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const settle = f.options.lifecycleV3.settleQuery;
  f.options.lifecycleV3 = {
    ...f.options.lifecycleV3,
    settleQuery: async (context) => {
      started();
      await waiting;
      return settle(context);
    },
  };
  const manager = await FencedSessionCoordinator.createV3(f.options);
  const job = manager.restore();
  await entering;
  manager.dispose();
  release();
  await assert.rejects(job, /cancelled|disposed/);
  assert.equal(f.trace.includes("native-ack"), false);
  assert.equal(f.trace.includes("prepare"), false);
  assert.equal(f.trace.includes("commit"), false);
});

test("V3 factory rejects mixed legacy hooks and cannot silently create a V2 coordinator", async () => {
  const f = fixture();
  await assert.rejects(
    FencedSessionCoordinator.createV3({
      ...f.options,
      lifecycleV3: undefined,
    } as any),
    /unsupported/,
  );
  await assert.rejects(
    FencedSessionCoordinator.createV3({ ...f.options, cleanup: {} } as any),
    /invalid-protocol/,
  );
  assert.equal(f.attaches(), 0);
});

test("only the specified pre-WAL native authentication rejection permits explicit reauthentication", async (t) => {
  const f = fixture();
  f.modes.rejectPrepare = true;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await assert.rejects(
    manager.switchAccount("account", {
      accessToken: "denied",
      expiresAt: Date.now() + 60000,
    }),
    /authentication-failed/,
  );
  assert.equal(f.trace.includes("inspect-v3"), false);
  assert.equal(f.trace.includes("commit"), false);
  assert.equal(manager.snapshot().phase, "blocked");
  f.modes.rejectPrepare = false;
  await manager.switchAccount("account", {
    accessToken: "fresh-authentication",
    expiresAt: Date.now() + 60000,
  });
  assert.equal(manager.snapshot().phase, "authenticated");
});

test("V3 known pre-WAL refresh authentication rejection revokes through real lifecycle cleanup", async (t) => {
  const f = fixture(true);
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await manager.restore();
  f.modes.rejectRefresh = true;
  await assert.rejects(manager.refresh(), /authentication-failed/);
  assert.equal(f.trace.includes("inspect-v2"), false);
  assert.equal(manager.snapshot().phase, "anonymous");
  assert.equal(manager.currentV3().identity.accountId, null);
});

test("V3 ambiguous refresh outcome inspects the original UUID and blocks without a new revoke", async (t) => {
  const f = fixture(true);
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await manager.restore();
  const begins = f.trace.filter((x) => x === "begin").length;
  f.modes.unknownRefresh = true;
  await assert.rejects(manager.refresh(), /authentication-failed/);
  assert.equal(f.trace.includes("inspect-v2"), true);
  assert.equal(f.trace.filter((x) => x === "begin").length, begins);
  assert.throws(() => manager.currentV3(), /outcome-unknown/);
});
