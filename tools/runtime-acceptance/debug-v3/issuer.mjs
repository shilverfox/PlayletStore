/** Diagnostic issuer phases. Private signing material never enters artifacts,
 * compiled resources, request logs or the Candidate/Session key hierarchy. */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from "node:crypto";
import {
  canonicalJson,
  validateArtifactDirectory,
} from "@foundation/module-contracts";
import { verifyModuleBuildReceipt } from "../../../packages/tooling/module-build-receipt.mjs";

const policyNames = [
  "native-host-manifest.json",
  "host-modules.json",
  "module-host-acceptance.json",
  "installationFixture.json",
  "configFixture.json",
  "upgradeFixture.json",
];
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const readJSON = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
function fail() {
  throw Error("Diagnostic issuer input/permission/binding mismatch");
}
function privateRoot(directory, create) {
  if (!path.isAbsolute(directory) || path.resolve(directory) !== directory)
    fail();
  let current = path.parse(directory).root;
  for (const part of directory
    .slice(current.length)
    .split(path.sep)
    .filter(Boolean)) {
    current = path.join(current, part);
    try {
      if (
        !fs.lstatSync(current).isDirectory() ||
        fs.lstatSync(current).isSymbolicLink()
      )
        fail();
    } catch (error) {
      if (!create || error.code !== "ENOENT") throw error;
      fs.mkdirSync(current, { mode: 0o700 });
    }
  }
  const stat = fs.lstatSync(directory);
  if (stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700) fail();
  return directory;
}
function privateRead(file) {
  const before = fs.lstatSync(file);
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.uid !== process.getuid() ||
    before.nlink !== 1 ||
    (before.mode & 0o777) !== 0o600 ||
    before.size > 65536
  )
    fail();
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const actual = fs.fstatSync(fd),
      bytes = fs.readFileSync(fd),
      after = fs.fstatSync(fd);
    if (
      actual.ino !== before.ino ||
      actual.dev !== before.dev ||
      bytes.length !== before.size ||
      after.mtimeMs !== actual.mtimeMs ||
      after.ctimeMs !== actual.ctimeMs
    )
      fail();
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}
function writeNew(file, bytes) {
  const fd = fs.openSync(
    file,
    fs.constants.O_WRONLY |
      fs.constants.O_CREAT |
      fs.constants.O_EXCL |
      fs.constants.O_NOFOLLOW,
    0o600,
  );
  try {
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  const parent = fs.openSync(
    path.dirname(file),
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW,
  );
  try {
    fs.fsyncSync(parent);
  } finally {
    fs.closeSync(parent);
  }
}
function keyAt(file, create) {
  try {
    fs.lstatSync(file);
  } catch (error) {
    if (!create || error.code !== "ENOENT") throw error;
    const key = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    }).privateKey.export({ type: "pkcs8", format: "pem" });
    try {
      writeNew(file, key);
    } catch (failure) {
      if (failure.code !== "EEXIST") throw failure;
    }
  }
  const key = createPrivateKey(privateRead(file));
  if (
    key.asymmetricKeyType !== "ec" ||
    key.asymmetricKeyDetails?.namedCurve !== "prime256v1"
  )
    fail();
  return key;
}
const publicOf = (key) =>
  createPublicKey(key)
    .export({ type: "spki", format: "der" })
    .toString("base64");
function policySnapshot(directory) {
  return Object.fromEntries(
    policyNames.map((name) => {
      const file = path.join(directory, "policy", name),
        stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1048576)
        fail();
      return [name, hash(fs.readFileSync(file))];
    }),
  );
}
function common({ root, directory, privateDirectory, platform }, create) {
  if (
    !["android", "ios"].includes(platform) ||
    privateDirectory.startsWith(root + path.sep)
  )
    fail();
  privateRoot(privateDirectory, create);
  const artifactKey = keyAt(
    path.join(privateDirectory, "artifact-signing-key.pem"),
    create,
  );
  const configDirectory = path.join(privateDirectory, "config");
  privateRoot(configDirectory, create);
  const configKey = keyAt(
    path.join(configDirectory, "signing-key.pem"),
    create,
  );
  return {
    root,
    directory,
    privateDirectory,
    platform,
    artifactKey,
    configDirectory,
    publicKey: publicOf(artifactKey),
    configPublicKey: publicOf(configKey),
  };
}
function snapshotBinding(options, id) {
  const scope = path
    .relative(options.root, options.directory)
    .split(path.sep)
    .join("/");
  if (
    id !== path.basename(options.directory) ||
    !new RegExp("^" + options.platform + "-r[1-9][0-9]*$").test(id) ||
    !scope ||
    scope.startsWith("../") ||
    path.isAbsolute(scope)
  )
    fail();
  return { id, platform: options.platform, scope };
}
export function prepareQualificationIssuer(options) {
  if (fs.existsSync(path.join(options.directory, "prepared-issuer.json"))) {
    const binding = loadQualificationIssuer(options).binding;
    if (
      options.snapshotNamespace !== undefined &&
      canonicalJson(binding.snapshotNamespace) !==
        canonicalJson(snapshotBinding(options, options.snapshotNamespace))
    )
      fail();
    return binding;
  }
  if (
    fs
      .readdirSync(options.directory)
      .some((name) => /^signed-artifact(?:-[a-z][a-z0-9_]*)?\.json$/.test(name))
  )
    throw Error("Already signed; use a fresh scope for a different issuer");
  // A new namespaced qualification reuses existing authority. Missing keys
  // cannot silently generate a different issuer for this later binary.
  const namespace =
    options.snapshotNamespace === undefined
      ? undefined
      : snapshotBinding(options, options.snapshotNamespace);
  const issuer = common(options, namespace === undefined),
    policy = path.join(issuer.directory, "policy");
  const installationPath = path.join(policy, "installationFixture.json"),
    installation = readJSON(installationPath);
  installation[issuer.platform].publicKey = issuer.publicKey;
  const host = readJSON(path.join(policy, "native-host-manifest.json"));
  const keys = host.artifactPublicKeys;
  if (
    !keys ||
    typeof keys !== "object" ||
    Array.isArray(keys) ||
    Object.keys(keys).length > 8
  )
    throw Error("Compiled artifact key map is invalid");
  const existing = keys["diagnostic-only"];
  if (existing !== undefined && existing !== issuer.publicKey)
    throw Error("Review conflicting compiled artifact key explicitly");
  if (existing === undefined && Object.keys(keys).length === 8)
    throw Error("Compiled artifact key map is full");
  keys["diagnostic-only"] = issuer.publicKey;
  const acceptance = readJSON(path.join(policy, "module-host-acceptance.json"));
  const accepted =
    acceptance.enabled &&
    acceptance.release?.artifactPublicKeys?.["diagnostic-only"];
  if (accepted && accepted !== issuer.publicKey)
    throw Error("Review conflicting acceptance artifact key explicitly");
  const configurationPath = path.join(policy, "configFixture.json"),
    configuration = readJSON(configurationPath);
  configuration.publicKeys = { "config-diagnostic-v1": issuer.configPublicKey };
  // Only this explicit pre-compile phase changes public trust inputs. Native
  // installed-module authorization must have the key in its compiled key map.
  fs.writeFileSync(
    path.join(policy, "native-host-manifest.json"),
    JSON.stringify(host, null, 2) + "\n",
  );
  fs.writeFileSync(
    installationPath,
    JSON.stringify(installation, null, 2) + "\n",
  );
  fs.writeFileSync(
    configurationPath,
    JSON.stringify(configuration, null, 2) + "\n",
  );
  const binding = {
    schemaVersion: 1,
    platform: issuer.platform,
    appId: readJSON(path.join(issuer.directory, "pinned-policy.json"))[
      issuer.platform
    ].appId,
    artifactKeyId: "diagnostic-only",
    artifactPublicSpkiSHA256: hash(Buffer.from(issuer.publicKey, "base64")),
    configPublicSpkiSHA256: hash(Buffer.from(issuer.configPublicKey, "base64")),
    policy: policySnapshot(issuer.directory),
    ...(namespace ? { snapshotNamespace: namespace } : {}),
  };
  const file = path.join(issuer.directory, "prepared-issuer.json");
  if (fs.existsSync(file)) {
    if (canonicalJson(readJSON(file)) !== canonicalJson(binding)) fail();
  } else writeNew(file, JSON.stringify(binding, null, 2) + "\n");
  return binding;
}
export function loadQualificationIssuer(options) {
  const issuer = common(options, false),
    binding = readJSON(path.join(issuer.directory, "prepared-issuer.json"));
  if (
    binding.platform !== issuer.platform ||
    binding.appId !==
      readJSON(path.join(issuer.directory, "pinned-policy.json"))[
        issuer.platform
      ]?.appId ||
    binding.artifactPublicSpkiSHA256 !==
      hash(Buffer.from(issuer.publicKey, "base64")) ||
    binding.configPublicSpkiSHA256 !==
      hash(Buffer.from(issuer.configPublicKey, "base64")) ||
    canonicalJson(binding.policy) !==
      canonicalJson(policySnapshot(issuer.directory))
  )
    fail();
  if (
    binding.snapshotNamespace !== undefined &&
    canonicalJson(binding.snapshotNamespace) !==
      canonicalJson(snapshotBinding(options, binding.snapshotNamespace?.id))
  )
    fail();
  const host = readJSON(
    path.join(issuer.directory, "policy/native-host-manifest.json"),
  );
  const installation = readJSON(
    path.join(issuer.directory, "policy/installationFixture.json"),
  );
  const config = readJSON(
    path.join(issuer.directory, "policy/configFixture.json"),
  );
  if (
    host.artifactPublicKeys?.["diagnostic-only"] !== issuer.publicKey ||
    installation[issuer.platform]?.publicKey !== issuer.publicKey ||
    config.publicKeys?.["config-diagnostic-v1"] !== issuer.configPublicKey
  )
    fail();
  issuer.binding = binding;
  return issuer;
}
function validateDescriptor(d, platform) {
  const keys = [
    "schemaVersion",
    "platform",
    "engineId",
    "bundleFormat",
    "runtimeId",
    "basePackageFingerprint",
    "profile",
    "runtimeScope",
  ];
  if (
    Object.keys(d).sort().join() !== keys.sort().join() ||
    d.schemaVersion !== 1 ||
    d.platform !== platform ||
    d.profile !== "module-acceptance" ||
    d.runtimeScope !== "build-inputs" ||
    d.bundleFormat !== "repack-federation-js" ||
    !new RegExp("^" + platform + ":sha256:[a-f0-9]{64}$").test(d.runtimeId) ||
    !/^[a-f0-9]{64}$/.test(d.basePackageFingerprint) ||
    typeof d.engineId !== "string"
  )
    fail();
}
function verifyFiles(root, manifest, descriptor) {
  for (const field of [
    "platform",
    "engineId",
    "bundleFormat",
    "runtimeId",
    "basePackageFingerprint",
  ])
    if (manifest[field] !== descriptor[field]) fail();
  if (manifest.runtimeScope !== "build-inputs") fail();
  validateArtifactDirectory(root, manifest, {
    ...descriptor,
    sdkVersion: "1.0.0",
    sdkCapabilities: [],
    modules: {},
  });
  for (const f of manifest.files) {
    const bytes = fs.readFileSync(path.join(root, f.path));
    if (bytes.length !== f.size || hash(bytes) !== f.sha256) fail();
  }
}
function modulePaths(issuer, moduleId) {
  if (typeof moduleId !== "string" || !/^[a-z][a-z0-9_]{1,63}$/.test(moduleId))
    fail();
  const declarations = readJSON(
    path.join(issuer.directory, "policy/host-modules.json"),
  );
  if (!Object.hasOwn(declarations.modules ?? {}, moduleId)) fail();
  const namespace = issuer.binding.snapshotNamespace;
  const base = namespace
    ? path.join(
        issuer.privateDirectory,
        "snapshots",
        namespace.id + "-" + hash(namespace.scope),
      )
    : issuer.privateDirectory;
  return {
    envelopePath: path.join(
      issuer.directory,
      moduleId === "demo_a"
        ? "signed-artifact.json"
        : `signed-artifact-${moduleId}.json`,
    ),
    moduleRoot: path.join(
      base,
      moduleId === "demo_a" ? "compiled-module" : `compiled-module-${moduleId}`,
    ),
  };
}
function snapshotParents(issuer, moduleRoot, create) {
  if (issuer.binding.snapshotNamespace) {
    privateRoot(path.join(issuer.privateDirectory, "snapshots"), create);
    privateRoot(path.dirname(moduleRoot), create);
  }
}
export function qualificationModuleSelection(value = "demo_a") {
  const ids = value.split(",");
  if (
    !ids.length ||
    ids.length > 16 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !/^[a-z][a-z0-9_]{1,63}$/.test(id))
  )
    fail();
  return ids;
}
/** Read compiled resources from the final host artifact, never caller-stamped IDs.
 * iOS resource identity deliberately does not claim an entire signed-app digest. */
export function readQualificationNativeResources(platform, artifact) {
  if (!path.isAbsolute(artifact) || path.resolve(artifact) !== artifact) fail();
  const stat = fs.lstatSync(artifact);
  if (stat.isSymbolicLink()) fail();
  let asset, identity;
  if (platform === "android") {
    if (!stat.isFile()) fail();
    asset = (name) => {
      try {
        return execFileSync(
          "/usr/bin/unzip",
          ["-p", artifact, "assets/" + name],
          {
            maxBuffer: 4 * 1024 * 1024,
            stdio: ["ignore", "pipe", "pipe"],
          },
        );
      } catch {
        fail();
      }
    };
    identity = { apkSHA256: hash(fs.readFileSync(artifact)) };
  } else if (platform === "ios") {
    if (
      !stat.isDirectory() ||
      !artifact.endsWith(".app") ||
      fs.realpathSync(artifact) !== artifact
    )
      fail();
    asset = (name) => {
      const file = path.join(artifact, name),
        before = fs.lstatSync(file);
      if (
        !before.isFile() ||
        before.isSymbolicLink() ||
        before.size > 4 * 1024 * 1024
      )
        fail();
      const fd = fs.openSync(
        file,
        fs.constants.O_RDONLY |
          fs.constants.O_NOFOLLOW |
          fs.constants.O_NONBLOCK,
      );
      try {
        const actual = fs.fstatSync(fd),
          bytes = fs.readFileSync(fd),
          after = fs.fstatSync(fd);
        if (
          actual.ino !== before.ino ||
          actual.dev !== before.dev ||
          bytes.length !== before.size ||
          after.mtimeMs !== actual.mtimeMs ||
          after.ctimeMs !== actual.ctimeMs
        )
          fail();
        return bytes;
      } finally {
        fs.closeSync(fd);
      }
    };
    identity = {};
  } else fail();
  const resources = Object.fromEntries(
    ["native-runtime-compatibility.json", ...policyNames].map((name) => [
      name,
      asset(name),
    ]),
  );
  if (platform === "ios")
    identity.iosResourceSHA256 = hash(
      canonicalJson(
        Object.fromEntries(
          Object.entries(resources).map(([name, bytes]) => [name, hash(bytes)]),
        ),
      ),
    );
  return { resources, identity };
}
export function signQualificationArtifact(
  options,
  artifact,
  moduleId = "demo_a",
) {
  const issuer = loadQualificationIssuer(options);
  const { moduleRoot, envelopePath } = modulePaths(issuer, moduleId);
  if (fs.existsSync(moduleRoot) || fs.existsSync(envelopePath))
    throw Error(
      "Module snapshot already exists; do not replace a served snapshot",
    );
  const { resources, identity } = readQualificationNativeResources(
    issuer.platform,
    artifact,
  );
  const asset = (name) => resources[name];
  const raw = asset("native-runtime-compatibility.json"),
    descriptor = JSON.parse(raw);
  validateDescriptor(descriptor, issuer.platform);
  for (const name of policyNames)
    if (hash(asset(name)) !== issuer.binding.policy[name]) fail();
  const descriptorPath = path.join(
    issuer.directory,
    "native-runtime-compatibility-final.json",
  );
  if (
    fs.existsSync(descriptorPath) &&
    !fs.readFileSync(descriptorPath).equals(raw)
  )
    throw Error("Modules in one scope must use the same final host descriptor");
  const source = path.join(
    issuer.root,
    "artifacts/modules",
    issuer.platform,
    moduleId,
  );
  verifyModuleBuildReceipt(issuer.root, moduleId, issuer.platform);
  const manifest = readJSON(path.join(source, "foundation-manifest.json"));
  if (manifest.moduleId !== moduleId) fail();
  verifyFiles(source, manifest, descriptor);
  snapshotParents(issuer, moduleRoot, true);
  fs.mkdirSync(moduleRoot, { mode: 0o700 });
  for (const file of manifest.files) {
    const bytes = fs.readFileSync(path.join(source, file.path));
    if (bytes.length !== file.size || hash(bytes) !== file.sha256) fail();
    const target = path.join(moduleRoot, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    writeNew(target, bytes);
  }
  const envelope = {
    manifest,
    signature: {
      algorithm: "ecdsa-p256-sha256",
      keyId: "diagnostic-only",
      value: sign(
        "sha256",
        Buffer.from(canonicalJson(manifest)),
        issuer.artifactKey,
      ).toString("base64"),
    },
  };
  if (!fs.existsSync(descriptorPath)) writeNew(descriptorPath, raw);
  writeNew(envelopePath, JSON.stringify(envelope, null, 2) + "\n");
  return {
    moduleId,
    platform: issuer.platform,
    artifactId: manifest.artifactId,
    runtimeId: descriptor.runtimeId,
    ...identity,
    publicSpkiSHA256: issuer.binding.artifactPublicSpkiSHA256,
  };
}
export function readQualificationArtifact(options, moduleId = "demo_a") {
  const issuer = loadQualificationIssuer(options),
    descriptor = readJSON(
      path.join(issuer.directory, "native-runtime-compatibility-final.json"),
    );
  const { moduleRoot, envelopePath } = modulePaths(issuer, moduleId),
    envelope = readJSON(envelopePath);
  snapshotParents(issuer, moduleRoot, false);
  validateDescriptor(descriptor, issuer.platform);
  if (
    Object.keys(envelope).sort().join() !== "manifest,signature" ||
    Object.keys(envelope.signature ?? {})
      .sort()
      .join() !== "algorithm,keyId,value" ||
    envelope.manifest.moduleId !== moduleId ||
    envelope.signature.algorithm !== "ecdsa-p256-sha256" ||
    envelope.signature.keyId !== "diagnostic-only" ||
    !verify(
      "sha256",
      Buffer.from(canonicalJson(envelope.manifest)),
      createPublicKey(issuer.artifactKey),
      Buffer.from(envelope.signature.value, "base64"),
    )
  )
    fail();
  verifyFiles(moduleRoot, envelope.manifest, descriptor);
  return {
    ...issuer,
    descriptor,
    envelope,
    manifest: envelope.manifest,
    moduleRoot,
  };
}
