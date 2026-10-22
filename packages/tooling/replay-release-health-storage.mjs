import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { createHash, createHmac, createPublicKey, verify } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NativeComboStorage } from "../foundation-release-runtime/src/native-storage.ts";
import { createReleaseValidator } from "../foundation-release-runtime/src/validator.ts";
import { createPortableManifestValidator } from "../foundation-module-runtime/src/portable-validator.ts";
import { canonicalJson } from "../foundation-module-runtime/src/index.ts";
import { NodeModuleStorage } from "../foundation-module-runtime/src/node.ts";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const directory = path.join(
  root,
  "artifacts/p1-batch13-health-initial-failure",
);
const original = await readFile(
  path.join(directory, "android-combo.raw.json"),
  "utf8",
);
const boot = JSON.parse(
  JSON.parse(
    await readFile(path.join(directory, "android-boot.raw.json"), "utf8"),
  ).payload,
);
const before = JSON.parse(original).state,
  proof = boot.healthCommit,
  combo = before.records[proof.releaseId];
const scope = {
  appId: combo.appId,
  environment: combo.environment,
  channel: combo.channel,
};
const fixture = JSON.parse(
  await readFile(
    path.join(root, "apps/mobile/src/foundation/releaseFixture.json"),
    "utf8",
  ),
);
const digest = async (text) => createHash("sha256").update(text).digest("hex");
const verifier = (keys) => ({
  verify: async ({ payload, signature }) => {
    const key = keys[signature.keyId];
    return (
      Boolean(key) &&
      verify(
        "sha256",
        Buffer.from(payload),
        createPublicKey({
          key: Buffer.from(key, "base64"),
          format: "der",
          type: "spki",
        }),
        Buffer.from(signature.value, "base64"),
      )
    );
  },
});
const validator = createReleaseValidator({
  scope,
  host: combo.spec.variants.android.host,
  releaseVerifier: verifier(fixture.releasePublicKeys),
  artifactVerifier: verifier(fixture.artifactPublicKeys),
  digest,
  validateManifest: createPortableManifestValidator(digest),
  allowHttp: true,
  trustedOrigins: [fixture.origin],
});
await validator.verifyCached(combo);
// Deliberate host-fixture MAC: device secrets are never exported, and original raw evidence is untouched.
const integrity = {
  seal: async (text) =>
    createHmac("sha256", "explicit-isolated-replay-fixture-key")
      .update(text)
      .digest("hex"),
  verify: async (text, tag) => tag === (await integrity.seal(text)),
};
const temporary = await mkdtemp(
  path.join(tmpdir(), "health-native-storage-replay-"),
);
const files = new NodeModuleStorage(temporary);
let held,
  release,
  sequence = 0;
const binding = {
  acquireModuleLock: async () => {
    let acquired;
    const ready = new Promise((r) => (acquired = r)),
      wait = new Promise((r) => (release = r));
    held = files.withExclusiveLock(async () => {
      acquired();
      await wait;
    });
    await ready;
    return String(++sequence);
  },
  releaseModuleLock: async () => {
    release();
    await held;
  },
  readText: (p) => files.readText(p),
  writeTextAtomic: (p, text) => files.writeTextAtomic(p, text),
};
try {
  const storage = await NativeComboStorage.create(binding, {
    scope,
    digest,
    integrity,
  });
  await files.writeTextAtomic(
    storage.path,
    JSON.stringify({
      state: before,
      seal: await integrity.seal(canonicalJson(before)),
    }),
  );
  const after = {
    ...before,
    revision: before.revision + 1,
    previous: before.current,
    current: proof.releaseId,
    candidate: null,
    launching: null,
    healthCommit: { ...proof, status: "pending" },
  };
  let committed = false,
    errorCode;
  try {
    committed = await storage.compareAndSwap(before.revision, {
      state: after,
      seal: await integrity.seal(canonicalJson(after)),
    });
  } catch (e) {
    errorCode = e.code ?? e.message;
  }
  const persisted = (await storage.read()).state;
  const report = {
    schemaVersion: 1,
    actualExportedState: true,
    originalComboSha256: await digest(original),
    nativeMACVerifiedExternally: false,
    hostFixtureMACResealed: true,
    realNativeComboStorage: true,
    realFSAndOSLock: true,
    signedTargetComboVerified: true,
    releaseId: proof.releaseId,
    generation: proof.generation,
    committed,
    errorCode,
    sharedMarkerPersisted: persisted.healthCommit?.id === proof.id,
    originalDeviceEvidenceModified: false,
  };
  const output =
    process.argv[2] ?? "artifacts/p1-batch13-health-storage-replay.json";
  if (!/^artifacts\/[a-z0-9._-]+\.json$/.test(output))
    throw Error("replay-output-rejected");
  await writeFile(
    path.join(root, output),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify(report));
} finally {
  await rm(temporary, { recursive: true, force: true });
}
