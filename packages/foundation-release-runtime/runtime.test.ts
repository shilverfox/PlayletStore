import test from "node:test";
import assert from "node:assert/strict";
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  sign,
  verify,
  randomUUID,
} from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  createArtifactManifest,
  canonicalJson,
  validateArtifactManifest,
  assertHostCompatibility,
} from "../module-contracts/artifact-manifest.mjs";
import {
  ReleaseRuntime,
  createReleaseValidator,
  type SealedState,
  type ComboStorage,
  type RuntimeOptions,
  type Decision,
  type CachedCombo,
} from "./src/index.ts";
const scope = {
  appId: "app",
  environment: "staging" as const,
  channel: "stable",
};
const host = {
  platform: "android" as const,
  engineId: "hermes-test",
  bundleFormat: "metro-js" as const,
  runtimeId: `android:sha256:${"a".repeat(64)}`,
  runtimeScope: "build-inputs" as const,
  basePackageFingerprint: "b".repeat(64),
  sdkCapabilities: ["network"],
  sdkVersion: "1.0.0",
  osApi: 34,
};
const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" }),
  sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const signature = (payload: unknown) => ({
  algorithm: "ecdsa-p256-sha256" as const,
  keyId: "trusted",
  value: sign(
    "sha256",
    Buffer.from(canonicalJson(payload)),
    keys.privateKey,
  ).toString("base64"),
});
const verifier = {
  verify: async ({ payload, signature: s }: any) =>
    s.keyId === "trusted" &&
    verify(
      "sha256",
      Buffer.from(payload),
      keys.publicKey,
      Buffer.from(s.value, "base64"),
    ),
};
const validator = createReleaseValidator({
  scope,
  host,
  releaseVerifier: verifier,
  artifactVerifier: verifier,
  digest: async (s) => sha(s),
  trustedOrigins: ["https://release.example"],
  validateManifest: (m, h) => {
    const result = validateArtifactManifest(m);
    assertHostCompatibility(result, h);
    return result;
  },
});
const integrity = {
  seal: async (s: string) =>
    createHmac("sha256", "native-keystore-test-secret").update(s).digest("hex"),
  verify: async (s: string, tag: string) => tag === (await integrity.seal(s)),
};
async function fixture(now: () => number = Date.now) {
  const root = await fs.mkdtemp(path.join(tmpdir(), "release-runtime-"));
  const envelopes: import("../foundation-module-runtime/src/index.ts").SignedArtifact[] =
    [];
  for (const module of ["a", "b"]) {
    const dir = path.join(root, module);
    await fs.mkdir(dir);
    await fs.writeFile(
      path.join(dir, "entry.js"),
      `export const module='${module}';`,
    );
    const { sdkVersion, osApi, ...metadata } = host;
    const manifest = createArtifactManifest(dir, {
      ...metadata,
      moduleId: module,
      moduleVersion: "1.0.0",
      buildId: "build",
      sdkVersionRange: "^1.0.0",
      routes: ["App"],
      entry: "entry.js",
      dependencies: module === "b" ? { a: "1.0.0" } : {},
    });
    envelopes.push({ manifest, signature: signature(manifest) });
  }
  function decision(generation = 1, source = "ci/1") {
    const spec = {
      schemaVersion: 1,
      buildSource: source,
      variants: {
        android: {
          runtimeId: host.runtimeId,
          host,
          artifacts: Object.fromEntries(
            envelopes.map((a) => [a.manifest.moduleId, a.manifest.artifactId]),
          ),
        },
      },
    };
    const releaseId = `r-${sha(canonicalJson(spec))}`;
    const issuedAt = now();
    const payload = {
      schemaVersion: 1,
      ...scope,
      generation,
      releaseId,
      platform: "android",
      runtimeId: host.runtimeId,
      spec,
      releaseSignature: signature({
        schemaVersion: 1,
        appId: scope.appId,
        environment: scope.environment,
        releaseId,
        spec,
      }),
      issuedAt,
      expiresAt: issuedAt + 300000,
      artifacts: envelopes.map((a) => ({
        ...a,
        baseUrl: `https://release.example/v1/blobs/app/${a.manifest.artifactId}`,
        headers: { Authorization: "Bearer short-lived-download-secret" },
      })),
    };
    return { payload, signature: signature(payload) };
  }
  let stored: SealedState | null = null;
  const storage: ComboStorage = {
    read: async () => (stored ? structuredClone(stored) : null),
    compareAndSwap: async (expected, next) => {
      if ((stored?.state.revision ?? 0) !== expected) return false;
      stored = structuredClone(next);
      return true;
    },
  };
  const installed = new Set<string>();
  const options: RuntimeOptions = {
    validator,
    storage,
    integrity,
    id: randomUUID,
    claimFreshRealm: async () => randomUUID(),
    installArtifact: async (a, c) => {
      for (const f of a.manifest.files) {
        const request = c.request(f.path);
        assert.equal(new URL(request.url).searchParams.get("path"), f.path);
        assert.equal(
          request.headers.Authorization,
          "Bearer short-lived-download-secret",
        );
      }
      installed.add(a.manifest.artifactId);
    },
    verifyInstalled: async (a) => {
      if (!installed.has(a.manifest.artifactId))
        throw Error("incomplete install");
    },
  };
  return {
    root,
    envelopes,
    decision,
    options,
    storage,
    installed,
    read: () => stored,
    cleanup: () => fs.rm(root, { recursive: true, force: true }),
  };
}
const signal = () => new AbortController().signal;
test("dual-module combo commits only after complete installation, cache excludes grants, offline restart verifies health", async () => {
  const f = await fixture();
  try {
    const runtime = new ReleaseRuntime(f.options);
    await runtime.prepare(f.decision(), signal());
    assert.equal(f.read()!.state.current, null);
    assert.ok(f.read()!.state.candidate);
    const raw = JSON.stringify(f.read());
    assert.ok(!raw.includes("Authorization"));
    assert.ok(!raw.includes("short-lived"));
    assert.ok(!raw.includes("baseUrl"));
    const fresh = new ReleaseRuntime(f.options);
    const launch = await fresh.beginLaunch();
    assert.ok(launch);
    assert.deepEqual(launch.ticket.moduleIds, ["a", "b"]);
    await assert.rejects(fresh.markHealthy(launch.ticket, ["a"]), {
      code: "incomplete-combo-health",
    });
    await fresh.markHealthy(launch.ticket, ["a", "b"]);
    await assert.rejects(fresh.markHealthy(launch.ticket, ["a", "b"]), {
      code: "stale-health",
    });
    await assert.rejects(fresh.beginLaunch(), { code: "reload-required" });
    const offline = await new ReleaseRuntime(f.options).beginLaunch();
    assert.equal(offline?.combo.releaseId, launch.combo.releaseId);
  } finally {
    await f.cleanup();
  }
});
test("second-module failure/cancellation never exposes partial candidate and preserves old healthy combo", async () => {
  const f = await fixture();
  try {
    const baseline = new ReleaseRuntime(f.options);
    await baseline.prepare(f.decision(), signal());
    const launch = await baseline.beginLaunch();
    await baseline.markHealthy(launch!.ticket, ["a", "b"]);
    let calls = 0;
    const failed = new ReleaseRuntime({
      ...f.options,
      installArtifact: async () => {
        if (++calls === 2) throw Error("download interrupted");
      },
    });
    await assert.rejects(failed.prepare(f.decision(2, "ci/2"), signal()));
    assert.equal(f.read()!.state.candidate, null);
    assert.equal(f.read()!.state.current, launch!.combo.releaseId);
    const aborted = new AbortController();
    const cancelled = new ReleaseRuntime({
      ...f.options,
      installArtifact: async () => {
        aborted.abort();
      },
    });
    await assert.rejects(
      cancelled.prepare(f.decision(3, "ci/3"), aborted.signal),
      { code: "cancelled" },
    );
    assert.equal(f.read()!.state.candidate, null);
  } finally {
    await f.cleanup();
  }
});
test("pointer persistence failure prevents execution even with available fallback", async () => {
  const f = await fixture();
  try {
    const runtime = new ReleaseRuntime(f.options);
    await runtime.prepare(f.decision(), signal());
    const failStorage = {
      ...f.storage,
      compareAndSwap: async () => {
        throw Error("atomic write failed");
      },
    };
    await assert.rejects(
      new ReleaseRuntime({ ...f.options, storage: failStorage }).beginLaunch(),
      /atomic write/,
    );
    assert.equal(f.read()!.state.launching, null);
  } finally {
    await f.cleanup();
  }
});
test("crashed candidate or explicit failure rolls back whole combo at next fresh realm", async () => {
  const f = await fixture();
  try {
    const r = new ReleaseRuntime(f.options);
    await r.prepare(f.decision(), signal());
    const baseline = await r.beginLaunch();
    await r.markHealthy(baseline!.ticket, ["a", "b"]);
    const next = new ReleaseRuntime(f.options);
    await next.prepare(f.decision(2, "ci/next"), signal());
    const candidate = await next.beginLaunch();
    assert.notEqual(candidate!.combo.releaseId, baseline!.combo.releaseId);
    const recovering = new ReleaseRuntime(f.options);
    const recovered = await recovering.beginLaunch();
    assert.equal(recovered!.combo.releaseId, baseline!.combo.releaseId);
    await assert.rejects(next.markHealthy(candidate!.ticket, ["a", "b"]), {
      code: "stale-health",
    });
    await recovering.markFailed(recovered!.ticket);
    assert.equal(f.read()!.state.current, null);
  } finally {
    await f.cleanup();
  }
});
test("stale generation and same-generation conflicting release reject; CAS race never overwrites newer state", async () => {
  const f = await fixture();
  try {
    const r = new ReleaseRuntime(f.options);
    await r.prepare(f.decision(2), signal());
    await assert.rejects(r.prepare(f.decision(1), signal()), {
      code: "stale-generation",
    });
    await assert.rejects(r.prepare(f.decision(2, "other"), signal()), {
      code: "generation-conflict",
    });
    const conflict = new ReleaseRuntime({
      ...f.options,
      storage: { ...f.storage, compareAndSwap: async () => false },
    });
    await assert.rejects(conflict.prepare(f.decision(3), signal()), {
      code: "combo-conflict",
    });
    assert.equal(f.read()!.state.maxGeneration, 2);
  } finally {
    await f.cleanup();
  }
});
test("signatures, scope, expiry, trusted origin, exact sets and manifest dependencies fail closed", async () => {
  const f = await fixture();
  try {
    const original = f.decision();
    for (const change of [
      (p: any) => {
        p.channel = "other";
      },
      (p: any) => {
        p.expiresAt = 1;
      },
      (p: any) => {
        p.artifacts[0].baseUrl =
          "https://evil.example/v1/blobs/app/" +
          p.artifacts[0].manifest.artifactId;
      },
      (p: any) => {
        p.artifacts.pop();
      },
      (p: any) => {
        p.artifacts[0].signature.keyId = "untrusted";
      },
    ]) {
      const d = structuredClone(original);
      change(d.payload);
      d.signature = signature(d.payload);
      await assert.rejects(validator.validate(d));
    }
    const unsigned = structuredClone(original);
    unsigned.payload.generation++;
    await assert.rejects(validator.validate(unsigned), {
      code: "decision-signature",
    });
    const missing = structuredClone(original);
    missing.payload.artifacts = missing.payload.artifacts.filter(
      (a) => a.manifest.moduleId === "b",
    );
    delete missing.payload.spec.variants.android.artifacts.a;
    missing.payload.releaseId = `r-${sha(canonicalJson(missing.payload.spec))}`;
    missing.payload.releaseSignature = signature({
      schemaVersion: 1,
      appId: "app",
      environment: "staging",
      releaseId: missing.payload.releaseId,
      spec: missing.payload.spec,
    });
    missing.signature = signature(missing.payload);
    await assert.rejects(validator.validate(missing));
  } finally {
    await f.cleanup();
  }
});
test("tampered cached candidate seal is rejected; unavailable installed file cannot execute", async () => {
  const f = await fixture();
  try {
    const r = new ReleaseRuntime(f.options);
    await r.prepare(f.decision(), signal());
    const state = structuredClone(f.read()!);
    state.state.maxGeneration = 99;
    await assert.rejects(
      new ReleaseRuntime({
        ...f.options,
        storage: { ...f.storage, read: async () => state },
      }).beginLaunch(),
      { code: "cache-integrity" },
    );
    f.installed.clear();
    assert.equal(await new ReleaseRuntime(f.options).beginLaunch(), null);
    assert.equal(f.read()!.state.candidate, null);
  } finally {
    await f.cleanup();
  }
});
test("real disk sealed metadata restores without outer online payload", async () => {
  const f = await fixture();
  try {
    const file = path.join(f.root, "combo.json");
    const disk: ComboStorage = {
      read: async () => {
        try {
          return JSON.parse(await fs.readFile(file, "utf8"));
        } catch (e: any) {
          if (e.code === "ENOENT") return null;
          throw e;
        }
      },
      compareAndSwap: async (expected, next) => {
        const existing = await disk.read();
        if ((existing?.state.revision ?? 0) !== expected) return false;
        await fs.writeFile(file + ".tmp", JSON.stringify(next));
        await fs.rename(file + ".tmp", file);
        return true;
      },
    };
    const r = new ReleaseRuntime({ ...f.options, storage: disk });
    await r.prepare(f.decision(), signal());
    const launcher = new ReleaseRuntime({ ...f.options, storage: disk });
    const launch = await launcher.beginLaunch();
    const beforeCancel = await disk.read();
    const write = disk.compareAndSwap;
    disk.compareAndSwap = async () => {
      throw Error("disk-cancel-fault");
    };
    await assert.rejects(
      launcher.cancelLaunch(launch!.ticket),
      /disk-cancel-fault/,
    );
    assert.deepEqual(await disk.read(), beforeCancel);
    disk.compareAndSwap = write;
    await launcher.cancelLaunch(launch!.ticket);
    assert.equal((await disk.read())!.state.launching, null);
    const cold = await new ReleaseRuntime({
      ...f.options,
      storage: disk,
    }).beginLaunch();
    assert.equal(cold!.combo.releaseId, launch!.combo.releaseId);
    assert.equal(launch!.combo.artifacts.length, 2);
    assert.ok(!(await fs.readFile(file, "utf8")).includes("Bearer"));
  } finally {
    await f.cleanup();
  }
});

test("real HTTP query/header streaming: interrupted second artifact leaves no combo, retry and offline filesystem launch succeed", async () => {
  const { createServer } = await import("node:http");
  const { createWriteStream, createReadStream } = await import("node:fs");
  const { Readable } = await import("node:stream");
  const { pipeline } = await import("node:stream/promises");
  const f = await fixture();
  let interrupt = true;
  let requests = 0;
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer short-lived-download-secret") {
      res.writeHead(403);
      res.end();
      return;
    }
    const url = new URL(req.url!, "http://localhost");
    const artifact = f.envelopes.find(
      (a) => url.pathname === `/v1/blobs/app/${a.manifest.artifactId}`,
    );
    const file = artifact?.manifest.files.find(
      (a) => a.path === url.searchParams.get("path"),
    );
    if (!artifact || !file) {
      res.writeHead(404);
      res.end();
      return;
    }
    requests++;
    res.writeHead(200, { "Content-Length": file.size });
    if (interrupt && artifact.manifest.moduleId === "b") {
      res.write("x");
      setImmediate(() => res.destroy());
      return;
    }
    createReadStream(
      path.join(f.root, artifact.manifest.moduleId, file.path),
    ).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address() as { port: number };
  const origin = `http://127.0.0.1:${address.port}`;
  const actualValidator = createReleaseValidator({
    scope,
    host,
    releaseVerifier: verifier,
    artifactVerifier: verifier,
    digest: async (s) => sha(s),
    trustedOrigins: [origin],
    allowHttp: true,
    validateManifest: (m, h) => {
      const result = validateArtifactManifest(m);
      assertHostCompatibility(result, h);
      return result;
    },
  });
  const handles = new Map<string, string>();
  let seq = 0;
  const verifyInstalled = async (a: any) => {
    const dir = handles.get(a.manifest.artifactId);
    if (!dir) throw Error("not installed");
    for (const entry of a.manifest.files) {
      const content = await fs.readFile(path.join(dir, entry.path));
      if (content.length !== entry.size || sha(content) !== entry.sha256)
        throw Error("corrupted local file");
    }
  };
  const options: RuntimeOptions = {
    ...f.options,
    validator: actualValidator,
    verifyInstalled,
    installArtifact: async (a, c) => {
      if (handles.has(a.manifest.artifactId)) {
        await verifyInstalled(a);
        return;
      }
      const stage = path.join(f.root, `stage-${++seq}`);
      await fs.mkdir(stage);
      try {
        for (const file of a.manifest.files) {
          const request = c.request(file.path);
          const response = await fetch(request.url, {
            headers: request.headers,
            signal: c.signal,
            redirect: "error",
          });
          if (!response.ok || !response.body) throw Error("download failed");
          const target = path.join(stage, file.path);
          await fs.mkdir(path.dirname(target), { recursive: true });
          await pipeline(
            Readable.fromWeb(response.body as never),
            createWriteStream(target, { flags: "wx" }),
            { signal: c.signal },
          );
          const content = await fs.readFile(target);
          if (content.length !== file.size || sha(content) !== file.sha256)
            throw Error("digest mismatch");
        }
        const dest = path.join(f.root, `installed-${a.manifest.moduleId}`);
        await fs.rename(stage, dest);
        handles.set(a.manifest.artifactId, dest);
      } finally {
        await fs.rm(stage, { recursive: true, force: true });
      }
    },
  };
  try {
    const d = f.decision();
    for (const a of d.payload.artifacts)
      a.baseUrl = `${origin}/v1/blobs/app/${a.manifest.artifactId}`;
    d.signature = signature(d.payload);
    const runtime = new ReleaseRuntime(options);
    await assert.rejects(runtime.prepare(d, signal()));
    assert.equal(f.read()!.state.candidate, null);
    assert.equal(handles.size, 1);
    interrupt = false;
    await runtime.prepare(d, signal());
    assert.equal(handles.size, 2);
    assert.ok(requests >= 3);
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    const offline = await new ReleaseRuntime(options).beginLaunch();
    assert.equal(offline!.combo.artifacts.length, 2);
    assert.ok(!JSON.stringify(f.read()).includes("Bearer"));
  } finally {
    server.closeAllConnections();
    if (server.listening)
      await new Promise<void>((r) => server.close(() => r()));
    await f.cleanup();
  }
});

test("only launching coordinator can accept health; unverified or expired download grants reject", async () => {
  const f = await fixture();
  try {
    const runtime = new ReleaseRuntime(f.options);
    const d = f.decision();
    await runtime.prepare(d, signal());
    const launch = await runtime.beginLaunch();
    await assert.rejects(
      new ReleaseRuntime(f.options).markHealthy(launch!.ticket, ["a", "b"]),
      { code: "stale-health" },
    );
    assert.throws(
      () =>
        validator.downloadRequest(
          d.payload as Decision,
          d.payload.artifacts[0],
          "entry.js",
        ),
      { code: "unverified-decision" },
    );
    const valid = await validator.validate(d);
    assert.throws(() => {
      valid.decision.artifacts[0].headers.Authorization = "changed";
    });
    const wrong = f.decision(2);
    wrong.payload.runtimeId = `android:sha256:${"c".repeat(64)}`;
    wrong.signature = signature(wrong.payload);
    await assert.rejects(validator.validate(wrong), { code: "scope-mismatch" });
  } finally {
    await f.cleanup();
  }
});

test("policy cancellation preserves candidate and generation; old or healthy tickets cannot cancel", async () => {
  const f = await fixture();
  try {
    const runtime = new ReleaseRuntime(f.options);
    await runtime.prepare(f.decision(), signal());
    const launch = (await runtime.beginLaunch())!;
    const before = f.read()!.state;
    await assert.rejects(
      runtime.cancelLaunch({ ...launch.ticket, id: "wrong" }),
      { code: "stale-health" },
    );
    await runtime.cancelLaunch(launch.ticket);
    const after = f.read()!.state;
    assert.deepEqual(
      { ...after, revision: before.revision, launching: before.launching },
      before,
    );
    await assert.rejects(runtime.cancelLaunch(launch.ticket), {
      code: "stale-health",
    });
    const next = new ReleaseRuntime(f.options);
    const retried = (await next.beginLaunch())!;
    assert.equal(retried.combo.releaseId, launch.combo.releaseId);
    await next.markHealthy(retried.ticket, ["a", "b"]);
    await assert.rejects(next.cancelLaunch(retried.ticket), {
      code: "stale-health",
    });
  } finally {
    await f.cleanup();
  }
});

test("durable policy cancel resumes native-first and ACK interruption on real files without failure", async () => {
  const f = await fixture();
  try {
    const file = path.join(f.root, "cancel-combo.json"),
      journal = path.join(f.root, "native-journal-contract.json");
    const disk: ComboStorage = {
      read: async () => {
        try {
          return JSON.parse(await fs.readFile(file, "utf8"));
        } catch (e: any) {
          if (e.code === "ENOENT") return null;
          throw e;
        }
      },
      compareAndSwap: async (revision, next) => {
        if (((await disk.read())?.state.revision ?? 0) !== revision)
          return false;
        await fs.writeFile(file + ".tmp", JSON.stringify(next));
        await fs.rename(file + ".tmp", file);
        return true;
      },
    };
    let rejectACK = true;
    const authority = {
      scopeKey: sha(canonicalJson(scope)),
      read: async () => JSON.parse(await fs.readFile(journal, "utf8")),
      ack: async (proof: any) => {
        if (rejectACK) throw Error("native-ack-fault");
        await fs.writeFile(
          journal,
          JSON.stringify({ ...proof, status: "acknowledged" }),
        );
      },
    };
    const initial = new ReleaseRuntime({ ...f.options, storage: disk });
    await initial.prepare(f.decision(), signal());
    const launch = (await initial.beginLaunch())!;
    const before = (await disk.read())!.state;
    await fs.writeFile(
      journal,
      JSON.stringify({
        scopeKey: authority.scopeKey,
        releaseId: launch.ticket.releaseId,
        id: launch.ticket.id,
        generation: launch.ticket.generation,
        bootId: "old-boot",
        status: "pending",
      }),
    );
    await assert.rejects(
      new ReleaseRuntime({
        ...f.options,
        storage: disk,
        policyCancellation: authority,
      }).beginLaunch(),
      /native-ack-fault/,
    );
    const middle = (await disk.read())!.state;
    assert.equal(middle.launching, null);
    assert.ok(middle.policyCancellation);
    assert.equal(middle.maxGeneration, before.maxGeneration);
    assert.deepEqual(middle.records, before.records);
    rejectACK = false;
    const realCAS = disk.compareAndSwap;
    disk.compareAndSwap = async (revision, next) => {
      if (next.state.policyCancellation === null)
        throw Error("marker-clear-fault");
      return realCAS(revision, next);
    };
    await assert.rejects(
      new ReleaseRuntime({
        ...f.options,
        storage: disk,
        policyCancellation: authority,
      }).beginLaunch(),
      /marker-clear-fault/,
    );
    assert.equal((await authority.read()).status, "acknowledged");
    assert.ok((await disk.read())!.state.policyCancellation);
    disk.compareAndSwap = realCAS;
    const resumed = new ReleaseRuntime({
      ...f.options,
      storage: disk,
      policyCancellation: authority,
    });
    const next = await resumed.beginLaunch();
    assert.equal(next!.combo.releaseId, launch.combo.releaseId);
    assert.equal((await disk.read())!.state.policyCancellation, null);
    assert.equal((await authority.read()).status, "acknowledged");
  } finally {
    await f.cleanup();
  }
});
test("native cancellation mismatch and healthy ticket cannot erase shared state", async () => {
  const f = await fixture();
  try {
    const r = new ReleaseRuntime(f.options);
    await r.prepare(f.decision(), signal());
    const launch = (await r.beginLaunch())!;
    const proof = {
      scopeKey: sha(canonicalJson(scope)),
      releaseId: launch.ticket.releaseId,
      id: "wrong-ticket",
      generation: launch.ticket.generation,
      bootId: "old-boot",
      status: "pending" as const,
    };
    const authority = {
      scopeKey: proof.scopeKey,
      read: async () => proof,
      ack: async () => {
        throw Error("must-not-ack");
      },
    };
    const before = f.read();
    await assert.rejects(
      new ReleaseRuntime({
        ...f.options,
        policyCancellation: authority,
      }).beginLaunch(),
      { code: "policy-journal-mismatch" },
    );
    assert.deepEqual(f.read(), before);
    await r.markHealthy(launch.ticket, ["a", "b"]);
    proof.id = launch.ticket.id;
    await assert.rejects(
      new ReleaseRuntime({
        ...f.options,
        policyCancellation: authority,
      }).beginLaunch(),
      { code: "policy-journal-mismatch" },
    );
  } finally {
    await f.cleanup();
  }
});

// B13 native authority below is an explicit FS-backed producer fixture, not OS bridge evidence.
for (const cut of ['none','native-first','shared-marker','native-ack'] as const) {
  test(`health commit real sealed FS survives ${cut} and never treats prior readiness as failed launch`,async(t)=>{
    const f=await fixture();t.after(f.cleanup);
    const file=path.join(f.root,'health-combo.json'),journal=path.join(f.root,'native-health-fixture.json');
    const read=async()=>{try{return JSON.parse(await fs.readFile(file,'utf8'));}catch(e:any){if(e.code==='ENOENT')return null;throw e;}};
    let inject=true;
    const storage:ComboStorage={read,compareAndSwap:async(expected,next)=>{
      const before=await read();if((before?.state.revision??0)!==expected)return false;
      if(inject&&cut==='native-ack'&&before?.state.healthCommit&&next.state.healthCommit===null)throw Error('cut-after-native-ack');
      const temporary=file+'.part';await fs.writeFile(temporary,JSON.stringify(next));await fs.rename(temporary,file);return true;
    }};
    const readProof=async()=>{try{return JSON.parse(await fs.readFile(journal,'utf8'));}catch(e:any){if(e.code==='ENOENT')return null;throw e;}};
    const authority:import('./src/health-commit.ts').HealthCommitAuthority={
      scopeKey:'d'.repeat(64),read:readProof,
      prepare:async(ticket)=>{
        await fs.writeFile(journal,JSON.stringify({kind:'healthy',scopeKey:'d'.repeat(64),id:ticket.id,releaseId:ticket.releaseId,generation:ticket.generation,bootId:'native-old-boot',status:'pending'}));
        if(inject&&cut==='native-first')throw Error('cut-after-native-prepare');
      },
      ack:async(proof)=>{
        const state=(await read()).state;
        assert.equal(state.current,proof.releaseId);assert.equal(state.launching,null);
        assert.equal(state.healthCommit.status,'pending');
        if(inject&&cut==='shared-marker')throw Error('cut-before-native-ack');
        await fs.writeFile(journal,JSON.stringify({...proof,status:'acknowledged'}));
      },
    };
    const options={...f.options,storage,healthCommit:authority};const first=new ReleaseRuntime(options);
    await first.prepare(f.decision(7),signal());const launch=(await first.beginLaunch())!;
    if(cut==='none')await first.markHealthy(launch.ticket,['a','b']);
    else await assert.rejects(first.markHealthy(launch.ticket,['a','b']));
    const before=await first.snapshot();
    if(cut==='native-first')assert.equal(before.launching?.id,launch.ticket.id);
    if(cut==='shared-marker'||cut==='native-ack')assert.equal(before.healthCommit?.id,launch.ticket.id);
    if(cut==='native-ack')assert.equal((await readProof()).status,'acknowledged');
    inject=false;
    const cold=new ReleaseRuntime(options);await cold.reconcileHealthCommitNow();
    const recovered=await cold.snapshot();assert.equal(recovered.current,launch.ticket.releaseId);assert.equal(recovered.maxGeneration,7);assert.equal(recovered.launching,null);assert.equal(recovered.healthCommit,null);assert.equal(recovered.candidate,null);
    const next=(await cold.beginLaunch())!;assert.equal(next.combo.releaseId,launch.combo.releaseId);assert.deepEqual(next.ticket.moduleIds,['a','b']);assert.equal(next.ticket.generation,7);
    // A retained ACK from the prior launch must not cancel/ack this later ticket.
    await cold.reconcileHealthCommitNow();assert.equal((await cold.snapshot()).launching?.id,next.ticket.id);
  });
}
test('health journal rejects foreign scope, cancellation proof, missing/mismatched native journal, or missing actual artifact',async(t)=>{
  const f=await fixture();t.after(f.cleanup);let proof:any=null;let acked=0;
  const authority:import('./src/health-commit.ts').HealthCommitAuthority={scopeKey:'d'.repeat(64),prepare:async()=>{},read:async()=>structuredClone(proof),ack:async()=>{acked++;}};
  const runtime=new ReleaseRuntime({...f.options,healthCommit:authority});await runtime.prepare(f.decision(),signal());const launch=(await runtime.beginLaunch())!;
  const valid={kind:'healthy',scopeKey:authority.scopeKey,id:launch.ticket.id,releaseId:launch.ticket.releaseId,generation:launch.ticket.generation,bootId:'old-native-boot',status:'pending'};
  for(const patch of [{kind:'cancelled'},{scopeKey:'f'.repeat(64)},{id:'another-ticket'},{generation:2},{status:'acknowledged'}]){
    proof={...valid,...patch};await assert.rejects(runtime.reconcileHealthCommitNow());assert.equal((await runtime.snapshot()).launching?.id,launch.ticket.id);
  }
  proof=valid;f.installed.clear();await assert.rejects(runtime.reconcileHealthCommitNow());assert.equal(acked,0);assert.equal((await runtime.snapshot()).launching?.id,launch.ticket.id);
  // The encrypted/native producer is mandatory when a sealed shared health marker exists.
  const saved=(await f.storage.read())!;saved.state.current=launch.ticket.releaseId;saved.state.candidate=null;saved.state.launching=null;saved.state.healthCommit=valid;saved.state.revision++;saved.seal=await integrity.seal(canonicalJson(saved.state));
  assert.equal(await f.storage.compareAndSwap(saved.state.revision-1,saved),true);
  await assert.rejects(new ReleaseRuntime(f.options).reconcileHealthCommitNow());proof=null;await assert.rejects(runtime.reconcileHealthCommitNow());
});

test('decision fixture keeps the maximum TTL exact when its clock advances between reads',async(t)=>{
 let reads=0;const instant=Date.now();
 const f=await fixture(()=>instant+reads++);t.after(f.cleanup);
 const decision=f.decision();
 assert.equal(decision.payload.issuedAt,instant);
 assert.equal(decision.payload.expiresAt-decision.payload.issuedAt,300000);
 await new ReleaseRuntime(f.options).prepare(decision,signal());
});
test('native health prepare cannot succeed without an exact durable pending proof',async(t)=>{
 const f=await fixture();t.after(f.cleanup);
 const runtime=new ReleaseRuntime({...f.options,healthCommit:{scopeKey:'d'.repeat(64),read:async()=>null,prepare:async()=>{},ack:async()=>{throw Error('must-not-ack');}}});
 await runtime.prepare(f.decision(),signal());const launch=(await runtime.beginLaunch())!;
 await assert.rejects(runtime.markHealthy(launch.ticket,['a','b']));assert.equal((await runtime.snapshot()).launching?.id,launch.ticket.id);
 await assert.rejects(runtime.markFailed(launch.ticket));await assert.rejects(runtime.cancelLaunch(launch.ticket));
});
test('one ticket owns its outcome while native health is physically pending; a conflicting failure/cancel cannot orphan readiness',async(t)=>{
 const f=await fixture();t.after(f.cleanup);let proof:any=null,release!:()=>void,entered!:()=>void;
 const pending=new Promise<void>(r=>{release=r;}),started=new Promise<void>(r=>{entered=r;});
 const runtime=new ReleaseRuntime({...f.options,healthCommit:{scopeKey:'d'.repeat(64),read:async()=>proof,
 prepare:async(ticket)=>{entered();await pending;proof={kind:'healthy',scopeKey:'d'.repeat(64),id:ticket.id,releaseId:ticket.releaseId,generation:ticket.generation,bootId:'native-old-boot',status:'pending'};},ack:async(p)=>{proof={...p,status:'acknowledged'};}}});
 await runtime.prepare(f.decision(),signal());const launch=(await runtime.beginLaunch())!;
 const healthy=runtime.markHealthy(launch.ticket,['a','b']);await started;
 await assert.rejects(runtime.markFailed(launch.ticket));await assert.rejects(runtime.cancelLaunch(launch.ticket));await assert.rejects(runtime.reconcileHealthCommitNow());
 assert.equal((await runtime.snapshot()).launching?.id,launch.ticket.id);release();await healthy;assert.equal((await runtime.snapshot()).current,launch.ticket.releaseId);
});
test('upgraded binary reconciles historically verified readiness but never executes incompatible old runtime',async(t)=>{
 const f=await fixture();t.after(f.cleanup);let proof:any=null,failACK=true;
 const authority={scopeKey:'d'.repeat(64),read:async()=>proof,prepare:async(ticket:any)=>{proof={kind:'healthy',scopeKey:'d'.repeat(64),id:ticket.id,releaseId:ticket.releaseId,generation:ticket.generation,bootId:'native-old-binary-boot',status:'pending'};},ack:async(p:any)=>{if(failACK)throw Error('process-exited');proof={...p,status:'acknowledged'};}};
 const old=new ReleaseRuntime({...f.options,healthCommit:authority});await old.prepare(f.decision(8),signal());const launch=(await old.beginLaunch())!;await assert.rejects(old.markHealthy(launch.ticket,['a','b']));
 const changedHost={...host,runtimeId:`android:sha256:${'c'.repeat(64)}`};
 const currentValidator=createReleaseValidator({scope,host:changedHost,releaseVerifier:verifier,artifactVerifier:verifier,digest:async(s)=>sha(s),trustedOrigins:['https://release.example'],validateManifest:(m,h)=>{const result=validateArtifactManifest(m);assertHostCompatibility(result,h);return result;}});
 failACK=false;let historicalChecks=0;
 const next=new ReleaseRuntime({...f.options,validator:currentValidator,healthCommit:authority,verifyHistoricalHealth:async(combo)=>{historicalChecks++;await f.options.validator.verifyCached(combo);for(const a of combo.artifacts)await f.options.verifyInstalled(a);}});
 await next.reconcileHealthCommitNow();assert.equal(historicalChecks,1);assert.equal((await next.snapshot()).current,launch.ticket.releaseId);assert.equal((await next.snapshot()).maxGeneration,8);assert.equal((await next.snapshot()).healthCommit,null);
 assert.equal(await next.beginLaunch(),null);assert.equal((await next.snapshot()).maxGeneration,8);
});
