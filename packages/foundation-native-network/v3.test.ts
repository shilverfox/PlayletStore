import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  createFencedNativeSessionNetworkProviderV3,
  type NativeNetworkBindingV3,
  type NetworkCurrentV3,
} from "./src/v3.ts";
const handle = "net3:00000000-0000-4000-8000-000000000001";
const hash = "a".repeat(64);
const identity = {
  installation: "install",
  appId: "org.example",
  environment: "development" as const,
  accountId: "account",
  generation: 1,
};
const first: NetworkCurrentV3 = {
  protocolVersion: 3,
  identity,
  fence: {
    installation: "install",
    bootId: "boot",
    realmId: "realm",
    environment: "development",
    generation: 1,
    revision: 1,
  },
};
const auth = {
  capture: () => ({
    scopeId: "scope",
    generation: 1,
    nativeSession: true as const,
  }),
  refresh: async () => ({
    scopeId: "scope",
    generation: 1,
    nativeSession: true as const,
  }),
  isCurrent: () => true,
};
function fixture(overrides: Partial<NativeNetworkBindingV3> = {}) {
  const calls: unknown[] = [];
  const binding: NativeNetworkBindingV3 = {
    getLifecycleCapabilitiesV3: async () => ({
      protocolVersion: 3,
      domain: "network",
      coverageRetirement: 1,
      recoverableCommit: 1,
      nativeProducerGate: true,
    }),
    admitIdentityV3: async () => {},
    beginIdentityCleanupV3: async () => {},
    completeIdentityCleanupV3: async () => {},
    inspectRetiredIdentityV3: async () => {},
    compactIdentityMetadataV3: async () => {},
    async requestV3(input) {
      calls.push(input);
      return {
        requestId: input.requestId,
        status: 200,
        headers: {},
        bodyText: '{"ok":true}',
      };
    },
    async downloadV3(input) {
      calls.push(input);
      return {
        requestId: input.requestId,
        handle,
        size: input.expectedSize,
        sha256: hash,
      };
    },
    async pickUploadV3(input) {
      calls.push(input);
      return { requestId: input.requestId, handle, size: 12, sha256: hash };
    },
    async uploadV3(input) {
      calls.push(input);
      return {
        requestId: input.requestId,
        status: 201,
        headers: {},
        bodyText: "done",
        size: input.expectedSize,
        sha256: input.expectedSha256,
      };
    },
    async releaseTransferV3(input) {
      calls.push(input);
    },
    cancel: async (input) => {
      calls.push(input);
      return true;
    },
    cancelScope: async () => 0,
    ...overrides,
  };
  return { binding, calls };
}
async function runtime(overrides: Partial<NativeNetworkBindingV3> = {}) {
  const f = fixture(overrides);
  let current = structuredClone(first),
    captures = 0;
  const controller = new AbortController();
  const provider = await createFencedNativeSessionNetworkProviderV3(f.binding, {
    appId: identity.appId,
    environment: identity.environment,
    moduleId: "host",
    baseUrl: "https://example.test",
    digest: async (value) => createHash("sha256").update(value).digest("hex"),
  });
  const value = await provider.create({
    identity,
    fence: first.fence,
    captureCurrent: () => {
      captures++;
      return current;
    },
    auth,
    signal: controller.signal,
  });
  return {
    ...f,
    provider,
    value,
    controller,
    setCurrent: (next: NetworkCurrentV3) => {
      current = next;
    },
    captures: () => captures,
  };
}
test("creation is lazy; real NetworkClient captures full Current and sends native auth marker", async () => {
  const f = await runtime();
  assert.equal(f.captures(), 0);
  try {
    const reply = await f.value.client.request<{ ok: boolean }>({
      path: "/hello",
    }).promise;
    assert.equal(reply.data.ok, true);
    const request = f.calls[0] as Record<string, unknown>;
    assert.equal(request.protocolVersion, 3);
    assert.deepEqual(request.current, first);
    assert.equal(request.moduleId, "host");
    assert.equal(request.authentication, "native-session");
    assert.deepEqual(request.headers, {});
  } finally {
    await f.value.dispose();
  }
});
test("revision refresh keeps runtime identity while each RPC captures its fresh fence", async () => {
  const f = await runtime();
  f.setCurrent({ ...first, fence: { ...first.fence, revision: 2 } });
  try {
    await f.value.downloader.downloadWithResult({
      url: "https://example.test/file",
      expectedSize: 12,
      signal: new AbortController().signal,
    });
    assert.equal(
      (f.calls[0] as { current: NetworkCurrentV3 }).current.fence.revision,
      2,
    );
  } finally {
    await f.value.dispose();
  }
});
test("download and upload preserve opaque handle, descriptor, expected digest, and actual response", async () => {
  const f = await runtime();
  try {
    const downloaded = await f.value.downloader.downloadWithResult({
      url: "https://example.test/file",
      expectedSize: 12,
      signal: new AbortController().signal,
    });
    assert.equal(downloaded.handle, handle);
    assert.equal("destinationHandle" in (f.calls[0] as object), false);
    const result = await f.value.uploader.upload({
      url: "https://example.test/upload",
      sourceHandle: downloaded.handle,
      expectedSize: 12,
      expectedSha256: hash,
      body: { kind: "raw", contentType: "image/png" },
      authentication: "native-session",
      signal: new AbortController().signal,
    });
    assert.equal(result.status, 201);
    assert.equal((f.calls[1] as { sourceHandle: string }).sourceHandle, handle);
    await f.value.releaseTransfer(handle);
  } finally {
    await f.value.dispose();
  }
});
for (const change of ["identity", "boot", "realm"] as const)
  test(`runtime refuses ${change} changes before dispatch`, async () => {
    const f = await runtime();
    const current = structuredClone(first);
    if (change === "identity")
      current.identity = { ...identity, accountId: "other", generation: 2 };
    else
      current.fence = {
        ...current.fence,
        [change === "boot" ? "bootId" : "realmId"]: "changed",
      };
    f.setCurrent(current);
    try {
      await assert.rejects(
        f.value.downloader.download({
          url: "https://example.test/file",
          expectedSize: 0,
          signal: new AbortController().signal,
        }),
        /stale-runtime/,
      );
      assert.equal(f.calls.length, 0);
    } finally {
      await f.value.dispose();
    }
  });
test("late full fence change rejects download publication", async () => {
  let deliver: (reply: unknown) => void = () => {};
  let requestId = "";
  const f = await runtime({
    downloadV3: (input) => {
      requestId = input.requestId;
      return new Promise((resolve) => {
        deliver = resolve;
      });
    },
  });
  const pending = f.value.downloader.download({
    url: "https://example.test/file",
    expectedSize: 1,
    signal: new AbortController().signal,
  });
  f.setCurrent({ ...first, fence: { ...first.fence, revision: 2 } });
  deliver({ requestId, handle, size: 1, sha256: hash });
  await assert.rejects(pending, /stale-delivery/);
  await f.value.dispose();
});
test("cancelling transfer calls native owner-specific cancellation without a second dispatch", async () => {
  const f = await runtime({ downloadV3: () => new Promise(() => {}) });
  const controller = new AbortController();
  const pending = f.value.downloader.download({
    url: "https://example.test/file",
    expectedSize: 1,
    signal: controller.signal,
  });
  controller.abort();
  await assert.rejects(pending, /cancelled/);
  assert.equal(f.calls.length, 1);
  assert.equal((f.calls[0] as { moduleId: string }).moduleId, "host");
  await f.value.dispose();
});
test("JS credentials and staging paths are rejected before bridge calls", async () => {
  const f = await runtime();
  try {
    await assert.rejects(
      f.value.downloader.download({
        url: "https://example.test/file",
        expectedSize: 1,
        headers: { authorization: "secret" },
        signal: new AbortController().signal,
      }),
      /headers/,
    );
    await assert.rejects(
      f.value.uploader.upload({
        url: "https://example.test/upload",
        sourceHandle: "staging/unsafe",
        expectedSize: 0,
        expectedSha256: hash,
        body: { kind: "raw", contentType: "text/plain" },
        signal: new AbortController().signal,
      }),
      /handle/,
    );
    assert.equal(f.calls.length, 0);
  } finally {
    await f.value.dispose();
  }
});
test("malformed capability or transfer reply is never accepted", async () => {
  const missing = fixture({
    getLifecycleCapabilitiesV3: async () => ({
      protocolVersion: 3,
      domain: "network",
    }),
  });
  await assert.rejects(
    createFencedNativeSessionNetworkProviderV3(missing.binding, {
      appId: identity.appId,
      environment: identity.environment,
      moduleId: "host",
      baseUrl: "https://example.test",
      digest: async () => hash,
    }),
  );
  const f = await runtime({
    downloadV3: async (input) => ({
      requestId: input.requestId,
      handle: "staging/wrong",
      size: input.expectedSize,
      sha256: hash,
    }),
  });
  try {
    await assert.rejects(
      f.value.downloader.download({
        url: "https://example.test/file",
        expectedSize: 1,
        signal: new AbortController().signal,
      }),
    );
  } finally {
    await f.value.dispose();
  }
});

test("actual picker binding receives only one-shot native selection options, never a source path", async () => {
  const f = await runtime();
  try {
    const picked = await f.value.uploader.pickFile({
      signal: new AbortController().signal,
      mimeTypes: ["image/*"],
      maxBytes: 1024,
    });
    assert.equal(picked.handle, handle);
    assert.deepEqual((f.calls[0] as { mimeTypes: string[] }).mimeTypes, [
      "image/*",
    ]);
    assert.equal("sourceHandle" in (f.calls[0] as object), false);
  } finally {
    await f.value.dispose();
  }
});

test("explicit host-control uses existing external AuthProvider without requesting a native Session credential", async () => {
  const f = fixture();
  const controller = new AbortController();
  const provider = await createFencedNativeSessionNetworkProviderV3(f.binding, {
    appId: identity.appId,
    environment: identity.environment,
    moduleId: "control",
    baseUrl: "https://control.example",
    credentialMode: "host-control",
    digest: async () => hash,
  });
  const external = {
    capture: () => ({
      scopeId: "control",
      generation: 0,
      authorization: "Bearer external-provisioning",
    }),
    refresh: async () => ({
      scopeId: "control",
      generation: 0,
      authorization: "Bearer external-provisioning",
    }),
    isCurrent: () => true,
  };
  const value = await provider.create({
    identity,
    fence: first.fence,
    captureCurrent: () => first,
    auth: external,
    signal: controller.signal,
  });
  try {
    await value.client.request({ path: "/control" }).promise;
    const request = f.calls[0] as {
      authentication: string;
      headers: Record<string, string>;
    };
    assert.equal(request.authentication, "host-control");
    assert.equal(request.headers.authorization, "Bearer external-provisioning");
  } finally {
    await value.dispose();
  }
});
test("host-control cannot consume a native Session auth marker", async () => {
  const f = fixture();
  const provider = await createFencedNativeSessionNetworkProviderV3(f.binding, {
    appId: identity.appId,
    environment: identity.environment,
    moduleId: "control",
    baseUrl: "https://control.example",
    credentialMode: "host-control",
    digest: async () => hash,
  });
  const value = await provider.create({
    identity,
    fence: first.fence,
    captureCurrent: () => first,
    auth,
    signal: new AbortController().signal,
  });
  try {
    await assert.rejects(value.client.request({ path: "/control" }).promise);
    assert.equal(f.calls.length, 0);
  } finally {
    await value.dispose();
  }
});

test("cancelled download releases a late opaque grant only in its original identity and realm", async () => {
  let deliver: (value: unknown) => void = () => {};
  let requestId = "";
  const f = await runtime({
    downloadV3: (input) => {
      requestId = input.requestId;
      return new Promise((resolve) => {
        deliver = resolve;
      });
    },
  });
  const controller = new AbortController();
  const pending = f.value.downloader.download({
    url: "https://example.test/file",
    expectedSize: 1,
    signal: controller.signal,
  });
  controller.abort();
  await assert.rejects(pending, /cancelled/);
  deliver({ requestId, handle, size: 1, sha256: hash });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((f.calls[1] as { handle: string }).handle, handle);
  await f.value.dispose();
});
test("a late grant after identity change never releases into the new account", async () => {
  let deliver: (value: unknown) => void = () => {};
  let requestId = "";
  const f = await runtime({
    downloadV3: (input) => {
      requestId = input.requestId;
      return new Promise((resolve) => {
        deliver = resolve;
      });
    },
  });
  const controller = new AbortController();
  const pending = f.value.downloader.download({
    url: "https://example.test/file",
    expectedSize: 1,
    signal: controller.signal,
  });
  controller.abort();
  await assert.rejects(pending, /cancelled/);
  f.setCurrent({
    ...first,
    identity: { ...identity, accountId: "other", generation: 2 },
    fence: { ...first.fence, generation: 2, revision: 2 },
  });
  deliver({ requestId, handle, size: 1, sha256: hash });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.calls.length, 1);
  await f.value.dispose();
});

test("explicit protected owner session is captured once for exact native task cancellation correlation", async () => {
  const f = fixture();
  const options = {
    appId: identity.appId,
    environment: identity.environment,
    moduleId: "debug-host",
    sessionId: "host-scope-a",
    baseUrl: "https://api.example.test",
    digest: async () => hash,
  };
  const provider = await createFencedNativeSessionNetworkProviderV3(
    f.binding,
    options,
  );
  options.sessionId = "mutated-later";
  const value = await provider.create({
    identity,
    fence: first.fence,
    captureCurrent: () => first,
    auth,
    signal: new AbortController().signal,
  });
  try {
    await value.downloader.download({
      url: "https://api.example.test/file",
      expectedSize: 12,
      signal: new AbortController().signal,
    });
    assert.equal(
      (f.calls[0] as { sessionId: string }).sessionId,
      "host-scope-a",
    );
    await value.client.request({ path: "/text" }).promise;
    assert.equal(
      (f.calls[1] as { sessionId: string }).sessionId,
      "host-scope-a",
    );
  } finally {
    await value.dispose();
  }
});
test("fixed owner session rejects non-wire identifiers before capability/native RPC", async () => {
  const f = fixture();
  await assert.rejects(
    createFencedNativeSessionNetworkProviderV3(f.binding, {
      appId: identity.appId,
      environment: identity.environment,
      moduleId: "debug-host",
      sessionId: "../another",
      baseUrl: "https://api.example.test",
      digest: async () => hash,
    }),
    /owner-session/,
  );
  assert.equal(f.calls.length, 0);
});

test("separate runtimes sharing a protected owner still allocate different native transfer task ids", async () => {
  const f = fixture();
  const provider = await createFencedNativeSessionNetworkProviderV3(f.binding, {
    appId: identity.appId,
    environment: identity.environment,
    moduleId: "debug-host",
    sessionId: "host-scope-a",
    baseUrl: "https://api.example.test",
    digest: async () => hash,
  });
  const input = {
    identity,
    fence: first.fence,
    captureCurrent: () => first,
    auth,
    signal: new AbortController().signal,
  };
  const a = await provider.create(input),
    b = await provider.create(input);
  const clock = Date.now;
  Date.now = () => 123456;
  try {
    await Promise.all(
      [a, b].map((value) =>
        value.downloader.download({
          url: "https://api.example.test/file",
          expectedSize: 12,
          signal: new AbortController().signal,
        }),
      ),
    );
    assert.notEqual(
      (f.calls[0] as { requestId: string }).requestId,
      (f.calls[1] as { requestId: string }).requestId,
    );
  } finally {
    Date.now = clock;
    await Promise.all([a.dispose(), b.dispose()]);
  }
});

for (const outcome of ["resolve", "reject"] as const) {
  test(`dispose retains raw request ${outcome} and cancel ACK after observer timeout`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let rawResolve!: (value: unknown) => void;
    let rawReject!: (error: Error) => void;
    let acknowledge!: (value: boolean) => void;
    let requestId = "";
    let cancellations = 0;
    const f = await runtime({
      requestV3(input) {
        requestId = input.requestId;
        return new Promise((resolve, reject) => {
          rawResolve = resolve;
          rawReject = reject;
        });
      },
      cancel() {
        cancellations++;
        return new Promise((resolve) => {
          acknowledge = resolve;
        });
      },
    });
    const task = f.value.client.request({ path: "/metadata", auth: false });
    const failure = assert.rejects(
      task.promise,
      (error: unknown) =>
        error instanceof Error && "code" in error && error.code === "timeout",
    );
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.ok(requestId);
    t.mock.timers.tick(5000);
    await failure;
    assert.equal(cancellations, 1);
    let disposed = false;
    const disposal = f.value.dispose().then(() => {
      disposed = true;
    });
    acknowledge(true);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(disposed, false, "cancel ACK is not raw request settlement");
    if (outcome === "resolve")
      rawResolve({ requestId, status: 200, headers: {}, bodyText: "{}" });
    else
      rawReject(
        Object.assign(Error("native rejected"), { code: "E_CANCELLED" }),
      );
    await disposal;
    assert.equal(disposed, true);
    await assert.rejects(
      f.value.client.request({ path: "/after-dispose" }).promise,
    );
    assert.equal(cancellations, 1, "no request or cancellation retry");
  });
}
