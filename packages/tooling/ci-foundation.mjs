#!/usr/bin/env node
/** Self-hosted CI protocol. Site configuration is trusted executable policy. */
import fs from "node:fs";
import path from "node:path";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
} from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { verifyIOSArchive, captureFrozenIPA } from "./ci-ios-artifact.mjs";
import {
  ciValidationPlan,
  runVerificationPlan,
} from "./foundation-verification-plan.mjs";
import {
  canonicalJson,
  validateArtifactManifest,
} from "@foundation/module-contracts";
export const platforms = ["android", "ios", "harmony"];
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const need = (ok, message) => {
  if (!ok) throw Error(message);
};
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
};
export function regular(base, relative) {
  need(
    typeof relative === "string" && relative && !path.isAbsolute(relative),
    "Relative file required",
  );
  const target = path.resolve(base, relative),
    rel = path.relative(base, target);
  need(
    rel && !rel.startsWith(".." + path.sep) && rel !== "..",
    "Path escapes root",
  );
  let cursor = base;
  for (const part of rel.split(path.sep)) {
    cursor = path.join(cursor, part);
    need(!fs.lstatSync(cursor).isSymbolicLink(), "Symlink forbidden");
  }
  need(fs.statSync(target).isFile(), "Regular file required");
  return target;
}
export function digestFile(base, relative) {
  const file = regular(base, relative);
  const bytes = fs.readFileSync(file);
  need(bytes.length > 0, "Empty artifact");
  return { path: relative, size: bytes.length, sha256: sha(bytes) };
}
export function sourceDigest(base = root) {
  const records = [];
  const excluded = new Set([
    "node_modules",
    "Pods",
    "build",
    ".cxx",
    ".hvigor",
    ".git",
    "oh_modules",
    "native-deps",
    "research",
    "dist",
    "coverage",
    "__pycache__",
    ".module-build",
    ".gradle",
    "rawfile",
    "xcuserdata",
    ".debug-fixture-v1",
    ".debug-fixture-v2",
    ".debug-fixture-v3",
    ".debug-fixture-v4",
    ".debug-fixture-v5",
    ".debug-fixture-v6",
    ".debug-fixture-v7",
  ]);
  // These locations are deliberately outside the source contract. Never open
  // environment files or signing credentials while computing a cache identity.
  const sensitive = (name) =>
    /^(?:\.env(?:\..*)?|credentials(?:[._-].*)?|secrets?(?:[._-].*)?|signing(?:[._-].*)?)$/i.test(
      name,
    ) ||
    /\.(?:keystore|jks|p12|pfx|p8|pem|key|cer|provisionprofile|mobileprovision)$/i.test(
      name,
    );
  function optionalStat(relative) {
    let current = base;
    const parts = relative.split("/");
    for (let index = 0; index < parts.length; index++) {
      current = path.join(current, parts[index]);
      let stat;
      try {
        stat = fs.lstatSync(current);
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
      need(!stat.isSymbolicLink(), "Source symlink forbidden: " + relative);
      if (index === parts.length - 1) return stat;
      need(
        stat.isDirectory(),
        "Source ancestor must be directory: " + relative,
      );
    }
  }
  function walk(relative) {
    const file = path.join(base, relative),
      stat = fs.lstatSync(file);
    need(!stat.isSymbolicLink(), "Source symlink forbidden: " + relative);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(file).sort()) {
        if (sensitive(name)) continue;
        if (name === "rawfile") {
          // Generated bundles/images stay outside the source identity. Authored
          // native font resources must invalidate cached validation receipts.
          const raw = path.join(relative, name);
          const rawStat = fs.lstatSync(path.join(base, raw));
          need(!rawStat.isSymbolicLink(), "Source symlink forbidden: " + raw);
          if (rawStat.isDirectory()) {
            const fonts = path.join(raw, "fonts");
            let present = false;
            try {
              fs.lstatSync(path.join(base, fonts));
              present = true;
            } catch (error) {
              if (error.code !== "ENOENT") throw error;
            }
            if (present) walk(fonts);
          }
        } else if (!excluded.has(name) && !name.startsWith(".debug-fixture-"))
          walk(path.join(relative, name));
      }
    } else {
      need(stat.isFile(), "Source regular file required: " + relative);
      records.push({
        path: relative.split(path.sep).join("/"),
        sha256: sha(fs.readFileSync(file)),
      });
    }
  }
  for (const relative of [
    "packages",
    "tests/native/mobile-host",
    "tests/contracts/protocol-vectors",
    "tests/consumers",
    "services",
    "modules",
    "ci",
    "ops",
    "apps/release-console",
    "apps/mobile/src",
    "apps/mobile/scripts",
    "apps/mobile/plugins",
    "apps/mobile/runtime",
    "apps/mobile/android",
    "apps/mobile/ios",
    "apps/harmony/harmony",
    "apps/harmony/modules",
    "apps/harmony/tooling",
  ]) {
    const stat = optionalStat(relative);
    if (stat) {
      need(stat.isDirectory(), "Source directory required: " + relative);
      walk(relative);
    }
  }
  // Explicit app-root inputs, rather than a recursive walk of either app root.
  for (const relative of [
    "package.json",
    ".dockerignore",
    "apps/mobile/index.js",
    "apps/mobile/index.d.ts",
    "apps/mobile/app.json",
    "apps/mobile/host-modules.json",
    "apps/mobile/module-host-acceptance.json",
    "apps/mobile/index.module-acceptance.js",
    "apps/mobile/tsconfig.json",
    "apps/mobile/jest.config.js",
    "apps/mobile/jest.setup.js",
    "apps/mobile/eslint.config.mjs",
    "apps/mobile/react-native.config.js",
    "apps/mobile/metro.config.js",
    "apps/mobile/Gemfile",
    "apps/mobile/.prettierrc.mjs",
    "apps/mobile/.watchmanconfig",
    "apps/harmony/release/release-host-config.json",
    "apps/harmony/release/release-control-config.json",
    "apps/harmony/release/base.js",
    "apps/harmony/release/module-a.js",
    "apps/harmony/release/module-b.js",
    "apps/harmony/release/metro-layout.json",
    "apps/harmony/metro.release.config.js",
    "apps/harmony/BootHost.js",
    "apps/harmony/HostServices.js",
    "apps/harmony/NativeDiagnostics.js",
    "apps/harmony/index.js",
    "apps/harmony/babel.config.js",
    "apps/harmony/metro.config.js",
    "apps/harmony/build-unsigned.sh",
    "apps/harmony/verify-artifact.py",
  ]) {
    const stat = optionalStat(relative);
    if (stat) {
      need(stat.isFile(), "Source regular file required: " + relative);
      walk(relative);
    }
  }
  for (const relative of [
    ...lockFiles,
    "apps/mobile/package.json",
    "apps/mobile/rspack.config.mjs",
    "apps/mobile/babel.config.js",
    "apps/harmony/package.json",
    "apps/harmony/metro.modules.config.js",
  ])
    records.push(digestFile(base, relative));
  return sha(canonicalJson(records));
}
export const lockFiles = [
  "apps/mobile/yarn.lock",
  "apps/mobile/Gemfile.lock",
  "apps/mobile/ios/Podfile.lock",
  "apps/harmony/package-lock.json",
  "apps/harmony/harmony/oh-package-lock.json5",
  "apps/harmony/harmony/entry/oh-package-lock.json5",
];
const locks = (base) =>
  Object.fromEntries(lockFiles.map((f) => [f, digestFile(base, f).sha256]));
function secret(file) {
  const st = fs.lstatSync(file);
  need(
    st.isFile() && !st.isSymbolicLink() && (st.mode & 0o077) === 0,
    "Secret must be owner-only regular file",
  );
  return fs.readFileSync(file, "utf8").trim();
}
export function assertScope(scope) {
  need(
    scope &&
      ["appId", "environment", "channel", "runId"].every(
        (k) =>
          typeof scope[k] === "string" &&
          /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(scope[k]),
      ),
    "Invalid CI scope",
  );
  return scope;
}
export function verifyEvidence(
  envelope,
  trust,
  expected,
  filesRoot,
  now = Date.now(),
) {
  const p = envelope?.payload;
  need(
    p?.schemaVersion === 1 &&
      p.kind === "device" &&
      p.status === "passed" &&
      p.distribution === "release",
    "Release requires passed physical-device evidence",
  );
  need(
    platforms.includes(p.platform) && p.platform === expected.platform,
    "Evidence platform mismatch",
  );
  for (const name of [
    "appId",
    "environment",
    "channel",
    "runId",
    "sourceDigest",
    "runtimeId",
    "buildId",
    "archiveDigest",
    "binaryAppId",
  ])
    need(p[name] === expected[name], `Evidence ${name} mismatch`);
  need(
    typeof p.deviceIdHash === "string" && /^[a-f0-9]{64}$/.test(p.deviceIdHash),
    "Device identity hash required",
  );
  need(
    Number.isSafeInteger(p.observedAt) &&
      p.observedAt <= now + 30000 &&
      now - p.observedAt <= 86400000,
    "Stale or future device evidence",
  );
  need(
    typeof envelope.keyId === "string" && trust[envelope.keyId],
    "Untrusted device signer",
  );
  const key = createPublicKey(trust[envelope.keyId]);
  need(key.asymmetricKeyType === "ed25519", "Device signer must be Ed25519");
  need(
    verify(
      null,
      Buffer.from(canonicalJson(p)),
      key,
      Buffer.from(envelope.signature ?? "", "base64"),
    ),
    "Device evidence signature invalid",
  );
  need(
    Array.isArray(p.modules) &&
      p.modules.length >= 2 &&
      p.modules.every(
        (m) =>
          /^sha256:[a-f0-9]{64}$/.test(m.artifactId) &&
          typeof m.buildId === "string",
      ),
    "Module exercise identities required",
  );
  need(
    Array.isArray(p.checks) &&
      [
        "install",
        "cold-start",
        "native-bridge",
        "module-a",
        "module-b",
        "rollback",
        "logout-cleanup",
      ].every((k) => p.checks.includes(k)),
    "Incomplete device acceptance",
  );
  need(
    Array.isArray(p.files) && p.files.length >= 2,
    "Raw runtime evidence files required",
  );
  for (const file of p.files)
    need(
      canonicalJson(digestFile(filesRoot, file.path)) === canonicalJson(file),
      "Runtime evidence file mismatch",
    );
  return p;
}
function command(argv, cwd, log, env = {}) {
  need(
    Array.isArray(argv) &&
      argv.length &&
      argv.every((x) => typeof x === "string" && !/[\x00\r\n]/.test(x)),
    "Executable argv required",
  );
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const fd = fs.openSync(log, "wx", 0o600);
  try {
    const result = spawnSync(argv[0], argv.slice(1), {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["ignore", fd, fd],
      timeout: 90 * 60 * 1000,
    });
    need(
      !result.error && result.status === 0,
      "CI command failed; inspect " + log,
    );
  } finally {
    fs.closeSync(fd);
  }
}
export function plan(config) {
  assertScope(config.scope);
  return {
    schemaVersion: 1,
    scope: config.scope,
    stages: [
      "install",
      "validate",
      "build:android",
      "build:ios",
      "build:harmony",
      "archive",
      "gate",
      "upload",
      "promote",
    ],
    platforms: platforms.map((platform) => ({
      platform,
      modules: platform === "harmony" ? "Metro base/A/B" : "Re.Pack A/B",
      nativeAdapterConfigured: Array.isArray(
        config.platforms?.[platform]?.buildHost,
      ),
      requires: [
        "release-signature-verification",
        "native-binary",
        "symbols",
        "source-maps",
        "signed-device-evidence",
      ],
    })),
    defaultPromotion: "denied-until-all-device-gates-pass",
  };
}
function checkReceipt(config, stage, base = root) {
  const out = path.resolve(config.outputDirectory),
    receipt = read(path.join(out, stage + ".json"));
  need(
    canonicalJson(receipt.scope) === canonicalJson(config.scope),
    "Receipt scope mismatch",
  );
  need(
    receipt.sourceDigest === sourceDigest(base),
    "Source changed after receipt",
  );
  need(
    receipt.configDigest === sha(canonicalJson(config)),
    "CI policy changed after receipt",
  );
  return receipt;
}
function stamp(config, stage, value, base = root, expectedSource) {
  const currentSource = sourceDigest(base);
  need(
    !expectedSource || expectedSource === currentSource,
    "Source changed while stage was running",
  );
  const result = {
    schemaVersion: 1,
    scope: config.scope,
    sourceDigest: currentSource,
    configDigest: sha(canonicalJson(config)),
    stage,
    completedAt: Date.now(),
    ...value,
  };
  write(
    path.join(path.resolve(config.outputDirectory), stage + ".json"),
    result,
  );
  return result;
}
function checkIOSBinding(config, out, native) {
  const actual = verifyIOSArchive(out, native, config.platforms?.ios);
  need(
    canonicalJson(actual) === canonicalJson(native.iosCandidateSigning),
    "Archived iOS candidate signing binding changed or missing",
  );
}
export async function run(stage, config, base = root) {
  assertScope(config.scope);
  need(Number(process.versions.node.split(".")[0]) === 24, "Node 24 required");
  const out = path.resolve(config.outputDirectory);
  const outputRelative = path.relative(base, out);
  need(
    outputRelative === ".." || outputRelative.startsWith(".." + path.sep),
    "Output must be outside checkout",
  );
  if (stage === "plan") return plan(config);
  fs.mkdirSync(out, { recursive: true, mode: 0o700 });
  const outStat = fs.lstatSync(out);
  need(
    outStat.isDirectory() &&
      !outStat.isSymbolicLink() &&
      (outStat.mode & 0o077) === 0,
    "Archive directory must be private and not a symlink",
  );
  const physicalRelative = path.relative(
    fs.realpathSync(base),
    fs.realpathSync(out),
  );
  need(
    physicalRelative === ".." || physicalRelative.startsWith(".." + path.sep),
    "Physical output must be outside checkout",
  );
  if (
    fs.existsSync(path.join(out, stage + ".json")) &&
    !["gate", "upload", "promote"].includes(stage)
  ) {
    const receipt = checkReceipt(config, stage, base);
    if (stage === "build:ios") checkIOSBinding(config, out, receipt.native);
    if (stage === "archive") {
      const envelope = read(path.join(out, "archive-envelope.json"));
      need(
        sha(canonicalJson(envelope)) === receipt.archiveDigest,
        "Archive changed",
      );
      checkIOSBinding(config, out, envelope.payload.platforms.ios);
    }
    return receipt;
  }
  const startedSource = sourceDigest(base);
  const finish = (value) => stamp(config, stage, value, base, startedSource);
  if (stage === "install") {
    need(Array.isArray(config.installOhpm), "Frozen OHPM adapter required");
    const before = locks(base);
    command(
      ["yarn", "install", "--frozen-lockfile", "--non-interactive"],
      path.join(base, "apps/mobile"),
      path.join(out, "install-mobile.log"),
    );
    command(
      ["npm", "ci", "--ignore-scripts"],
      path.join(base, "apps/harmony"),
      path.join(out, "install-harmony.log"),
    );
    command(
      ["bundle", "install", "--local"],
      path.join(base, "apps/mobile"),
      path.join(out, "install-ruby.log"),
      { BUNDLE_FROZEN: "true" },
    );
    command(
      ["bundle", "exec", "pod", "install", "--deployment"],
      path.join(base, "apps/mobile/ios"),
      path.join(out, "install-pods.log"),
      { BUNDLE_FROZEN: "true" },
    );
    need(Array.isArray(config.installOhpm), "Frozen OHPM adapter required");
    command(
      config.installOhpm,
      path.join(base, "apps/harmony/harmony"),
      path.join(out, "install-ohpm.log"),
    );
    need(
      canonicalJson(before) === canonicalJson(locks(base)),
      "Lockfile changed during frozen install",
    );
    return finish({ locks: before });
  }
  if (stage === "validate") {
    const { checks } = runVerificationPlan(ciValidationPlan(base), {
      logDirectory: out,
    });
    return finish({
      checks,
      locks: locks(base),
      releaseReady: false,
    });
  }
  if (stage.startsWith("build:")) {
    checkReceipt(config, "install", base);
    checkReceipt(config, "validate", base);
    const platform = stage.slice(6),
      target = config.platforms?.[platform];
    need(platforms.includes(platform) && target, "Platform config required");
    need(
      Array.isArray(target.buildHost) &&
        Array.isArray(target.verifySigning) &&
        Array.isArray(target.packageModules),
      "Explicit release signing build, verifier and module packager required",
    );
    const env = {
      FOUNDATION_CI_OUTPUT: out,
      FOUNDATION_CI_PLATFORM: platform,
      FOUNDATION_CI_SCOPE: canonicalJson(config.scope),
    };
    const buildHost = () =>
      command(
        target.buildHost,
        base,
        path.join(out, "build-host-" + platform + ".log"),
        env,
      );
    const buildModules = () =>
      command(
        platform === "harmony"
          ? ["sh", "tooling/build-modules.sh"]
          : [
              process.execPath,
              "packages/tooling/build-modules.mjs",
              "--platform",
              platform,
            ],
        platform === "harmony" ? path.join(base, "apps/harmony") : base,
        path.join(out, "build-modules-" + platform + ".log"),
        env,
      );
    // A/I module receipts capture actual host-generated codegen inputs. Harmony
    // instead embeds the generated Metro resources in its subsequently built HAP.
    if (platform === "harmony") {
      buildModules();
      buildHost();
    } else {
      buildHost();
      buildModules();
    }
    command(
      target.verifySigning,
      base,
      path.join(out, "verify-signing-" + platform + ".log"),
      env,
    );
    command(
      target.packageModules,
      base,
      path.join(out, "package-modules-" + platform + ".log"),
      env,
    );
    const native = read(path.join(out, platform + "-native.json"));
    need(
      native.platform === platform &&
        native.distribution === "release" &&
        native.signed === true &&
        native.debugCertificate === false &&
        native.simulator === false &&
        native.internalHost === false &&
        typeof target.binaryAppId === "string" &&
        native.binaryAppId === target.binaryAppId,
      "Native release verification failed",
    );
    need(
      typeof native.runtimeId === "string" &&
        new RegExp("^" + platform + ":sha256:[a-f0-9]{64}$").test(
          native.runtimeId,
        ) &&
        /^[A-Za-z0-9._-]+$/.test(native.buildId),
      "Native runtime/build evidence required",
    );
    for (const role of ["binary", "symbols", "sourceMap"])
      need(
        Array.isArray(native.files) &&
          native.files.some((f) => f.role === role),
        "Missing native " + role,
      );
    need(
      Array.isArray(native.modules) && native.modules.length >= 2,
      "Signed A/B modules required",
    );
    for (const module of native.modules) {
      const manifestFile = regular(out, module.envelopePath),
        m = read(manifestFile).manifest;
      validateArtifactManifest(m);
      need(
        m.platform === platform &&
          m.runtimeId === native.runtimeId &&
          m.artifactId === module.artifactId &&
          m.buildId === module.buildId,
        "Module/native binding mismatch",
      );
      const files = [
        digestFile(out, module.envelopePath),
        ...m.files.map((f) => {
          const relative = path.relative(
            out,
            path.join(path.dirname(manifestFile), f.path),
          );
          const actual = digestFile(out, relative);
          need(
            actual.sha256 === f.sha256 && actual.size === f.size,
            "Module content mismatch",
          );
          return actual;
        }),
      ];
      for (const f of files)
        need(
          native.files.some(
            (a) =>
              a.path === f.path && a.sha256 === f.sha256 && a.size === f.size,
          ),
          "Module bytes not in archive",
        );
    }
    for (const file of native.files)
      need(
        canonicalJson(digestFile(out, file.path)) ===
          canonicalJson({
            path: file.path,
            size: file.size,
            sha256: file.sha256,
          }),
        "Native artifact mismatch",
      );
    if (platform === "ios")
      native.iosCandidateSigning = verifyIOSArchive(out, native, target);
    return finish({ native });
  }
  if (stage === "archive") {
    const builds = platforms.map((p) =>
      checkReceipt(config, "build:" + p, base),
    );
    need(
      config.archiveKeyFile && config.archiveKeyId,
      "Separate archive signing key required",
    );
    const key = createPrivateKey(secret(config.archiveKeyFile));
    need(key.asymmetricKeyType === "ed25519", "Archive signer must be Ed25519");
    const payload = {
      schemaVersion: 1,
      scope: config.scope,
      sourceDigest: sourceDigest(base),
      releaseSpec: digestFile(out, config.release.specFile),
      platforms: Object.fromEntries(
        builds.map((b) => [b.native.platform, b.native]),
      ),
    };
    for (const native of Object.values(payload.platforms))
      for (const file of native.files)
        need(
          digestFile(out, file.path).sha256 === file.sha256,
          "Archive input changed",
        );
    checkIOSBinding(config, out, payload.platforms.ios);
    const envelope = {
      payload,
      keyId: config.archiveKeyId,
      signature: sign(null, Buffer.from(canonicalJson(payload)), key).toString(
        "base64",
      ),
    };
    write(path.join(out, "archive-envelope.json"), envelope);
    return finish({ archiveDigest: sha(canonicalJson(envelope)) });
  }
  if (stage === "gate") {
    const archive = checkReceipt(config, "archive", base),
      envelope = read(path.join(out, "archive-envelope.json"));
    need(
      sha(canonicalJson(envelope)) === archive.archiveDigest,
      "Archive changed",
    );
    need(
      canonicalJson(envelope.payload.scope) === canonicalJson(config.scope) &&
        envelope.payload.sourceDigest === archive.sourceDigest,
      "Archived scope/source mismatch",
    );
    need(
      canonicalJson(digestFile(out, envelope.payload.releaseSpec.path)) ===
        canonicalJson(envelope.payload.releaseSpec),
      "Release spec changed",
    );
    const key = createPublicKey(
      config.archivePublicKeys?.[envelope.keyId] ?? "",
    );
    need(
      key.asymmetricKeyType === "ed25519" &&
        verify(
          null,
          Buffer.from(canonicalJson(envelope.payload)),
          key,
          Buffer.from(envelope.signature, "base64"),
        ),
      "Archive signature invalid",
    );
    const gates = {};
    checkIOSBinding(config, out, envelope.payload.platforms.ios);
    for (const platform of platforms) {
      const native = envelope.payload.platforms[platform];
      for (const f of native.files)
        need(
          digestFile(out, f.path).sha256 === f.sha256,
          "Archived artifact changed",
        );
      gates[platform] = verifyEvidence(
        read(path.join(out, platform + "-device.json")),
        config.devicePublicKeys ?? {},
        {
          ...config.scope,
          platform,
          sourceDigest: archive.sourceDigest,
          runtimeId: native.runtimeId,
          buildId: native.buildId,
          binaryAppId: native.binaryAppId,
          archiveDigest: archive.archiveDigest,
        },
        out,
      );
      need(
        native.modules.every((m) =>
          gates[platform].modules.some(
            (g) => g.artifactId === m.artifactId && g.buildId === m.buildId,
          ),
        ),
        "Device did not exercise archived modules",
      );
    }
    if (fs.existsSync(path.join(out, "gate.json")))
      return checkReceipt(config, "gate", base);
    return finish({ archiveDigest: archive.archiveDigest, gates });
  }
  if (stage === "upload" || stage === "promote")
    return releaseStage(stage, config, base);
  throw Error("Unknown stage");
}
async function releaseStage(stage, config, base) {
  const gate = checkReceipt(config, "gate", base),
    out = path.resolve(config.outputDirectory),
    archive = read(path.join(out, "archive-envelope.json"));
  const archiveKey = createPublicKey(
    config.archivePublicKeys?.[archive.keyId] ?? "",
  );
  need(
    archiveKey.asymmetricKeyType === "ed25519" &&
      verify(
        null,
        Buffer.from(canonicalJson(archive.payload)),
        archiveKey,
        Buffer.from(archive.signature ?? "", "base64"),
      ),
    "Archive signature invalid",
  );
  need(
    canonicalJson(archive.payload.scope) === canonicalJson(config.scope) &&
      archive.payload.sourceDigest === gate.sourceDigest,
    "Archived scope/source mismatch",
  );
  need(
    sha(canonicalJson(archive)) === gate.archiveDigest,
    "Archive changed after gate",
  );
  need(
    archive.payload.releaseSpec?.path === config.release.specFile &&
      canonicalJson(digestFile(out, config.release.specFile)) ===
        canonicalJson(archive.payload.releaseSpec),
    "Release spec changed after signing",
  );
  for (const p of platforms) {
    const n = archive.payload.platforms[p];
    for (const f of n.files)
      need(
        digestFile(out, f.path).sha256 === f.sha256,
        "Release artifact changed",
      );
    const currentGate = verifyEvidence(
      read(path.join(out, p + "-device.json")),
      config.devicePublicKeys,
      {
        ...config.scope,
        platform: p,
        sourceDigest: gate.sourceDigest,
        runtimeId: n.runtimeId,
        buildId: n.buildId,
        binaryAppId: n.binaryAppId,
        archiveDigest: gate.archiveDigest,
      },
      out,
    );
    need(
      n.modules.every((m) =>
        currentGate.modules.some(
          (g) => g.artifactId === m.artifactId && g.buildId === m.buildId,
        ),
      ),
      "Device did not exercise archived modules",
    );
    need(
      canonicalJson(currentGate) === canonicalJson(gate.gates[p]),
      "Device gate receipt changed",
    );
  }
  checkIOSBinding(config, out, archive.payload.platforms.ios);
  // The inspector derives policy from this exact IPA at stage entry; byte checks
  // around every asynchronous request prevent reusing it after a replacement.
  const verifyFrozenIPA = () => {
    captureFrozenIPA(out, archive.payload.platforms.ios);
  };
  return executeReleaseTransport(
    stage,
    config,
    base,
    gate,
    archive,
    verifyFrozenIPA,
  );
}

/** Transport orchestration after run() has verified the archive and all gates.
 * Exported for isolated mock-HTTP protocol tests, never a CLI bypass or policy. */
export async function executeReleaseTransport(
  stage,
  config,
  base,
  gate,
  archive,
  beforeIO = () => {},
) {
  const out = path.resolve(config.outputDirectory);
  beforeIO();
  if (fs.existsSync(path.join(out, stage + ".json")))
    return checkReceipt(config, stage, base);
  const origin = new URL(config.release?.origin);
  need(
    origin.protocol === "https:" &&
      origin.pathname === "/" &&
      !origin.search &&
      !origin.hash &&
      !origin.username &&
      !origin.password,
    "Release API requires HTTPS origin",
  );
  const token = secret(config.release.tokenFile),
    scope =
      "/v1/apps/" +
      encodeURIComponent(config.scope.appId) +
      "/environments/" +
      encodeURIComponent(config.scope.environment);
  const request = async (route, method = "GET", body, headers = {}) => {
    beforeIO();
    const response = await fetch(new URL(scope + route, origin), {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(60000),
      headers: {
        Authorization: "Bearer " + token,
        ...(body === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Idempotency-Key":
                "ci-" +
                sha(canonicalJson([config.scope, stage, route, body])).slice(
                  0,
                  60,
                ),
            }),
        ...headers,
      },
      body:
        body === undefined
          ? undefined
          : Buffer.isBuffer(body)
            ? body
            : JSON.stringify(body),
    });
    need(
      response.ok,
      "Release API rejected " +
        method +
        " " +
        route +
        " (" +
        response.status +
        ")",
    );
    const result = await response.json();
    beforeIO();
    return result;
  };
  if (stage === "upload") {
    const results = [];
    need(
      Array.isArray(config.release.artifacts) &&
        config.release.artifacts.length >= 3,
      "Signed modules for all platforms required",
    );
    const preflightPlatforms = new Set();
    for (const item of config.release.artifacts) {
      const envelope = read(regular(out, item.envelope)),
        m = envelope.manifest;
      validateArtifactManifest(m);
      const native = archive.payload.platforms[m.platform];
      need(
        native?.modules.some(
          (a) => a.artifactId === m.artifactId && a.buildId === m.buildId,
        ),
        "Module not archived",
      );
      preflightPlatforms.add(m.platform);
      need(
        Array.isArray(item.sourceMaps) && item.sourceMaps.length > 0,
        "Per-module source maps required",
      );
      for (const map of item.sourceMaps) {
        const f = digestFile(out, map);
        need(
          map.endsWith(".map") &&
            native.files.some(
              (a) =>
                a.path === f.path && a.sha256 === f.sha256 && a.size === f.size,
            ),
          "Source map not archived",
        );
      }
    }
    need(
      platforms.every((p) => preflightPlatforms.has(p)),
      "Platform module missing",
    );
    const seen = new Set();
    for (const artifact of config.release.artifacts) {
      const envelope = read(regular(out, artifact.envelope)),
        m = envelope.manifest;
      validateArtifactManifest(m);
      need(
        platforms.includes(m.platform) &&
          m.runtimeId === archive.payload.platforms[m.platform].runtimeId,
        "Module runtime mismatch",
      );
      need(
        archive.payload.platforms[m.platform].modules.some(
          (a) => a.artifactId === m.artifactId && a.buildId === m.buildId,
        ),
        "Module not in archived native receipt",
      );
      need(
        gate.gates[m.platform].modules?.some(
          (a) => a.artifactId === m.artifactId && a.buildId === m.buildId,
        ),
        "Module not exercised by device gate",
      );
      seen.add(m.platform);
      const directory = path.dirname(regular(out, artifact.envelope));
      const upload = await request("/uploads", "POST", envelope);
      need(/^[a-f0-9]{32}$/.test(upload.uploadId), "Invalid upload receipt");
      for (const f of m.files) {
        need(
          canonicalJson(digestFile(directory, f.path)) === canonicalJson(f),
          "Module file changed",
        );
        await request(
          "/uploads/" + upload.uploadId + "/file",
          "PUT",
          fs.readFileSync(regular(directory, f.path)),
          {
            "Content-Type": "application/octet-stream",
            "Content-Length": String(f.size),
            "X-Artifact-Path": f.path,
          },
        );
      }
      await request("/uploads/" + upload.uploadId + "/complete", "POST", {});
      need(
        Array.isArray(artifact.sourceMaps) && artifact.sourceMaps.length > 0,
        "Per-module source maps required",
      );
      for (const map of artifact.sourceMaps) {
        const metadata = digestFile(out, map);
        need(
          archive.payload.platforms[m.platform].files.some(
            (f) =>
              f.path === map &&
              f.sha256 === metadata.sha256 &&
              f.size === metadata.size,
          ),
          "Source map not archived",
        );
        need(map.endsWith(".map"), "Source map extension required");
        const registered = await request(
          "/artifacts/" + m.artifactId + "/source-maps",
          "POST",
          { ...metadata, buildId: m.buildId },
        );
        await request(
          "/source-maps/" + registered.sourceMapId,
          "PUT",
          fs.readFileSync(regular(out, map)),
          {
            "Content-Type": "application/octet-stream",
            "Content-Length": String(metadata.size),
          },
        );
      }
      const d = gate.gates[m.platform];
      await request("/artifacts/" + m.artifactId + "/gate", "PUT", {
        status: "passed",
        kind: "device",
        evidence: "ci:" + gate.archiveDigest + ":" + sha(canonicalJson(d)),
        buildId: m.buildId,
      });
      results.push({
        artifactId: m.artifactId,
        platform: m.platform,
        buildId: m.buildId,
      });
    }
    need(
      platforms.every((p) => seen.has(p)),
      "Platform module missing",
    );
    beforeIO();
    return stamp(
      config,
      stage,
      { archiveDigest: gate.archiveDigest, artifacts: results },
      base,
      gate.sourceDigest,
    );
  }
  const uploaded = checkReceipt(config, "upload", base);
  need(
    uploaded.archiveDigest === gate.archiveDigest,
    "Upload archive mismatch",
  );
  const spec = read(regular(out, config.release.specFile));
  need(
    spec.appId === undefined || spec.appId === config.scope.appId,
    "Release scope mismatch",
  );
  for (const p of platforms) {
    const variant = spec.variants?.[p];
    need(
      variant?.runtimeId === archive.payload.platforms[p].runtimeId,
      "Release runtime mismatch",
    );
    const actual = Object.values(variant.artifacts ?? {});
    need(
      actual.length === archive.payload.platforms[p].modules.length &&
        new Set(actual).size === actual.length &&
        actual.every((id) =>
          uploaded.artifacts.some(
            (a) => a.platform === p && a.artifactId === id,
          ),
        ),
      "Release contains unvalidated artifact",
    );
  }
  need(
    Number.isSafeInteger(config.release.expectedGeneration) &&
      config.release.expectedGeneration >= 0,
    "Explicit expectedGeneration required",
  );
  need(
    Number.isSafeInteger(config.release.rolloutBps) &&
      config.release.rolloutBps >= 1 &&
      config.release.rolloutBps <= 10000,
    "Explicit rolloutBps required",
  );
  const draft = await request("/releases", "POST", spec);
  await request("/releases/" + draft.releaseId + "/validate", "POST", {});
  await request("/releases/" + draft.releaseId + "/publish", "POST", {});
  const promoted = await request(
    "/channels/" + encodeURIComponent(config.scope.channel) + "/promote",
    "POST",
    {
      expectedGeneration: config.release.expectedGeneration,
      releaseId: draft.releaseId,
      rolloutBps: config.release.rolloutBps,
    },
  );
  beforeIO();
  return stamp(
    config,
    stage,
    { archiveDigest: gate.archiveDigest, releaseId: draft.releaseId, promoted },
    base,
    gate.sourceDigest,
  );
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const [stage, configFile] = process.argv.slice(2);
    need(
      stage && configFile,
      "Usage: node packages/tooling/ci-foundation.mjs <stage> /absolute/site-config.json",
    );
    const resolvedConfig = fs.realpathSync(path.resolve(configFile));
    if (stage !== "plan") {
      const rel = path.relative(root, resolvedConfig);
      need(
        rel === ".." || rel.startsWith(".." + path.sep),
        "Execution requires trusted config outside checkout",
      );
    }
    const config = read(resolvedConfig);
    const result = await run(stage, config);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
