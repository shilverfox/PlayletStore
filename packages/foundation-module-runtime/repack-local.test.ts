import { test } from "node:test";
import assert from "node:assert/strict";
import { RepackLocalRuntime } from "./src/repack-local.ts";
import type { ArtifactManifest } from "./src/index.ts";
import type { LocalResolver } from "./src/repack-local.ts";
const manifest = {
  moduleId: "demo_a",
  artifactId: "sha256:" + "a".repeat(64),
  bundleFormat: "repack-federation-js",
  entry: "demo_a.container.bundle",
  federationManifest: "mf-manifest.json",
  files: [
    { path: "demo_a.container.bundle" },
    { path: "chunks/a.chunk.bundle" },
    { path: "chunks/b.chunk.bundle" },
    { path: "mf-manifest.json" },
  ],
} as ArtifactManifest;
function fixture(executed = false) {
  let resolver: LocalResolver | undefined;
  let fetchManifest:
    | ((url: string) => Promise<Response | undefined>)
    | undefined;
  let entry = "";
  const calls: string[] = [];
  const runtime = new RepackLocalRuntime({
    scriptManager: {
      addResolver(fn, options) {
        assert.equal(options.priority, 10000);
        resolver = fn;
      },
    },
    federation: {
      registerPlugins(plugins) {
        fetchManifest = plugins[0].fetch;
      },
      registerRemotes(remotes) {
        entry = remotes[0].entry;
      },
    },
    files: {
      async readText() {
        return JSON.stringify({
          name: "demo_a",
          metaData: {
            publicPath: "http://localhost:9100/android/demo_a/",
            remoteEntry: { name: manifest.entry, path: "" },
          },
        });
      },
      async fileUrl(handle) {
        calls.push(handle);
        return "file:///private/app/" + handle;
      },
    },
    hasExecutedRemote: () => executed,
    fetchRemote: async () => new Response("remote", { status: 200 }),
  });
  return {
    runtime,
    calls,
    getResolver: () => resolver!,
    fetch: () => fetchManifest!,
    entry: () => entry,
  };
}
test("MF manifest fetch returns actual Response and all scripts map to local absolute files", async () => {
  const f = fixture();
  await f.runtime.bind(manifest, "installed/release/demo_a/version");
  const response = await f.fetch()(f.entry());
  assert.ok(response instanceof Response);
  const json = await response.json();
  assert.match(json.metaData.publicPath, /foundation-local.invalid/);
  const resolve = f.getResolver();
  assert.deepEqual(
    await resolve(
      "demo_a",
      undefined,
      json.metaData.publicPath + manifest.entry,
    ),
    {
      url: "file:///private/app/installed/release/demo_a/version/demo_a.container.bundle",
      absolute: true,
      cache: false,
    },
  );
  const chunk = await resolve(
    "a",
    "demo_a",
    json.metaData.publicPath + "chunks/a.chunk.bundle",
  );
  assert.match(chunk!.url, /chunks\/a.chunk.bundle$/);
  assert.equal(
    await (await f.fetch()("https://other.example/manifest.json"))!.text(),
    "remote",
  );
});
test("selected module cannot escape inventory or fall through to HTTP", async () => {
  const f = fixture();
  await f.runtime.bind(manifest, "installed/release/demo_a/version");
  const resolve = f.getResolver();
  for (const url of [
    "https://evil.example/a.bundle",
    "http://localhost:9100/android/demo_a/missing.bundle",
    "http://localhost:9100/android/demo_a/%2e%2e/escape",
  ])
    await assert.rejects(resolve("x", "demo_a", url));
  assert.equal(f.calls.length, 0);
  await assert.rejects(f.fetch()("https://foundation-local.invalid/unknown"));
});
test("executed module/version changes require RN reload; identical bind is idempotent", async () => {
  await assert.rejects(
    fixture(true).runtime.bind(manifest, "installed/release/a"),
    /reload/,
  );
  const f = fixture();
  await f.runtime.bind(manifest, "installed/release/a");
  await f.runtime.bind(manifest, "installed/release/a");
  await assert.rejects(
    f.runtime.bind(
      { ...manifest, artifactId: "sha256:" + "b".repeat(64) },
      "installed/release/b",
    ),
    /reload/,
  );
});
test("missing caller and unknown script ID still resolve unambiguous local reference URLs", async () => {
  const f = fixture();
  await f.runtime.bind(manifest, "installed/release/a");
  const response = await f.fetch()(f.entry());
  const data = await response!.json();
  const resolve = f.getResolver();
  assert.match(
    (await resolve(
      "",
      undefined,
      data.metaData.publicPath + "chunks/a.chunk.bundle",
    ))!.url,
    /a.chunk.bundle$/,
  );
  assert.match(
    (await resolve(
      "opaque-chunk-id",
      undefined,
      "http://localhost:9100/android/demo_a/chunks/b.chunk.bundle",
    ))!.url,
    /b.chunk.bundle$/,
  );
  await assert.rejects(
    resolve("", undefined, data.metaData.publicPath + "missing.bundle"),
    /inventory/,
  );
});
test("resolver rejection diagnostics omit query and embedded credentials", async () => {
  const f = fixture();
  await f.runtime.bind(manifest, "installed/release/a");
  await assert.rejects(
    f.getResolver()(
      "demo_a",
      undefined,
      "https://user:password@evil.example/chunk.bundle?token=secret#hidden",
    ),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /https:\/\/evil.example\/chunk.bundle/);
      assert.doesNotMatch(error.message, /password|secret|hidden/);
      return true;
    },
  );
});
test("actual Repack empty prefetch sentinel resolves only selected top container", async () => {
  const f = fixture();
  await f.runtime.bind(manifest, "installed/release/a");
  const resolve = f.getResolver();
  assert.equal(
    (await resolve("demo_a", undefined, "prefetch:///"))?.url,
    "file:///private/app/installed/release/a/demo_a.container.bundle",
  );
  await assert.rejects(
    resolve("chunk", "demo_a", "prefetch:///"),
    /container identity/,
  );
  await assert.rejects(
    resolve("demo_a", "demo_a", "prefetch:///"),
    /container identity/,
  );
});
test("nonempty Repack prefetch sentinel preserves complete inventory path", async () => {
  const f = fixture();
  await f.runtime.bind(manifest, "installed/release/a");
  const resolve = f.getResolver();
  assert.equal(
    (await resolve("chunks/a", "demo_a", "prefetch:///chunks/a.chunk.bundle"))
      ?.url,
    "file:///private/app/installed/release/a/chunks/a.chunk.bundle",
  );
  for (const asset of [
    "a.chunk.bundle",
    "../a.chunk.bundle",
    "%2e%2e/a.chunk.bundle",
    "chunks/a.chunk.bundle?token=secret",
    "/chunks/a.chunk.bundle",
  ])
    await assert.rejects(resolve("a", "demo_a", "prefetch:///" + asset));
});
