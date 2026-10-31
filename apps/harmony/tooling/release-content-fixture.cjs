// Test-only content inputs. Real independent P256 release/artifact key pairs and
// signatures; no native owner, Boot, execution or health grant is produced.
const crypto = require("node:crypto");
module.exports = function signedContentFixture(plan) {
  const canonical = plan.releaseCanonical,
    hash = (s) => crypto.createHash("sha256").update(s).digest("hex"),
    copy = (v) => JSON.parse(JSON.stringify(v));
  function fixture() {
    const release = crypto.generateKeyPairSync("ec", {
        namedCurve: "prime256v1",
      }),
      artifact = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" }),
      pub = (p) =>
        p.publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const config = {
      enabled: true,
      scope: {
        appId: "foundation-b2a-test",
        environment: "development",
        channel: "internal",
      },
      host: {
        platform: "harmony",
        engineId: "hermes-rnoh-0.84.4",
        bundleFormat: "metro-js",
        runtimeId: "harmony:sha256:" + "a".repeat(64),
        runtimeScope: "build-inputs",
        basePackageFingerprint: "b".repeat(64),
        sdkVersion: "1.0.0",
        sdkCapabilities: ["network"],
        osApi: 24,
      },
      releasePublicKeys: { release: pub(release) },
      artifactPublicKeys: { artifact: pub(artifact) },
    };
    const layout = {
      schemaVersion: 1,
      base: "release/base.bundle.js",
      modules: ["a", "b"].map((moduleId, i) => ({
        moduleId,
        entry: "entry.js",
        dependsOn: i ? ["a"] : [],
        imagePath: "image.png",
        fontPath: "font.ttf",
      })),
    };
    const sign = (p, pair, keyId) => ({
      algorithm: "ecdsa-p256-sha256",
      keyId,
      value: crypto
        .sign("sha256", Buffer.from(canonical(p)), pair.privateKey)
        .toString("base64"),
    });
    const artifacts = ["a", "b"].map((moduleId, i) => {
      const m = {
        schemaVersion: 1,
        moduleId,
        moduleVersion: "1.0.0",
        buildId: "b2a-host",
        platform: "harmony",
        engineId: config.host.engineId,
        bundleFormat: "metro-js",
        runtimeId: config.host.runtimeId,
        runtimeScope: "build-inputs",
        basePackageFingerprint: config.host.basePackageFingerprint,
        sdkVersionRange: "^1.0.0",
        sdkCapabilities: ["network"],
        routes: ["/module-" + moduleId],
        entry: "entry.js",
        dependencies: i ? { a: "1.0.0" } : {},
        osApiRange: { min: 23, max: 30 },
        files: ["entry.js", "image.png", "font.ttf"].map((p) => ({
          path: p,
          size: 4,
          sha256: hash(moduleId + "/" + p),
        })),
      };
      m.artifactId = "sha256:" + hash(canonical(m));
      return { manifest: m, signature: sign(m, artifact, "artifact") };
    });
    const spec = {
      schemaVersion: 1,
      buildSource: "b2a-ci",
      variants: {
        harmony: {
          runtimeId: config.host.runtimeId,
          host: copy(config.host),
          artifacts: Object.fromEntries(
            artifacts.map((a) => [a.manifest.moduleId, a.manifest.artifactId]),
          ),
        },
      },
    };
    const combo = {
      schemaVersion: 1,
      ...config.scope,
      generation: 3,
      releaseId: "r-" + hash(canonical(spec)),
      platform: "harmony",
      runtimeId: config.host.runtimeId,
      spec,
      releaseSignature: null,
      artifacts,
    };
    function resign() {
      for (const a of combo.artifacts) {
        const { artifactId, ...unsigned } = a.manifest;
        a.manifest.artifactId = "sha256:" + hash(canonical(unsigned));
        a.signature = sign(a.manifest, artifact, "artifact");
      }
      combo.spec.variants.harmony.artifacts = Object.fromEntries(
        combo.artifacts.map((a) => [
          a.manifest.moduleId,
          a.manifest.artifactId,
        ]),
      );
      combo.releaseId = "r-" + hash(canonical(combo.spec));
      combo.releaseSignature = sign(
        {
          schemaVersion: 1,
          appId: combo.appId,
          environment: combo.environment,
          releaseId: combo.releaseId,
          spec: combo.spec,
        },
        release,
        "release",
      );
    }
    resign();
    let alive = true,
      checks = 0,
      cryptoCalls = 0;
    const guard = () => {
      checks++;
      if (!alive) throw Error("E_STALE_REALM");
    };
    const nativeCrypto = {
      sha256: async (text) => {
        cryptoCalls++;
        return hash(text);
      },
      verify: async (i) => {
        cryptoCalls++;
        return crypto.verify(
          "sha256",
          Buffer.from(i.payload),
          {
            key: Buffer.from(i.publicKey, "base64"),
            type: "spki",
            format: "der",
          },
          Buffer.from(i.signature, "base64"),
        );
      },
    };
    function input(realmId = "native-epoch") {
      return {
        scopeKey: hash(canonical(config.scope)),
        ticket: {
          id: "native-launch",
          realmId,
          releaseId: combo.releaseId,
          generation: combo.generation,
          revision: 2,
          moduleIds: ["a", "b"],
        },
      };
    }
    function envelope(i = input()) {
      return {
        seal: "explicit-host-local-ledger-port",
        state: {
          revision: 2,
          launching: i.ticket,
          current: null,
          previous: null,
          records: { [combo.releaseId]: combo },
        },
      };
    }
    return {
      config,
      combo,
      layout,
      nativeCrypto,
      guard,
      input,
      envelope,
      resign,
      checks: () => checks,
      cryptoCalls: () => cryptoCalls,
      revoke: () => {
        alive = false;
      },
    };
  }
  return fixture();
};
