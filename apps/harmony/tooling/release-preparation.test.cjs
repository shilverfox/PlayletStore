const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os"),
  crypto = require("node:crypto"),
  http = require("node:http");
const app = path.resolve(__dirname, ".."),
  repo = path.resolve(app, "../..");
const load = async () => {
  const { createHarmonyReleasePreparation } =
    await import("../harmony/entry/src/main/js/HarmonyReleasePreparation.ts");
  const { NodeModuleStorage } =
    await import("../../../packages/foundation-module-runtime/src/node.ts");
  const { createArtifactManifest, canonicalJson } =
    await import("../../../packages/module-contracts/artifact-manifest.mjs");
  return {
    createHarmonyReleasePreparation,
    NodeModuleStorage,
    createArtifactManifest,
    canonicalJson,
  };
};
const sha = (v) => crypto.createHash("sha256").update(v).digest("hex"),
  signal = () => new AbortController().signal;
async function fixture(t) {
  const m = await load(),
    root = await fs.mkdtemp(path.join(os.tmpdir(), "h17-fixture-"));
  await fs.chmod(root, 0o700);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const cache = new m.NodeModuleStorage(path.join(root, "cache")),
    state = {
      requests: 0,
      downloads: 0,
      seals: 0,
      cancels: 0,
      generation: 1,
      source: "ci-1",
      mode: "normal",
      late: false,
      lateFinished: false,
      credentialDelay: 0,
    };
  const artifactKeys = crypto.generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    }),
    releaseKeys = crypto.generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    });
  const scope = {
      appId: "foundation-h17-test",
      environment: "development",
      channel: "internal",
    },
    host = {
      platform: "harmony",
      engineId: "hermes-rnoh-0.84.4",
      bundleFormat: "metro-js",
      runtimeId: "harmony:sha256:" + "a".repeat(64),
      runtimeScope: "build-inputs",
      basePackageFingerprint: "b".repeat(64),
      sdkVersion: "1.0.0",
      sdkCapabilities: [],
      osApi: 24,
    };
  const signature = (v, key = releaseKeys, keyId = "release") => ({
    algorithm: "ecdsa-p256-sha256",
    keyId,
    value: crypto
      .sign("sha256", Buffer.from(m.canonicalJson(v)), key.privateKey)
      .toString("base64"),
  });
  const artifacts = [];
  for (const id of ["a", "b"]) {
    const dir = path.join(root, id);
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "entry.js"), `module-${id}`);
    await fs.writeFile(path.join(dir, "resource.txt"), `resource-${id}`);
    const { sdkVersion, osApi, ...metadata } = host;
    const manifest = m.createArtifactManifest(dir, {
      ...metadata,
      moduleId: id,
      moduleVersion: "1.0.0",
      buildId: "h17-test",
      entry: "entry.js",
      routes: ["/test"],
      dependencies: id === "b" ? { a: "1.0.0" } : {},
      sdkVersionRange: "^1.0.0",
    });
    artifacts.push({
      manifest,
      signature: signature(manifest, artifactKeys, "artifact"),
    });
  }
  let origin;
  function decision() {
    const spec = {
      schemaVersion: 1,
      buildSource: state.source,
      variants: {
        harmony: {
          runtimeId: host.runtimeId,
          host,
          artifacts: Object.fromEntries(
            artifacts.map((a) => [a.manifest.moduleId, a.manifest.artifactId]),
          ),
        },
      },
    };
    const releaseId = "r-" + sha(m.canonicalJson(spec));
    const payload = {
      schemaVersion: 1,
      ...scope,
      generation: state.generation,
      releaseId,
      platform: "harmony",
      runtimeId: host.runtimeId,
      spec,
      releaseSignature: signature({
        schemaVersion: 1,
        appId: scope.appId,
        environment: scope.environment,
        releaseId,
        spec,
      }),
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60000,
      artifacts: artifacts.map((a) => ({
        ...a,
        baseUrl: `${origin}/v1/blobs/${scope.appId}/${a.manifest.artifactId}`,
        headers: { Authorization: "Bearer download-grant-private-token" },
      })),
    };
    if (state.mode === "release-signature")
      payload.releaseSignature.value = signature({ wrong: true }).value;
    if (state.mode === "artifact-signature")
      payload.artifacts[0].signature = {
        ...payload.artifacts[0].signature,
        value: signature({ wrong: true }, artifactKeys, "artifact").value,
      };
    if (state.mode === "expired") payload.expiresAt = Date.now() - 1;
    if (state.mode === "host")
      payload.runtimeId = "harmony:sha256:" + "c".repeat(64);
    if (state.mode === "missing-artifact") payload.artifacts.pop();
    if (state.mode === "grant-origin")
      payload.artifacts[0].baseUrl = "https://untrusted.invalid/v1/blobs/x";
    const result = { payload, signature: signature(payload) };
    if (state.mode === "decision-signature")
      result.signature.value = signature({ wrong: true }).value;
    return result;
  }
  const server = http.createServer(async (req, res) => {
    try {
      state.requests++;
      const u = new URL(req.url, origin);
      if (u.pathname.endsWith("/resolve")) {
        assert.equal(req.headers.authorization, "Bearer control-private-token");
        let body = "";
        for await (const c of req) body += c;
        const parsed = JSON.parse(body);
        assert.deepEqual(parsed.host, host);
        assert.equal(parsed.channel, scope.channel);
        assert.equal(parsed.installationId, "installation-h17");
        if (state.mode === "redirect") {
          res.writeHead(302, { Location: "https://untrusted.invalid" }).end();
          return;
        }
        res.setHeader(
          "content-type",
          state.mode === "content-type" ? "text/html" : "application/json",
        );
        res.end(
          state.mode === "oversized"
            ? "x".repeat(1048577)
            : JSON.stringify(decision()),
        );
        return;
      }
      assert.equal(
        req.headers.authorization,
        "Bearer download-grant-private-token",
      );
      const a = artifacts.find((a) =>
        u.pathname.endsWith(a.manifest.artifactId),
      );
      assert(a);
      const data = await fs.readFile(
        path.join(root, a.manifest.moduleId, u.searchParams.get("path")),
      );
      res.end(
        state.mode === "corrupt-download" ||
          (state.mode === "second-artifact-fails" &&
            a.manifest.moduleId === "b")
          ? Buffer.from("corrupt")
          : data,
      );
    } catch {
      res.writeHead(500).end();
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${server.address().port}`;
  t.after(
    () =>
      new Promise((r) => {
        server.closeAllConnections();
        server.close(r);
      }),
  );
  const held = new Map();
  const files = {
    listChildren: (p) => cache.listChildren(p),
    readText: (p) => cache.readText(p),
    writeTextAtomic: (p, v) => cache.writeTextAtomic(p, v),
    inspectFile: (p) => cache.inspectFile(p),
    moveDirectory: (a, b) => cache.moveDirectory(a, b),
    removeTree: (p) => cache.removeTree(p),
    mkdir: async (p) => fs.mkdir(await cache.resolve(p), { recursive: true }),
    async acquireModuleLock(name) {
      const store = new m.NodeModuleStorage(path.join(root, "os-locks", name));
      let acquire, release;
      const ready = new Promise((r) => (acquire = r)),
        wait = new Promise((r) => (release = r));
      const done = store.withExclusiveLock(async () => {
        acquire();
        await wait;
      });
      const token = crypto.randomUUID();
      held.set(token, { release, done });
      await Promise.race([
        ready,
        done.then(() => {
          throw Error("lock ended");
        }),
      ]);
      return token;
    },
    async releaseModuleLock(token) {
      const h = held.get(token);
      assert(h);
      h.release();
      await h.done;
      held.delete(token);
    },
  };
  const secureRoot = path.join(root, "secure");
  await fs.mkdir(secureRoot, { mode: 0o700 });
  const aes = crypto.randomBytes(32),
    mac = crypto.randomBytes(32);
  await fs.writeFile(path.join(secureRoot, "mac-key"), mac, { mode: 0o600 });
  const securePath = (ns, key) =>
    path.join(secureRoot, sha(ns + "|" + key) + ".json");
  const security = {
    sha256: async (p) => sha(p),
    inspectFile: (p) => cache.inspectFile(p),
    verify: async (v) =>
      crypto.verify(
        "sha256",
        Buffer.from(v.payload),
        crypto.createPublicKey({
          key: Buffer.from(v.publicKey, "base64"),
          format: "der",
          type: "spki",
        }),
        Buffer.from(v.signature, "base64"),
      ),
    async seal(scope, p) {
      state.seals++;
      return crypto
        .createHmac(
          "sha256",
          await fs.readFile(path.join(secureRoot, "mac-key")),
        )
        .update(scope + "|" + p)
        .digest("base64");
    },
    async verifySeal(scope, p, tag) {
      const key = await fs.readFile(path.join(secureRoot, "mac-key"));
      return (
        crypto
          .createHmac("sha256", key)
          .update(scope + "|" + p)
          .digest("base64") === tag
      );
    },
    async read(ns, key) {
      try {
        const raw = JSON.parse(await fs.readFile(securePath(ns, key), "utf8"));
        const decipher = crypto.createDecipheriv(
          "aes-256-gcm",
          aes,
          Buffer.from(raw.nonce, "base64"),
        );
        decipher.setAuthTag(Buffer.from(raw.tag, "base64"));
        return Buffer.concat([
          decipher.update(Buffer.from(raw.data, "base64")),
          decipher.final(),
        ]).toString();
      } catch (e) {
        if (e.code === "ENOENT") return null;
        throw e;
      }
    },
    async write(ns, key, value) {
      const nonce = crypto.randomBytes(12),
        cipher = crypto.createCipheriv("aes-256-gcm", aes, nonce),
        data = Buffer.concat([cipher.update(value), cipher.final()]);
      await fs.writeFile(
        securePath(ns, key),
        JSON.stringify({
          nonce: nonce.toString("base64"),
          tag: cipher.getAuthTag().toString("base64"),
          data: data.toString("base64"),
        }),
        { mode: 0o600 },
      );
    },
    async delete(ns, key) {
      await fs.rm(securePath(ns, key), { force: true });
    },
  };
  const requests = new Map();
  const network = {
    async request(p) {
      const c = new AbortController();
      requests.set(p.requestId, c);
      try {
        const r = await fetch(p.url, {
          method: p.method,
          headers: p.headers,
          body: p.body,
          signal: c.signal,
          redirect: "manual",
        });
        return {
          requestId: p.requestId,
          status: r.status,
          headers: Object.fromEntries(r.headers),
          bodyText: await r.text(),
        };
      } finally {
        requests.delete(p.requestId);
      }
    },
    async download(p) {
      state.downloads++;
      const c = new AbortController();
      requests.set(p.requestId, c);
      try {
        const r = await fetch(p.url, {
          headers: p.headers,
          signal: c.signal,
          redirect: "error",
        });
        assert.equal(r.status, 200);
        const data = Buffer.from(await r.arrayBuffer());
        if (state.late) await new Promise((r) => setTimeout(r, 80));
        const target = await cache.resolve(p.destinationHandle);
        await fs.mkdir(path.dirname(target), { recursive: true });
        const file = await fs.open(target, "wx");
        try {
          await file.writeFile(data);
          await file.sync();
        } finally {
          await file.close();
        }
        state.lateFinished = true;
        return {
          requestId: p.requestId,
          handle: p.destinationHandle,
          size: data.length,
          sha256: sha(data),
        };
      } finally {
        requests.delete(p.requestId);
      }
    },
    async cancel(p) {
      state.cancels++;
      if (!state.late) requests.get(p.requestId)?.abort();
      return true;
    },
    async cancelScope() {
      for (const r of requests.values()) r.abort();
      return requests.size;
    },
  };
  const policy = {
    schemaVersion: 1,
    enabled: true,
    scope,
    host,
    audienceId: "release-test",
    releaseOrigin: origin,
    trustedArtifactOrigins: [origin],
    releasePublicKeys: {
      release: releaseKeys.publicKey
        .export({ type: "spki", format: "der" })
        .toString("base64"),
    },
    artifactPublicKeys: {
      artifact: artifactKeys.publicKey
        .export({ type: "spki", format: "der" })
        .toString("base64"),
    },
  };
  const options = {
    policy,
    installationId: "installation-h17",
    credentials: async () => {
      if (state.credentialDelay)
        await new Promise((r) => setTimeout(r, state.credentialDelay));
      return {
        audienceId: "release-test",
        expiresAt: Date.now() + 60000,
        token: "control-private-token",
      };
    },
    files,
    security,
    network,
    createId: () => crypto.randomUUID(),
    testOnlyLoopback: true,
  };
  const services = [];
  t.after(async () => {
    await Promise.allSettled(services.map((s) => s.dispose()));
    assert.equal(held.size, 0);
    assert.equal(requests.size, 0);
  });
  const create = async (overrides = {}) => {
    const service = await m.createHarmonyReleasePreparation({
      ...options,
      ...overrides,
    });
    services.push(service);
    return service;
  };
  const comboPath = () =>
    cache.resolve(
      "pointers/release-combos/" + sha(m.canonicalJson(scope)) + ".json",
    );
  return {
    m,
    root,
    cache,
    state,
    host,
    policy,
    options,
    files,
    security,
    network,
    artifacts,
    create,
    comboPath,
    secureRoot,
    held,
  };
}
test("disabled first-party policy performs zero IO, has no launch/health methods", async () => {
  const m = await load(),
    policy = require("../release/release-host-config.json");
  const service = await m.createHarmonyReleasePreparation({ policy });
  assert.equal((await service.synchronize(signal())).status, "disabled");
  assert.equal((await service.inspectCached(signal())).status, "disabled");
  assert.equal(service.snapshot().executionReady, false);
  assert.deepEqual(Object.keys(service).sort(), [
    "dispose",
    "inspectCached",
    "snapshot",
    "synchronize",
  ]);
  await service.dispose();
  assert.equal(service.snapshot().status, "disposed");
});
test("actual P256 signed decision+combo+two artifacts via HTTP and native FS adapters; reconstruction verifies offline without execution", async (t) => {
  const f = await fixture(t),
    s = await f.create();
  const prepared = await s.synchronize(signal());
  assert.equal(prepared.status, "prepared");
  assert.equal(prepared.executionReady, false);
  assert.equal(f.state.downloads, 4);
  const saved = JSON.parse(await fs.readFile(await f.comboPath(), "utf8"));
  assert.equal(saved.state.current, null);
  assert.equal(saved.state.launching, null);
  assert.equal(Object.keys(saved.state.records).length, 1);
  assert.equal(saved.state.healthCommit, undefined);
  const text = JSON.stringify(saved);
  assert(!text.includes("private-token"));
  assert(!text.includes("Authorization"));
  await s.dispose();
  const requests = f.state.requests,
    second = await f.create();
  assert.equal((await second.inspectCached(signal())).status, "cache-verified");
  assert.equal(f.state.requests, requests);
  assert(Object.isFrozen(second.snapshot()));
});
for (const mode of [
  "decision-signature",
  "release-signature",
  "artifact-signature",
  "expired",
  "host",
  "missing-artifact",
  "grant-origin",
  "redirect",
  "content-type",
  "oversized",
  "corrupt-download",
])
  test(
    "rejects " + mode + " without candidate or healthy activation",
    async (t) => {
      const f = await fixture(t);
      f.state.mode = mode;
      const s = await f.create();
      await assert.rejects(s.synchronize(signal()));
      const raw = await f.cache.readText(
        "pointers/release-combos/" +
          sha(f.m.canonicalJson(f.policy.scope)) +
          ".json",
      );
      if (raw) {
        const state = JSON.parse(raw).state;
        assert.equal(state.candidate, null);
        assert.equal(state.current, null);
        assert.equal(state.launching, null);
      }
      assert.equal(s.snapshot().status, "rejected");
    },
  );
test("cached inventory extra/missing/corrupt and metadata signature tamper reject after object reconstruction", async (t) => {
  const f = await fixture(t),
    s = await f.create();
  await s.synchronize(signal());
  await s.dispose();
  const a = f.artifacts[0],
    base = "installed/release/a/" + a.manifest.artifactId.slice(7),
    entry = await f.cache.resolve(base + "/entry.js"),
    original = await fs.readFile(entry);
  for (const kind of ["extra", "missing", "corrupt", "signed-metadata"]) {
    if (kind === "extra")
      await fs.writeFile(
        await f.cache.resolve(base + "/unknown.json"),
        "private",
      );
    if (kind === "missing") await fs.unlink(entry);
    if (kind === "corrupt") await fs.writeFile(entry, "bad");
    const metadata = await f.cache.readText(base + "/signed-artifact.json");
    if (kind === "signed-metadata")
      await f.cache.writeTextAtomic(
        base + "/signed-artifact.json",
        JSON.stringify({ ...a, signature: { ...a.signature, value: "AAAA" } }),
      );
    const c = await f.create();
    await assert.rejects(c.inspectCached(signal()));
    await c.dispose();
    await fs.rm(await f.cache.resolve(base + "/unknown.json"), { force: true });
    await fs.writeFile(entry, original);
    await f.cache.writeTextAtomic(base + "/signed-artifact.json", metadata);
  }
});
test("known enrollment and missing combo fails closed; does not resolve HTTP or reset", async (t) => {
  const f = await fixture(t),
    s = await f.create();
  await s.synchronize(signal());
  await s.dispose();
  await fs.unlink(await f.comboPath());
  const calls = f.state.requests,
    c = await f.create();
  await assert.rejects(c.inspectCached(signal()), /enrollment/);
  assert.equal(c.snapshot().status, "recovery-required");
  await assert.rejects(c.synchronize(signal()), /enrollment/);
  assert.equal(f.state.requests, calls);
  await assert.rejects(fs.stat(await f.comboPath()), { code: "ENOENT" });
});
test("missing enrollment with existing combo and wrong installation identity refuse recovery", async (t) => {
  const f = await fixture(t),
    s = await f.create();
  await s.synchronize(signal());
  await s.dispose();
  const raw = await fs.readFile(await f.comboPath());
  const mismatch = await f.create({ installationId: "other-installation" });
  await assert.rejects(mismatch.inspectCached(signal()), /enrollment/);
  for (const p of await fs.readdir(f.secureRoot))
    if (p.endsWith(".json")) await fs.unlink(path.join(f.secureRoot, p));
  const c = await f.create();
  await assert.rejects(c.inspectCached(signal()), /enrollment/);
  assert.deepEqual(await fs.readFile(await f.comboPath()), raw);
});
test("bad seal or missing native key rejects without calling seal or recreating key", async (t) => {
  const f = await fixture(t),
    s = await f.create();
  await s.synchronize(signal());
  await s.dispose();
  const p = await f.comboPath(),
    good = await fs.readFile(p, "utf8"),
    wrong = JSON.parse(good);
  wrong.seal = "A".repeat(43) + "=";
  await fs.writeFile(p, JSON.stringify(wrong));
  const c = await f.create(),
    seals = f.state.seals;
  await assert.rejects(c.inspectCached(signal()));
  assert.equal(f.state.seals, seals);
  await fs.writeFile(p, good);
  await fs.unlink(path.join(f.secureRoot, "mac-key"));
  const d = await f.create();
  await assert.rejects(d.synchronize(signal()));
  assert.equal(f.state.seals, seals);
  await assert.rejects(fs.stat(path.join(f.secureRoot, "mac-key")), {
    code: "ENOENT",
  });
});
test("pending native-accounting-shaped state reports recovery-required without changing bytes", async (t) => {
  const f = await fixture(t),
    s = await f.create();
  await s.synchronize(signal());
  await s.dispose();
  const p = await f.comboPath(),
    value = JSON.parse(await fs.readFile(p, "utf8")),
    id = value.state.candidate;
  value.state.launching = {
    id: "interrupted",
    releaseId: id,
    generation: 1,
    revision: value.state.revision,
    realmId: "old-realm",
    moduleIds: ["a", "b"],
  };
  const domain = sha(
    f.m.canonicalJson({
      domain: "harmony-release-combo-v1",
      scope: f.policy.scope,
    }),
  );
  value.seal = await f.security.seal(domain, f.m.canonicalJson(value.state));
  const text = JSON.stringify(value);
  await fs.writeFile(p, text);
  const c = await f.create();
  await assert.rejects(c.inspectCached(signal()), /recovery-required/);
  assert.equal(await fs.readFile(p, "utf8"), text);
});
test("generation downgrade/equivocation and failed partial install cannot replace prepared candidate", async (t) => {
  const f = await fixture(t),
    s = await f.create();
  f.state.generation = 2;
  await s.synchronize(signal());
  const before = JSON.parse(await fs.readFile(await f.comboPath(), "utf8"));
  f.state.generation = 1;
  await assert.rejects(s.synchronize(signal()));
  f.state.generation = 2;
  f.state.source = "equivocation";
  await assert.rejects(s.synchronize(signal()));
  const after = JSON.parse(await fs.readFile(await f.comboPath(), "utf8"));
  assert.equal(after.state.candidate, before.state.candidate);
  assert.equal(after.state.maxGeneration, 2);
  assert.equal(after.state.current, null);
});
test("preabort and concurrent admission; cancelled credential reply cannot send HTTP", async (t) => {
  const f = await fixture(t),
    s = await f.create();
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(s.synchronize(pre.signal));
  assert.equal(f.state.requests, 0);
  f.state.credentialDelay = 60;
  const c = new AbortController(),
    first = s.synchronize(c.signal);
  await assert.rejects(s.inspectCached(signal()), /busy/);
  c.abort();
  await assert.rejects(first, /cancelled/);
  assert.equal(f.state.requests, 0);
});
test("late physical download after cancel drains before stage cleanup and dispose returns; late result cannot publish", async (t) => {
  const f = await fixture(t);
  f.state.late = true;
  const s = await f.create(),
    c = new AbortController(),
    work = s.synchronize(c.signal);
  const rejected = assert.rejects(work);
  while (f.state.downloads === 0) await new Promise((r) => setTimeout(r, 2));
  c.abort();
  await s.dispose();
  await rejected;
  assert(f.state.lateFinished);
  assert.equal(s.snapshot().status, "disposed");
  assert.equal((await f.cache.listChildren("staging")).length, 0);
  assert.equal(f.held.size, 0);
});
test("bounded timeout while provider is slow drains operation and never sends credentials", async (t) => {
  const f = await fixture(t);
  f.state.credentialDelay = 35;
  const s = await f.create({ operationTimeoutMs: 5 });
  await assert.rejects(s.synchronize(signal()), /cancelled/);
  assert.equal(f.state.requests, 0);
});
test("policy blocks insecure production origin, unknown keys and unconfigured enabled host", async (t) => {
  const f = await fixture(t);
  await assert.rejects(f.create({ testOnlyLoopback: false }), /origin/);
  await assert.rejects(
    f.create({
      policy: {
        ...f.policy,
        scope: { ...f.policy.scope, environment: "production" },
      },
    }),
    /origin/,
  );
  await assert.rejects(f.create({ credentials: undefined }), /unconfigured/);
  await assert.rejects(
    f.create({ policy: { ...f.policy, extra: true } }),
    /schema/,
  );
  await assert.rejects(
    f.create({
      policy: { ...f.policy, releasePublicKeys: { release: "bad" } },
    }),
    /p256|base64/,
  );
});

test("first empty cache stays empty; detached orphan cannot enroll or become published", async (t) => {
  const f = await fixture(t),
    s = await f.create();
  await fs.mkdir(await f.cache.resolve("installed/release/orphan/abc"), {
    recursive: true,
  });
  const r = await s.inspectCached(signal());
  assert.equal(r.status, "empty");
  assert.deepEqual(r.records, []);
  assert.equal(f.state.requests, 0);
  assert.equal(f.state.seals, 0);
});
test("enrollment written before failed first combo commit is retained; reconstruction requires explicit recovery", async (t) => {
  const f = await fixture(t),
    write = f.files.writeTextAtomic;
  f.files.writeTextAtomic = async (p, v) => {
    if (p.startsWith("pointers/release-combos/"))
      throw Error("simulated full disk");
    return write(p, v);
  };
  const s = await f.create();
  await assert.rejects(s.synchronize(signal()));
  await s.dispose();
  f.files.writeTextAtomic = write;
  const c = await f.create();
  await assert.rejects(c.inspectCached(signal()), /enrollment/);
  assert.equal(c.snapshot().status, "recovery-required");
  assert.equal(f.state.downloads, 0);
});
test("two independent services race under real OS locks; one candidate persists and no execution methods run", async (t) => {
  const f = await fixture(t),
    { ReleaseRuntime } =
      await import("../../../packages/foundation-release-runtime/src/index.ts");
  const oldBegin = ReleaseRuntime.prototype.beginLaunch,
    oldHealthy = ReleaseRuntime.prototype.markHealthy;
  let executionCalls = 0;
  ReleaseRuntime.prototype.beginLaunch = async () => {
    executionCalls++;
    throw Error("execution forbidden");
  };
  ReleaseRuntime.prototype.markHealthy = async () => {
    executionCalls++;
    throw Error("health forbidden");
  };
  t.after(() => {
    ReleaseRuntime.prototype.beginLaunch = oldBegin;
    ReleaseRuntime.prototype.markHealthy = oldHealthy;
    assert.equal(executionCalls, 0);
  });
  const a = await f.create(),
    b = await f.create();
  const results = await Promise.allSettled([
    a.synchronize(signal()),
    b.synchronize(signal()),
  ]);
  assert(results.some((r) => r.status === "fulfilled"));
  const raw = JSON.parse(await fs.readFile(await f.comboPath(), "utf8"));
  assert(raw.state.candidate);
  assert.equal(raw.state.current, null);
  assert.equal(raw.state.launching, null);
  assert.equal(executionCalls, 0);
});
test("captured first-party trust/native methods ignore mutation after construction", async (t) => {
  const f = await fixture(t),
    s = await f.create();
  f.policy.releaseOrigin = "https://untrusted.invalid";
  f.policy.releasePublicKeys.release = "bad";
  f.network.request = () => {
    throw Error("replaced binding");
  };
  assert.equal((await s.synchronize(signal())).status, "prepared");
});
test("credential audience/expiry/secret shape reject before native HTTP", async (t) => {
  const f = await fixture(t);
  for (const credential of [
    {
      audienceId: "wrong",
      expiresAt: Date.now() + 60000,
      token: "control-private-token",
    },
    {
      audienceId: "release-test",
      expiresAt: 1,
      token: "control-private-token",
    },
    {
      audienceId: "release-test",
      expiresAt: Date.now() + 60000,
      token: "bad\r\nheader",
    },
  ]) {
    const s = await f.create({ credentials: async () => credential });
    await assert.rejects(s.synchronize(signal()), /credential/);
    assert.equal(f.state.requests, 0);
    await s.dispose();
  }
});

test("partial two-artifact download never becomes offline candidate; same signed decision can repair transaction", async (t) => {
  const f = await fixture(t);
  f.state.mode = "second-artifact-fails";
  const s = await f.create();
  await assert.rejects(s.synchronize(signal()));
  const raw = JSON.parse(await fs.readFile(await f.comboPath(), "utf8"));
  assert.equal(raw.state.candidate, null);
  assert.equal(Object.keys(raw.state.records).length, 0);
  const c = await f.create();
  assert.equal((await c.inspectCached(signal())).status, "empty");
  f.state.mode = "normal";
  assert.equal((await c.synchronize(signal())).status, "prepared");
  assert.equal((await c.inspectCached(signal())).status, "cache-verified");
});
test("actual first-party native host assembly is default-disabled, pins three native providers and disallows test-only HTTP", async (t) => {
  const f = await fixture(t),
    { createHarmonyReleaseHost } =
      await import("../harmony/entry/src/main/js/HarmonyReleasePreparation.ts");
  let calls = [];
  const disabled = await createHarmonyReleaseHost({
    policy: require("../release/release-host-config.json"),
    getNative: () => {
      throw Error("disabled native lookup");
    },
  });
  assert.equal(disabled.snapshot().status, "disabled");
  await disabled.dispose();
  await assert.rejects(
    createHarmonyReleaseHost({
      ...f.options,
      getNative: () => {
        throw Error("must reject HTTP first");
      },
    }),
    /origin/,
  );
  const p = {
    ...f.policy,
    releaseOrigin: "https://release.example",
    trustedArtifactOrigins: ["https://release.example"],
  };
  const host = await createHarmonyReleaseHost({
    ...f.options,
    policy: p,
    getNative: (name) => {
      calls.push(name);
      return {
        FoundationFiles: f.files,
        FoundationSecurity: f.security,
        FoundationNetwork: f.network,
      }[name];
    },
  });
  assert.deepEqual(calls, [
    "FoundationFiles",
    "FoundationSecurity",
    "FoundationNetwork",
  ]);
  assert.equal(host.snapshot().status, "idle");
  assert.equal(f.state.requests, 0);
  await host.dispose();
});
