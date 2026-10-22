import { canonicalJson } from "../../foundation-module-runtime/src/index.ts";
import type {
  SignedArtifact,
  Signature,
  HostCompatibility,
  ArtifactManifest,
} from "../../foundation-module-runtime/src/index.ts";
export type Scope = {
  appId: string;
  environment: "development" | "staging" | "production";
  channel: string;
};
export type Spec = {
  schemaVersion: 1;
  buildSource: string;
  variants: Record<
    string,
    {
      runtimeId: string;
      host: HostCompatibility;
      artifacts: Record<string, string>;
    }
  >;
};
export type DownloadArtifact = SignedArtifact & {
  baseUrl: string;
  headers: { Authorization: string };
};
export type Decision = {
  schemaVersion: 1;
  appId: string;
  environment: string;
  channel: string;
  generation: number;
  releaseId: string;
  platform: string;
  runtimeId: string;
  spec: Spec;
  releaseSignature: Signature;
  issuedAt: number;
  expiresAt: number;
  artifacts: DownloadArtifact[];
};
export type CachedCombo = {
  schemaVersion: 1;
  appId: string;
  environment: string;
  channel: string;
  generation: number;
  releaseId: string;
  platform: string;
  runtimeId: string;
  spec: Spec;
  releaseSignature: Signature;
  artifacts: SignedArtifact[];
};
export type Verifier = {
  verify(input: { payload: string; signature: Signature }): Promise<boolean>;
};
export type ValidationOptions = {
  scope: Scope;
  host: HostCompatibility;
  releaseVerifier: Verifier;
  artifactVerifier: Verifier;
  validateManifest: (
    input: unknown,
    host: HostCompatibility,
  ) => ArtifactManifest | Promise<ArtifactManifest>;
  digest: (text: string) => Promise<string>;
  trustedOrigins: string[];
  allowHttp?: boolean;
  now?: () => number;
  maxTtlMs?: number;
};
export class ReleaseError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "ReleaseError";
    this.code = code;
  }
}
export function fail(code: string): never {
  throw new ReleaseError(code);
}
export function object(
  value: any,
  required: string[],
  optional: string[] = [],
): void {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    required.some((k) => !Object.hasOwn(value, k)) ||
    Object.keys(value).some((k) => ![...required, ...optional].includes(k))
  )
    fail("invalid-schema");
}
function text(value: unknown) {
  if (
    typeof value !== "string" ||
    !value.length ||
    value.length > 1024 ||
    /[\x00-\x1f]/.test(value)
  )
    fail("invalid-text");
}
function identifier(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)
  )
    fail("invalid-identifier");
}
function signature(value: Signature) {
  object(value, ["algorithm", "keyId", "value"]);
  identifier(value.keyId);
  if (
    value.algorithm !== "ecdsa-p256-sha256" ||
    typeof value.value !== "string" ||
    value.value.length > 128 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value.value)
  )
    fail("invalid-signature");
}
function artifactId(value: unknown) {
  if (typeof value !== "string" || !/^sha256:[a-f0-9]{64}$/.test(value))
    fail("invalid-artifact-id");
}
function specShape(spec: Spec) {
  object(spec, ["schemaVersion", "buildSource", "variants"]);
  if (spec.schemaVersion !== 1) fail("invalid-spec");
  text(spec.buildSource);
  const platforms = Object.keys(spec.variants ?? {});
  if (
    !platforms.length ||
    platforms.some((p) => !["android", "ios", "harmony"].includes(p))
  )
    fail("invalid-variants");
  for (const p of platforms) {
    const v = spec.variants[p];
    object(v, ["runtimeId", "host", "artifacts"]);
    object(
      v.host,
      [
        "platform",
        "runtimeId",
        "engineId",
        "bundleFormat",
        "runtimeScope",
        "basePackageFingerprint",
        "sdkVersion",
        "sdkCapabilities",
      ],
      ["osApi", "modules"],
    );
    if (
      v.runtimeId !== v.host.runtimeId ||
      v.host.platform !== p ||
      v.host.runtimeScope !== "build-inputs"
    )
      fail("invalid-variant-host");
    for (const k of [
      "runtimeId",
      "engineId",
      "bundleFormat",
      "basePackageFingerprint",
      "sdkVersion",
    ] as const)
      text(v.host[k]);
    if (
      !/^[a-f0-9]{64}$/.test(v.host.basePackageFingerprint) ||
      !/^\d+\.\d+\.\d+$/.test(v.host.sdkVersion) ||
      !["repack-federation-js", "metro-js", "hermes-bytecode"].includes(
        v.host.bundleFormat,
      ) ||
      (v.host.osApi !== undefined &&
        (!Number.isSafeInteger(v.host.osApi) || v.host.osApi < 0))
    )
      fail("invalid-variant-host");
    if (
      !Array.isArray(v.host.sdkCapabilities) ||
      v.host.sdkCapabilities.length > 128 ||
      v.host.sdkCapabilities.some(
        (c) => typeof c !== "string" || c.length > 128,
      )
    )
      fail("invalid-variant-host");
    if (
      !v.artifacts ||
      typeof v.artifacts !== "object" ||
      Array.isArray(v.artifacts) ||
      !Object.keys(v.artifacts).length ||
      Object.keys(v.artifacts).length > 256
    )
      fail("invalid-artifact-set");
    for (const [module, id] of Object.entries(v.artifacts)) {
      identifier(module);
      artifactId(id);
    }
  }
}
export function createReleaseValidator(options: ValidationOptions) {
  const verifiedDecisions = new WeakSet<object>();
  const origins = new Set(options.trustedOrigins);
  if (!origins.size) fail("trusted-origin-required");
  for (const origin of origins) {
    const url = new URL(origin);
    if (
      url.origin !== origin ||
      url.username ||
      url.password ||
      (!options.allowHttp && url.protocol !== "https:") ||
      !["http:", "https:"].includes(url.protocol)
    )
      fail("invalid-trusted-origin");
  }
  const scope = { ...options.scope },
    host = JSON.parse(JSON.stringify(options.host)) as HostCompatibility;
  async function verifyCombo(combo: CachedCombo) {
    object(combo, [
      "schemaVersion",
      "appId",
      "environment",
      "channel",
      "generation",
      "releaseId",
      "platform",
      "runtimeId",
      "spec",
      "releaseSignature",
      "artifacts",
    ]);
    if (
      combo.schemaVersion !== 1 ||
      combo.appId !== scope.appId ||
      combo.environment !== scope.environment ||
      combo.channel !== scope.channel ||
      combo.platform !== host.platform ||
      combo.runtimeId !== host.runtimeId
    )
      fail("scope-mismatch");
    if (
      !Number.isSafeInteger(combo.generation) ||
      combo.generation < 1 ||
      !/^r-[a-f0-9]{64}$/.test(combo.releaseId)
    )
      fail("invalid-generation");
    specShape(combo.spec);
    if (
      `r-${await options.digest(canonicalJson(combo.spec))}` !== combo.releaseId
    )
      fail("release-id-mismatch");
    signature(combo.releaseSignature);
    const signed = {
      schemaVersion: 1,
      appId: scope.appId,
      environment: scope.environment,
      releaseId: combo.releaseId,
      spec: combo.spec,
    };
    if (
      !(await options.releaseVerifier.verify({
        payload: canonicalJson(signed),
        signature: combo.releaseSignature,
      }))
    )
      fail("release-signature");
    const variant = combo.spec.variants[host.platform];
    if (!variant || variant.runtimeId !== host.runtimeId)
      fail("runtime-mismatch");
    for (const key of [
      "engineId",
      "bundleFormat",
      "basePackageFingerprint",
      "sdkVersion",
    ] as const)
      if (variant.host[key] !== host[key]) fail("host-mismatch");
    if (
      variant.host.sdkCapabilities.some(
        (capability) => !host.sdkCapabilities.includes(capability),
      )
    )
      fail("host-capability-mismatch");
    if (
      !Array.isArray(combo.artifacts) ||
      combo.artifacts.length !== Object.keys(variant.artifacts).length
    )
      fail("artifact-set-mismatch");
    const modules: Record<string, string> = Object.create(null);
    for (const a of combo.artifacts) {
      object(a, ["manifest", "signature"]);
      const m = a.manifest;
      if (
        !m ||
        Object.hasOwn(modules, m.moduleId) ||
        variant.artifacts[m.moduleId] !== m.artifactId
      )
        fail("artifact-set-mismatch");
      modules[m.moduleId] = m.moduleVersion;
    }
    const seen = new Map<string, ArtifactManifest>();
    for (const a of combo.artifacts) {
      signature(a.signature);
      const manifest = await options.validateManifest(a.manifest, {
        ...host,
        modules,
      });
      if (
        !(await options.artifactVerifier.verify({
          payload: canonicalJson(manifest),
          signature: a.signature,
        }))
      )
        fail("artifact-signature");
      seen.set(manifest.moduleId, manifest);
    }
    const visiting = new Set<string>(),
      done = new Set<string>();
    function visit(id: string) {
      if (done.has(id)) return;
      if (visiting.has(id)) fail("dependency-cycle");
      visiting.add(id);
      const m = seen.get(id);
      if (!m) fail("missing-dependency");
      for (const [dep, version] of Object.entries(m.dependencies)) {
        if (modules[dep] !== version) fail("dependency-version");
        visit(dep);
      }
      visiting.delete(id);
      done.add(id);
    }
    for (const id of seen.keys()) visit(id);
    return combo;
  }
  async function validate(
    input: unknown,
    minimumGeneration = 0,
  ): Promise<{ combo: CachedCombo; decision: Decision }> {
    // Snapshot network input to prevent mutation after signature verification.
    let envelope: any;
    try {
      const serialized = JSON.stringify(input);
      if (!serialized || serialized.length > 4 * 1024 * 1024)
        fail("decision-too-large");
      envelope = JSON.parse(serialized);
    } catch {
      fail("invalid-envelope");
    }
    object(envelope, ["payload", "signature"]);
    const p = envelope.payload as Decision;
    object(p, [
      "schemaVersion",
      "appId",
      "environment",
      "channel",
      "generation",
      "releaseId",
      "platform",
      "runtimeId",
      "spec",
      "releaseSignature",
      "issuedAt",
      "expiresAt",
      "artifacts",
    ]);
    signature(envelope.signature);
    if (
      !(await options.releaseVerifier.verify({
        payload: canonicalJson(p),
        signature: envelope.signature,
      }))
    )
      fail("decision-signature");
    const now = (options.now ?? Date.now)();
    if (
      !Number.isSafeInteger(p.issuedAt) ||
      !Number.isSafeInteger(p.expiresAt) ||
      p.issuedAt > now + 30000 ||
      p.expiresAt <= now ||
      p.expiresAt <= p.issuedAt ||
      p.expiresAt - p.issuedAt > (options.maxTtlMs ?? 300000)
    )
      fail("decision-expired");
    if (
      !Number.isSafeInteger(minimumGeneration) ||
      minimumGeneration < 0 ||
      p.generation < minimumGeneration
    )
      fail("stale-generation");
    if (!Array.isArray(p.artifacts)) fail("artifact-set-mismatch");
    for (const a of p.artifacts) {
      object(a, ["manifest", "signature", "baseUrl", "headers"]);
      object(a.headers, ["Authorization"]);
      if (
        typeof a.headers.Authorization !== "string" ||
        !/^Bearer [A-Za-z0-9._~-]{16,1024}$/.test(a.headers.Authorization)
      )
        fail("invalid-download-grant");
      const url = new URL(a.baseUrl);
      if (
        !origins.has(url.origin) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        url.pathname !== `/v1/blobs/${scope.appId}/${a.manifest?.artifactId}`
      )
        fail("untrusted-artifact-url");
    }
    const { issuedAt: _issued, expiresAt: _expires, artifacts, ...rest } = p;
    const combo: CachedCombo = {
      ...rest,
      artifacts: artifacts.map(({ manifest, signature }) => ({
        manifest,
        signature,
      })),
    };
    await verifyCombo(combo);
    verifiedDecisions.add(p);
    const freeze = (value: any) => {
      if (value && typeof value === "object" && !Object.isFrozen(value)) {
        Object.freeze(value);
        for (const nested of Object.values(value)) freeze(nested);
      }
    };
    freeze(p);
    freeze(combo);
    return { combo, decision: p };
  }
  return {
    validate,
    verifyCached: verifyCombo,
    downloadRequest(
      decision: Decision,
      artifact: DownloadArtifact,
      filePath: string,
    ) {
      if (!verifiedDecisions.has(decision)) fail("unverified-decision");
      if (decision.expiresAt <= (options.now ?? Date.now)())
        fail("download-grant-expired");
      if (
        !decision.artifacts.includes(artifact) ||
        !artifact.manifest.files.some((f) => f.path === filePath)
      )
        fail("file-not-in-decision");
      return {
        url: `${artifact.baseUrl}?path=${encodeURIComponent(filePath)}`,
        headers: { Authorization: artifact.headers.Authorization },
      };
    },
  };
}
export type ReleaseValidator = ReturnType<typeof createReleaseValidator>;
