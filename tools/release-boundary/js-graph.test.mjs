import test from "node:test";
import assert from "node:assert/strict";
import { verifyProductionGraph } from "./verify-js-graph.mjs";
const paths = [
  "apps/mobile/index.production.js",
  "apps/mobile/src/foundation/BootHostRuntime.tsx",
  "apps/mobile/src/foundation/UpgradeBoundary.tsx",
  "apps/mobile/src/foundation/upgrade-admission.ts",
  "apps/mobile/src/foundation/host-session-identity.ts",
  "apps/mobile/src/foundation/host-session-platform-runtime.ts",
  "packages/foundation-session/dist/fenced-v2.js",
  "packages/foundation-boot/dist/index.js",
  "packages/foundation-release-contracts/dist/index.js",
  "packages/foundation-release-contracts/dist/validation.js",
];
const map = () => ({
  version: 3,
  sources: paths,
  sourcesContent: paths.map(() => "/* module source */"),
});
test("source graph gate refuses internal controllers even when production entry also exists", () => {
  const input = map();
  input.sources = [
    ...input.sources,
    "apps/mobile/src/foundation/DebugHost.tsx",
  ];
  input.sourcesContent = [...input.sourcesContent, ""];
  assert.throws(() => verifyProductionGraph(input, "ios"), /Internal source/);
});
test("source graph gate refuses empty or truncated source inventory", () => {
  assert.throws(
    () =>
      verifyProductionGraph(
        { version: 3, sources: [], sourcesContent: [] },
        "ios",
      ),
    /Complete/,
  );
  const input = map();
  input.sourcesContent = [];
  assert.throws(() => verifyProductionGraph(input, "ios"), /Complete/);
  assert.throws(
    () =>
      verifyProductionGraph(
        {
          ...map(),
          sources: paths.slice(1),
          sourcesContent: paths.slice(1).map(() => ""),
        },
        "ios",
      ),
    /Missing production runtime/,
  );
});
test("source graph gate distinguishes owned source from vendor node_modules", () => {
  const input = map();
  input.sources = [
    ...input.sources,
    "apps/mobile/node_modules/vendor/Diagnostics.js",
  ];
  input.sourcesContent = [...input.sourcesContent, ""];
  const result = verifyProductionGraph(input, "android");
  assert.equal(result.ownedSources, 6);
  assert.equal(result.totalSources, 11);
});
test("public Session dist cannot hide a second private Session or Storage implementation", () => {
  for (const privateSource of [
    "packages/foundation-session/src/fenced-v2.ts",
    "packages/foundation-storage/src/index.ts",
    "apps/mobile/node_modules/@foundation/session/src/index.ts",
  ]) {
    const input = map();
    input.sources = [...input.sources, privateSource];
    input.sourcesContent = [
      ...input.sourcesContent,
      "/* forbidden old implementation */",
    ];
    assert.throws(() => verifyProductionGraph(input, "ios"), /Internal source/);
  }
});
test("public Boot and contract output cannot hide private copies on any platform", () => {
  const harmony = [
    "apps/harmony/index.production.js",
    "apps/harmony/harmony/entry/src/main/js/HarmonyReleaseExecution.ts",
    "apps/harmony/harmony/entry/src/main/js/HarmonyReleaseContext.ts",
    "apps/harmony/release/ReleaseModuleRegistry.js",
    "apps/harmony/release/ReleaseModuleSlots.js",
    ...paths.slice(-3),
  ];
  for (const platform of ["android", "ios", "harmony"]) {
    const sources = platform === "harmony" ? harmony : paths;
    const input = {
      version: 3,
      sources,
      sourcesContent: sources.map(() => "/* module */"),
    };
    assert.equal(
      verifyProductionGraph(input, platform).forbiddenModules.length,
      0,
    );
    for (const privateSource of [
      "packages/foundation-boot/src/index.ts",
      "packages/foundation-release-contracts/src/validation.ts",
      "apps/mobile/node_modules/@foundation/boot/src/index.ts",
    ])
      assert.throws(
        () =>
          verifyProductionGraph(
            {
              ...input,
              sources: [...sources, privateSource],
              sourcesContent: [...input.sourcesContent, "/* old source */"],
            },
            platform,
          ),
        /Internal source/,
      );
    const missing = sources.filter(
      (s) => !s.endsWith("release-contracts/dist/validation.js"),
    );
    assert.throws(
      () =>
        verifyProductionGraph(
          {
            ...input,
            sources: missing,
            sourcesContent: missing.map(() => "/* module */"),
          },
          platform,
        ),
      /Missing production runtime module/,
    );
  }
});
