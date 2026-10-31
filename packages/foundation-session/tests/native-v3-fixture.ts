import assert from "node:assert/strict";
import { LIFECYCLE_DOMAINS_V3 } from "../src/fenced-v2.ts";
import type {
  FencedSessionV3Options,
  PublicSessionV2,
  SessionV2Request,
  NativeDomainLifecycleV3,
} from "../src/fenced-v2.ts";

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
export function fixture(
  authenticated = false,
  initial?: Partial<PublicSessionV2>,
) {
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
    ...initial,
  };
  const trace: string[] = [];
  const receipts = new Map<string, unknown>();
  const businessReplies = new Map<string, unknown>();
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
    inspectSessionOperationV3: async (r: any) => {
      trace.push("inspect-business-v3");
      assert.equal(r.bootId, state.fence.bootId);
      assert.equal(r.environment, state.fence.environment);
      return {
        protocolVersion: 3,
        operationId: r.operationId,
        status: businessReplies.has(r.operationId) ? "recorded" : "unknown",
        result: copy(businessReplies.get(r.operationId) ?? null),
      };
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
      businessReplies.set(request.operationId, {
        receipt: copy(receipt),
        ...(request.kind === "begin"
          ? { cleanupPrevious: copy(previous!) }
          : {}),
      });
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
    bootstrapTimeoutMs: 200,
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
    settleOwnedQuery: () => {
      querySettled = true;
    },
    modes,
    native,
    domains,
    trace,
    attaches: () => attaches,
    snapshot: () => copy(state),
    prepared: () => copy(prepared),
  };
}
