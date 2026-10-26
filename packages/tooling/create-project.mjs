#!/usr/bin/env node
import * as fs from "node:fs/promises";
import path from "node:path";
import { constants } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
const hash = (b) => createHash("sha256").update(b).digest("hex");
const skipped = new Set([
  "node_modules",
  "oh_modules",
  "Pods",
  "build",
  "dist",
  "artifacts",
  ".state",
  ".git",
  ".gradle",
  ".cxx",
  ".hvigor",
  ".idea",
  "DerivedData",
  "xcuserdata",
  "vendor",
  "coverage",
  "research",
  "__tests__",
  "__mocks__",
  "test",
  "tests",
  "test-tools",
]);
const allowedRoot = new Set(["apps", "packages", "modules"]);
function fail(code) {
  throw Error(code);
}
function options(o) {
  if (
    !o ||
    Object.keys(o).some(
      (k) =>
        ![
          "source",
          "target",
          "name",
          "androidId",
          "iosId",
          "harmonyId",
          "environment",
        ].includes(k),
    )
  )
    fail("invalid-options");
  if (!/^[a-z][a-z0-9-]{1,47}$/.test(o.name)) fail("invalid-name");
  for (const key of ["androidId", "iosId", "harmonyId"])
    if (
      typeof o[key] !== "string" ||
      o[key].length > 150 ||
      !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$/.test(o[key])
    )
      fail("invalid-identity");
  if (!["development", "staging", "production"].includes(o.environment))
    fail("invalid-environment");
  if (typeof o.source !== "string" || typeof o.target !== "string")
    fail("invalid-path");
  return {
    ...o,
    source: path.resolve(o.source),
    target: path.resolve(o.target),
  };
}
async function noLinks(p) {
  let current = path.parse(p).root;
  for (const segment of p
    .slice(current.length)
    .split(path.sep)
    .filter(Boolean)) {
    current = path.join(current, segment);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink()) fail("symlink-path");
  }
}
function include(rel, isDir) {
  const parts = rel.split("/");
  if (
    parts.some(
      (p) => skipped.has(p) || p.startsWith(".env") || p === ".DS_Store",
    )
  )
    return false;
  // Host-only vectors and runners are not generated App runtime inputs.
  if (
    rel === "packages/foundation-native-debug/test-tools" ||
    rel.startsWith("packages/foundation-native-debug/test-tools/")
  )
    return false;
  if (rel.startsWith("apps/harmony/native-deps/src")) return false;
  if (
    parts[0] === "apps" &&
    parts.length > 1 &&
    !["mobile", "harmony"].includes(parts[1])
  )
    return false;
  if (
    parts[0] === "packages" &&
    parts[1] === "tooling" &&
    !isDir &&
    ![
      "build-modules.mjs",
      "check-modules.mjs",
      "generate-module-manifests.mjs",
      "runtime-baseline.mjs",
      "check-module-manifests.mjs",
      "create-project.mjs",
      "create-project-init.mjs",
      "create-project-prepare.mjs",
      "create-project-pods.mjs",
      "patch-react-native-swiftui.mjs",
      "react-native-084-swiftui.patch.json",
      "patch-react-native-prebuilt-cache.mjs",
      "react-native-084-prebuilt-cache.patch.json",
      "module-definitions.mjs",
      "host-module-declarations.mjs",
      "host-acceptance.mjs",
      "compile-host-acceptance.mjs",
      "module-build-receipt.mjs",
      "create-module.mjs",
    ].includes(parts.at(-1))
  )
    return false;
  if (rel === "apps/harmony/native-deps/cacert.pem") return true;
  if (isDir) return !parts.at(-1).startsWith(".");
  if (/\.(?:log|md|html|o|d|swiftmodule|swiftdoc|swiftsourceinfo)$/.test(rel))
    return /license|notice/i.test(rel);
  if (
    /(?:\.test\.|\.spec\.|Fixture\.json$|\/local\.properties$|\.xcode\.env\.local$|\.keystore$|\.(?:pem|p12|p8|mobileprovision|hap|app|so|a|har|bundle|hbc)$|\.map$|real-artifact-evidence\.json$)/i.test(
      rel,
    )
  )
    return /Fixture\.json$/.test(rel);
  if (/\/rawfile(?:\/|$)/.test(rel))
    return /\/rawfile$/.test(rel) ? isDir : /\/rawfile\/fonts(?:\/|$)/.test(rel);
  return true;
}
async function snapshot(root) {
  const files = new Map();
  async function walk(rel) {
    for (const entry of (
      await fs.readdir(path.join(root, rel), { withFileTypes: true })
    ).sort((a, b) => a.name.localeCompare(b.name))) {
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (
        !rel &&
        !allowedRoot.has(entry.name) &&
        !["package.json", ".gitignore", "LICENSE", "NOTICE"].includes(
          entry.name,
        )
      )
        continue;
      if (!include(name, entry.isDirectory())) continue;
      const loc = path.join(root, name),
        stat = await fs.lstat(loc);
      if (stat.isSymbolicLink()) fail("template-symlink");
      if (stat.isDirectory()) {
        await walk(name);
        continue;
      }
      if (!stat.isFile()) fail("template-special-file");
      if (stat.size > 16 * 1024 * 1024) fail("template-file-too-large");
      const handle = await fs.open(
        loc,
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
      try {
        const before = await handle.stat();
        const data = await handle.readFile();
        const after = await handle.stat();
        if (
          before.ino !== stat.ino ||
          before.dev !== stat.dev ||
          before.mtimeMs !== after.mtimeMs ||
          before.size !== after.size ||
          data.length !== after.size
        )
          fail("source-changed");
        files.set(name, { data, mode: stat.mode & 0o777 });
      } finally {
        await handle.close();
      }
    }
  }
  await walk("");
  return files;
}
function inventory(files) {
  return [...files]
    .map(([p, v]) => [p, hash(v.data), v.mode])
    .sort((a, b) => a[0].localeCompare(b[0]));
}
function cleanFixture(v, o) {
  if (Array.isArray(v)) return v.map((x) => cleanFixture(x, o));
  if (
    typeof v === "string" &&
    /^(?:android|ios|harmony):sha256:[a-f0-9]{64}$/.test(v)
  )
    return "";
  if (v && typeof v === "object") {
    const out = {};
    for (const [k, x] of Object.entries(v))
      out[k] =
        k === "enabled" || k === "allowHttp"
          ? false
          : /publicKeys$/i.test(k)
            ? {}
            : /^(publicKey|runtimeId|basePackageFingerprint|engineId|origin|provisionUrl|envelopeUrl|baseUrl|artifactBaseUrl)$/.test(
                  k,
                )
              ? ""
              : /^trusted.*Origins$/.test(k)
                ? []
                : k === "appId"
                  ? o.name
                  : k === "environment"
                    ? o.environment
                    : cleanFixture(x, o);
    return out;
  }
  return v;
}
function transform(rel, data, o) {
  if(rel==='apps/mobile/module-host-acceptance.json')return Buffer.from(JSON.stringify({schemaVersion:1,enabled:false},null,2)+'\n');
  if (data.includes(0)) return data;
  let s = data.toString("utf8");
  if (
    /Fixture\.json$/.test(rel) ||
    rel === "apps/harmony/modules/host-config.json"
  )
    return Buffer.from(
      JSON.stringify(cleanFixture(JSON.parse(s), o), null, 2) + "\n",
    );
  s = s
    .replaceAll(
      "Java_com_boilerplate_",
      `Java_${o.androidId.replaceAll("_", "_1").replaceAll(".", "_")}_`,
    )
    .replaceAll("com.boilerplate", o.androidId)
    .replaceAll("com.playlet.foundation.harmony", o.harmonyId);
  if (rel === "apps/mobile/android/app/build.gradle")
    s = s
      .replace(
        /    signingConfigs \{[\s\S]*?\n    \}\n    buildTypes/,
        "    buildTypes",
      )
      .replace(/^[ \t]*signingConfig signingConfigs.debug\s*$/gm, "");
  if (rel.endsWith("project.pbxproj"))
    s = s
      .replace(
        /(PRODUCT_BUNDLE_IDENTIFIER(?:\[sdk=iphoneos\*\])?"?\s*=)\s*[^;]+;/g,
        `$1 "${o.iosId}";`,
      )
      .replace(/DEVELOPMENT_TEAM\s*=\s*[^;]+;/g, 'DEVELOPMENT_TEAM = "";')
      .replace(
        /FOUNDATION_INTERNAL_HOST\s*=\s*[^;]+;/g,
        "FOUNDATION_INTERNAL_HOST = NO;",
      );
  if (rel === "apps/mobile/ios/Boilerplate/Info.plist")
    s = s.replace(
      /(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]+/,
      `$1${o.name}`,
    );
  if (rel === "apps/mobile/index.js")
    s = s.replace(
      "import App from './src/App';",
      "import App from './src/GeneratedStarter';",
    );
  if (rel === "apps/harmony/index.js")
    s = s
      .replace("import {NativeDiagnostics} from './NativeDiagnostics';", "")
      .replace("<NativeDiagnostics/>", "");
  if (rel === "apps/mobile/app.json") {
    const app = JSON.parse(s);
    app.displayName = o.name;
    s = JSON.stringify(app, null, 2) + "\n";
  }
  // Internal Xcode/Gradle registration name stays Boilerplate; display and public IDs are independent.
  if (rel === "apps/mobile/android/app/src/main/res/values/strings.xml")
    s = s.replace(/(<string name="app_name">)[^<]+/, `$1${o.name}`);
  if (rel.endsWith("AppScope/resources/base/element/string.json"))
    s = s.replace(/("value"\s*:\s*")Foundation[^" ]*(")/g, `$1${o.name}$2`);
  if (rel.endsWith("/InternalBuild.ets"))
    s = s.replace(
      /(export const FOUNDATION_[A-Z_]+[^=]*=)\s*true/g,
      "$1 false",
    );
  if (rel === "apps/harmony/package-lock.json") {
    const lock = JSON.parse(s);
    lock.name = `${o.name}-harmony`;
    if (lock.packages?.[""]) lock.packages[""].name = lock.name;
    s = JSON.stringify(lock, null, 2) + "\n";
  }
  if (rel.endsWith("package.json")) {
    const p = JSON.parse(s);
    if (rel === "package.json") {
      p.name = o.name;
      p.scripts = {
        "modules:create": "node packages/tooling/create-module.mjs",
        "modules:build": "node packages/tooling/build-modules.mjs",
        "modules:check": "node packages/tooling/check-modules.mjs",
        "modules:manifest":
          "node packages/tooling/generate-module-manifests.mjs",
        "modules:verify": "node packages/tooling/check-module-manifests.mjs",
        "project:init": "node packages/tooling/create-project-init.mjs",
      };
    }
    if (rel === "apps/mobile/package.json") {
      p.name = `${o.name}-mobile`;
      p.packageManager = "yarn@1.22.22";
      p.scripts = {
        ...p.scripts,
        postinstall: "node ../../packages/tooling/create-project-prepare.mjs",
      };
    }
    if (rel === "apps/harmony/package.json") p.name = `${o.name}-harmony`;
    s = JSON.stringify(p, null, 2) + "\n";
  }
  if (
    /-----BEGIN (?:.* )?PRIVATE KEY-----|MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE[A-Za-z0-9+/]{60}/.test(
      s,
    )
  )
    fail("embedded-trust-material:" + rel);
  if (/\/(?:Users|home)\/[A-Za-z0-9._-]+\//.test(s))
    fail("machine-path:" + rel);
  return Buffer.from(s);
}
function pinMobileDependencies(files) {
  const manifest = "apps/mobile/package.json",
    lock = "apps/mobile/yarn.lock";
  if (!files.has(manifest) || !files.has(lock)) return;
  const p = JSON.parse(files.get(manifest).data);
  let yarn = files.get(lock).data.toString();
  for (const group of ["dependencies", "devDependencies"])
    for (const [name, range] of Object.entries(p[group] ?? {})) {
      if (/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(range)) continue;
      const blocks = [
        ...yarn.matchAll(/^(\S[^\n]*):\n  version "([^"\n]+)"/gm),
      ];
      const matches = blocks.filter((m) =>
        m[1]
          .split(/, /)
          .map((x) => x.replace(/^"|"$/g, ""))
          .includes(`${name}@${range}`),
      );
      if (matches.length !== 1) fail("unresolved-dependency:" + name);
      const [whole, header, version] = matches[0];
      p[group][name] = version;
      if (
        !header
          .split(/, /)
          .map((x) => x.replace(/^"|"$/g, ""))
          .includes(`${name}@${version}`)
      )
        yarn = yarn.replace(
          whole,
          `"${name}@${version}", ${header}:\n  version "${version}"`,
        );
    }
  files.set(manifest, {
    ...files.get(manifest),
    data: Buffer.from(JSON.stringify(p, null, 2) + "\n"),
  });
  files.set(lock, { ...files.get(lock), data: Buffer.from(yarn) });
}
/** Generates into a new sibling directory; never replaces an existing destination. */
export async function generateProject(input, { afterSnapshot } = {}) {
  const o = options(input);
  await noLinks(o.source);
  const parent = path.dirname(o.target);
  await noLinks(parent);
  if (
    o.target === o.source ||
    o.target.startsWith(o.source + path.sep) ||
    o.source.startsWith(o.target + path.sep)
  )
    fail("overlapping-paths");
  try {
    await fs.lstat(o.target);
    fail("destination-exists");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const files = await snapshot(o.source);
  for (const required of [
    "apps/mobile/package.json",
    "apps/mobile/yarn.lock",
    "apps/mobile/android/app/build.gradle",
    "apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj",
    "apps/harmony/package-lock.json",
    "apps/harmony/harmony/AppScope/app.json5",
  ])
    if (!files.has(required)) fail("missing-template:" + required);
  const original = inventory(files);
  pinMobileDependencies(files);
  const version = hash(JSON.stringify(original));
  let claimed = false;
  const temp = await fs.mkdtemp(path.join(parent, `.${o.name}-owned-`));
  try {
    for (const [rel, file] of files) {
      const mapped = rel.replace(
        "apps/mobile/android/app/src/main/java/com/boilerplate/",
        `apps/mobile/android/app/src/main/java/${o.androidId.replaceAll(".", "/")}/`,
      );
      const dest = path.join(temp, mapped);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, transform(rel, file.data, o), {
        flag: "wx",
        mode: file.mode,
      });
    }
    await fs.writeFile(
      path.join(temp, "apps/mobile/src/GeneratedStarter.tsx"),
      `import {useEffect,useState} from 'react';
import {NativeModules,Text,View} from 'react-native';
import {createNativeBoot,type NativeBootBinding} from '@foundation/boot';
export default function GeneratedStarter(){const [status,setStatus]=useState('Starting native shell');useEffect(()=>{let alive=true;const boot=createNativeBoot(NativeModules.FoundationBoot as NativeBootBinding);void boot.attach().then(state=>{if(state.recoveryRequired)throw Error('recovery');return boot.markHostReady();}).then(()=>{if(alive)setStatus('Native shell ready; runtime trust not configured');}).catch(()=>{if(alive)setStatus('Native bootstrap requires recovery');});return()=>{alive=false;};},[]);return <View style={{flex:1,justifyContent:'center',padding:24}}><Text>${o.name}</Text><Text>${o.environment}</Text><Text>{status}</Text></View>;}
`,
      { flag: "wx" },
    );
    const config = {
      schemaVersion: 1,
      name: o.name,
      androidId: o.androidId,
      iosId: o.iosId,
      harmonyId: o.harmonyId,
      environment: o.environment,
      internalHost: false,
      templateVersion: `sha256:${version}`,
      runtimeTrustConfigured: false,
    };
    await fs.writeFile(
      path.join(temp, "foundation-project.json"),
      JSON.stringify(config, null, 2) + "\n",
      { flag: "wx" },
    );
    await fs.writeFile(
      path.join(temp, "GENERATION.json"),
      JSON.stringify(
        {
          schemaVersion: 1,
          templateVersion: config.templateVersion,
          input: original,
          output: await inventory(await snapshot(temp)),
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
    await afterSnapshot?.();
    if (
      JSON.stringify(inventory(await snapshot(o.source))) !==
      JSON.stringify(original)
    )
      fail("source-changed");
    // Claim destination exclusively; owned rename moves only into the directory we created.
    await fs.mkdir(o.target);
    claimed = true;
    await fs.rename(temp, path.join(o.target, "project"));
    return {
      directory: path.join(o.target, "project"),
      templateVersion: config.templateVersion,
    };
  } catch (e) {
    await fs.rm(temp, { recursive: true, force: true });
    if (claimed) await fs.rmdir(o.target).catch(() => {});
    throw e;
  }
}
export function parseArguments(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    if (
      !/^--(?:source|target|name|android-id|ios-id|harmony-id|environment)$/.test(
        key,
      ) ||
      !argv[i + 1] ||
      argv[i + 1].startsWith("--") ||
      Object.hasOwn(values, key)
    )
      fail("invalid-arguments");
    values[key] = argv[i + 1];
  }
  return options({
    source:
      values["--source"] ??
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."),
    target: values["--target"],
    name: values["--name"],
    androidId: values["--android-id"],
    iosId: values["--ios-id"],
    harmonyId: values["--harmony-id"],
    environment: values["--environment"] ?? "production",
  });
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  generateProject(parseArguments(process.argv.slice(2)))
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
