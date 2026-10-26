import fs from "node:fs";
import path from "node:path";
import { directInvocation, readCatalog, root } from "./catalog.mjs";

function files(directory, extensions) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (
      [
        "node_modules",
        "dist",
        "build",
        "Pods",
        "oh_modules",
        ".cxx",
        ".gradle",
      ].includes(entry.name)
    )
      return [];
    const name = path.join(directory, entry.name);
    return entry.isDirectory()
      ? files(name, extensions)
      : entry.isFile() && extensions.some((ext) => name.endsWith(ext))
        ? [name]
        : [];
  });
}

/** Observed migration inventory, never an inferred completion percentage. */
export function auditFoundation() {
  const publicPackages = new Map(
    readCatalog().packages.map((item) => [item.name, item]),
  );
  const packages = fs
    .readdirSync(path.join(root, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const directory = path.join(root, "packages", entry.name);
      const manifestPath = path.join(directory, "package.json");
      const manifest = fs.existsSync(manifestPath)
        ? JSON.parse(fs.readFileSync(manifestPath, "utf8"))
        : null;
      const crossSourceFiles = files(path.join(directory, "src"), [
        ".ts",
        ".tsx",
        ".mjs",
      ]).filter((file) =>
        /(?:\.\.\/)+[^"'\n]+\/src\//.test(fs.readFileSync(file, "utf8")),
      );
      return {
        directory: "packages/" + entry.name,
        name: manifest?.name ?? null,
        version: manifest?.version ?? null,
        deliveryStatus: publicPackages.has(manifest?.name)
          ? publicPackages.get(manifest.name).nativeOnly
            ? "native-library-pilot"
            : "sdk-pilot"
          : "legacy-not-migrated",
        crossPackageSourceFiles: crossSourceFiles.map((file) =>
          path.relative(root, file),
        ),
      };
    });
  const nativeRoots = {
    android: [
      "apps/mobile/android/app/src/main/java/com/boilerplate",
      [".kt", ".java"],
    ],
    ios: ["apps/mobile/ios/Boilerplate", [".h", ".mm", ".m", ".swift"]],
    harmony: ["apps/harmony/harmony/entry/src/main", [".ets", ".cpp", ".h"]],
  };
  const patch = JSON.parse(
    fs.readFileSync(
      path.join(
        root,
        "packages/tooling/react-native-084-prebuilt-cache.patch.json",
      ),
      "utf8",
    ),
  );
  return {
    schemaVersion: 1,
    scope: "Observed source inventory; no native, device or runner acceptance",
    packages,
    nativeStillInHosts: Object.fromEntries(
      Object.entries(nativeRoots).map(([platform, [directory, extensions]]) => [
        platform,
        files(path.join(root, directory), extensions).map((file) =>
          path.relative(root, file),
        ),
      ]),
    ),
    retainedPatch: {
      path: "packages/tooling/react-native-084-prebuilt-cache.patch.json",
      category: "build-cache",
      reactNativeVersion: patch.reactNativeVersion,
      targets: patch.patches.map((item) => ({
        path: item.path,
        originalSha256: item.originalSha256,
        patchedSha256: item.patchedSha256,
      })),
      removalGate:
        "Replacement must preserve reviewed Debug/Release cache identity and pass existing prebuilt-cache tests before removal",
    },
    pending: [
      "Remaining native/JS capability extraction, image device acceptance and native repaired-version upgrades",
      "Native protocol parity and Production dynamic-module compatibility/recovery acceptance",
      "Measured maintenance improvements and device persistence/fault acceptance",
      "Signed Production release and full device/build gates",
      "Independent runner reproducibility; long-term runner/registry deployment deferred by user",
    ],
  };
}

if (directInvocation(import.meta.url)) {
  const destination = path.join(
    root,
    "artifacts/foundation-v2/migration-inventory.json",
  );
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const inventory = auditFoundation();
  fs.writeFileSync(destination, JSON.stringify(inventory, null, 2) + "\n");
  console.log(
    JSON.stringify(
      {
        packages: inventory.packages.length,
        sdkPilot: inventory.packages.filter(
          (item) => item.deliveryStatus === "sdk-pilot",
        ).length,
        nativeLibraryPilot: inventory.packages.filter(
          (item) => item.deliveryStatus === "native-library-pilot",
        ).length,
        nativeStillInHosts: Object.fromEntries(
          Object.entries(inventory.nativeStillInHosts).map(([name, paths]) => [
            name,
            paths.length,
          ]),
        ),
        output: destination,
      },
      null,
      2,
    ),
  );
}
