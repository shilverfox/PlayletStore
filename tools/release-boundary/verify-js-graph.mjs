import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

/** Audits a real source map's module membership, not native binaries or runtime reachability. */
export function verifyProductionGraph(map, platform) {
  if (
    !["android", "ios", "harmony"].includes(platform) ||
    map.version !== 3 ||
    !Array.isArray(map.sources) ||
    !map.sources.length ||
    !Array.isArray(map.sourcesContent) ||
    map.sources.length !== map.sourcesContent.length
  )
    throw Error("Complete version3 source map and explicit platform required");
  const sources = map.sources.map((s) => String(s).replaceAll("\\", "/"));
  const owned = sources.filter(
    (s) =>
      !s.includes("/node_modules/") &&
      (/apps\/(mobile|harmony)\//.test(s) ||
        /packages\/foundation-debug\//.test(s)),
  );
  const forbidden = sources.filter(
    (s) =>
      /(?:packages\/foundation-(?:session|storage|boot|release-contracts)|node_modules\/@foundation\/(?:session|scoped-storage|boot|release-contracts))\/src\//.test(
        s,
      ) ||
      (owned.includes(s) &&
        /(?:Fixture|Diagnostics|\/ModuleLab\.|\/DebugHost\.|\/debug-controller\.|\/release-(?:cancellation|health)-probe\.|\/NativeDiagnostics\.|\/modules\/DebugControllerHost\.|\/src\/internal\/)/i.test(
          s,
        )),
  );
  if (forbidden.length)
    throw Error("Internal source in production graph: " + forbidden.join(", "));
  const required =
    platform === "harmony"
      ? [
          "apps/harmony/index.production.js",
          "HarmonyReleaseExecution.ts",
          "HarmonyReleaseContext.ts",
          "ReleaseModuleRegistry.js",
          "ReleaseModuleSlots.js",
          "boot/dist/index.js",
          "release-contracts/dist/index.js",
          "release-contracts/dist/validation.js",
        ]
      : [
          "apps/mobile/index.production.js",
          "BootHostRuntime.tsx",
          "apps/mobile/src/foundation/UpgradeBoundary.tsx",
          "apps/mobile/src/foundation/upgrade-admission.ts",
          "host-session-identity.ts",
          "host-session-platform-runtime.ts",
          "session/dist/fenced-v2.js",
          "boot/dist/index.js",
          "release-contracts/dist/index.js",
          "release-contracts/dist/validation.js",
        ];
  for (const item of required)
    if (!sources.some((s) => s.includes(item)))
      throw Error("Missing production runtime module: " + item);
  for (let i = 0; i < sources.length; i++)
    if (owned.includes(sources[i]) && typeof map.sourcesContent[i] !== "string")
      throw Error("Owned source content missing");
  return {
    status: "PRODUCTION_SOURCE_MAP_MEMBERSHIP_PASSED",
    platform,
    totalSources: sources.length,
    ownedSources: owned.length,
    requiredModules: required,
    forbiddenModules: forbidden,
    scope:
      "Source map membership only; not a proof of binary safety, signing, execution or configured business endpoints.",
  };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [platform, mapFile, bundleFile] = process.argv.slice(2);
  const raw = fs.readFileSync(mapFile);
  const result = verifyProductionGraph(JSON.parse(raw), platform);
  const hash = (bytes) =>
    crypto.createHash("sha256").update(bytes).digest("hex");
  console.log(
    JSON.stringify(
      {
        ...result,
        sourceMapSha256: hash(raw),
        bundleSha256: hash(fs.readFileSync(bundleFile)),
      },
      null,
      2,
    ),
  );
}
