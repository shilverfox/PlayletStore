import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { readCatalog, root } from "../../../tools/delivery/catalog.mjs";
import { validatePublishedFiles } from "../../../tools/delivery/pack-packages.mjs";
import { sourceImports } from "../../../tools/delivery/build-packages.mjs";

const destination = path.resolve(process.argv[2] ?? "");
if (!process.argv[2] || fs.existsSync(destination))
  throw Error("A fresh evidence directory is required");
const catalog = readCatalog();
fs.mkdirSync(destination, { recursive: true });
const products = path.join(destination, "products");
fs.mkdirSync(products);
const archives = path.join(products, "packages");
fs.mkdirSync(archives);
const temporary = fs.mkdtempSync(
  path.join(os.tmpdir(), "foundation-all41-installed-"),
);

const report = {
  schemaVersion: 1,
  scope:
    "Exact npm archive consumption; supplied snapshots stay historical and source-version drift is explicit",
  status: "RUNNING",
  startedAt: new Date().toISOString(),
  packages: [],
  commands: [],
  consumers: [],
  nativeBuildOrOsRun: false,
  sourceProductsCopied: false,
  cleanup: { temporary, removed: false },
};
const save = () =>
  fs.writeFileSync(
    path.join(destination, "verification.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
let serial = 0;
function run(label, executable, args, cwd, timeout = 300_000) {
  const basename = String(++serial).padStart(3, "0") + "-" + label;
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    timeout,
    maxBuffer: 16 * 1024 * 1024,
  });
  fs.writeFileSync(
    path.join(destination, basename + ".log"),
    (result.stdout ?? "") +
      "\n" +
      (result.stderr ?? "") +
      (result.error ? "\n" + result.error.stack : ""),
  );
  report.commands.push({
    label,
    executable,
    args,
    cwd,
    exitCode: result.status,
    signal: result.signal,
    error: result.error?.message ?? null,
    log: basename + ".log",
  });
  save();
  if (result.error || result.status !== 0)
    throw Error(label + " failed: " + basename + ".log");
  return result.stdout;
}
const digest = (value, algorithm = "sha256") =>
  createHash(algorithm).update(value).digest("hex");
const sourceFixtures = [
  ["foundation-debug", "debug.test.ts"],
  ["foundation-debug", "debug-controller.test.ts"],
  ["foundation-debug", "debug-controller-http.test.ts"],
  ["foundation-native-debug", "debug.test.ts"],
  ["foundation-module-policy", "gate.test.ts"],
  ["foundation-observability", "observability.test.ts"],
  ["foundation-observability", "native-storage.test.ts"],
  ["foundation-routing", "routing.test.ts"],
  ["foundation-routing", "deep-link-inbox.test.ts"],
  ["module-contracts", "artifact-manifest.test.mjs"],
  ["foundation-module-runtime", "runtime.test.ts"],
  ["foundation-module-runtime", "repair.test.ts"],
  ["foundation-module-runtime", "native-inventory.test.ts"],
  ["foundation-module-runtime", "repack-local.test.ts"],
  ["foundation-release-runtime", "runtime.test.ts"],
  ["foundation-release-runtime", "native-installer.test.ts"],
];
function stageFixtures(consumer) {
  const targets = new Map();
  for (const item of catalog.packages)
    for (const [entry, condition] of Object.entries(
      item.manifest.exports ?? {},
    )) {
      if (!condition?.types || !condition?.import) continue;
      if (!condition.import.startsWith("./dist/")) {
        targets.set(
          path.resolve(item.absoluteDirectory, condition.import),
          item.name + (entry === "." ? "" : entry.slice(1)),
        );
        continue;
      }
      const relative = condition.import
        .slice("./dist/".length)
        .replace(/\.js$/, "");
      for (const suffix of [".ts", ".tsx"])
        targets.set(
          path.resolve(
            item.absoluteDirectory,
            item.sourceRoot ?? "src",
            relative + suffix,
          ),
          item.name + (entry === "." ? "" : entry.slice(1)),
        );
    }
  targets.set(
    path.join(root, "packages/foundation-native-network/src/download.ts"),
    "@foundation/native-network",
  );
  const records = [];
  const schema = path.join(
    root,
    "packages/module-contracts/artifact-manifest.schema.json",
  );
  fs.mkdirSync(path.join(consumer, "tests"), { recursive: true });
  fs.copyFileSync(
    schema,
    path.join(consumer, "tests/artifact-manifest.schema.json"),
  );
  records.push({
    source: path.relative(root, schema),
    staged: "tests/artifact-manifest.schema.json",
    originalSha256: digest(fs.readFileSync(schema)),
    stagedSha256: digest(fs.readFileSync(schema)),
    changes: [],
    role: "Reference schema data fixture; no assertion of a published JSON export",
  });
  const stage = (original, output, overrides = {}) => {
    const input = fs.readFileSync(original, "utf8");
    let staged = input;
    const changes = [];
    for (const node of sourceImports(input, original).items.reverse()) {
      if (!node.text.startsWith(".")) continue;
      const resolved = path.resolve(path.dirname(original), node.text);
      const replacement = overrides[node.text] ?? targets.get(resolved);
      if (!replacement)
        throw Error(
          "Unmapped fixture source import: " + original + ": " + node.text,
        );
      staged =
        staged.slice(0, node.getStart()) +
        JSON.stringify(replacement) +
        staged.slice(node.end);
      changes.push({ from: node.text, to: replacement });
    }
    const subprocessLocator = 'new URL("./src/node.ts", import.meta.url).href';
    if (staged.includes(subprocessLocator)) {
      staged = staged.replaceAll(
        subprocessLocator,
        'import.meta.resolve("@foundation/module-runtime/node")',
      );
      changes.push({
        from: subprocessLocator,
        to: 'import.meta.resolve("@foundation/module-runtime/node")',
        reason: "Child process must load the physically installed Node adapter",
      });
    }
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, staged);
    records.push({
      source: path.relative(root, original),
      staged: path.relative(consumer, output),
      originalSha256: digest(input),
      stagedSha256: digest(staged),
      changes,
    });
  };
  for (const [directory, filename] of sourceFixtures)
    stage(
      path.join(root, "packages", directory, filename),
      path.join(consumer, "tests", directory + "-" + filename),
      {
        "../../services/debug-api/service.mjs": "./fixtures/debug-service.mjs",
      },
    );
  stage(
    path.join(root, "services/debug-api/service.mjs"),
    path.join(consumer, "tests/fixtures/debug-service.mjs"),
  );
  // The private diagnostic caller is an explicit test fixture, not a published SDK.
  stage(
    path.join(root, "packages/foundation-ui/src/UIShowcase.tsx"),
    path.join(consumer, "tests/fixtures/UIShowcase.tsx"),
    { "../assets/foundation-sample.png": "./sample.png" },
  );
  fs.writeFileSync(
    path.join(consumer, "tests/fixtures/sample.png"),
    "image mock fixture",
  );
  stage(
    path.join(root, "packages/foundation-ui/ui.renderer.cjs"),
    path.join(consumer, "tests/ui.renderer.cjs"),
    { "./src/UIShowcase.tsx": "./fixtures/UIShowcase.tsx" },
  );
  fs.writeFileSync(
    path.join(consumer, "tests/image.cjs"),
    "module.exports = 1;\n",
  );
  return records;
}
try {
  // Root owns the prior complete build/check. This runner never rebuilds dist or bypasses file validation.
  const suppliedLedger = process.argv[3] ? path.resolve(process.argv[3]) : null;
  const suppliedDocument = suppliedLedger
    ? JSON.parse(fs.readFileSync(suppliedLedger))
    : null;
  const supplied = suppliedDocument
    ? Array.isArray(suppliedDocument)
      ? suppliedDocument.map((item) => ({ ...item, archive: item.path }))
      : suppliedDocument.packages
    : null;
  const requireCurrent = process.argv.includes("--require-current");
  if (
    suppliedLedger &&
    (!Array.isArray(supplied) || supplied.length !== catalog.packages.length)
  )
    throw Error(
      "Supplied ledger must contain the complete registered package set",
    );
  report.sourceCatalogDrift = [];
  report.requireCurrentVersions = requireCurrent;
  if (suppliedLedger)
    report.suppliedArchiveLedger = {
      sourceCliVersion: catalog.packages.find(
        (item) => item.name === "@foundation/native-consumer",
      ).manifest.version,
      path: suppliedLedger,
      sha256: digest(fs.readFileSync(suppliedLedger)),
    };
  for (const item of catalog.packages) {
    const prior = supplied?.find((record) => record.name === item.name);
    if (supplied && !prior)
      throw Error("Missing supplied archive coordinate: " + item.name);
    if (prior && prior.version !== item.manifest.version) {
      if (requireCurrent)
        throw Error(
          "Final archive version does not match current source: " + item.name,
        );
      report.sourceCatalogDrift ??= [];
      report.sourceCatalogDrift.push({
        name: item.name,
        suppliedArchiveVersion: prior.version,
        currentSourceVersion: item.manifest.version,
        scope:
          "Historical archive proof only; no claim for current source changes",
      });
    }
    const packed = prior
      ? {
          filename: path.basename(prior.archive),
          size: prior.bytes,
          integrity: prior.integrity,
          files: prior.files.map((file) => ({ path: file })),
        }
      : JSON.parse(
          run(
            "pack-" + item.name.slice(12),
            "npm",
            [
              "pack",
              "--json",
              "--ignore-scripts",
              "--pack-destination",
              archives,
            ],
            item.absoluteDirectory,
          ),
        )[0];
    validatePublishedFiles(item, packed);
    const archive = prior
        ? prior.archive
        : path.join(archives, packed.filename),
      bytes = fs.readFileSync(archive);
    if (prior?.sha256) assert.equal(digest(bytes), prior.sha256);
    assert.equal(
      "sha512-" + createHash("sha512").update(bytes).digest("base64"),
      packed.integrity,
    );
    report.packages.push({
      name: item.name,
      version: prior?.version ?? item.manifest.version,
      archive,
      sha256: digest(bytes),
      integrity: packed.integrity,
      files: packed.files.map((file) => file.path),
      bytes: packed.size,
    });
    save();
  }
  assert.equal(report.packages.length, 41);
  const consumer = path.join(temporary, "full");
  fs.mkdirSync(consumer);
  const requireRoot = createRequire(path.join(root, "package.json"));
  const toolVersion = (name) => requireRoot(name + "/package.json").version;
  const manifest = {
    name: "foundation-public-installed-consumer",
    version: "0.0.0",
    private: true,
    type: "module",
    dependencies: {
      ...Object.fromEntries(
        report.packages.map((item) => [item.name, "file:" + item.archive]),
      ),
      react: "19.2.3",
      "react-native": "0.84.0",
    },
    devDependencies: {
      "@types/react": toolVersion("@types/react"),
      "@types/node": toolVersion("@types/node"),
      typescript: toolVersion("typescript"),
      "react-test-renderer": "19.2.3",
      qrcode: "1.5.4",
    },
  };
  fs.writeFileSync(
    path.join(consumer, "package.json"),
    JSON.stringify(manifest, null, 2),
  );
  run(
    "normal-npm-install-all41",
    "npm",
    ["install", "--no-audit", "--no-fund"],
    consumer,
  );
  const lockBytes = fs.readFileSync(path.join(consumer, "package-lock.json"));
  const lock = JSON.parse(lockBytes);
  const physical = [];
  for (const item of report.packages) {
    const installed = path.join(consumer, "node_modules", item.name),
      packageFile = path.join(installed, "package.json");
    assert.equal(fs.lstatSync(installed).isSymbolicLink(), false);
    assert.ok(
      fs
        .realpathSync(installed)
        .startsWith(
          fs.realpathSync(path.join(consumer, "node_modules")) + path.sep,
        ),
    );
    const metadata = JSON.parse(fs.readFileSync(packageFile));
    assert.equal(metadata.name, item.name);
    assert.equal(metadata.version, item.version);
    const entry = lock.packages["node_modules/" + item.name];
    assert.equal(entry.integrity, item.integrity);
    assert.equal(
      fs.realpathSync(
        path.resolve(consumer, decodeURIComponent(entry.resolved.slice(5))),
      ),
      fs.realpathSync(item.archive),
    );
    physical.push({
      name: item.name,
      version: metadata.version,
      realpath: fs.realpathSync(installed),
      symlink: false,
      resolved: entry.resolved,
      integrity: entry.integrity,
    });
  }
  for (const name of ["@foundation/core", "@foundation/scoped-storage"])
    assert.equal(
      Object.keys(lock.packages).filter((key) =>
        key.endsWith("node_modules/" + name),
      ).length,
      1,
    );
  const fixtures = stageFixtures(consumer);
  report.fixtureMigration = fixtures;
  report.testOnlySourcesCopied = [
    "services/debug-api/service.mjs",
    "packages/foundation-ui/src/UIShowcase.tsx",
  ];
  const declarations = [];
  report.installedDeclarationEntries = [];
  for (const item of report.packages) {
    const metadata = JSON.parse(
      fs.readFileSync(
        path.join(consumer, "node_modules", item.name, "package.json"),
      ),
    );
    for (const [entry, condition] of Object.entries(metadata.exports ?? {}))
      if (condition?.types) {
        const specifier = item.name + (entry === "." ? "" : entry.slice(1));
        declarations.push(specifier);
        const declarationFile = path.join(
          consumer,
          "node_modules",
          item.name,
          condition.types,
        );
        report.installedDeclarationEntries.push({
          specifier,
          path: fs.realpathSync(declarationFile),
          sha256: digest(fs.readFileSync(declarationFile)),
          packageIntegrity: item.integrity,
        });
      }
  }
  fs.writeFileSync(
    path.join(consumer, "contracts.ts"),
    declarations
      .map(
        (name, index) =>
          `export type InstalledEntry${index} = typeof import(${JSON.stringify(name)});`,
      )
      .join("\n") + "\n",
  );
  fs.writeFileSync(
    path.join(consumer, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          strict: true,
          noEmit: true,
          module: "ESNext",
          moduleResolution: "Bundler",
          target: "ES2022",
          skipLibCheck: true,
          resolveJsonModule: true,
          types: ["node", "react"],
        },
        files: ["contracts.ts"],
      },
      null,
      2,
    ),
  );
  run(
    "strict-installed-public-declarations",
    process.execPath,
    ["node_modules/typescript/lib/tsc.js", "--project", "tsconfig.json"],
    consumer,
  );
  const runtimeEntries = declarations.filter((name) =>
    [
      "@foundation/module-contracts",
      "@foundation/module-runtime",
      "@foundation/release-runtime",
      "@foundation/debug",
      "@foundation/native-debug",
      "@foundation/module-policy",
      "@foundation/observability",
      "@foundation/routing",
    ].some((prefix) => name === prefix || name.startsWith(prefix + "/")),
  );
  fs.writeFileSync(
    path.join(consumer, "runtime-public-probe.mjs"),
    `import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const output=[];
for (const specifier of ${JSON.stringify(runtimeEntries)}) {
  const module=await import(specifier), resolved=import.meta.resolve(specifier);
  assert.ok(resolved.includes('/node_modules/@foundation/'));
  output.push({specifier,resolved,exports:Object.keys(module).sort(),sha256:createHash('sha256').update(fs.readFileSync(fileURLToPath(resolved))).digest('hex')});
}
assert.equal((await import('@foundation/debug/controller')).DebugControllerError,(await import('@foundation/debug/errors')).DebugControllerError);
assert.equal((await import('@foundation/release-runtime/health-commit')).validateHealthCommit,(await import('@foundation/release-contracts')).validateHealthCommit);
console.log(JSON.stringify(output,null,2));
`,
  );
  report.installedRuntimeEntries = JSON.parse(
    run(
      "installed-public-runtime-resolution-and-identities",
      process.execPath,
      ["runtime-public-probe.mjs"],
      consumer,
    ),
  );
  run(
    "installed-node-behavior",
    process.execPath,
    [
      "--test",
      ...sourceFixtures.map(
        ([directory, filename]) => "tests/" + directory + "-" + filename,
      ),
    ],
    consumer,
  );
  const jestConfig = {
    rootDir: consumer,
    testEnvironment: "node",
    testMatch: ["**/ui.renderer.cjs"],
    moduleDirectories: ["node_modules"],
    moduleNameMapper: { "\\.png$": "<rootDir>/tests/image.cjs" },
    transformIgnorePatterns: ["/node_modules/(?!@foundation/)"],
    transform: {
      "^.+\\.[jt]sx?$": [
        path.join(root, "node_modules/babel-jest"),
        {
          babelrc: false,
          configFile: false,
          presets: [path.join(root, "node_modules/@react-native/babel-preset")],
        },
      ],
    },
  };
  fs.writeFileSync(
    path.join(consumer, "jest.config.cjs"),
    "module.exports=" + JSON.stringify(jestConfig) + ";\n",
  );
  run(
    "installed-ui-renderer",
    process.execPath,
    [
      path.join(root, "node_modules/jest/bin/jest.js"),
      "--config",
      "jest.config.cjs",
      "--runInBand",
    ],
    consumer,
  );
  // Exercise both identities through the actually installed CLI binary; preserve the combined full App.
  const cli = path.join(
    consumer,
    "node_modules/.bin/foundation-native-consumer",
  );
  for (const name of ["InstalledAlpha", "InstalledBeta"]) {
    const output = path.join(temporary, name);
    run(
      "installed-cli-" + name,
      cli,
      [
        "--base",
        "foundation",
        "--bundler",
        "federation",
        "--name",
        name,
        "--application-id",
        "org.example." + name.toLowerCase(),
        "--foundation-packages-dir",
        path.dirname(report.packages[0].archive),
        "--destination",
        output,
      ],
      consumer,
    );
    const generated = JSON.parse(
      fs.readFileSync(path.join(output, "package.json")),
    );
    assert.equal(
      generated.dependencies["@foundation/core"],
      "file:" +
        report.packages.find((item) => item.name === "@foundation/core")
          .archive,
    );
    assert.equal(
      generated.devDependencies["@foundation/federation-build"],
      "file:" +
        report.packages.find(
          (item) => item.name === "@foundation/federation-build",
        ).archive,
    );
    const sourceProducts = path.join(products, name);
    fs.cpSync(output, sourceProducts, { recursive: true });
  }
  run(
    "normal-npm-ci-same-lock",
    "npm",
    ["ci", "--no-audit", "--no-fund"],
    consumer,
  );
  assert.deepEqual(
    fs.readFileSync(path.join(consumer, "package-lock.json")),
    lockBytes,
  );
  run(
    "strict-installed-declarations-after-ci",
    process.execPath,
    ["node_modules/typescript/lib/tsc.js", "--project", "tsconfig.json"],
    consumer,
  );
  fs.copyFileSync(
    path.join(consumer, "package-lock.json"),
    path.join(products, "all41-package-lock.json"),
  );
  fs.copyFileSync(
    path.join(consumer, "package.json"),
    path.join(products, "all41-package.json"),
  );
  fs.copyFileSync(
    path.join(consumer, "contracts.ts"),
    path.join(products, "contracts.ts"),
  );
  report.consumers.push({
    identity: manifest.name,
    installedPackages: physical,
    declarations: declarations.length,
    suppliedCliVersion: report.packages.find(
      (item) => item.name === "@foundation/native-consumer",
    ).version,
    singleCoreAndStorage: true,
    normalInstallAndCi: true,
    lockUnchangedByCi: true,
    lockSha256: digest(lockBytes),
  });
  report.versionGraphMatchesSource = report.sourceCatalogDrift.length === 0;
  report.status = requireCurrent
    ? "PASSED_FINAL41_INSTALLED_PUBLIC_DECLARATIONS_AND_SDK_BEHAVIOR_NO_NATIVE_RUN"
    : "PASSED_FROZEN_ALL41_INSTALLED_PUBLIC_DECLARATIONS_AND_SDK_BEHAVIOR_NO_NATIVE_RUN";
} catch (error) {
  report.status = "FAILED";
  report.error = error.stack;
  process.exitCode = 1;
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
  report.cleanup.removed = !fs.existsSync(temporary);
  report.finishedAt = new Date().toISOString();
  save();
}
