import fs from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { CORE_SHARED_VERSION } from "@foundation/federation-build/shared";
import { verifyProductionGraph } from "../../tools/release-boundary/verify-js-graph.mjs";

/** Execute the actual emitted MF bootstrap and Core provider in a JS VM while
 * withholding only the React Native app entry. No mock Federation/Core module,
 * artifact qualification, native engine, device or business startup is claimed. */
export function verifyProductionFederation({ bundle, sourceMap, platform }) {
  const bytes = fs.readFileSync(bundle),
    source = bytes.toString("utf8"),
    map = JSON.parse(fs.readFileSync(sourceMap, "utf8"));
  const membership = verifyProductionGraph(map, platform);
  const marker = "var __webpack_exports__=__webpack_require__.x()";
  if (source.split(marker).length !== 2)
    throw Error(
      "Unique Production startup marker required for isolated bootstrap probe",
    );
  const matches = [
    ...source.matchAll(
      /__webpack_require__\.x=function\(\)\{if\(hasRun\|\|\(hasRun=!0,__webpack_require__\((\d+)\)\)/g,
    ),
  ];
  if (matches.length !== 1)
    throw Error("Actual emitted Federation startup wrapper required");
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    AbortController,
    performance,
    TextEncoder,
    TextDecoder,
    fetch: () => {
      throw Error("Production bootstrap probe must not fetch remotes");
    },
  };
  sandbox.globalThis = sandbox;
  sandbox.global = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(
    source.replace(
      marker,
      "globalThis.__productionBundleRequire=__webpack_require__",
    ),
    sandbox,
    { timeout: 10000, filename: "actual-production-bootstrap.bundle" },
  );
  const runtime = sandbox.__productionBundleRequire;
  const rows =
    runtime?.initializeSharingData?.scopeToSharingDataMapping?.default;
  if (!Array.isArray(rows))
    throw Error("Actual emitted shared-provider registry missing");
  const providers = rows.filter((item) => item.name === "@foundation/core");
  if (providers.length !== 1)
    throw Error("Exactly one actual Core provider required");
  const core = providers[0];
  if (
    core.version !== CORE_SHARED_VERSION ||
    core.requiredVersion !== CORE_SHARED_VERSION ||
    core.strictVersion !== 1 ||
    core.singleton !== 1 ||
    core.eager !== 1
  )
    throw Error("Production Core sharing policy differs");
  const exports = core.factory()();
  if (
    typeof exports.ModuleScope !== "function" ||
    core.factory()().ModuleScope !== exports.ModuleScope
  )
    throw Error("Compiled Core factory identity mismatch");
  const scope = new exports.ModuleScope({
    moduleId: "production-bootstrap-probe",
    sessionId: "owned-js-scope",
  });
  scope.dispose();
  runtime(Number(matches[0][1]));
  const instance = runtime.federation?.instance;
  if (
    !instance ||
    instance.options.name !== "foundation_production" ||
    instance.options.remotes.length !== 0
  )
    throw Error(
      "Actual Production MF instance has unexpected identity/remotes",
    );
  const sharedFactory = instance.loadShareSync("@foundation/core");
  if (typeof sharedFactory !== "function")
    throw Error("Enhanced MF Core factory unavailable");
  const shared = sharedFactory();
  if (shared.ModuleScope !== exports.ModuleScope)
    throw Error("Enhanced MF consumer received a second Core constructor");
  const versions = Object.keys(
    instance.shareScopeMap.default["@foundation/core"],
  );
  if (versions.length !== 1 || versions[0] !== CORE_SHARED_VERSION)
    throw Error("Duplicate Core versions registered");
  if (
    instance.options.plugins.some(
      (plugin) => plugin.name === "foundation-module-fallback",
    )
  )
    throw Error("Development fallback leaked into Production");
  return {
    passed: true,
    platform,
    bundleSHA256: createHash("sha256").update(bytes).digest("hex"),
    membership,
    core: {
      name: "@foundation/core",
      version: CORE_SHARED_VERSION,
      providers: providers.length,
      sameConstructor: true,
      strict: true,
      eager: true,
    },
    federation: {
      name: instance.options.name,
      remotes: 0,
      actualRuntimeInitialized: true,
    },
    nativeRuntimeExecuted: false,
    scope:
      "Actual Production emitted MF bootstrap and Core provider executed in Node VM; RN app entry intentionally withheld. No signed/native artifact load, engine ABI, device, business endpoint or health qualification.",
  };
}
