/** Shared validation scheduling. Plans are code-owned, never site-configured skips. */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const packages = [
  "foundation-core",
  "foundation-permissions",
  "foundation-app-upgrade",
  "foundation-module-policy",
  "foundation-connectivity",
  "foundation-config",
  "foundation-app-info",
  "foundation-lifecycle",
  "foundation-storage",
  "foundation-boot",
  "foundation-sdk",
  "foundation-environment",
  "foundation-session",
  "foundation-network",
  "foundation-files",
  "foundation-image",
  "foundation-native-network",
  "foundation-native-debug",
  "foundation-native-deeplink",
  "foundation-security",
  "foundation-module-runtime",
  "foundation-release-runtime",
  "foundation-debug",
  "foundation-routing",
  "foundation-observability",
  "foundation-ui",
  "module-contracts",
  "tooling",
];
const extraRoots = [
  "tests/native/mobile-host",
  "services/config-api",
  "services/app-upgrade-api",
  "services/debug-api",
  "services/release-api",
  "services/telemetry-api",
  "apps/release-console",
  "apps/harmony/harmony/entry/src/test",
];
function discover(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .flatMap((item) => {
      if (["node_modules", "dist", "build"].includes(item.name)) return [];
      const file = path.join(directory, item.name);
      if (item.isDirectory()) return discover(file);
      return item.isFile() && /\.test\.(mjs|cjs|ts)$/.test(item.name)
        ? [file]
        : [];
    });
}
export function discoverFoundationNodeTests(base) {
  return [
    ...packages.map((p) => path.join(base, "packages", p)),
    ...extraRoots.map((p) => path.join(base, p)),
  ].flatMap(discover);
}
export function foundationVerificationPlan(base, node = process.execPath) {
  base = path.resolve(base);
  const tests = discoverFoundationNodeTests(base);
  if (!tests.length) throw Error("No foundation tests found");
  if(fs.existsSync(path.join(base,"apps/harmony/harmony/entry/src/main/ets/foundation/HarmonyReleaseAdmission.ets"))){
    const wrapper=path.join(base,"apps/harmony/harmony/entry/src/test/release-control.test.cjs");
    if(tests.filter(file=>file===wrapper).length!==1)throw Error("Harmony release admission contract wrapper required exactly once");
  }
  if(fs.existsSync(path.join(base,"apps/harmony/harmony/entry/src/main/ets/foundation/HarmonyReleaseSignedContent.ets"))){
    const wrapper=path.join(base,"apps/harmony/harmony/entry/src/test/release-signed-content.test.cjs");
    if(tests.filter(file=>file===wrapper).length!==1)throw Error("Harmony signed content contract wrapper required exactly once");
  }
  const jest = path.join(base, "apps/mobile/node_modules/jest/bin/jest.js"),
    step = (name, args, cwd = base) => ({ name, argv: [node, ...args], cwd });
  return [
    step("node-contracts", ["--test", ...tests]),
    ...[
      "foundation-module-policy",
      "foundation-app-upgrade",
      "foundation-image",
      "foundation-ui",
    ].map((name) =>
      step("react-" + name, [
        jest,
        "--config",
        path.join(base, "packages", name, "jest.config.cjs"),
        "--runInBand",
      ]),
    ),
    step("react-ui-host", [
      jest,
      "--config",
      path.join(base, "packages/tooling/jest.ui-host.config.cjs"),
      "--runInBand",
    ]),
    step("react-harmony-module-resources", [
      jest,
      "--config",
      path.join(base, "apps/harmony/tooling/module-resources.jest.cjs"),
      "--runInBand",
    ]),
    step("react-harmony-native-diagnostics", [
      jest,
      "--config",
      path.join(base, "apps/harmony/tooling/native-diagnostics.jest.cjs"),
      "--runInBand",
    ]),
    step("harmony-adapter-types", [
      path.join(base, "apps/mobile/node_modules/typescript/bin/tsc"),
      "--noEmit", "--strict", "--skipLibCheck", "--target", "ES2022",
      "--module", "NodeNext", "--moduleResolution", "NodeNext",
      "--allowImportingTsExtensions", "--lib", "ES2022,DOM,DOM.Iterable",
      path.join(base, "apps/harmony/harmony/entry/src/main/js/HarmonyAdapters.ts"),
      path.join(base, "apps/harmony/harmony/entry/src/main/js/HarmonyModuleResources.ts"),
      path.join(base, "apps/harmony/harmony/entry/src/main/js/HarmonyReleasePreparation.ts"),
      path.join(base, "apps/harmony/harmony/entry/src/main/js/HarmonyReleaseContext.ts"),
      path.join(base, "apps/harmony/harmony/entry/src/main/js/HarmonyReleaseExecution.ts"),
      path.join(base, "apps/harmony/harmony/entry/src/main/js/HarmonyReleasePolicy.ts"),
    ]),
    step("ui-types", [
      path.join(base, "apps/mobile/node_modules/typescript/bin/tsc"),
      "--noEmit",
      "-p",
      path.join(base, "packages/foundation-ui/tsconfig.json"),
    ]),
    step("ui-lint", [
      path.join(base, "apps/mobile/node_modules/eslint/bin/eslint.js"),
      "--config",
      path.join(base, "packages/foundation-ui/eslint.config.mjs"),
      path.join(base, "packages/foundation-ui/src/**/*.{ts,tsx}"),
    ]),
  ];
}
/** CI invokes the shared entry once. It must not schedule its React suites again. */
export function ciValidationPlan(base, node = process.execPath) {
  base = path.resolve(base);
  return [
    {
      name: "contracts",
      argv: [node, path.join(base, "packages/tooling/verify-foundation.mjs")],
      cwd: base,
    },
    {
      name: "types",
      argv: [
        node,
        path.join(base, "apps/mobile/node_modules/typescript/bin/tsc"),
        "--noEmit",
      ],
      cwd: path.join(base, "apps/mobile"),
    },
  ];
}
export function runVerificationPlan(
  steps,
  { logDirectory, logPrefix = "validate-" } = {},
) {
  if (!Array.isArray(steps) || !steps.length || !/^[a-z0-9-]+$/.test(logPrefix))
    throw Error("Invalid verification plan");
  const names = new Set();
  for (const step of steps) {
    if (
      !step ||
      !/^[a-z0-9-]+$/.test(step.name) ||
      names.has(step.name) ||
      !path.isAbsolute(step.cwd) ||
      !Array.isArray(step.argv) ||
      !step.argv.length ||
      !step.argv.every(
        (v) => typeof v === "string" && v && !/[\x00\r\n]/.test(v),
      )
    )
      throw Error("Invalid verification step");
    names.add(step.name);
  }
  const checks = [];
  for (const step of steps) {
    let fd;
    try {
      if (logDirectory) {
        fs.mkdirSync(logDirectory, { recursive: true, mode: 0o700 });
        fd = fs.openSync(
          path.join(logDirectory, logPrefix + step.name + ".log"),
          "wx",
          0o600,
        );
      }
      const result = spawnSync(step.argv[0], step.argv.slice(1), {
        cwd: step.cwd,
        stdio: fd === undefined ? "inherit" : ["ignore", fd, fd],
        timeout: 90 * 60 * 1000,
      });
      if (result.error || result.status !== 0) {
        const error = Error(
          `Verification step ${step.name} failed (${result.signal ? "signal " + result.signal : "exit " + result.status})`,
        );
        error.step = step.name;
        error.exitCode = result.status;
        error.signal = result.signal;
        error.code = result.error?.code;
        throw error;
      }
      checks.push(step.name);
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
  return { checks };
}
