import test from "node:test";
import assert from "node:assert/strict";
import { ModuleScope, ScopeError } from "@foundation/core";
import { SessionManager } from "@foundation/session";
import {
  SecureSessionCoordinator,
  SessionRestoreError,
  createSecureSessionStore,
} from "@foundation/session/restoration";
import {
  FencedSessionCoordinator,
  SessionV2Error,
} from "@foundation/session/fenced-v2";
import { createTransactionalStorageCleanup } from "@foundation/session/storage-cleanup";
import { createNativeIdentityImageCleanup } from "@foundation/session/image-cleanup";
import { StorageError } from "@foundation/scoped-storage";

test("all five built public entries load and the coordinator uses the public Core scope/error identity", async () => {
  for (const value of [
    SecureSessionCoordinator,
    SessionRestoreError,
    createSecureSessionStore,
    FencedSessionCoordinator,
    SessionV2Error,
    createTransactionalStorageCleanup,
    createNativeIdentityImageCleanup,
  ])
    assert.equal(typeof value, "function");
  const manager = new SessionManager({
    id: "published-session",
    store: { async write() {}, async clear() {} },
    cleanup: async () => {},
    refresh: async () => ({ accessToken: "unused" }),
    refreshTimeoutMs: 1000,
  });
  assert(manager.scope instanceof ModuleScope);
  const old = manager.scope;
  const pending = old.run(() => new Promise<void>(() => {}));
  const rejected = assert.rejects(
    pending,
    (error) => error instanceof ScopeError && error.code === "cancelled",
  );
  await Promise.resolve();
  await manager.logout();
  await rejected;
  assert(manager.scope instanceof ModuleScope);
  assert.notEqual(manager.scope, old);
});

test("public fenced capability rejection is the one published SessionV2Error", async () => {
  await assert.rejects(
    FencedSessionCoordinator.create({
      bootId: "boot",
      environment: "production",
      operationId: () => "op",
      native: {
        async getCapabilities() {
          return {
            protocolVersion: 2,
            atomicFence: false,
            secureTombstone: true,
            operationReceipts: true,
          };
        },
        async attach() {
          throw Error("must not attach");
        },
        async execute() {
          throw Error("must not execute");
        },
        async inspect() {
          throw Error("must not inspect");
        },
      },
      authProvider: {
        async validate() {
          throw Error("must not authenticate");
        },
        async refresh() {
          throw Error("must not refresh");
        },
      },
      cleanup: {
        network: async () => {},
        query: async () => {},
        images: async () => {},
        debug: async () => {},
        storage: async () => {},
      },
    }),
    (error) => error instanceof SessionV2Error && error.code === "unsupported",
  );
});

test("public storage cleanup preserves the dependency's StorageError and never ACKs a missing durable ledger", async () => {
  let read = 0,
    written = 0;
  const identity = {
    installation: "install",
    environment: "development" as const,
    accountId: "account",
    generation: 1,
  };
  const previous = {
    fence: { ...identity, bootId: "boot", realmId: "realm", revision: 2 },
    accountId: identity.accountId,
    phase: "authenticated" as const,
    cleanupPending: false,
    expiresAt: 9999999999999,
  };
  const cleanup = createTransactionalStorageCleanup(async () => ({
    identity,
    transactionId: "transaction",
    expectedEpoch: "original",
    options: {
      scope: {
        appId: "app",
        environment: "development",
        accountId: "account",
        moduleId: "module",
      },
      schema: {
        version: 1,
        dataClassification: "non-sensitive",
        validate: (value) => value as Record<string, null>,
      },
      digest: async () => "a".repeat(64),
      id: () => {
        throw Error("must not create epoch");
      },
      binding: {
        async acquireModuleLock() {
          return "lock";
        },
        async releaseModuleLock() {},
        async readText() {
          read++;
          return null;
        },
        async writeTextAtomic() {
          written++;
        },
        async listChildren() {
          return [];
        },
      },
    },
  }));
  await assert.rejects(
    cleanup({
      previous,
      next: previous,
      ticket: "ticket",
      accountGeneration: 2,
      signal: new AbortController().signal,
    }),
    (error) =>
      error instanceof StorageError && error.code === "account-state-missing",
  );
  assert(read > 0);
  assert.equal(written, 0);
});

test("private source and Node adapter paths are not public fallbacks", async () => {
  for (const specifier of [
    "@foundation/session/src/fenced-v2.ts",
    "@foundation/scoped-storage/src/index.ts",
    "@foundation/scoped-storage/node",
  ])
    await assert.rejects(
      import(specifier),
      (error: unknown) =>
        !!error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "ERR_PACKAGE_PATH_NOT_EXPORTED",
    );
});
