// Test-only source fixture expansion; no native caches or installed dependencies.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { resolveFederationBuildPackage } from "./federation-build-inputs.mjs";
// Controlled source/receipt fixtures use the same single physical compiled
// Core/policy package identities as a workspace. These links are test setup only;
// installed-archive consumer acceptance is a separate delivery gate.
export function copyPublicPolicyRuntimeInputs(root, source) {
  for (const name of [
    "core",
    "config",
    "app-upgrade",
    "module-runtime",
    "module-contracts",
  ]) {
    const relative =
      name === "module-contracts"
        ? "packages/module-contracts"
        : "packages/foundation-" + name;
    const destination = path.join(root, relative);
    fs.mkdirSync(destination, { recursive: true });
    const manifest = JSON.parse(
      fs.readFileSync(path.join(source, relative, "package.json"), "utf8"),
    );
    const files =
      name === "module-contracts"
        ? ["package.json", ...manifest.files]
        : ["package.json", "dist"];
    for (const file of files) {
      fs.cpSync(
        path.join(source, relative, file),
        path.join(destination, file),
        { recursive: true },
      );
    }
    const link = path.join(root, "node_modules/@foundation", name);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    if (!fs.existsSync(link))
      fs.symlinkSync(
        path.relative(path.dirname(link), destination),
        link,
        "dir",
      );
    if (fs.realpathSync(link) !== fs.realpathSync(destination))
      throw Error("Policy fixture package identity mismatch: " + name);
  }
}
// Copy only explicitly published files from the package actually installed for
// the source app. This controlled fixture is not an npm archive installation.
export function copyInstalledFederationBuildInputs(root, source) {
  const { directory, manifest } = resolveFederationBuildPackage(
    path.join(source, "apps/mobile"),
  );
  const destination = path.join(root, "packages/foundation-federation-build");
  fs.mkdirSync(destination, { recursive: true });
  for (const file of ["package.json", ...manifest.files]) {
    const input = path.join(directory, file),
      stat = fs.lstatSync(input);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      !fs.realpathSync(input).startsWith(directory + path.sep)
    )
      throw Error("Federation fixture input must be a regular published file");
    fs.mkdirSync(path.dirname(path.join(destination, file)), {
      recursive: true,
    });
    fs.copyFileSync(input, path.join(destination, file));
  }
  const link = path.join(root, "node_modules/@foundation/federation-build");
  fs.mkdirSync(path.dirname(link), { recursive: true });
  if (!fs.existsSync(link))
    fs.symlinkSync(path.relative(path.dirname(link), destination), link, "dir");
  const resolved = createRequire(
    path.join(root, "apps/mobile/package.json"),
  ).resolve("@foundation/federation-build/package.json");
  if (
    fs.realpathSync(link) !== fs.realpathSync(destination) ||
    fs.realpathSync(resolved) !==
      fs.realpathSync(path.join(destination, "package.json"))
  )
    throw Error("Federation fixture package identity mismatch");
}
export function copyExpandedRuntimeInputs(root, source) {
  const copy = (relative) => {
    fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    fs.cpSync(path.join(source, relative), path.join(root, relative), {
      recursive: true,
    });
  };
  for (const relative of [
    "apps/mobile/src/foundation",
    "apps/mobile/android/app/src",
    "apps/mobile/ios/Boilerplate",
    "apps/mobile/ios/scripts",
    "apps/mobile/ios/PrivacyInfo.xcprivacy",
    "apps/mobile/index.production.js",
    "apps/mobile/rspack.production.mjs",
    "packages/tooling/runtime-baseline.mjs",
    "packages/tooling/native-runtime-compatibility.mjs",
    "packages/tooling/runtime-production-inputs.mjs",
    "packages/tooling/federation-shared.mjs",
    "packages/tooling/federation-build-inputs.mjs",
    "package-lock.json",
    "apps/mobile/runtime/module-fallback.js",
    "packages/module-contracts/platform-artifact-policy.mjs",
  ])
    copy(relative);
  for (const entry of fs.readdirSync(path.join(source, "packages"), {
    withFileTypes: true,
  })) {
    if (!entry.isDirectory() || !entry.name.startsWith("foundation-")) continue;
    const base = "packages/" + entry.name;
    for (const name of [
      "android/src",
      "android/build.gradle",
      "android/consumer-rules.pro",
      "dist",
      "package.json",
      "react-native.config.cjs",
      "ios",
      ...fs
        .readdirSync(path.join(source, base))
        .filter((name) => name.endsWith(".podspec")),
    ])
      if (fs.existsSync(path.join(source, base, name))) copy(base + "/" + name);
  }
  copyPublicPolicyRuntimeInputs(root, source);
  copyInstalledFederationBuildInputs(root, source);
  let optionalNpmLock = false;
  try {
    fs.lstatSync(path.join(source, "apps/mobile/package-lock.json"));
    optionalNpmLock = true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (optionalNpmLock) copy("apps/mobile/package-lock.json");
}

// Controlled source bytes for receipt hashing tests. No native compiler output or
// device/ABI claim: these tests check input drift against a synthetic child CLI.
export function writeGeneratedRuntimeFixture(root) {
  for (const relative of [
    "android/app/build/generated/autolinking/FixtureAutolinking.java",
    "ios/build/generated/ios/FixtureAutolinking.h",
  ]) {
    const file = path.join(root, "apps/mobile", relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "// controlled receipt fixture: version 1\n");
  }
}
