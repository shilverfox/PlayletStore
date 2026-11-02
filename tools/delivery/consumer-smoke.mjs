import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { packPackages, run } from "./pack-packages.mjs";
import { directInvocation, readCatalog, root } from "./catalog.mjs";
import { sourceImports } from "./build-packages.mjs";
import {
  captureSessionFixtures,
  stageSessionFixtures,
} from "./session-fixtures.mjs";
import {
  bootDeliveryEnabled,
  captureBootFixtures,
  stageBootFixtures,
  verifyBootFixturesUnchanged,
  bootDeclarationFixture,
  bootIdentityFixture,
} from "./boot-fixtures.mjs";

const configUpgradeFixtures = [
  [
    "packages/foundation-config/client.test.ts",
    "config-client.test.ts",
    "config",
  ],
  [
    "packages/foundation-config/review.test.ts",
    "config-review.test.ts",
    "config",
  ],
  [
    "packages/foundation-config/recovery.test.ts",
    "config-recovery.test.ts",
    "config",
  ],
  [
    "packages/foundation-config/runtime-identity.test.ts",
    "config-runtime-identity.test.ts",
    "config",
  ],
  [
    "packages/foundation-config/native-storage.test.ts",
    "config-native-storage.test.ts",
    "config",
  ],
  [
    "packages/foundation-app-upgrade/upgrade.test.ts",
    "app-upgrade.test.ts",
    "app-upgrade",
  ],
  [
    "packages/foundation-config/test-files.mjs",
    "test-files.mjs",
    "config-files",
  ],
  [
    "services/config-api/service.mjs",
    "config-api-test-port.mjs",
    "config-service",
  ],
];

/** Only imports and the two native-store child-process module URLs change.
 * The service and host filesystem implementation are test ports, never product SDK sources.
 */
export function rewriteConfigUpgradeFixture(source, family) {
  if (
    !["config", "app-upgrade", "config-files", "config-service"].includes(
      family,
    )
  )
    throw Error("Unknown installed Config/Upgrade fixture family");
  const packageName =
    family === "app-upgrade" ? "@foundation/app-upgrade" : "@foundation/config";
  let childModuleResolutions = 0;
  if (family === "config")
    source = source.replace(
      /new URL\(\s*(["'])\.\/src\/native-storage\.ts\1\s*,\s*import\.meta\.url\s*\)\.href/g,
      () => {
        childModuleResolutions++;
        return 'import.meta.resolve("@foundation/config/native-storage")';
      },
    );
  const mapping = {
    "./src/index.ts": packageName,
    "./src/schema.ts": packageName + "/schema",
    "./src/native-storage.ts": "@foundation/config/native-storage",
    "./src/native.ts": "@foundation/app-upgrade/native",
    "./src/transport.ts": "@foundation/app-upgrade/transport",
    "../foundation-config/src/index.ts": "@foundation/config",
    "../../packages/foundation-config/src/schema.ts":
      "@foundation/config/schema",
    "../../services/config-api/service.mjs": "./config-api-test-port.mjs",
  };
  const { ast, items } = sourceImports(source);
  const edits = [];
  for (const item of items.reverse()) {
    const replacement = mapping[item.text];
    if (!replacement) continue;
    edits.push({ from: item.text, to: replacement });
    source =
      source.slice(0, item.getStart(ast)) +
      JSON.stringify(replacement) +
      source.slice(item.end);
  }
  const allowedLocal = new Set([
    "./test-files.mjs",
    "./config-api-test-port.mjs",
  ]);
  for (const item of sourceImports(source).items)
    if (
      !item.text.startsWith("node:") &&
      !item.text.startsWith("@foundation/") &&
      !allowedLocal.has(item.text)
    )
      throw Error(
        "Unmapped installed Config/Upgrade fixture import: " + item.text,
      );
  if (/new URL\(\s*["']\.\/src\//.test(source))
    throw Error("Installed child process still resolves product source");
  return { source, edits: edits.reverse(), childModuleResolutions };
}

export function captureConfigUpgradeFixtures(base = root) {
  return configUpgradeFixtures.map(([sourcePath, destination, family]) => {
    const bytes = fs.readFileSync(path.join(base, sourcePath));
    return {
      sourcePath,
      destination,
      family,
      source: bytes.toString("utf8"),
      sha256: createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.length,
    };
  });
}

export function stageConfigUpgradeFixtures(consumer, fixtures) {
  const regressionFiles = [],
    inputs = {},
    transformations = {};
  for (const fixture of fixtures) {
    const result = rewriteConfigUpgradeFixture(fixture.source, fixture.family);
    const destination = path.join(consumer, fixture.destination);
    fs.writeFileSync(destination, result.source);
    inputs[fixture.sourcePath] = fixture.sha256;
    transformations[fixture.sourcePath] = {
      destination: fixture.destination,
      originalSha256: fixture.sha256,
      stagedSha256: createHash("sha256").update(result.source).digest("hex"),
      importEdits: result.edits,
      childModuleResolutions: result.childModuleResolutions,
      testPort: ["config-files", "config-service"].includes(fixture.family),
    };
    if (fixture.destination.endsWith(".test.ts"))
      regressionFiles.push(destination);
  }
  return { regressionFiles, inputs, transformations };
}

export function validateSuppliedArchives(archives, catalog = readCatalog()) {
  if (!Array.isArray(archives) || !archives.length)
    throw Error("Supplied archive list must be nonempty");
  const expected = catalog.packages
    .map((item) => `${item.name}@${item.manifest.version}`)
    .sort();
  const names = new Set();
  const paths = new Set();
  const verified = archives.map((item) => {
    if (
      !item ||
      typeof item.name !== "string" ||
      typeof item.version !== "string" ||
      names.has(item.name) ||
      typeof item.path !== "string" ||
      !path.isAbsolute(item.path) ||
      !Number.isSafeInteger(item.bytes) ||
      item.bytes < 1 ||
      typeof item.integrity !== "string"
    )
      throw Error("Invalid or duplicate supplied archive receipt");
    names.add(item.name);
    if (
      !fs.lstatSync(item.path).isFile() ||
      fs.lstatSync(item.path).isSymbolicLink()
    )
      throw Error("Supplied archive must be a regular file, not a symlink");
    const actualPath = fs.realpathSync(item.path);
    if (paths.has(actualPath)) throw Error("Duplicate supplied archive path");
    paths.add(actualPath);
    const bytes = fs.readFileSync(item.path);
    const integrity =
      "sha512-" + createHash("sha512").update(bytes).digest("base64");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (
      bytes.length !== item.bytes ||
      integrity !== item.integrity ||
      (item.sha256 !== undefined && item.sha256 !== sha256)
    )
      throw Error("Supplied archive bytes/integrity differ: " + item.name);
    return { ...item, path: actualPath, integrity, sha256 };
  });
  const identities = verified
    .map((item) => `${item.name}@${item.version}`)
    .sort();
  if (JSON.stringify(identities) !== JSON.stringify(expected))
    throw Error(
      "Supplied archives must exactly match current catalog name/version identities",
    );
  return verified;
}

export function resolveConsumerArchives(options, destination) {
  return options.archives === undefined
    ? (options.pack ?? packPackages)(destination)
    : validateSuppliedArchives(
        options.archives,
        options.catalog ?? readCatalog(),
      );
}

export function parseConsumerSmokeArguments(args) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (
      !["--archives-ledger", "--report"].includes(key) ||
      options[key] !== undefined
    )
      throw Error("Unknown or duplicate consumer-smoke argument: " + key);
    const value = args[++i];
    if (!value || value.startsWith("--"))
      throw Error("Missing value for " + key);
    options[key] = path.resolve(value);
  }
  if (Boolean(options["--archives-ledger"]) !== Boolean(options["--report"]))
    throw Error("--archives-ledger and --report must be supplied together");
  return options;
}

export function smokeConsumer({ archives: suppliedArchives } = {}) {
  const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-external-consumer-"),
  );
  const receipts = [];
  try {
    const archives = resolveConsumerArchives(
      { archives: suppliedArchives },
      path.join(temporary, "archives"),
    );
    const supplied = suppliedArchives !== undefined;
    const consumedArchives = supplied
      ? archives
      : archives.filter((item) => item.name !== "@foundation/cli");
    // Capture once for both consumers; fail if the authored test/port inputs drift.
    const configurationFixtures = captureConfigUpgradeFixtures();
    const sessionDelivery = [
      "@foundation/session",
      "@foundation/scoped-storage",
    ].every((name) => consumedArchives.some((item) => item.name === name));
    const sessionFixtures = sessionDelivery ? captureSessionFixtures() : [];
    const bootDelivery = bootDeliveryEnabled(consumedArchives);
    const bootFixtures = bootDelivery ? captureBootFixtures() : [];
    const archiveIdentity = (items) =>
      items
        .map(({ name, version, path, bytes, integrity, sha256 }) => ({
          name,
          version,
          path,
          bytes,
          integrity,
          sha256,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    const archivePreflight = supplied ? archiveIdentity(archives) : undefined;
    const launcher = path.join(temporary, "launcher");
    fs.mkdirSync(launcher);
    fs.writeFileSync(
      path.join(launcher, "package.json"),
      JSON.stringify({ private: true }),
    );
    const npmFlags = [
      "--offline",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
    ];
    run(
      "npm",
      [
        "install",
        ...npmFlags,
        archives.find((item) => item.name === "@foundation/cli").path,
      ],
      launcher,
    );
    if (supplied) {
      const installedCli = JSON.parse(
        fs.readFileSync(path.join(launcher, "package-lock.json"), "utf8"),
      ).packages["node_modules/@foundation/cli"];
      if (
        installedCli?.integrity !==
        archives.find((item) => item.name === "@foundation/cli").integrity
      )
        throw Error(
          "Launcher installed CLI integrity differs from frozen archive",
        );
    }
    const cli = path.join(launcher, "node_modules/.bin/foundation");
    for (const name of ["consumer-a", "consumer-b"]) {
      const consumer = path.join(temporary, name);
      run(cli, ["create-consumer", consumer], launcher);
      const files = fs.readdirSync(consumer).sort();
      if (files.join(",") !== "README.md,package.json,src")
        throw Error("Generator copied implementation/host files");
      run(
        "npm",
        ["install", ...npmFlags, ...consumedArchives.map((item) => item.path)],
        consumer,
      );
      const reactTypesVersion = JSON.parse(
        fs.readFileSync(path.join(root, "package.json"), "utf8"),
      ).devDependencies["@types/react"];
      if (!/^\d+\.\d+\.\d+$/.test(reactTypesVersion))
        throw Error("React declaration toolchain must have an exact version");
      // Guide declaration is checked, but Node never imports the RN component runtime.
      run(
        "npm",
        ["install", ...npmFlags, "@types/react@" + reactTypesVersion],
        consumer,
      );
      const output = run(process.execPath, ["src/index.mjs"], consumer);
      const lock = JSON.parse(
        fs.readFileSync(path.join(consumer, "package-lock.json"), "utf8"),
      );
      for (const item of consumedArchives) {
        const location = path.join(consumer, "node_modules", item.name);
        if (
          fs.lstatSync(location).isSymbolicLink() ||
          lock.packages["node_modules/" + item.name]?.version !==
            item.version ||
          (supplied &&
            lock.packages["node_modules/" + item.name]?.integrity !==
              item.integrity)
        )
          throw Error(
            "Consumer must use installed versioned archives, not workspace/source links",
          );
      }
      const duplicateFirstParty = consumedArchives
        .filter(
          (item) =>
            Object.keys(lock.packages).filter((location) =>
              location.endsWith("node_modules/" + item.name),
            ).length !== 1,
        )
        .map((item) => item.name);
      if (duplicateFirstParty.length)
        throw Error(
          "Consumer has duplicate first-party package identities: " +
            duplicateFirstParty.join(", "),
        );
      // Typecheck a real downstream import using installed declaration files.
      fs.writeFileSync(
        path.join(consumer, "consumer.ts"),
        'import { ModuleScope } from "@foundation/core";\n' +
          'import { FoundationClient } from "@foundation/sdk";\n' +
          'import { validateConnectivity } from "@foundation/connectivity";\n' +
          'const client = new FoundationClient(new ModuleScope({moduleId:"typed",sessionId:"s"}), []);\n' +
          'client.supports("echo");\n' +
          "const state = validateConnectivity({});\n" +
          "state.connection;\n" +
          'import { ImageService, ScopedImageLoader } from "@foundation/image";\n' +
          'import { createImageIdentityCleanup } from "@foundation/image/identity";\n' +
          "const publicTypecheck: [typeof ImageService, typeof ScopedImageLoader, typeof createImageIdentityCleanup] = " +
          "[ImageService, ScopedImageLoader, createImageIdentityCleanup];\n" +
          "publicTypecheck;\n" +
          'import { createNativeFileAdapter, type NativeInstallationFileBinding } from "@foundation/files/native";\n' +
          'import { FileService } from "@foundation/files";\n' +
          'import {createNativeNetworkTransport} from "@foundation/native-network";\n' +
          'import {createFencedNativeSessionNetworkProvider} from "@foundation/native-network/fenced";\n' +
          "export type InstalledFiles = NativeInstallationFileBinding;\n" +
          "export const installationApi = { FileService, createNativeFileAdapter, createNativeNetworkTransport, " +
          "createFencedNativeSessionNetworkProvider };\n",
      );
      fs.appendFileSync(
        path.join(consumer, "consumer.ts"),
        "\n" +
          'import {createAppInfoProvider, type NativeAppInfoBinding} from "@foundation/app-info";\n' +
          'import {validateEnvironmentConfig, validateAppInfo, namespace, type AppInfo} from "@foundation/environment";\n' +
          "export type InstalledAppInfo = AppInfo;\n" +
          "export type InstalledAppInfoBinding = NativeAppInfoBinding;\n" +
          "export const metadataApi = {createAppInfoProvider, validateEnvironmentConfig, validateAppInfo, namespace};\n",
      );
      fs.appendFileSync(
        path.join(consumer, "consumer.ts"),
        "\n" +
          'import {LifecycleCoordinator, type NativeLifecycleBinding, type LifecycleEvents} from "@foundation/lifecycle";' +
          "\n" +
          "export function lifecycleTypes(binding: NativeLifecycleBinding, events: LifecycleEvents) { const coordinator = " +
          "new LifecycleCoordinator(binding, events); const scope: ModuleScope = " +
          'coordinator.createScope({moduleId:"typed-lifecycle",sessionId:"s"}).scope; return {coordinator,scope,' +
          "current:coordinator.current}; }\n",
      );
      fs.appendFileSync(
        path.join(consumer, "consumer.ts"),
        "\n" +
          "import {createSecureStore, createNativeSignatureVerifier, createNativeDigest, createNativeFileInspector, " +
          "createNativeIntegrity, SecurityError, type NativeSecurityBinding, type NativeIntegrityBinding, type " +
          'NativeReleaseRealmBinding, type NativeEncodedSecurityBinding} from "@foundation/security";\n' +
          "export function securityTypes(binding: NativeSecurityBinding & NativeIntegrityBinding & " +
          "NativeEncodedSecurityBinding, host?: NativeReleaseRealmBinding) { const store = createSecureStore(binding," +
          '"typed"); const integrity = createNativeIntegrity(binding,"a".repeat(64)); return {store, integrity, ' +
          "digest:createNativeDigest(binding), inspector:createNativeFileInspector(binding), " +
          "verifier:createNativeSignatureVerifier(binding,{}), host, SecurityError}; }\n",
      );
      fs.appendFileSync(
        path.join(consumer, "consumer.ts"),
        "\n" +
          "import {PermissionProvider, validateStatus, type NativePermissions, type Request, type Owner, type " +
          'PermissionStatus} from "@foundation/permissions";\n' +
          "export function permissionTypes(binding: NativePermissions, owner: Owner, request: Request) { const provider = " +
          "new PermissionProvider(binding); const status: Readonly<PermissionStatus> = " +
          'validateStatus({permission:"camera",status:"unavailable",canRequest:false}); return {provider,owner,request,' +
          "status}; }\n",
      );
      fs.appendFileSync(
        path.join(consumer, "consumer.ts"),
        "\n" +
          'import * as ConfigAPI from "@foundation/config";\n' +
          'import * as ConfigSchema from "@foundation/config/schema";\n' +
          'import * as ConfigStorage from "@foundation/config/native-storage";\n' +
          'import * as UpgradeAPI from "@foundation/app-upgrade";\n' +
          'import * as UpgradeSchema from "@foundation/app-upgrade/schema";\n' +
          'import * as UpgradeNative from "@foundation/app-upgrade/native";\n' +
          'import * as UpgradeTransport from "@foundation/app-upgrade/transport";\n' +
          'import type {UpgradeGuide} from "@foundation/app-upgrade/UpgradeGuide";\n' +
          "export type InstalledUpgradeGuide = typeof UpgradeGuide;\n" +
          "export type InstalledConfigStore = ConfigStorage.NativeConfigStore;\n" +
          "export type InstalledUpgradeSource = UpgradeAPI.TrustedSource;\n" +
          "export const configurationPublicAPIs = {ConfigAPI,ConfigSchema,ConfigStorage,UpgradeAPI,UpgradeSchema," +
          "UpgradeNative,UpgradeTransport};\n",
      );
      if (sessionDelivery)
        fs.appendFileSync(
          path.join(consumer, "consumer.ts"),
          "\n" +
            'import * as SessionAPI from "@foundation/session";\n' +
            'import * as SessionRestoration from "@foundation/session/restoration";\n' +
            'import * as SessionFenced from "@foundation/session/fenced-v2";\n' +
            'import * as SessionStorageCleanup from "@foundation/session/storage-cleanup";\n' +
            'import * as SessionImageCleanup from "@foundation/session/image-cleanup";\n' +
            'import * as ScopedStorageAPI from "@foundation/scoped-storage";\n' +
            "export const sessionPublicAPIs = {SessionAPI,SessionRestoration,SessionFenced,SessionStorageCleanup," +
            "SessionImageCleanup,ScopedStorageAPI};\n",
        );
      if (bootDelivery)
        fs.appendFileSync(
          path.join(consumer, "consumer.ts"),
          bootDeclarationFixture,
        );
      const typecheckArguments = [
        path.join(root, "node_modules/typescript/bin/tsc"),
        "--noEmit",
        "--strict",
        "--skipLibCheck",
        "false",
        "--exactOptionalPropertyTypes",
        "--noUncheckedIndexedAccess",
        "--noUnusedLocals",
        "--noUnusedParameters",
        "--module",
        "NodeNext",
        "--moduleResolution",
        "NodeNext",
        "--target",
        "ES2022",
        "consumer.ts",
      ];
      run(process.execPath, typecheckArguments, consumer);
      const regressionFiles = [];
      const regressionInputs = {};
      const configured = stageConfigUpgradeFixtures(
        consumer,
        configurationFixtures,
      );
      regressionFiles.push(...configured.regressionFiles);
      Object.assign(regressionInputs, configured.inputs);
      const sessionConfigured = stageSessionFixtures(consumer, sessionFixtures);
      regressionFiles.push(...sessionConfigured.regressionFiles);
      Object.assign(regressionInputs, sessionConfigured.inputs);
      const bootConfigured = stageBootFixtures(consumer, bootFixtures);
      regressionFiles.push(...bootConfigured.regressionFiles);
      Object.assign(regressionInputs, bootConfigured.inputs);
      if (bootDelivery) {
        const identity = path.join(consumer, "boot-public-identity.test.mjs");
        fs.writeFileSync(identity, bootIdentityFixture);
        regressionFiles.push(identity);
      }
      if (sessionDelivery) {
        const sessionIdentity = path.join(
          consumer,
          "session-public-identity.test.mjs",
        );
        fs.writeFileSync(
          sessionIdentity,
          `import test from 'node:test';
import assert from 'node:assert/strict';
import {ModuleScope} from '@foundation/core';
import {SessionManager} from '@foundation/session';
import {SessionV2Error,validatePublicSessionV2} from '@foundation/session/fenced-v2';
import {ScopedStorage,StorageError} from '@foundation/scoped-storage';
import {createTransactionalStorageCleanup} from '@foundation/session/storage-cleanup';
import {createNativeIdentityImageCleanup} from '@foundation/session/image-cleanup';
test('installed Session entries retain public Core and error identities',()=>{
 const manager=new SessionManager({id:'installed',store:{write:async()=>{},clear:async()=>{}},cleanup:async()=>{},refresh:async()=>({accessToken:'x'}),refreshTimeoutMs:100});
 try { assert.ok(manager.scope instanceof ModuleScope); assert.throws(()=>validatePublicSessionV2({}),error=>error instanceof SessionV2Error&&error.code==='invalid-protocol'); }
 finally { manager.scope.dispose(); }
 assert.equal(typeof ScopedStorage.open,'function');assert.equal(typeof StorageError,'function');
 assert.equal(typeof createTransactionalStorageCleanup,'function');assert.equal(typeof createNativeIdentityImageCleanup,'function');
});
`,
        );
        regressionFiles.push(sessionIdentity);
      }
      const publicIdentityTest = path.join(
        consumer,
        "config-upgrade-public-identity.test.mjs",
      );
      fs.writeFileSync(
        publicIdentityTest,
        `import test from 'node:test';
import assert from 'node:assert/strict';
import * as root from '@foundation/config';
import * as schema from '@foundation/config/schema';
import {createNativeConfigStore} from '@foundation/config/native-storage';
import {UpgradeError} from '@foundation/app-upgrade';
import {UpgradeError as SchemaUpgradeError} from '@foundation/app-upgrade/schema';
test('installed Config subpaths and Upgrade dependencies share public error/schema identity',()=>{
 assert.equal(root.ConfigError,schema.ConfigError);assert.equal(root.canonical,schema.canonical);
 assert.equal(root.declaration,schema.declaration);assert.equal(UpgradeError,SchemaUpgradeError);
 assert.throws(()=>createNativeConfigStore({}, {installationId:'c'.repeat(32),integrity:{},enrollment:{},watermark:{}}),error=>error instanceof root.ConfigError&&error.code==='native-storage-unavailable');
});
`,
      );
      regressionFiles.push(publicIdentityTest);
      for (const [directory, filename] of [
        ["foundation-core", "core.test.ts"],
        ["foundation-network", "network.test.ts"],
        ["foundation-sdk", "sdk.test.ts"],
        ["foundation-connectivity", "connectivity.test.ts"],
        ["foundation-connectivity", "upgrade-regression.test.ts"],
        ["foundation-image", "image.test.ts"],
        ["foundation-image", "controlled.test.ts"],
        ["foundation-image", "identity-compatibility.test.ts"],
        ["foundation-files", "files.test.mjs"],
        ["foundation-files", "native.test.ts"],
        ["foundation-environment", "environment.test.ts"],
        ["foundation-app-info", "app-info.test.ts"],
        ["foundation-permissions", "permissions.test.ts"],
        ["permissions-boundary", "permissions-library.test.mjs"],
        ["foundation-security", "security.test.ts"],
        ["foundation-security", "integrity.test.ts"],
        ["foundation-security", "security-encoded.test.ts"],
        ["security-boundary", "security-library.test.mjs"],
        ["foundation-lifecycle", "lifecycle.test.ts"],
        ["foundation-lifecycle", "lifecycle-reentrancy.test.ts"],
        ["lifecycle-boundary", "lifecycle-library.test.mjs"],
        ["foundation-native-network", "native-network.test.ts"],
        ["foundation-native-network", "download.test.ts"],
        ["foundation-native-network", "upload.test.ts"],
        ["mobile-scripts", "host-session-network.test.ts"],
      ]) {
        const original = fs.readFileSync(
          directory === "mobile-scripts"
            ? path.join(root, "apps/mobile/scripts", filename)
            : directory === "lifecycle-boundary" ||
                directory === "security-boundary" ||
                directory === "permissions-boundary"
              ? path.join(root, "tools/release-boundary", filename)
              : path.join(root, "packages", directory, filename),
          "utf8",
        );
        regressionInputs[directory + "/" + filename] = createHash("sha256")
          .update(original)
          .digest("hex");
        const installedName =
          directory === "mobile-scripts"
            ? "@foundation/native-network"
            : directory === "lifecycle-boundary"
              ? "@foundation/lifecycle"
              : directory === "permissions-boundary"
                ? "@foundation/permissions"
                : directory === "security-boundary"
                  ? "@foundation/security"
                  : "@foundation/" + directory.slice("foundation-".length);
        let rewritten = original
          .replaceAll(
            '"../../packages/foundation-permissions/src/index.ts"',
            '"@foundation/permissions"',
          )
          .replaceAll(
            '"../../packages/foundation-security/src/index.ts"',
            '"@foundation/security"',
          )
          .replaceAll(
            '"../../packages/foundation-lifecycle/src/index.ts"',
            '"@foundation/lifecycle"',
          )
          .replaceAll('"./src/index.ts"', JSON.stringify(installedName))
          .replaceAll("'./src/index.ts'", JSON.stringify(installedName))
          .replaceAll('"./src/controlled.ts"', JSON.stringify(installedName))
          .replaceAll(
            '"./src/identity-cleanup.ts"',
            JSON.stringify(installedName + "/identity"),
          );
        rewritten = rewritten
          .replaceAll('"./src/download.ts"', '"@foundation/native-network"')
          .replaceAll('"./src/upload.ts"', '"@foundation/native-network"')
          .replaceAll('"./src/native.ts"', '"@foundation/files/native"')
          .replaceAll(
            '"../foundation-network/src/index.ts"',
            '"@foundation/network"',
          )
          .replaceAll(
            "'../src/foundation/host-session-network.ts'",
            "'@foundation/native-network/fenced'",
          )
          .replaceAll(
            "'../../../packages/foundation-network/src/index.ts'",
            "'@foundation/network'",
          )
          .replaceAll(
            "'../../../packages/foundation-native-network/src/index.ts'",
            "'@foundation/native-network'",
          );
        if (filename === "files.test.mjs") {
          const port = fs.readFileSync(
            path.join(root, "packages/foundation-files/node-adapter.mjs"),
          );
          fs.writeFileSync(
            path.join(consumer, "node-adapter.mjs"),
            port
              .toString("utf8")
              .replaceAll('"./src/index.ts"', '"@foundation/files"'),
          );
          regressionInputs["test-port:foundation-files/node-adapter.mjs"] =
            createHash("sha256").update(port).digest("hex");
        }
        const outputFile = path.join(consumer, filename);
        fs.writeFileSync(outputFile, rewritten);
        regressionFiles.push(outputFile);
      }
      const regressions = run(
        process.execPath,
        ["--test", "--test-reporter=tap", ...regressionFiles],
        consumer,
      );
      const count = Number(regressions.match(/# tests (\d+)/)?.[1]);
      if (
        !count ||
        !/# fail 0\b/.test(regressions) ||
        !/# skipped 0\b/.test(regressions)
      )
        throw Error("Installed-package regression summary is incomplete");
      receipts.push({
        name,
        installed: true,
        typechecked: true,
        typecheckCommand: [process.execPath, ...typecheckArguments],
        configurationPublicEntryTypes: {
          config: 3,
          upgrade: 5,
          guideRuntimeImportedByNode: false,
          reactDeclarationVersion: reactTypesVersion,
        },
        firstPartyPackageIdentitiesUnique: true,
        ...(supplied
          ? {
              installedFrozenPackages: Object.fromEntries(
                consumedArchives.map((item) => [
                  item.name,
                  lock.packages["node_modules/" + item.name],
                ]),
              ),
              allFrozenArchiveIntegrityVerified: true,
            }
          : {}),
        testPorts:
          "Native bridge ports and a test-only Node filesystem adapter; production implementations are installed packages.",
        originalBehaviorTests: {
          passed: count,
          failed: 0,
          skipped: 0,
          inputs: regressionInputs,
          configUpgradeFixtureTransformations: configured.transformations,
          sessionFixtureTransformations: sessionConfigured.transformations,
          bootFixtureTransformations: bootConfigured.transformations,
          bootPublicDelivery: bootDelivery
            ? {
                authoredTests: 13,
                additionalIdentityTests: 1,
                declarationEntries: [
                  "@foundation/boot",
                  "@foundation/release-contracts",
                  "@foundation/release-contracts/validation",
                ],
                declarationFixture: bootDeclarationFixture,
                identityFixture: bootIdentityFixture,
                testPort:
                  "Explicit JS NativeBootBinding only; not native ledger/OS acceptance",
              }
            : null,
          command: [
            process.execPath,
            "--test",
            "--test-reporter=tap",
            ...regressionFiles,
          ],
          sessionCoordinatorTestPorts: sessionDelivery
            ? "Installed JS coordinators with explicit NativeSession/credential test ports; not native authority or OS persistence proof"
            : null,
          configUpgradeOriginalTestCount: 53,
          publicIdentityAdditionalTests: 1,
        },
        regressionOutput: regressions,
        output: output.trim(),
      });
    }
    // Exercise a version-only upgrade of the independent network package.
    // This proves delivery mechanics, not semantic compatibility of a future change.
    const upgrade = path.join(temporary, "network-upgrade");
    fs.mkdirSync(upgrade);
    const source = path.join(
      temporary,
      "consumer-a/node_modules/@foundation/network",
    );
    for (const item of fs.readdirSync(source))
      fs.cpSync(path.join(source, item), path.join(upgrade, item), {
        recursive: true,
      });
    const manifest = JSON.parse(
      fs.readFileSync(path.join(upgrade, "package.json"), "utf8"),
    );
    manifest.version = "0.1.0-next.1";
    fs.writeFileSync(
      path.join(upgrade, "package.json"),
      JSON.stringify(manifest, null, 2),
    );
    const packed = JSON.parse(
      run(
        "npm",
        ["pack", "--json", "--ignore-scripts", "--pack-destination", temporary],
        upgrade,
      ),
    )[0];
    // Exact dependent pins require a coordinated graph upgrade. Exercise this
    // synthetic version-only mechanism in a separate Network-only consumer.
    const consumer = path.join(temporary, "network-version-consumer");
    fs.mkdirSync(path.join(consumer, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(consumer, "package.json"),
      JSON.stringify({ private: true, type: "module" }),
    );
    fs.writeFileSync(
      path.join(consumer, "src/index.mjs"),
      `import assert from "node:assert/strict";
import {NetworkClient} from "@foundation/network";
const client = new NetworkClient({context:()=>({baseUrl:"https://example.invalid",environmentId:"test",moduleId:"upgrade",sessionId:"s"}),transport:async()=>({status:200,headers:{},bodyText:'{"ok":true}'})});
try {assert.deepEqual((await client.request({path:"/health"}).promise).data,{ok:true});} finally {client.dispose();}
`,
    );
    run(
      "npm",
      [
        "install",
        ...npmFlags,
        archives.find((item) => item.name === "@foundation/network").path,
      ],
      consumer,
    );
    run(process.execPath, ["src/index.mjs"], consumer);
    run(
      "npm",
      ["install", ...npmFlags, path.join(temporary, packed.filename)],
      consumer,
    );
    const installed = JSON.parse(
      fs.readFileSync(
        path.join(consumer, "node_modules/@foundation/network/package.json"),
        "utf8",
      ),
    );
    if (installed.version !== manifest.version)
      throw Error("Upgrade was not installed");
    run(process.execPath, ["src/index.mjs"], consumer);
    // Downgrade to the unchanged, original pilot package and run again.
    run(
      "npm",
      [
        "install",
        ...npmFlags,
        archives.find((item) => item.name === "@foundation/network").path,
      ],
      consumer,
    );
    const restored = JSON.parse(
      fs.readFileSync(
        path.join(consumer, "node_modules/@foundation/network/package.json"),
        "utf8",
      ),
    );
    if (
      restored.version !==
      archives.find((item) => item.name === "@foundation/network").version
    )
      throw Error("Original version was not restored");
    run(process.execPath, ["src/index.mjs"], consumer);
    for (const fixture of [...configurationFixtures, ...sessionFixtures])
      if (
        createHash("sha256")
          .update(fs.readFileSync(path.join(root, fixture.sourcePath)))
          .digest("hex") !== fixture.sha256
      )
        throw Error(
          "Captured regression test or service port changed during installed verification: " +
            fixture.sourcePath,
        );
    verifyBootFixturesUnchanged(bootFixtures);
    const archivePostflight = supplied
      ? archiveIdentity(validateSuppliedArchives(suppliedArchives))
      : undefined;
    if (
      supplied &&
      JSON.stringify(archivePreflight) !== JSON.stringify(archivePostflight)
    )
      throw Error(
        "Supplied archive identity changed during consumer verification",
      );
    return {
      status: "passed",
      ...(supplied
        ? {
            archiveSource: {
              kind: "frozen-supplied",
              repackedOrRebuilt: false,
              preflight: archivePreflight,
              postflight: archivePostflight,
            },
          }
        : {}),
      scope:
        "Two external SDK-only consumers; installed CLI and real npm tarballs; no native host/device claims",
      consumers: receipts,
      bootFixtureSourcePostflightUnchanged: bootDelivery ? true : null,
      versionOnlyUpgradeAndDowngrade: true,
      versionOnlyUpgradeScope:
        "Separate Network-only consumer. Exact first-party dependent pins require coordinated graph upgrades; no arbitrary mixed-version compatibility claim.",
      archives: archives.map(({ path: ignored, ...receipt }) => receipt),
      temporaryInputsRemoved: true,
    };
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

if (directInvocation(import.meta.url)) {
  const options = parseConsumerSmokeArguments(process.argv.slice(2));
  const ledger = options["--archives-ledger"];
  const report =
    options["--report"] ??
    path.join(root, "artifacts/foundation-v2/consumer-verification.json");
  if (ledger && fs.existsSync(report))
    throw Error("Refusing to overwrite supplied-archive evidence report");
  const ledgerBytes = ledger ? fs.readFileSync(ledger) : undefined;
  const receipt = smokeConsumer(
    ledger ? { archives: JSON.parse(ledgerBytes) } : {},
  );
  if (ledger) {
    if (!fs.readFileSync(ledger).equals(ledgerBytes))
      throw Error("Supplied archive ledger changed during verification");
    receipt.suppliedArchiveLedger = {
      path: ledger,
      sha256: createHash("sha256").update(ledgerBytes).digest("hex"),
    };
  }
  fs.mkdirSync(path.dirname(report), { recursive: true });
  fs.writeFileSync(report, JSON.stringify(receipt, null, 2) + "\n");
  console.log(JSON.stringify(receipt, null, 2));
}
