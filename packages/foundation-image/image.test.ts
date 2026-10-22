import { test } from "node:test";
import assert from "node:assert/strict";
import { ImageLoadController, ImageService } from "./src/index.ts";
import type { ImageCacheAdapter } from "./src/index.ts";
import { ModuleScope } from "../foundation-core/src/index.ts";
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}
const scope = () => new ModuleScope({ moduleId: "image", sessionId: "s" });
const caps = {
  cancelPreload: false,
  queryCache: false,
  clearCache: false,
  privateCache: false,
} as const;
test("source switch and retry reject stale or duplicate native callbacks", () => {
  const states: string[] = [];
  const controller = new ImageLoadController((state) => states.push(state));
  const old = controller.begin();
  const next = controller.begin();
  assert.equal(controller.complete(old, true), false);
  assert.equal(controller.state, "loading");
  assert.equal(controller.complete(next, false), true);
  assert.equal(controller.complete(next, true), false);
  const retry = controller.begin();
  assert.equal(controller.complete(retry, true), true);
  assert.deepEqual(states, [
    "loading",
    "loading",
    "error",
    "loading",
    "loaded",
  ]);
});
test("disposed image never publishes a late native result", () => {
  const controller = new ImageLoadController();
  const generation = controller.begin();
  controller.dispose();
  controller.dispose();
  assert.equal(controller.complete(generation, true), false);
  assert.throws(() => controller.begin(), /disposed/);
});
test("cancellable adapter is stopped on module exit and late result ignored", async () => {
  const pending = deferred<boolean>();
  let cancelled = 0;
  const owner = scope();
  const service = new ImageService({
    capabilities: { ...caps, cancelPreload: true },
    preload: () => ({
      promise: pending.promise,
      cancel: () => {
        cancelled++;
      },
    }),
  });
  const result = service.preload("https://example.com/image.png", owner);
  owner.dispose();
  await assert.rejects(result, /cancelled/);
  pending.resolve(true);
  await Promise.resolve();
  assert.equal(cancelled, 1);
});
test("non-cancellable native prefetch ignores late rejection after exit", async () => {
  const pending = deferred<boolean>();
  const owner = scope();
  const service = new ImageService({
    capabilities: caps,
    preload: () => ({ promise: pending.promise }),
  });
  const result = service.preload("https://example.com/image.png", owner);
  owner.dispose();
  await assert.rejects(result, /cancelled/);
  pending.reject(Error("late"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(service.capabilities.cancelPreload, false);
});
test("success releases scope registration without aborting finished native request", async () => {
  let cancelled = 0;
  const owner = scope();
  const service = new ImageService({
    capabilities: caps,
    preload: () => ({
      promise: Promise.resolve(true),
      cancel: () => {
        cancelled++;
      },
    }),
  });
  assert.equal(
    await service.preload("https://example.com/image.png", owner),
    true,
  );
  owner.dispose();
  assert.equal(cancelled, 0);
});
test("unsupported cache operations reject rather than emulate native cache", async () => {
  const service = new ImageService({
    capabilities: caps,
    preload: () => ({ promise: Promise.resolve(true) }),
  });
  await assert.rejects(service.clearCache(), /unsupported/);
  await assert.rejects(
    service.queryCache(["https://example.com/a"]),
    /unsupported/,
  );
  await assert.rejects(
    service.preload("https://user:password@example.com/a", scope()),
    /public/,
  );
});
test("pre-aborted scope never calls native adapter", async () => {
  const owner = scope();
  owner.dispose();
  const adapter: ImageCacheAdapter = {
    capabilities: caps,
    preload: () => assert.fail("must not load"),
  };
  await assert.rejects(
    new ImageService(adapter).preload("https://example.com/a", owner),
    /cancelled/,
  );
});
test("shared URI validation rejects credentials and uncontrolled protocols", async () => {
  const { validatePublicImageUri } = await import("./src/index.ts");
  for (const uri of [
    "https://user:pass@example.com/a",
    "http://user@example.com/a",
    "file:///private/a.png",
    "data:image/png;base64,a",
    "content://media/a",
    "ftp://example.com/a",
    " https://example.com/a",
  ])
    assert.throws(() => validatePublicImageUri(uri));
  assert.equal(
    validatePublicImageUri("https://example.com/image.png"),
    "https://example.com/image.png",
  );
  // Query signatures are opaque: admission is not proof that a URL is public.
  assert.equal(
    validatePublicImageUri("https://example.com/image.png?size=10"),
    "https://example.com/image.png?size=10",
  );
});
