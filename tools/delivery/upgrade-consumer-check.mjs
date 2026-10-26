import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { directInvocation, root } from "./catalog.mjs";
import {
  validateSuppliedArchives,
  parseConsumerSmokeArguments,
} from "./consumer-smoke.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const peerVersions = {
  react: "19.2.3",
  "react-test-renderer": "19.2.3",
  "react-native": "0.84.0",
  "@types/react": "19.2.14",
};

/** Frozen installed SDKs and real React; RN widgets stay explicit test ports.
 * Never compiles product sources, packs candidates, invokes native builds or devices.
 */
export function checkUpgradeConsumer({ ledgerPath, reportPath }) {
  ledgerPath = path.resolve(ledgerPath);
  reportPath = path.resolve(reportPath);
  const inputsPath = reportPath + ".inputs.json";
  if (fs.existsSync(reportPath) || fs.existsSync(inputsPath))
    throw Error("Refusing to overwrite Upgrade component evidence");
  const ledgerBytes = fs.readFileSync(ledgerPath);
  const archives = validateSuppliedArchives(JSON.parse(ledgerBytes));
  const names = ["@foundation/config", "@foundation/app-upgrade"];
  const selected = archives.filter((item) => names.includes(item.name));
  if (selected.length !== 2)
    throw Error("Frozen Config/Upgrade archives required");
  const fixturePath = path.join(
    root,
    "packages/foundation-app-upgrade/guide.renderer.cjs",
  );
  const original = fs.readFileSync(fixturePath, "utf8");
  const replacements = {
    '"./src/UpgradeGuide.tsx"': '"@foundation/app-upgrade/UpgradeGuide"',
    '"./src/index.ts"': '"@foundation/app-upgrade"',
    '"./src/schema.ts"': '"@foundation/app-upgrade/schema"',
  };
  let testSource = original;
  for (const [from, to] of Object.entries(replacements)) {
    if (testSource.split(from).length !== 2)
      throw Error("Guide fixture import shape changed: " + from);
    testSource = testSource.replace(from, to);
  }
  const metadata = JSON.parse(
    fs.readFileSync(path.join(root, "package.json"), "utf8"),
  );
  for (const [name, version] of Object.entries(peerVersions))
    if (metadata.devDependencies[name] !== version)
      throw Error(
        "Explicit reviewed peer differs from locked Root metadata: " + name,
      );
  const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-installed-upgrade-guide-"),
  );
  const consumer = path.join(temporary, "consumer");
  fs.mkdirSync(consumer);
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  const report = {
    status: "RUNNING",
    scope:
      "Physically installed frozen Config/Upgrade archives, real React renderer and actual Guide declarations. RN View/Text/Pressable are explicit string ports; no native/OS/widget acceptance.",
    ledger: {
      path: ledgerPath,
      sha256: sha(ledgerBytes),
      count: archives.length,
    },
    candidateArchivesRepackedOrRebuilt: false,
    commands: [],
    fixture: {
      path: path.relative(root, fixturePath),
      originalSha256: sha(original),
      stagedSha256: sha(testSource),
      changes: replacements,
      originalAssertionsRetained: true,
    },
  };
  const command = (argv, cwd = consumer) => {
    const result = spawnSync(argv[0], argv.slice(1), {
      cwd,
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    });
    report.commands.push({
      argv,
      exitCode: result.status,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
    });
    if (result.error || result.status !== 0)
      throw Error(
        "Command failed: " +
          argv[0] +
          " " +
          argv.slice(1).join(" ") +
          "\n" +
          (result.error?.message ?? "") +
          "\n" +
          result.stdout +
          result.stderr,
      );
    return result.stdout;
  };
  const typeSource = `import {UpgradeGuide} from '@foundation/app-upgrade/UpgradeGuide';
import {createUpgradeController,type UpgradeController} from '@foundation/app-upgrade';
import {catalog} from '@foundation/app-upgrade/schema';
import type {Options as ConfigOptions} from '@foundation/config';
export type InstalledOptions = ConfigOptions;
export const actualGuide = UpgradeGuide;
export const actualController = createUpgradeController;
export const actualCatalog = catalog;
export type ActualGuideProps = Parameters<typeof UpgradeGuide>[0];
export function props(client: UpgradeController): ActualGuideProps {return {client,onRecovery(){}};}
`;
  const loader = `export function resolve(specifier,context,nextResolve){if(specifier==='react'||specifier.startsWith('react/')||specifier==='react-native'||specifier.startsWith('react-native/'))throw Error('Root entry imported forbidden UI runtime: '+specifier);return nextResolve(specifier,context);}\n`;
  const jestConfig = {
    rootDir: consumer,
    testEnvironment: "node",
    testMatch: ["**/guide.renderer.cjs"],
    moduleDirectories: ["node_modules"],
    transformIgnorePatterns: ["/node_modules/(?!@foundation/)"],
    transform: {
      "^.+\\.(?:[jt]sx?|cjs)$": [
        path.join(root, "node_modules/babel-jest"),
        {
          babelrc: false,
          configFile: false,
          presets: [path.join(root, "node_modules/@react-native/babel-preset")],
        },
      ],
    },
  };
  const inputs = {
    runner: {
      path: path.relative(root, new URL(import.meta.url).pathname),
      sha256: sha(fs.readFileSync(new URL(import.meta.url))),
      utf8Source: fs.readFileSync(new URL(import.meta.url), "utf8"),
    },
    fixture: {
      originalSha256: sha(original),
      originalUtf8: original,
      stagedSha256: sha(testSource),
      stagedUtf8: testSource,
    },
    typeSource,
    rootEntryUIBlockLoader: loader,
    jestConfig,
    lockedToolchain: Object.fromEntries(
      [
        "jest",
        "babel-jest",
        "@react-native/babel-preset",
        "typescript",
        ...Object.keys(peerVersions),
      ].map((name) => [name, metadata.devDependencies[name]]),
    ),
  };
  fs.writeFileSync(inputsPath, JSON.stringify(inputs, null, 2) + "\n");
  report.executionInputs = {
    path: inputsPath,
    sha256: sha(fs.readFileSync(inputsPath)),
  };
  function inspectInstalledMembers() {
    return selected.map((item) => {
      const directory = path.join(consumer, "node_modules", item.name);
      if (fs.lstatSync(directory).isSymbolicLink())
        throw Error("Installed SDK cannot be workspace-linked");
      return {
        name: item.name,
        version: item.version,
        archiveSha256: item.sha256,
        members: item.files.map((member) => {
          const file = path.join(directory, member);
          if (
            !fs.lstatSync(file).isFile() ||
            fs.lstatSync(file).isSymbolicLink()
          )
            throw Error("Installed member must be a regular file");
          const extracted = spawnSync(
            "tar",
            ["-xOf", item.path, "package/" + member],
            { maxBuffer: 8 * 1024 * 1024 },
          );
          if (
            extracted.status !== 0 ||
            !extracted.stdout.equals(fs.readFileSync(file))
          )
            throw Error(
              "Installed member differs from frozen archive: " + member,
            );
          return {
            path: member,
            sha256: sha(extracted.stdout),
            bytes: extracted.stdout.length,
          };
        }),
      };
    });
  }
  try {
    fs.writeFileSync(
      path.join(consumer, "package.json"),
      JSON.stringify({ private: true, type: "module" }),
    );
    command([
      "npm",
      "install",
      "--offline",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      ...selected.map((item) => item.path),
      ...Object.entries(peerVersions).map(
        ([name, version]) => name + "@" + version,
      ),
    ]);
    const lockBytes = fs.readFileSync(path.join(consumer, "package-lock.json"));
    const lock = JSON.parse(lockBytes);
    for (const item of selected) {
      const actual = lock.packages["node_modules/" + item.name];
      if (
        actual?.version !== item.version ||
        actual.integrity !== item.integrity ||
        Object.keys(lock.packages).filter((name) =>
          name.endsWith("node_modules/" + item.name),
        ).length !== 1
      )
        throw Error(
          "Installed frozen SDK lock identity mismatch: " + item.name,
        );
    }
    for (const [name, version] of Object.entries(peerVersions))
      if (lock.packages["node_modules/" + name]?.version !== version)
        throw Error("Installed peer version differs: " + name);
    report.installationLock = {
      sha256: sha(lockBytes),
      utf8: lockBytes.toString("utf8"),
    };
    report.installedBefore = inspectInstalledMembers();
    fs.writeFileSync(path.join(consumer, "block-ui-loader.mjs"), loader);
    report.rootEntryWithoutUIRuntime = command([
      process.execPath,
      "--experimental-loader",
      "./block-ui-loader.mjs",
      "--input-type=module",
      "-e",
      "const api=await import('@foundation/app-upgrade');if(typeof api.createUpgradeController!=='function')throw Error('Missing root factory');console.log('PASS_ROOT_WITH_UI_RUNTIME_BLOCKED');",
    ]).trim();
    fs.writeFileSync(path.join(consumer, "guide.renderer.cjs"), testSource);
    fs.writeFileSync(
      path.join(consumer, "jest.config.cjs"),
      "module.exports=" + JSON.stringify(jestConfig, null, 2) + ";\n",
    );
    const resultFile = path.join(consumer, "jest-results.json");
    command([
      process.execPath,
      path.join(root, "node_modules/jest/bin/jest.js"),
      "--config",
      path.join(consumer, "jest.config.cjs"),
      "--runInBand",
      "--no-cache",
      "--json",
      "--outputFile",
      resultFile,
    ]);
    const result = JSON.parse(fs.readFileSync(resultFile, "utf8"));
    if (
      !result.success ||
      result.numPassedTests !== 4 ||
      result.numFailedTests ||
      result.numPendingTests ||
      result.numTodoTests
    )
      throw Error(
        "Four complete original installed Guide renderer tests required",
      );
    report.renderer = {
      passed: result.numPassedTests,
      failed: result.numFailedTests,
      skipped: result.numPendingTests,
      results: result.testResults,
    };
    fs.writeFileSync(path.join(consumer, "consumer.ts"), typeSource);
    command([
      process.execPath,
      path.join(root, "node_modules/typescript/bin/tsc"),
      "--noEmit",
      "--strict",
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
      "--esModuleInterop",
      "consumer.ts",
    ]);
    report.actualGuideDeclarations = true;
    report.installedAfter = inspectInstalledMembers();
    if (
      JSON.stringify(report.installedBefore) !==
      JSON.stringify(report.installedAfter)
    )
      throw Error(
        "Installed product changed during renderer/declaration checks",
      );
    if (sha(fs.readFileSync(fixturePath)) !== sha(original))
      throw Error("Original renderer fixture changed during execution");
    if (!fs.readFileSync(ledgerPath).equals(ledgerBytes))
      throw Error("Frozen ledger changed");
    report.archivePostflight = validateSuppliedArchives(
      JSON.parse(ledgerBytes),
    ).map(({ name, version, integrity, sha256 }) => ({
      name,
      version,
      integrity,
      sha256,
    }));
    report.toolchain = inputs.lockedToolchain;
    report.status = "PASS_INSTALLED_UPGRADE_GUIDE_REACT_AND_DECLARATIONS";
  } catch (error) {
    report.status = "FAILED";
    report.error = String(error.stack ?? error);
    throw error;
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
    report.cleanup = {
      temporaryConsumerRemoved: !fs.existsSync(temporary),
      sharedCachesRetained: true,
      deviceOrNativeBuildOperations: false,
    };
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
  }
  return report;
}

if (directInvocation(import.meta.url)) {
  const options = parseConsumerSmokeArguments(process.argv.slice(2));
  if (!options["--archives-ledger"] || !options["--report"])
    throw Error("Pass --archives-ledger and a fresh --report explicitly");
  const report = checkUpgradeConsumer({
    ledgerPath: options["--archives-ledger"],
    reportPath: options["--report"],
  });
  console.log(
    JSON.stringify(
      {
        status: report.status,
        renderer: { passed: report.renderer.passed },
        actualGuideDeclarations: report.actualGuideDeclarations,
        cleanup: report.cleanup,
      },
      null,
      2,
    ),
  );
}
