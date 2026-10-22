import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createNativeDownloader,
  type NativeDownloadBinding,
  type NativeDownloadRequest,
  type DownloadProgress,
} from "./src/index.ts";
import { NetworkError } from "../foundation-network/src/index.ts";
const owner = { moduleId: "module", sessionId: "session" };
function fixture() {
  const calls: NativeDownloadRequest[] = [],
    cancelled: string[] = [];
  let resolve: (value: {
    requestId: string;
    handle: string;
    size: number;
    sha256: string;
  }) => void = () => {};
  const binding: NativeDownloadBinding = {
    download: (payload) => {
      calls.push(payload);
      return new Promise((done) => {
        resolve = done;
      });
    },
    cancel: async (payload) => {
      cancelled.push(payload.requestId);
      return true;
    },
  };
  return {
    binding,
    calls,
    cancelled,
    resolve: (value: {
      requestId: string;
      handle: string;
      size: number;
      sha256: string;
    }) => resolve(value),
  };
}
const input = () => ({
  url: "https://example.invalid/chunk.bundle",
  destinationHandle: "staging/module/chunk.bundle",
  expectedSize: 2 * 1024 * 1024,
  signal: new AbortController().signal,
});
test("download sends URL/controlled handle only, accepts native large file digest and returns void adapter", async () => {
  const f = fixture(),
    downloader = createNativeDownloader(f.binding, { owner: () => owner });
  const work = downloader.download(input());
  const payload = f.calls[0];
  assert(payload);
  assert(!("body" in payload));
  assert(!("base64" in payload));
  assert.equal(payload.destinationHandle, "staging/module/chunk.bundle");
  f.resolve({
    requestId: payload.requestId,
    handle: payload.destinationHandle,
    size: payload.expectedSize,
    sha256: "a".repeat(64),
  });
  assert.equal(await work, undefined);
  await downloader.dispose();
});
test("cancel deletes logical task before late native success and forwards exact owner", async () => {
  const f = fixture(),
    d = createNativeDownloader(f.binding, { owner: () => owner }),
    controller = new AbortController();
  const work = d.downloadWithResult({ ...input(), signal: controller.signal });
  const failed = assert.rejects(
    work,
    (e: unknown) => e instanceof NetworkError && e.code === "cancelled",
  );
  const p = f.calls[0];
  assert(p);
  controller.abort();
  await failed;
  f.resolve({
    requestId: p.requestId,
    handle: p.destinationHandle,
    size: p.expectedSize,
    sha256: "a".repeat(64),
  });
  assert.equal(f.cancelled[0], p.requestId);
  await d.dispose();
});
test("invalid size, path or insecure remote URL never calls native", async () => {
  const f = fixture(),
    d = createNativeDownloader(f.binding, { owner: () => owner });
  for (const value of [
    { ...input(), destinationHandle: "../x" },
    { ...input(), destinationHandle: "cache/chunk.bundle" },
    { ...input(), url: "http://remote.example/chunk" },
    { ...input(), expectedSize: -1 },
    { ...input(), expectedSize: 513 * 1024 * 1024 },
  ])
    await assert.rejects(d.download(value));
  assert.equal(f.calls.length, 0);
  await d.dispose();
});
test("invalid native size/hash/handle response fails and dispose rejects a stubborn native promise", async () => {
  const f = fixture(),
    d = createNativeDownloader(f.binding, { owner: () => owner });
  const work = d.download(input()),
    failed = assert.rejects(work);
  const p = f.calls[0];
  assert(p);
  f.resolve({
    requestId: p.requestId,
    handle: p.destinationHandle,
    size: p.expectedSize - 1,
    sha256: "a".repeat(64),
  });
  await failed;
  const pending = d.download(input()),
    cancelled = assert.rejects(
      pending,
      (e: unknown) => e instanceof NetworkError && e.code === "cancelled",
    );
  await d.dispose();
  await cancelled;
  assert.equal(f.cancelled.length, 1);
});
test("progress hook filters foreign tasks, malformed counts and detaches on completion", async () => {
  const f = fixture();
  let listener: ((event: DownloadProgress) => void) | undefined,
    detached = 0,
    updates = 0;
  const d = createNativeDownloader(f.binding, {
    owner: () => owner,
    subscribeProgress: (fn) => {
      listener = fn;
      return () => {
        detached++;
      };
    },
    onProgress: () => {
      updates++;
    },
  });
  const work = d.download(input()),
    p = f.calls[0];
  assert(p);
  listener?.({
    ...owner,
    direction: "download",
    totalBytes: p.expectedSize,
    requestId: "foreign",
    transferredBytes: 1,
  });
  listener?.({
    ...owner,
    direction: "download",
    totalBytes: p.expectedSize,
    requestId: p.requestId,
    transferredBytes: -1,
  });
  listener?.({
    ...owner,
    direction: "download",
    totalBytes: p.expectedSize,
    requestId: p.requestId,
    transferredBytes: 100,
  });
  assert.equal(updates, 1);
  f.resolve({
    requestId: p.requestId,
    handle: p.destinationHandle,
    size: p.expectedSize,
    sha256: "a".repeat(64),
  });
  await work;
  listener?.({
    ...owner,
    direction: "download",
    totalBytes: p.expectedSize,
    requestId: p.requestId,
    transferredBytes: 200,
  });
  assert.equal(updates, 1);
  assert.equal(detached, 1);
  await d.dispose();
});
test("pre-cancelled download and missing capability are explicit", async () => {
  assert.throws(() =>
    createNativeDownloader({} as NativeDownloadBinding, { owner: () => owner }),
  );
  const f = fixture(),
    d = createNativeDownloader(f.binding, { owner: () => owner }),
    controller = new AbortController();
  controller.abort();
  await assert.rejects(d.download({ ...input(), signal: controller.signal }));
  assert.equal(f.calls.length, 0);
  await d.dispose();
});
test("real Repack underscore chunk is a valid controlled destination", async () => {
  const f = fixture(),
    d = createNativeDownloader(f.binding, { owner: () => owner });
  const value = {
    ...input(),
    destinationHandle: "staging/module/__federation_expose_App.chunk.bundle",
  };
  const work = d.downloadWithResult(value),
    p = f.calls[0];
  assert(p);
  f.resolve({
    requestId: p.requestId,
    handle: p.destinationHandle,
    size: p.expectedSize,
    sha256: "a".repeat(64),
  });
  assert.equal((await work).handle, value.destinationHandle);
  await d.dispose();
});

test("TLS download rejection retains tls category", async () => {
  const d = createNativeDownloader(
    {
      download: async () => {
        throw { code: "E_TLS" };
      },
      cancel: async () => false,
    },
    { owner: () => owner },
  );
  await assert.rejects(
    d.download(input()),
    (error: unknown) => error instanceof NetworkError && error.code === "tls",
  );
  await d.dispose();
});
