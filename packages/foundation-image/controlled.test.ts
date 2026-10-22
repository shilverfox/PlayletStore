import { test } from "node:test";
import assert from "node:assert/strict";
import { ScopedImageLoader, validateImageRequest } from "./src/controlled.ts";
import type {
  NativeImageBridge,
  ImageRequest,
  ImageToken,
} from "./src/controlled.ts";
import { ModuleScope } from "../foundation-core/src/index.ts";
const owner = { moduleId: "pictures", sessionId: "module-session" };
const privateRequest: ImageRequest = {
  privacy: "private",
  source: {
    kind: "remote",
    uri: "https://images.example/a.png?signature=one",
    headers: { Authorization: "Bearer private-fixture" },
    authorizationIdentity: "identity-one",
  },
  width: 64,
  height: 64,
  cachePolicy: "memory-only",
};
const token: ImageToken = {
  token: "safe-token-1234567890",
  width: 64,
  height: 64,
  cache: "network",
  durationMs: 4,
};
function bridge() {
  const calls: { method: string; input: Record<string, unknown> }[] = [];
  const value: NativeImageBridge = {
    capabilities: Object.freeze({
      privateCache: true,
      privateDiskCache: true,
      tokenView: true,
    }),
    setAccount: async (input) => {
      calls.push({ method: "account", input });
    },
    load: async (input) => {
      calls.push({ method: "load", input });
      return token;
    },
    cancel: async (input) => {
      calls.push({ method: "cancel", input });
      return true;
    },
    query: async (input) => {
      calls.push({ method: "query", input });
      return { cache: "memory" };
    },
    clear: async (input) => {
      calls.push({ method: "clear", input });
    },
    release: async (input) => {
      calls.push({ method: "release", input });
    },
  };
  return { value, calls };
}
const account = (generation = 1, accountId: string | null = "account-a") => ({
  appId: "app-one",
  environment: "production",
  accountId,
  generation,
});
test("private requests require initialized full account scope and bind full query/auth identity/dimensions without returning credentials", async () => {
  const b = bridge(),
    loader = new ScopedImageLoader(b.value, owner);
  assert.throws(() => loader.load(privateRequest), /ACCOUNT/);
  await loader.setAccount(account());
  const result = await loader.load(privateRequest).promise;
  const sent = b.calls.find((c) => c.method === "load")!.input;
  assert.equal(sent.appId, "app-one");
  assert.equal(sent.environment, "production");
  assert.equal(sent.accountId, "account-a");
  assert.equal(sent.accountGeneration, 1);
  assert.deepEqual(sent.source, privateRequest.source);
  assert.equal(sent.width, 64);
  assert.equal(sent.cachePolicy, "memory-only");
  assert.equal(JSON.stringify(result).includes("private-fixture"), false);
  assert.equal(JSON.stringify(result).includes("signature=one"), false);
  assert.deepEqual(result.binding, {
    ...owner,
    token: token.token,
    appId: "app-one",
    environment: "production",
    accountId: "account-a",
    accountGeneration: 1,
  });
});
test("public credential headers, uncontrolled files, excessive decoding dimensions and unsafe remote sources reject before native dispatch", () => {
  const input = (
    source: ImageRequest["source"],
    privacy: "public" | "private" = "public",
  ): ImageRequest => ({ source, privacy, width: 32, height: 32 });
  for (const uri of [
    "file:///private/a.png",
    "https://u:p@images.example/a",
    "https://images.example/a#private",
    "http://images.example/a",
    "https://images.example/a\n",
  ])
    assert.throws(() => validateImageRequest(input({ kind: "remote", uri })));
  assert.throws(
    () =>
      validateImageRequest(
        input({
          kind: "remote",
          uri: "https://images.example/a",
          headers: { Authorization: "secret" },
        }),
      ),
    /PRIVATE/,
  );
  assert.throws(() => validateImageRequest({ ...privateRequest, width: 2049 }));
  assert.throws(() =>
    validateImageRequest(input({ kind: "file", handle: "staging/../secret" })),
  );
  assert.throws(() =>
    validateImageRequest(
      input({ kind: "file", handle: "staging/image.png" }, "private"),
    ),
  );
  assert.throws(() =>
    validateImageRequest(input({ kind: "asset", name: "../../asset" })),
  );
  assert.throws(
    () =>
      validateImageRequest({
        ...privateRequest,
        source: { kind: "remote", uri: "https://images.example/a" },
      }),
    /IDENTITY/,
  );
  assert.equal(
    validateImageRequest(
      input({
        kind: "remote",
        uri: "https://images.example/a?signature=opaque",
      }),
    ).source.kind,
    "remote",
  );
});
test("account switching cancels immediately, ignores/retires late token, and never publishes previous account bytes", async () => {
  const b = bridge();
  let finish!: (token: ImageToken) => void;
  b.value.load = async (input) => {
    b.calls.push({ method: "load", input });
    return new Promise((resolve) => {
      finish = resolve;
    });
  };
  const loader = new ScopedImageLoader(b.value, owner);
  await loader.setAccount(account());
  const task = loader.load(privateRequest);
  await loader.setAccount(account(2, "account-b"));
  await assert.rejects(task.promise, /CANCELLED/);
  assert.equal(b.calls.filter((c) => c.method === "cancel").length, 1);
  finish(token);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(b.calls.filter((c) => c.method === "release").length, 1);
  await assert.rejects(
    loader.setAccount(account(1, "account-a")),
    /GENERATION/,
  );
  await loader.setAccount(account(2, "account-b"));
  assert.equal(b.calls.filter((c) => c.method === "account").length, 2);
});
test("module scope cancellation and pre-abort never expose a late completed token", async () => {
  const b = bridge();
  let finish!: (token: ImageToken) => void;
  b.value.load = async () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const loader = new ScopedImageLoader(b.value, owner);
  await loader.setAccount(account());
  const scope = new ModuleScope(owner);
  const task = loader.load(privateRequest, scope);
  scope.dispose();
  await assert.rejects(task.promise, /CANCELLED/);
  finish(token);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(b.calls.filter((c) => c.method === "release").length, 1);
  await assert.rejects(loader.load(privateRequest, scope).promise, /CANCELLED/);
  assert.equal(b.calls.filter((c) => c.method === "cancel").length, 1);
});
test("account clear does not cancel public loads, public clear does not cancel private loads, query late generations reject", async () => {
  const b = bridge(),
    loader = new ScopedImageLoader(b.value, owner);
  await loader.setAccount(account());
  let finish!: (token: ImageToken) => void;
  b.value.load = async () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const pub = loader.load({
    privacy: "public",
    source: { kind: "remote", uri: "https://images.example/public" },
    width: 64,
    height: 64,
  });
  await loader.clearAccount();
  finish(token);
  await pub.promise;
  assert.equal(b.calls.filter((c) => c.method === "cancel").length, 0);
  const priv = loader.load(privateRequest);
  await loader.clearPublic();
  finish(token);
  await priv.promise;
  assert.equal(b.calls.filter((c) => c.method === "cancel").length, 0);
  let queryFinish!: (v: { cache: "memory" }) => void;
  b.value.query = async () =>
    new Promise((resolve) => {
      queryFinish = resolve;
    });
  const query = loader.query(privateRequest);
  await loader.setAccount(account(2));
  queryFinish({ cache: "memory" });
  await assert.rejects(query, /CANCELLED/);
  assert.deepEqual(
    b.calls.filter((c) => c.method === "clear").map((c) => c.input.scope),
    ["account", "public"],
  );
});
test("preload warms native cache and releases its token; cancellation has one outcome with no double dispatch", async () => {
  const b = bridge(),
    loader = new ScopedImageLoader(b.value, owner);
  await loader.setAccount(account());
  assert.equal(await loader.preload(privateRequest).promise, true);
  assert.equal(b.calls.filter((c) => c.method === "release").length, 1);
  const scope = new ModuleScope(owner);
  const task = loader.load(privateRequest, scope);
  task.cancel();
  task.cancel();
  await assert.rejects(task.promise, /CANCELLED/);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(b.calls.filter((c) => c.method === "cancel").length, 1);
});

test("durable identity selection carries exact identity and refuses legacy fallback", async () => {
  const mock = bridge();
  const identity = {
    installation: "installation-a",
    appId: "app.a",
    environment: "production" as const,
    accountId: "account-a",
    generation: 4,
  };
  const unsupported = new ScopedImageLoader(mock.value, owner);
  await assert.rejects(unsupported.selectIdentity(identity), /UNSUPPORTED/);
  const value: NativeImageBridge = {
    ...mock.value,
    capabilities: { ...mock.value.capabilities, durableIdentityCleanup: 2 },
    selectIdentity: async (input) => ({
      protocolVersion: 2,
      identity: input.identity,
      status: "prepared",
    }),
  };
  const loader = new ScopedImageLoader(value, owner);
  await loader.selectIdentity(identity);
  await loader.load(privateRequest).promise;
  assert.deepEqual(
    mock.calls.find((c) => c.method === "load")?.input.identity,
    identity,
  );
  await assert.rejects(
    loader.setAccount({ ...identity, generation: 5 }),
    /IDENTITY_REQUIRED/,
  );
});
