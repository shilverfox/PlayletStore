#!/usr/bin/env node
// Build-input evidence only; never a native/device compatibility gate.
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");
const canonical = (value) =>
  Array.isArray(value)
    ? "[" + value.map(canonical).join(",") + "]"
    : value && typeof value === "object"
      ? "{" +
        Object.keys(value)
          .sort()
          .map((k) => JSON.stringify(k) + ":" + canonical(value[k]))
          .join(",") +
        "}"
      : JSON.stringify(value);
function normalizeTrust(config) {
  const result = JSON.parse(JSON.stringify(config));
  if (result.host) {
    delete result.host.runtimeId;
    delete result.host.basePackageFingerprint;
  }
  delete result.artifactBaseUrl;
  return result;
}
const INVENTORY_POLICY_VERSION = 2;
const HAR_GENERATED_NAMES = ["BuildProfile.ets", "oh-package-lock.json5"];
function rejectSourceSymlink(file, stat) {
  if (stat.isSymbolicLink()) throw Error("Unexpected source symlink: " + file);
}
function optionalSourceStat(file) {
  try {
    const stat = fs.lstatSync(file);
    rejectSourceSymlink(file, stat);
    return stat;
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}
function decodeSourceString(quoted) {
  return quoted
    .slice(1, -1)
    .replace(
      /\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(\r?\n)|([\s\S]))/g,
      (_all, point, unicode, hex, newline, escaped) => {
        if (point) {
          const value = parseInt(point, 16);
          if (value > 0x10ffff) throw Error("Unsupported source string escape");
          return String.fromCodePoint(value);
        }
        if (unicode || hex)
          return String.fromCharCode(parseInt(unicode || hex, 16));
        if (newline) return "";
        return (
          { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", 0: "\0" }[
            escaped
          ] ?? escaped
        );
      },
    );
}
function sourceTokens(text) {
  const strings = [],
    literals = [];
  // This deliberately conservative lexical guard is not a full ArkTS parser.
  // Preserve module strings (including escapes), remove comments, and keep
  // identifiers separate so an unrelated local/nested BuildProfile is not lost.
  const code = text.replace(
    /("(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`)|(\/\/[^\r\n]*|\/\*[\s\S]*?\*\/)/g,
    (match, quoted, _comment, offset) => {
      if (quoted) {
        const value = decodeSourceString(quoted);
        strings.push(value);
        literals.push({
          start: offset,
          end: offset + match.length,
          value,
          interpolated: quoted[0] === "`" && /(?<!\\)\$\{/.test(quoted),
        });
        return " ".repeat(match.length);
      }
      return " ".repeat(match.length);
    },
  );
  return { code, strings, literals };
}
function braceDepth(code, end) {
  let depth = 0;
  for (const ch of code.slice(0, end)) {
    if (ch === "{") depth++;
    if (ch === "}") depth--;
  }
  return depth;
}
function harManifestAlias(text) {
  const tokens = sourceTokens(text),
    values = [];
  const keys = [...tokens.code.matchAll(/\bname\s*:/g)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
  for (const literal of tokens.literals) {
    if (literal.value !== "name") continue;
    const colon = /^\s*:/.exec(tokens.code.slice(literal.end));
    if (colon)
      keys.push({ start: literal.start, end: literal.end + colon[0].length });
  }
  for (const key of keys) {
    if (braceDepth(tokens.code, key.start) !== 1) continue;
    const value = tokens.literals.find(
      (literal) =>
        literal.start >= key.end && !text.slice(key.end, literal.start).trim(),
    );
    if (!value || value.interpolated)
      throw Error("Unsupported first-party HAR manifest name");
    values.push(value.value);
  }
  if (values.length > 1) throw Error("Ambiguous first-party HAR manifest name");
  return values[0];
}
function firstPartyHarRoots(root) {
  const packages = path.resolve(root, "packages");
  const packageStat = fs.lstatSync(packages);
  rejectSourceSymlink(packages, packageStat);
  const result = [];
  for (const entry of fs
    .readdirSync(packages, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.name.startsWith("foundation-")) continue;
    const base = path.join(packages, entry.name),
      baseStat = fs.lstatSync(base);
    rejectSourceSymlink(base, baseStat);
    if (!baseStat.isDirectory()) continue;
    const absolute = path.join(base, "harmony"),
      stat = optionalSourceStat(absolute);
    if (!stat) continue;
    if (!stat.isDirectory())
      throw Error("Expected first-party HAR source directory: " + absolute);
    const aliases = new Set([
      "@foundation/" + entry.name.slice("foundation-".length),
    ]);
    const manifest = path.join(absolute, "oh-package.json5"),
      manifestStat = optionalSourceStat(manifest);
    if (manifestStat?.isFile()) {
      const alias = harManifestAlias(fs.readFileSync(manifest, "utf8"));
      if (alias) aliases.add(alias);
    }
    result.push({
      relative: "packages/" + entry.name + "/harmony",
      absolute,
      aliases: [...aliases],
    });
  }
  return result;
}
function unboundHarProfileSpecifier(sourceFile, specifier, roots) {
  const excludedProfile = (relative) => {
    const parts = relative.replace(/\.ets$/, "").split("/");
    return (
      relative === "BuildProfile" ||
      relative === "BuildProfile.ets" ||
      (parts.at(-1) === "BuildProfile" &&
        parts
          .slice(0, -1)
          .some((part) => ["build", ".cxx", ".hvigor"].includes(part)))
    );
  };
  if (specifier.startsWith(".") || path.isAbsolute(specifier)) {
    const resolved = path.resolve(path.dirname(sourceFile), specifier);
    return roots.some((har) => {
      const relative = path
        .relative(har.absolute, resolved)
        .split(path.sep)
        .join("/");
      return !relative.startsWith("../") && excludedProfile(relative);
    });
  }
  return roots.some((har) =>
    har.aliases.some(
      (alias) =>
        specifier.startsWith(alias + "/") &&
        excludedProfile(
          path.posix.normalize(specifier.slice(alias.length + 1)),
        ),
    ),
  );
}

function assertBoundHarBuildProfile(file, relative, bytes, roots) {
  const script = /\.(ets|ts|js|cjs|mjs)$/.test(file);
  const native =
    /\.(c|cc|cpp|cxx|h|hpp|cmake)$/.test(file) ||
    path.basename(file) === "CMakeLists.txt";
  if (!script && !native) return;
  const har = roots.find((entry) => relative.startsWith(entry.relative + "/"));
  if (!har && !relative.startsWith("apps/harmony/")) return;
  const text = bytes.toString(),
    tokens = sourceTokens(text);
  // Trusted-repository static policy, not a native I/O sandbox or JS evaluator.
  // Native/CMake BuildProfile readers cannot currently prove an authored binding;
  // fail closed rather than treating an excluded compiler output as inert text.
  if (
    native &&
    (har || !relative.startsWith("apps/harmony/native-deps/")) &&
    (tokens.strings.some((value) =>
      /(?:^|[/\\])BuildProfile(?:\.ets)?(?:$|[/\\])/.test(value),
    ) ||
      /\bBuildProfile\b/.test(tokens.code))
  )
    throw Error(
      "Unsupported native generated BuildProfile consumption: " + relative,
    );
  // Runtime source module loads must use a single literal. Build/test tooling is
  // still hashed, but computed Node fixture paths are outside this runtime rule.
  const runtimeScript =
    script &&
    (har ||
      (!relative.startsWith("apps/harmony/tooling/") &&
        !relative.startsWith("apps/harmony/native-deps/") &&
        !relative.includes("/src/test/")));
  if (runtimeScript) {
    for (const call of tokens.code.matchAll(/\b(?:import|require)\s*\(/g)) {
      const start = call.index + call[0].length;
      const literal = tokens.literals.find(
        (item) => item.start >= start && !text.slice(start, item.start).trim(),
      );
      if (
        !literal ||
        literal.interpolated ||
        !/^\s*\)/.test(text.slice(literal.end))
      )
        throw Error(
          "Unsupported dynamic module path near generated profile policy: " +
            relative,
        );
    }
    if (
      har &&
      tokens.literals.some(
        (item) =>
          item.interpolated &&
          /\bBuildProfile\b/.test(text.slice(item.start, item.end)),
      )
    )
      throw Error(
        "Unsupported interpolated BuildProfile consumption: " + relative,
      );
  }
  if (
    tokens.strings.some(
      (specifier) =>
        (har && ["BuildProfile", "BuildProfile.ets"].includes(specifier)) ||
        unboundHarProfileSpecifier(file, specifier, roots),
    )
  )
    throw Error("Unbound generated HAR BuildProfile consumption: " + relative);
  if (har && /\bBuildProfile\b/.test(tokens.code)) {
    // Only a top-level default value import proves the local runtime binding
    // under this narrow policy. Named/type/local scoped forms are deliberately
    // refused instead of implementing a TypeScript scope/data-flow parser.
    const imported = [
      ...tokens.code.matchAll(/\bimport\s+BuildProfile\s+from\b/g),
    ].some((match) => braceDepth(tokens.code, match.index) === 0);
    if (!imported)
      throw Error("Unbound generated HAR BuildProfile identifier: " + relative);
  }
}
function harGeneratedMetadataProvenance(root) {
  const files = [];
  for (const har of firstPartyHarRoots(root))
    for (const name of HAR_GENERATED_NAMES) {
      const absolute = path.join(har.absolute, name),
        stat = optionalSourceStat(absolute),
        row = { path: har.relative + "/" + name, present: !!stat };
      if (stat) {
        if (!stat.isFile())
          throw Error("Expected generated HAR metadata file: " + absolute);
        row.sha256 = sha(fs.readFileSync(absolute));
      }
      files.push(row);
    }
  return {
    policyVersion: INVENTORY_POLICY_VERSION,
    scope: "first-party-har-root-only",
    files,
  };
}
function hostEntryLockInputs(root) {
  const relative = "apps/harmony/harmony/entry/oh-package-lock.json5";
  const stat = optionalSourceStat(path.join(root, relative));
  if (!stat) return [];
  if (!stat.isFile())
    throw Error(
      "Expected regular host entry dependency lock file: " + relative,
    );
  return [relative];
}
function records(root, inputs) {
  const out = [],
    roots = firstPartyHarRoots(root),
    excluded = new Set(
      roots.flatMap((har) =>
        HAR_GENERATED_NAMES.map((name) => har.relative + "/" + name),
      ),
    );
  const visit = (file) => {
    const relative = path.relative(root, file).split(path.sep).join("/");
    // These are separate Harmony test source sets, not default/production HAR
    // inputs. Do not relax the runtime import policy for files under src/main,
    // internal or production, nor omit anything from delivered vendor trees.
    const sourceSet = roots.find((har) =>
      relative.startsWith(har.relative + "/"),
    );
    const local = sourceSet
      ? relative.slice(sourceSet.relative.length + 1)
      : relative.startsWith("apps/harmony/harmony/entry/")
        ? relative.slice("apps/harmony/harmony/entry/".length)
        : undefined;
    if (local && /^src\/(?:test|ohosTest)(?:\/|$)/.test(local)) return;
    const stat = fs.lstatSync(file);
    rejectSourceSymlink(file, stat);
    if (excluded.has(relative)) {
      if (!stat.isFile())
        throw Error("Expected generated HAR metadata file: " + file);
      return;
    }
    if (stat.isDirectory()) {
      for (const child of fs.readdirSync(file).sort()) {
        if (
          [
            "node_modules",
            "oh_modules",
            "build",
            ".cxx",
            ".hvigor",
            "rawfile",
            ".git",
          ].includes(child)
        )
          continue;
        visit(path.join(file, child));
      }
    } else if (stat.isFile()) {
      let bytes = fs.readFileSync(file);
      assertBoundHarBuildProfile(file, relative, bytes, roots);
      if (relative.endsWith("/foundation/InternalBuild.ets")) {
        if (
          !/^export const FOUNDATION_INTERNAL_HOST: boolean = (true|false);\s*$/.test(
            bytes.toString(),
          )
        )
          throw Error("Unexpected generated internal flag source");
        bytes = Buffer.from(
          "FOUNDATION_INTERNAL_HOST: bound by explicit buildIntent",
        );
      }
      out.push({ path: relative, sha256: sha(bytes) });
    }
  };
  for (const input of inputs) visit(path.resolve(root, input));
  return out.sort((a, b) => a.path.localeCompare(b.path));
}
function digest(list) {
  return sha(canonical(list));
}
// Bind every first-party SDK contract, including capabilities not imported by the
// current demo base. Adding a new foundation package must change host identity.
function sdkSourceInputs(root) {
  const inputs = [];
  for (const entry of fs.readdirSync(path.join(root, "packages"), {
    withFileTypes: true,
  })) {
    if (!entry.isDirectory() || !entry.name.startsWith("foundation-")) continue;
    const base = "packages/" + entry.name;
    for (const relative of ["src", "dist", "package.json"]) {
      if (fs.existsSync(path.join(root, base, relative)))
        inputs.push(base + "/" + relative);
    }
  }
  inputs.push(
    "packages/module-contracts/package.json",
    "packages/module-contracts/artifact-manifest.mjs",
    "packages/module-contracts/artifact-manifest.d.mts",
    "packages/module-contracts/platform-artifact-policy.mjs",
    "packages/module-contracts/platform-artifact-policy.d.mts",
  );
  return inputs.sort();
}
function sdkSourceRecords(root) {
  return records(root, sdkSourceInputs(root));
}
// Conservative authored inventory across internal/production variants. The old
// baseline remains legacy module build-input evidence, never a Production HAP ID.
function platformSourceInputs(root) {
  return [
    "apps/harmony/harmony/entry/src",
    ...firstPartyHarRoots(root).flatMap((har) => {
      const base = har.relative.slice(0, -"/harmony".length);
      return [
        har.relative,
        ...(optionalSourceStat(path.join(root, base, "vendor"))
          ? [base + "/vendor"]
          : []),
      ];
    }),
  ];
}
function platformSourceRecords(root) {
  return records(root, platformSourceInputs(root));
}
function baseline({
  root = path.resolve(__dirname, "../../.."),
  sdk = process.env.DEVECO_SDK_HOME ||
    "/Applications/DevEco-Studio.app/Contents/sdk",
  configPath,
  buildMode = "debug",
  internalHost = false,
  profile = "legacy-modules",
} = {}) {
  if (profile !== "legacy-modules")
    throw Error(
      "Production HAP runtime baseline unsupported; legacy module build-inputs only",
    );
  if (
    !["debug", "release"].includes(buildMode) ||
    typeof internalHost !== "boolean" ||
    (buildMode === "release" && internalHost)
  )
    throw Error("Invalid native build intent");
  const buildIntent = { buildMode, internalHost };
  const app = path.join(root, "apps/harmony");
  const config = JSON.parse(
    fs.readFileSync(
      configPath || path.join(app, "modules/host-config.json"),
      "utf8",
    ),
  );
  const releasePolicy = JSON.parse(
    fs.readFileSync(path.join(app, "release/release-host-config.json"), "utf8"),
  );
  const releaseTrust = {
    normalizedDigest: digest(normalizeTrust(releasePolicy)),
    exactConfigDigest: digest(releasePolicy),
  };
  const controlPolicy = JSON.parse(
    fs.readFileSync(
      path.join(app, "release/release-control-config.json"),
      "utf8",
    ),
  );
  const controlTrust = { exactConfigDigest: digest(controlPolicy) };
  const har = path.join(
    app,
    "node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har",
  );
  const harHash = sha(fs.readFileSync(har));
  const installed = path.join(app, "harmony/oh_modules/.ohpm");
  const rnohDir = fs
    .readdirSync(installed)
    .find((n) => n.startsWith("@rnoh+react-native-openharmony@"));
  if (!rnohDir) throw Error("Installed RNOH HAR missing");
  const rnoh = path.join(
    installed,
    rnohDir,
    "oh_modules/@rnoh/react-native-openharmony",
  );
  const cmake = fs.readFileSync(
    path.join(rnoh, "src/main/cpp/RNOH/CMakeLists.txt"),
    "utf8",
  );
  if (!cmake.includes("JSEngine/hermes") || !cmake.includes("USE_HERMES=1"))
    throw Error("Hermes engine source evidence missing");
  const cache = path.join(
    app,
    "harmony/entry/.cxx/default/default/debug/arm64-v8a/build.ninja",
  );
  const cacheText = fs.readFileSync(cache, "utf8");
  const selection = cacheText.includes("-DUSE_HERMES=1") ? "1" : undefined;
  if (!["ON", "TRUE", "1"].includes(selection))
    throw Error("Current debug native build does not prove Hermes selection");
  const sdkFiles = [
    "default/sdk-pkg.json",
    "default/openharmony/native/oh-uni-package.json",
    "default/openharmony/ets/oh-uni-package.json",
    "default/openharmony/toolchains/oh-uni-package.json",
  ];
  for (const api of [
    "@ohos.file.fs.d.ts",
    "@ohos.net.http.d.ts",
    "@ohos.security.huks.d.ts",
    "@ohos.security.cryptoFramework.d.ts",
    "@ohos.multimedia.image.d.ts",
    "@ohos.multimedia.camera.d.ts",
    "@ohos.systemDateTime.d.ts",
    "@ohos.window.d.ts",
  ])
    sdkFiles.push("default/openharmony/ets/api/" + api);
  const sdkRecords = sdkFiles.map((name) => ({
    path: name,
    sha256: sha(fs.readFileSync(path.join(sdk, name))),
  }));
  const sdkMetadata = JSON.parse(
    fs.readFileSync(path.join(sdk, "default/sdk-pkg.json"), "utf8"),
  ).data;
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(app, "package.json"), "utf8"),
  );
  const engineId =
    "hermes-rnoh-" +
    packageJson.dependencies["@react-native-oh/react-native-harmony"];
  const graph = JSON.parse(
    fs.readFileSync(path.join(app, ".module-build/base.json"), "utf8"),
  );
  const baseSources = [];
  for (const item of Object.keys(graph).sort()) {
    if (item === "modules/host-config.json") continue;
    if (item === "__prelude__") {
      baseSources.push({
        path: "virtual:metro-prelude",
        sha256: sha("serializer/config/lock-bound"),
      });
      continue;
    }
    const source = item.startsWith("require-")
      ? item.slice(8)
      : path.resolve(app, item);
    if (!fs.existsSync(source))
      throw Error("Serialized base graph source missing: " + item);
    baseSources.push({
      path:
        (item.startsWith("require-") ? "virtual:require:" : "") +
        path.relative(app, source).split(path.sep).join("/"),
      sha256: sha(fs.readFileSync(source)),
    });
  }
  const releaseGraph = JSON.parse(
    fs.readFileSync(path.join(app, ".release-build/base.graph.json"), "utf8"),
  );
  const releaseBaseSources = [];
  for (const item of Object.keys(releaseGraph).sort()) {
    if (
      ["release/release-host-config.json", "modules/host-config.json"].includes(
        item,
      )
    )
      continue;
    if (item === "__prelude__") {
      releaseBaseSources.push({
        path: "virtual:metro-prelude",
        sha256: sha("release-serializer/config/lock-bound"),
      });
      continue;
    }
    const source = item.startsWith("require-")
      ? item.slice(8)
      : path.resolve(app, item);
    if (!fs.existsSync(source))
      throw Error("Serialized release base graph source missing: " + item);
    releaseBaseSources.push({
      path:
        (item.startsWith("require-") ? "virtual:require:" : "") +
        path.relative(app, source).split(path.sep).join("/"),
      sha256: sha(fs.readFileSync(source)),
    });
  }
  const inputs = {
    rn: records(root, [
      "apps/harmony/package.json",
      "apps/harmony/package-lock.json",
      "apps/harmony/node_modules/react-native/package.json",
      "apps/harmony/node_modules/@react-native-oh/react-native-harmony/package.json",
    ]),
    nativeDependencies: records(root, [
      "apps/harmony/native-deps",
      "apps/harmony/harmony/entry/oh-package.json5",
      ...hostEntryLockInputs(root),
      ...platformSourceInputs(root),
      "apps/harmony/harmony/oh-package.json5",
      "apps/harmony/harmony/oh-package-lock.json5",
    ]),
    codegen: records(root, [
      "apps/harmony/harmony/entry/src/main/cpp/generated",
      "apps/harmony/harmony/entry/src/main/cpp/autolinking.cmake",
      "apps/harmony/harmony/entry/src/main/ets/RNOHPackagesFactory.ets",
      "apps/harmony/harmony/entry/src/main/ets/PackageProvider.ets",
    ]),
    sharedDependencies: records(root, [
      "apps/harmony/index.production.js",
      "apps/harmony/production-host-config.js",
      "apps/harmony/index.js",
      "apps/harmony/NativeDiagnostics.js",
      "apps/harmony/BootHost.js",
      "apps/harmony/HostServices.js",
      "apps/harmony/NativeSessionHost.js",
      "apps/harmony/modules/base.js",
      "packages/foundation-ui/assets/StintUltraCondensed-Regular.ttf",
      "packages/foundation-ui/assets/OFL.txt",
      "packages/foundation-ui/assets/foundation-sample.png",
      "apps/harmony/release/base.js",
      "apps/harmony/release/module-a.js",
      "apps/harmony/release/module-b.js",
      "apps/harmony/modules/DebugControllerHost.js",
      "apps/harmony/harmony/entry/src/main/js",
      "packages/module-contracts/artifact-manifest.mjs",
      "packages/module-contracts/artifact-manifest.d.mts",
      ...sdkSourceInputs(root),
    ]),
    configuration: records(root, [
      "apps/harmony/harmony/production",
      "apps/harmony/metro.config.js",
      "apps/harmony/metro.modules.config.js",
      "apps/harmony/metro.release.config.js",
      "apps/harmony/release/metro-layout.json",
      "apps/harmony/release/release-control-config.json",
      "apps/harmony/tooling/build-release-modules.cjs",
      "apps/harmony/babel.config.js",
      "apps/harmony/tooling/build-modules.sh",
      "apps/harmony/build-unsigned.sh",
      "apps/harmony/harmony/build-profile.json5",
      "apps/harmony/harmony/entry/build-profile.json5",
    ]),
  };
  const components = {
    rn: digest(inputs.rn),
    engine: digest([{ harSha256: harHash, engineId, selection }]),
    nativeDependencies: digest({
      inventoryPolicyVersion: INVENTORY_POLICY_VERSION,
      files: inputs.nativeDependencies,
      sdk: sdkRecords,
    }),
    codegen: digest(inputs.codegen),
    sharedDependencies: digest({
      files: inputs.sharedDependencies,
      baseSources,
      releaseBaseSources,
      lock: digest(inputs.rn),
    }),
    configuration: digest({
      buildIntent,
      files: inputs.configuration,
      trust: normalizeTrust(config),
      releaseTrust: releaseTrust.normalizedDigest,
      controlTrust: controlTrust.exactConfigDigest,
      algorithmSourceSha256: sha(fs.readFileSync(__filename)),
    }),
  };
  const descriptor = {
    scope: "build-inputs",
    platform: "harmony",
    engineId,
    bundleFormat: "metro-js",
    components,
  };
  const basePackageFingerprint = digest({
    schemaVersion: 1,
    rn: components.rn,
    engine: components.engine,
    nativeDependencies: components.nativeDependencies,
    codegen: components.codegen,
    sharedDependencies: components.sharedDependencies,
    bundlerConfiguration: digest(inputs.configuration),
  });
  return {
    schemaVersion: 1,
    inventoryPolicyVersion: INVENTORY_POLICY_VERSION,
    profile,
    sourceCoverage:
      "conservative-authored-inputs-across-variants; not exact ABI or Production compatibility",
    deviceGate: false,
    buildIntent,
    releaseTrust,
    controlTrust,
    runtime: {
      ...descriptor,
      runtimeId: "harmony:sha256:" + digest(descriptor),
    },
    basePackageFingerprint,
    trust: {
      normalizedDigest: digest(normalizeTrust(config)),
      exactConfigDigest: digest(config),
      configFileSha256: sha(
        fs.readFileSync(
          configPath || path.join(app, "modules/host-config.json"),
        ),
      ),
      excluded: [
        "host.runtimeId",
        "host.basePackageFingerprint",
        "artifactBaseUrl",
      ],
      bindingRule:
        "After final IDs/URL are written, freeze exactConfigDigest with HAP hash + signed artifact envelope in trusted release attestation; compare embedded raw config exact digest before distribution.",
    },
    evidence: {
      provenance: {
        harGeneratedMetadata: harGeneratedMetadataProvenance(root),
      },
      har: {
        path: "apps/harmony/node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har",
        sha256: harHash,
      },
      engineSelection: {
        source: "RNOH/CMakeLists.txt",
        compiledCache: "entry/.cxx/default/default/debug/arm64-v8a/build.ninja",
        USE_HERMES: selection,
      },
      sdkMetadata,
      sdkRecords,
      inputs,
      baseSources,
      releaseBaseSources,
    },
    excludedGenerated: [
      "packages/foundation-*/harmony/BuildProfile.ets (exact HAR root; diagnostics only)",
      "packages/foundation-*/harmony/oh-package-lock.json5 (exact HAR root; diagnostics only)",
      "entry/src/main/resources/rawfile/**",
      "harmony/**/build/**",
      "harmony/**/.cxx/** (selection checked but machine-specific cache not hashed)",
      "modules/host-config.json raw bytes (normalized projection hashed; exact digest reported separately)",
    ],
  };
}
module.exports = {
  baseline,
  normalizeTrust,
  canonical,
  digest,
  sdkSourceRecords,
  platformSourceRecords,
  harGeneratedMetadataProvenance,
  INVENTORY_POLICY_VERSION,
};
if (require.main === module) {
  const configIndex = process.argv.indexOf("--config"),
    profileIndex = process.argv.indexOf("--profile");
  console.log(
    JSON.stringify(
      baseline({
        profile:
          profileIndex < 0 ? "legacy-modules" : process.argv[profileIndex + 1],
        configPath:
          configIndex < 0
            ? undefined
            : path.resolve(process.argv[configIndex + 1]),
        buildMode: process.argv.includes("--release") ? "release" : "debug",
        internalHost: process.argv.includes("--internal-host"),
      }),
      null,
      2,
    ),
  );
}
