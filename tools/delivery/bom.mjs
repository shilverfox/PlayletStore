import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import ts from "typescript";
import { directInvocation, readCatalog, root } from "./catalog.mjs";
import {
  readPodDeclarations,
  podRequestedVersion,
  registeredExternalNative,
} from "./native-declarations.mjs";

const exact = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const fields = [
  "dependencies",
  "optionalDependencies",
  "peerDependencies",
  "devDependencies",
];
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sorted = (value) =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, sorted(value[key])]),
        )
      : value;
export const serializeBom = (value) =>
  JSON.stringify(sorted(value), null, 2) + "\n";

/** Restricted JSON5 data reader: comments, quoted/unquoted keys and trailing
 * commas are allowed; expressions, calls, spreads and duplicate keys are not.
 * Ruby/Groovy/ArkTS code is never executed by this tool. */
export function parseNativeManifest(source, filename) {
  const ast = ts.createSourceFile(
    filename + ".ts",
    "const manifest = (" + source + ");",
    ts.ScriptTarget.Latest,
    true,
  );
  if (ast.parseDiagnostics.length || ast.statements.length !== 1)
    throw Error("Invalid native manifest: " + filename);
  function data(node) {
    if (ts.isParenthesizedExpression(node)) return data(node.expression);
    if (ts.isStringLiteral(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (node.kind === ts.SyntaxKind.NullKeyword) return null;
    if (ts.isArrayLiteralExpression(node)) return node.elements.map(data);
    if (ts.isObjectLiteralExpression(node)) {
      const result = Object.create(null);
      for (const property of node.properties) {
        if (
          !ts.isPropertyAssignment(property) ||
          (!ts.isIdentifier(property.name) &&
            !ts.isStringLiteral(property.name))
        )
          throw Error("Non-data native manifest: " + filename);
        const key = property.name.text;
        if (
          ["__proto__", "constructor", "prototype"].includes(key) ||
          Object.hasOwn(result, key)
        )
          throw Error("Duplicate/unsafe native manifest key: " + filename);
        result[key] = data(property.initializer);
      }
      return result;
    }
    throw Error("Non-data native manifest: " + filename);
  }
  const declaration = ast.statements[0];
  if (
    !ts.isVariableStatement(declaration) ||
    declaration.declarationList.declarations.length !== 1
  )
    throw Error("Invalid native manifest: " + filename);
  return data(declaration.declarationList.declarations[0].initializer);
}

function dependencyMap(value, label) {
  if (value === undefined) return {};
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.values(value).some((v) => typeof v !== "string" || !v)
  )
    throw Error("Invalid dependency map: " + label);
  return sorted(value);
}

export function buildBom({ base = root } = {}) {
  base = fs.realpathSync(base);
  const sources = new Map();
  function read(relative) {
    const file = path.resolve(base, relative);
    if (
      !file.startsWith(base + path.sep) ||
      fs.lstatSync(file).isSymbolicLink() ||
      !fs.realpathSync(file).startsWith(base + path.sep)
    )
      throw Error("BOM source must stay inside repository: " + relative);
    const bytes = fs.readFileSync(file);
    sources.set(relative, { path: relative, sha256: hash(bytes) });
    return bytes.toString("utf8");
  }
  read("foundation.packages.json");
  const catalog = readCatalog(base);
  const packages = catalog.packages
    .map((item) => {
      const manifest = JSON.parse(read(item.directory + "/package.json"));
      if (!exact.test(manifest.version))
        throw Error("Non-exact package version: " + manifest.name);
      const dependencies = Object.fromEntries(
        fields.map((field) => [
          field,
          dependencyMap(manifest[field], manifest.name + ":" + field),
        ]),
      );
      const peerMeta = manifest.peerDependenciesMeta ?? {};
      for (const [name, meta] of Object.entries(peerMeta))
        if (
          !Object.hasOwn(dependencies.peerDependencies, name) ||
          !meta ||
          Object.keys(meta).some((k) => k !== "optional") ||
          typeof meta.optional !== "boolean"
        )
          throw Error("Invalid peer metadata: " + manifest.name + ":" + name);
      return {
        name: manifest.name,
        version: manifest.version,
        directory: item.directory,
        kind: item.nativeOnly
          ? "native-source"
          : manifest.bin
            ? "cli"
            : item.buildTool
              ? "build-tool"
              : item.nativeFiles?.length
                ? "js-and-native-source"
                : "js-sdk",
        npm: {
          ...dependencies,
          peerDependenciesMeta: sorted(peerMeta),
          engines: manifest.engines ?? {},
        },
        native: {},
        peerPairs: [],
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
  const byName = new Map(packages.map((p) => [p.name, p]));
  const byDirectoryName = new Map(
    packages.map((p) => [path.basename(p.directory), p]),
  );
  const subprojects = new Map();
  for (const item of catalog.packages) {
    for (const [name, directory] of Object.entries(
      item.nativeAndroidSubprojects ?? {},
    )) {
      if (
        byDirectoryName.has(name) ||
        subprojects.has(name) ||
        !/^[a-z][a-z0-9-]*$/u.test(name) ||
        typeof directory !== "string" ||
        !/^android\/[a-z][a-z0-9-]*$/u.test(directory) ||
        !item.nativeFiles?.includes(directory + "/build.gradle")
      )
        throw Error("Unregistered/duplicate native subproject: " + name);
      subprojects.set(name, { owner: byName.get(item.name), directory });
    }
  }
  function target(name, version, label, native = false) {
    const selected = byName.get(name);
    if (!selected || selected.version !== version || !exact.test(version))
      throw Error(
        "BOM exact dependency mismatch: " +
          label +
          " -> " +
          name +
          "@" +
          version,
      );
    if (native && !selected.native)
      throw Error("Missing native target: " + name);
    return { name, version: selected.version };
  }
  for (const p of packages)
    for (const field of fields)
      for (const [name, version] of Object.entries(p.npm[field])) {
        if (name.startsWith("@foundation/")) {
          const selected = target(name, version, p.name + ":" + field);
          if (field === "peerDependencies")
            p.peerPairs.push({
              ...selected,
              optional: p.npm.peerDependenciesMeta[name]?.optional === true,
            });
        } else if (field !== "peerDependencies" && !exact.test(version))
          throw Error(
            "External direct dependency must be exact: " + p.name + ":" + name,
          );
      }
  const pods = new Map();
  for (const p of packages) {
    const item = catalog.packages.find((item) => item.name === p.name);
    const podspecs = (item.nativeFiles ?? []).filter((file) =>
      file.endsWith(".podspec"),
    );
    if (podspecs.length > 1) throw Error("Multiple podspec owners: " + p.name);
    if (podspecs.length) {
      const file = p.directory + "/" + podspecs[0];
      const source = read(file);
      const name = source.match(/\bs\.name\s*=\s*['"]([^'"]+)['"]/u)?.[1];
      if (
        !name ||
        pods.has(name) ||
        !/\bs\.version\s*=\s*metadata\[['"]version['"]\]/u.test(source)
      )
        throw Error("Unsupported/duplicate pod identity: " + file);
      pods.set(name, p);
      p.native.ios = {
        podspec: file,
        name,
        version: p.version,
        versionSource: "npm-package.json",
        dependencies: [],
      };
      const { subspecs } = readPodDeclarations(source, file);
      if (subspecs.length) p.native.ios.subspecs = subspecs;
    }
    if ((item.nativeFiles ?? []).includes("harmony/oh-package.json5")) {
      const file = p.directory + "/harmony/oh-package.json5";
      const manifest = parseNativeManifest(read(file), file);
      if (manifest.name !== p.name || !exact.test(manifest.version))
        throw Error("Invalid HAR source coordinate: " + p.name);
      const dependencies = dependencyMap(manifest.dependencies, file);
      p.native.harmony = {
        manifest: file,
        name: manifest.name,
        version: manifest.version,
        format: "static-HAR-source-consumer-compiles-ETS",
        dependencies,
        localNativeModules: [],
      };
      for (const [name, value] of Object.entries(dependencies))
        if (value.startsWith("file:")) {
          const dir = path.posix.normalize(
            path.posix.join(p.directory, "harmony", value.slice(5)),
          );
          if (!dir.startsWith(p.directory + "/harmony/"))
            throw Error("Local native module escapes HAR source: " + name);
          const nestedFile = dir + "/oh-package.json5";
          const nested = parseNativeManifest(read(nestedFile), nestedFile);
          if (nested.name !== name || !exact.test(nested.version))
            throw Error("Local native module identity mismatch: " + name);
          p.native.harmony.localNativeModules.push({
            name,
            version: nested.version,
            manifest: nestedFile,
          });
        }
    }
  }
  for (const p of packages) {
    const item = catalog.packages.find((item) => item.name === p.name);
    if ((item.nativeFiles ?? []).includes("android/build.gradle")) {
      function gradle(file) {
        const source = read(file)
          .replace(/\/\*[\s\S]*?\*\//gu, "")
          .replace(/\/\/[^\n]*/gu, "");
        const dependencies = [];
        for (const match of source.matchAll(
          /\b(implementation|api|compileOnly|runtimeOnly)\s+([^\n}]+)/gu,
        )) {
          const declaration = match[2].trim();
          const project = declaration.match(
            /^project\(\s*['"]:([^'"]+)['"]\s*\)$/u,
          );
          if (project) {
            const selected = byDirectoryName.get(project[1]);
            const nested = subprojects.get(project[1]);
            const external = registeredExternalNative(
              item,
              item.manifest,
              "androidProjects",
              project[1],
            );
            if (!selected && !nested && !external)
              throw Error("Unregistered native Gradle project: " + project[1]);
            dependencies.push({
              configuration: match[1],
              project: ":" + project[1],
              selected: external ?? {
                name: (selected ?? nested.owner).name,
                version: (selected ?? nested.owner).version,
              },
              ...(nested ? { subproject: nested.directory } : {}),
              versionSource: external
                ? "explicit-npm-native-project-pair"
                : "BOM-local-project-not-Maven-published-version",
            });
            continue;
          }
          const artifact = declaration.match(/^['"]([^'"]+)['"]$/u)?.[1];
          if (!artifact)
            throw Error(
              "Unsupported Gradle dependency expression: " +
                file +
                ":" +
                declaration,
            );
          const pieces = artifact.split(":");
          if (
            pieces.length !== 3 &&
            artifact !== "com.facebook.react:react-android"
          )
            throw Error("Unpinned Maven dependency: " + artifact);
          if (pieces.length === 3 && !exact.test(pieces[2]))
            throw Error("Non-exact Maven dependency: " + artifact);
          dependencies.push({
            configuration: match[1],
            artifact,
            versionSource:
              pieces.length === 3
                ? "literal-build-declaration"
                : "host-React-Native-Gradle-plugin",
          });
        }
        return { buildFile: file, dependencies };
      }
      p.native.android = gradle(p.directory + "/android/build.gradle");
      const nested = [...subprojects].filter(([, entry]) => entry.owner === p);
      if (nested.length)
        p.native.android.subprojects = nested.map(([name, entry]) => ({
          name,
          ...gradle(p.directory + "/" + entry.directory + "/build.gradle"),
        }));
    }
    if (p.native.ios) {
      const source = read(p.native.ios.podspec);
      for (const declaration of readPodDeclarations(
        source,
        p.native.ios.podspec,
      ).dependencies) {
        const { name, expression, subspec } = declaration;
        const [baseName, targetSubspec, ...extra] = name.split("/");
        const selected = pods.get(baseName);
        const external = registeredExternalNative(
          item,
          item.manifest,
          "iosPods",
          name,
        );
        const host = ["React-Core", "ReactCodegen"].includes(name);
        if (
          extra.length ||
          (targetSubspec &&
            !selected?.native.ios.subspecs?.includes(targetSubspec)) ||
          (!selected && !host && !external)
        )
          throw Error("Unregistered Pod dependency: " + name);
        let requested = null;
        if (external && !expression)
          throw Error("External Pod requires exact native pin: " + name);
        if (expression) {
          requested = podRequestedVersion(expression, p.npm.dependencies);
          if (
            !requested ||
            !exact.test(requested) ||
            !(selected ?? external) ||
            requested !== (selected ?? external).version
          )
            throw Error(
              "Pod/BOM dependency version mismatch: " + p.name + ":" + name,
            );
        }
        p.native.ios.dependencies.push({
          name,
          ...(subspec ? { subspec } : {}),
          requested,
          selected: selected
            ? { name: selected.name, version: selected.version }
            : external,
          versionSource: host
            ? "host-React-Native-CocoaPods"
            : expression
              ? "podspec-pin"
              : "BOM-local-Pod-not-an-upstream-pin",
          expression,
        });
      }
    }
    if (p.native.harmony)
      for (const [name, version] of Object.entries(
        p.native.harmony.dependencies,
      )) {
        if (name.startsWith("@foundation/")) {
          const selected = byName.get(name)?.native.harmony;
          if (!selected || selected.version !== version || !exact.test(version))
            throw Error(
              "HAR exact dependency mismatch: " + p.name + ":" + name,
            );
        } else if (!version.startsWith("file:") && !exact.test(version))
          throw Error("Non-exact OHPM dependency: " + name);
      }
    if ((item.vendorFiles ?? []).includes("vendor/sources.json")) {
      const file = p.directory + "/vendor/sources.json",
        vendor = JSON.parse(read(file));
      p.native.vendoredSources = {
        manifest: file,
        licenses: vendor.licenses,
        caSnapshot: vendor.caSnapshot,
        sources: vendor.sources,
      };
      for (const row of vendor.sources) {
        const file = path.posix.join(p.directory, "vendor", row.file);
        read(file);
        if (
          sources.get(file).sha256 !== row.sha256 ||
          fs.statSync(path.join(base, file)).size !== row.size
        )
          throw Error("Vendored source digest mismatch: " + file);
      }
    }
  }
  const mobileFile = "apps/mobile/package.json",
    harmonyFile = "apps/harmony/package.json";
  const mobile = JSON.parse(read(mobileFile)),
    harmony = JSON.parse(read(harmonyFile));
  const profiles = [
    {
      platform: "android",
      source: mobileFile,
      react: mobile.dependencies.react,
      reactNative: mobile.dependencies["react-native"],
      rnoh: null,
      bundlers: ["Metro", "Re.Pack"],
      expectedRN: "0.84.0",
    },
    {
      platform: "ios",
      source: mobileFile,
      react: mobile.dependencies.react,
      reactNative: mobile.dependencies["react-native"],
      rnoh: null,
      bundlers: ["Metro", "Re.Pack"],
      expectedRN: "0.84.0",
    },
    {
      platform: "harmony",
      source: harmonyFile,
      react: harmony.dependencies.react,
      reactNative: harmony.dependencies["react-native"],
      rnoh: harmony.dependencies["@react-native-oh/react-native-harmony"],
      bundlers: ["Metro-with-official-Harmony-CLI"],
      expectedRN: "0.84.1",
    },
  ].map(({ expectedRN, ...profile }) => {
    if (
      profile.reactNative !== expectedRN ||
      profile.react !== "19.2.3" ||
      (profile.platform === "harmony" &&
        (profile.rnoh !== "0.84.4" ||
          harmony.devDependencies[
            "@react-native-oh/react-native-harmony-cli"
          ] !== profile.rnoh))
    )
      throw Error("Unreviewed platform RN/RNOH profile: " + profile.platform);
    const native = packages.filter((p) => p.native[profile.platform]);
    for (const p of native) {
      const rn = p.npm.peerDependencies["react-native"];
      if (rn && !rn.split(/\s*\|\|\s*/u).includes(profile.reactNative))
        throw Error("Native RN peer/profile mismatch: " + p.name);
      if (
        profile.platform === "harmony" &&
        p.native.harmony.dependencies["@rnoh/react-native-openharmony"] !==
          profile.rnoh
      )
        throw Error("HAR RNOH/profile mismatch: " + p.name);
    }
    return {
      ...profile,
      nativeComponents: native.map((p) => ({
        name: p.name,
        version:
          profile.platform === "harmony" ? p.native.harmony.version : p.version,
      })),
      compatibilityMeaning:
        "Reviewed declared dependency-tree combination; does not certify all packages, OS releases, ABIs, authentication, OTA or production operation. Consult scoped testing-report/support-and-patches evidence.",
    };
  });
  return sorted({
    schemaVersion: 1,
    kind: "foundation-first-party-delivery-bom",
    packageCount: packages.length,
    scope:
      "All catalog npm coordinates and direct declared JS/native dependency metadata. Not a transitive SPDX/CycloneDX SBOM, lockfile, binary attestation or compatibility proof.",
    generation: {
      command: "node tools/delivery/bom.mjs --write",
      sources: [...sources.values()].sort((a, b) =>
        a.path.localeCompare(b.path, "en"),
      ),
    },
    platformProfiles: profiles,
    packages,
  });
}

export function checkBom(document, options) {
  const actual = buildBom(options);
  if (serializeBom(actual) !== serializeBom(document))
    throw Error(
      "Foundation BOM drift: review catalog/manifests/native declarations/platform combinations, then regenerate foundation.bom.json",
    );
  return actual;
}
if (directInvocation(import.meta.url)) {
  const args = process.argv.slice(2);
  if (
    args.length > 1 ||
    (args.length === 1 && !["--write", "--check"].includes(args[0]))
  )
    throw Error("Usage: bom.mjs [--write|--check]");
  const file = path.join(root, "foundation.bom.json");
  if (args[0] === "--write") fs.writeFileSync(file, serializeBom(buildBom()));
  else checkBom(JSON.parse(fs.readFileSync(file, "utf8")));
  console.log(
    "Foundation BOM " + (args[0] === "--write" ? "generated" : "checked"),
  );
}
