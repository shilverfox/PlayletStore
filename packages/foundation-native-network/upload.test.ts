import { test } from "node:test";
import { once } from "node:events";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  createNativeUploader,
  type NativeUploadBinding,
  type NativeUploadRequest,
  type NativeUploadResult,
  type TransferProgress,
  type UploadInput,
} from "./src/upload.ts";
const owner = { moduleId: "media", sessionId: "account-1" };
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
async function fixture(t: any) {
  const root = await fs.mkdtemp(path.join(tmpdir(), "native-upload-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "staging"));
  const content = Buffer.alloc(2 * 1024 * 1024, 42);
  const sourceHandle = "staging/video.bin";
  await fs.writeFile(path.join(root, sourceHandle), content);
  const received: { type: string; body: Buffer }[] = [];
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    try {
      for await (const chunk of req) parts.push(chunk);
    } catch {
      return;
    }
    received.push({
      type: String(req.headers["content-type"]),
      body: Buffer.concat(parts),
    });
    if (req.url === "/large") res.end("x".repeat(4096));
    else res.end(JSON.stringify({ received: Buffer.concat(parts).length }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    return new Promise<void>((r) => server.close(() => r()));
  });
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/upload`;
  const listeners = new Set<(e: TransferProgress) => void>();
  const tasks = new Map<string, AbortController>();
  let calls = 0;
  // Real HTTP/disk protocol harness. This does not execute either mobile native implementation.
  const binding: NativeUploadBinding = {
    async upload(input) {
      calls++;
      const c = new AbortController();
      tasks.set(input.requestId, c);
      const snapshot = path.join(root, `snapshot-${calls}`);
      try {
        const hash = createHash("sha256");
        let size = 0;
        const output = await fs.open(snapshot, "wx");
        try {
          for await (const chunk of createReadStream(
            path.join(root, input.sourceHandle),
          )) {
            c.signal.throwIfAborted();
            size += chunk.length;
            hash.update(chunk);
            await output.write(chunk);
          }
        } finally {
          await output.close();
        }
        const digest = hash.digest("hex");
        if (size !== input.expectedSize || digest !== input.expectedSha256)
          throw { code: "E_SIZE" };
        const boundary = "test-native-boundary";
        let prefix = Buffer.alloc(0),
          suffix = Buffer.alloc(0);
        const body = input.body;
        if (body.kind === "multipart") {
          prefix = Buffer.from(
            Object.entries(body.fields)
              .map(
                ([k, v]) =>
                  `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
              )
              .join("") +
              `--${boundary}\r\nContent-Disposition: form-data; name="${body.fieldName}"; filename="${body.fileName}"\r\nContent-Type: ${body.contentType}\r\n\r\n`,
          );
          suffix = Buffer.from(`\r\n--${boundary}--\r\n`);
        }
        const total = prefix.length + size + suffix.length;
        let sent = 0;
        const emit = (n: number) => {
          sent += n;
          for (const listener of listeners)
            listener({
              ...owner,
              requestId: input.requestId,
              direction: "upload",
              transferredBytes: sent,
              totalBytes: total,
            });
        };
        return await new Promise<NativeUploadResult>((resolve, reject) => {
          const req = httpRequest(
            input.url,
            {
              method: input.method,
              headers: {
                ...input.headers,
                "content-type":
                  body.kind === "raw"
                    ? body.contentType
                    : `multipart/form-data; boundary=${boundary}`,
                "content-length": total,
              },
              signal: c.signal,
            },
            async (res) => {
              try {
                const chunks: Buffer[] = [];
                let count = 0;
                for await (const b of res) {
                  count += b.length;
                  if (count > input.maxResponseBytes) {
                    res.destroy();
                    throw { code: "E_RESPONSE_TOO_LARGE" };
                  }
                  chunks.push(b);
                }
                resolve({
                  requestId: input.requestId,
                  status: res.statusCode!,
                  headers: {},
                  bodyText: Buffer.concat(chunks).toString(),
                  size,
                  sha256: digest,
                });
              } catch (e) {
                reject(e);
              }
            },
          );
          req.on("error", reject);
          void (async () => {
            try {
              if (prefix.length) {
                req.write(prefix);
                emit(prefix.length);
              }
              for await (const b of createReadStream(snapshot)) {
                c.signal.throwIfAborted();
                if (!req.write(b)) await once(req, "drain");
                emit(b.length);
              }
              if (suffix.length) {
                req.write(suffix);
                emit(suffix.length);
              }
              req.end();
            } catch (e) {
              req.destroy();
              reject(e);
            }
          })();
        });
      } finally {
        tasks.delete(input.requestId);
        await fs.rm(snapshot, { force: true });
      }
    },
    async cancel(input) {
      tasks.get(input.requestId)?.abort();
      return true;
    },
  };
  const input: UploadInput = {
    url,
    sourceHandle,
    expectedSize: content.length,
    expectedSha256: sha(content),
    body: { kind: "raw", contentType: "application/octet-stream" },
    signal: new AbortController().signal,
  };
  const subscribeProgress = (listener: (e: TransferProgress) => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  return {
    root,
    binding,
    input,
    received,
    content,
    subscribeProgress,
    get calls() {
      return calls;
    },
    listeners,
  };
}
test("user uploads real disk file raw then multipart, verifies hash/fields/body and scoped progress", async (t) => {
  const f = await fixture(t),
    events: TransferProgress[] = [];
  const uploader = createNativeUploader(f.binding, {
    owner: () => owner,
    subscribeProgress: f.subscribeProgress,
    onProgress: (e) => events.push(e),
  });
  const raw = await uploader.upload(f.input);
  assert.equal(raw.status, 200);
  assert.deepEqual(f.received[0].body, f.content);
  assert.equal(raw.sha256, sha(f.content));
  assert.ok(events.length > 0);
  assert.equal(events.at(-1)?.transferredBytes, f.content.length);
  await uploader.upload({
    ...f.input,
    body: {
      kind: "multipart",
      contentType: "application/octet-stream",
      fieldName: "file",
      fileName: "video.bin",
      fields: { caption: "你好" },
    },
  });
  const received = f.received[1];
  assert.match(received.type, /multipart/);
  assert.ok(received.body.includes(Buffer.from('name="caption"\r\n\r\n你好')));
  assert.ok(received.body.includes(f.content));
  assert.ok(events.at(-1)!.totalBytes > f.content.length);
  assert.equal(f.listeners.size, 0);
  assert.equal(
    (await fs.readdir(f.root)).filter((n) => n.startsWith("snapshot-")).length,
    0,
  );
  await uploader.dispose();
});
test("file mismatch and oversized response fail and clean private snapshots", async (t) => {
  const f = await fixture(t),
    u = createNativeUploader(f.binding, {
      owner: () => owner,
      maxResponseBytes: 128,
    });
  await assert.rejects(
    u.upload({ ...f.input, expectedSha256: "0".repeat(64) }),
  );
  assert.equal(f.received.length, 0);
  await assert.rejects(
    u.upload({ ...f.input, url: f.input.url.replace("/upload", "/large") }),
  );
  assert.equal(
    (await fs.readdir(f.root)).filter((n) => n.startsWith("snapshot-")).length,
    0,
  );
  await u.dispose();
});
test("unsafe multipart, path, framing headers, size, pre-abort reject before transport", async (t) => {
  const f = await fixture(t),
    u = createNativeUploader(f.binding, { owner: () => owner });
  for (const partial of [
    { sourceHandle: "staging/../secret" },
    {
      body: {
        kind: "multipart",
        contentType: "text/plain",
        fieldName: "x\r\n",
        fileName: "a",
        fields: {},
      },
    },
    { expectedSize: -1 },
  ] as Partial<UploadInput>[]) {
    await assert.rejects(u.upload({ ...f.input, ...partial }));
  }
  const c = new AbortController();
  c.abort();
  await assert.rejects(u.upload({ ...f.input, signal: c.signal }));
  const bad = createNativeUploader(f.binding, {
    owner: () => owner,
    headers: () => ({ "Content-Length": "1" }),
  });
  await assert.rejects(bad.upload(f.input));
  assert.equal(f.calls, 0);
  await u.dispose();
  await bad.dispose();
});
test("cancel is single terminal, filters foreign and stale progress, ignores late success", async () => {
  let request!: NativeUploadRequest,
    resolve!: (r: NativeUploadResult) => void,
    listener!: (e: TransferProgress) => void;
  let cancelled = 0,
    updates = 0,
    detached = 0;
  const binding: NativeUploadBinding = {
    upload: (r) => {
      request = r;
      return new Promise((done) => (resolve = done));
    },
    cancel: async (r) => {
      assert.equal(r.sessionId, owner.sessionId);
      cancelled++;
      return true;
    },
  };
  const u = createNativeUploader(binding, {
    owner: () => owner,
    subscribeProgress: (fn) => {
      listener = fn;
      return () => {
        detached++;
      };
    },
    onProgress: () => updates++,
  });
  const c = new AbortController();
  const work = u.upload({
    url: "https://upload.example/file",
    sourceHandle: "staging/file",
    expectedSize: 100,
    expectedSha256: "a".repeat(64),
    body: { kind: "raw", contentType: "text/plain" },
    signal: c.signal,
  });
  const event: TransferProgress = {
    ...owner,
    requestId: request.requestId,
    direction: "upload",
    transferredBytes: 10,
    totalBytes: 100,
  };
  listener({ ...event, sessionId: "foreign" });
  listener({ ...event, direction: "download" });
  listener(event);
  listener({ ...event, transferredBytes: 11 });
  assert.equal(updates, 1);
  const rejected = assert.rejects(work);
  c.abort();
  await rejected;
  listener({ ...event, transferredBytes: 100 });
  resolve({
    requestId: request.requestId,
    status: 200,
    headers: {},
    bodyText: "",
    size: 100,
    sha256: "a".repeat(64),
  });
  await u.dispose();
  assert.equal(cancelled, 1);
  assert.equal(updates, 1);
  assert.equal(detached, 1);
});
test("dispose settles a stubborn upload and malformed native digest cannot report success", async () => {
  const input: UploadInput = {
    url: "https://example.com/upload",
    sourceHandle: "staging/file",
    expectedSize: 1,
    expectedSha256: "a".repeat(64),
    body: { kind: "raw", contentType: "text/plain" },
    signal: new AbortController().signal,
  };
  let cancels = 0;
  const stubborn = createNativeUploader(
    {
      upload: () => new Promise(() => {}),
      cancel: async () => {
        cancels++;
        return false;
      },
    },
    { owner: () => owner },
  );
  const pending = stubborn.upload(input),
    failed = assert.rejects(pending);
  await stubborn.dispose();
  await failed;
  assert.equal(cancels, 1);
  const malformed = createNativeUploader(
    {
      upload: async (request) => ({
        requestId: request.requestId,
        status: 200,
        headers: {},
        bodyText: "",
        size: 1,
        sha256: "b".repeat(64),
      }),
      cancel: async () => false,
    },
    { owner: () => owner },
  );
  await assert.rejects(malformed.upload(input));
  await malformed.dispose();
});

test("TLS upload rejection retains tls category", async (t) => {
  const f = await fixture(t);
  const u = createNativeUploader(
    {
      upload: async () => {
        throw { code: "E_TLS" };
      },
      cancel: async () => false,
    },
    { owner: () => owner },
  );
  await assert.rejects(
    u.upload(f.input),
    (error: unknown) =>
      error instanceof Error && "code" in error && error.code === "tls",
  );
  await u.dispose();
});
