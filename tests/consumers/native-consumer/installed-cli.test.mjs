import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  currentSdkVersion,
  assertCurrentSdkCoordinates,
} from "./current-sdk-packages.mjs";

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return result.stdout;
}

test("packed generator installs without workspace links and its actual npm bin creates both identities", () => {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-installed-generator-"),
  );
  try {
    const packed = JSON.parse(
      run(
        "npm",
        ["pack", "--ignore-scripts", "--json", "--pack-destination", directory],
        path.resolve(import.meta.dirname, "../../../tools/native-consumer"),
      ),
    )[0];
    const companionArchives = [
      "packages/foundation-federation-build",
      "packages/foundation-core",
      "packages/module-contracts",
    ].map((relative) => {
      const artifact = JSON.parse(
        run(
          "npm",
          [
            "pack",
            "--ignore-scripts",
            "--json",
            "--pack-destination",
            directory,
          ],
          path.resolve(import.meta.dirname, "../../..", relative),
        ),
      )[0];
      return path.join(directory, artifact.filename);
    });
    const paths = packed.files.map((entry) => entry.path).sort();
    const manifest = JSON.parse(
      fs.readFileSync(
        path.join(
          import.meta.dirname,
          "../../../tools/native-consumer/package.json",
        ),
      ),
    );
    assert.deepEqual(paths, [...manifest.files, "package.json"].sort());
    assert.equal(
      paths.some((file) => /(?:\.test\.|verify-installed)/.test(file)),
      false,
    );
    fs.writeFileSync(
      path.join(directory, "package.json"),
      JSON.stringify({ private: true }),
    );
    run(
      "npm",
      [
        "install",
        "--offline",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        "--cache",
        path.join(directory, "empty-npm-cache"),
        path.join(directory, packed.filename),
        ...companionArchives,
      ],
      directory,
    );
    const installed = path.join(
      directory,
      "node_modules/@foundation/native-consumer",
    );
    assert.equal(fs.lstatSync(installed).isSymbolicLink(), false);
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(installed, "package.json"))).version,
      manifest.version,
    );
    for (const name of [
      "@foundation/federation-build",
      "@foundation/core",
      "@foundation/module-contracts",
    ]) {
      const dependency = path.join(directory, "node_modules", name);
      assert.equal(fs.lstatSync(dependency).isSymbolicLink(), false);
    }
    const lock = JSON.parse(
      fs.readFileSync(path.join(directory, "package-lock.json")),
    );
    assert.ok(
      lock.packages["node_modules/@foundation/native-consumer"].integrity,
    );
    assert.equal(
      run(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          'import {generate, parseArgs} from "@foundation/native-consumer"; if (typeof generate !== "function" || typeof parseArgs !== "function") process.exit(1);',
        ],
        directory,
      ),
      "",
    );
    const cli = path.join(
      directory,
      "node_modules/.bin/foundation-native-consumer",
    );
    const fixtureHar = path.join(directory, "fixture.har");
    fs.writeFileSync(fixtureHar, "fixture input; no native build claimed");
    for (const name of ["ConsumerA", "ConsumerB"]) {
      const identity = "org.example." + name.toLowerCase();
      for (const platforms of ["android,ios", "harmony"]) {
        const destination = path.join(
          directory,
          name + (platforms === "harmony" ? "Harmony" : "Mobile"),
        );
        const args = [
          "--destination",
          destination,
          "--name",
          name,
          "--application-id",
          identity,
          "--package",
          "0.1.0-next.0",
          "--registry",
          "https://packages.example.test/",
          "--platforms",
          platforms,
        ];
        if (platforms === "harmony")
          args.push("--rnoh-har", fixtureHar, "--connectivity-har", fixtureHar);
        const output = run(cli, args, directory);
        assert.ok(
          output.trim(),
          "installed npm bin must execute, not silently return success",
        );
        const receipt = JSON.parse(output);
        assert.equal(receipt.applicationId, identity);
        assert.equal(receipt.nativeRuntimeVerified, false);
        assert.ok(fs.existsSync(path.join(destination, "contract.test.mjs")));
        const packageManifest = JSON.parse(
          fs.readFileSync(path.join(destination, "package.json")),
        );
        assert.equal(
          packageManifest.dependencies["@foundation/connectivity"],
          "0.1.0-next.0",
        );
        if (platforms === "android,ios") {
          const federationDestination = destination + "Federation";
          const federationArgs = [...args];
          federationArgs[federationArgs.indexOf("--destination") + 1] =
            federationDestination;
          federationArgs.push(
            "--bundler",
            "federation",
            "--federation-package",
            "0.1.0-next.0",
            "--core-package",
            "0.1.0-next.0",
          );
          const federationReceipt = JSON.parse(
            run(cli, federationArgs, directory),
          );
          assert.equal(federationReceipt.bundler, "federation");
          assert.equal(federationReceipt.applicationId, identity);
          const federationManifest = JSON.parse(
            fs.readFileSync(path.join(federationDestination, "package.json")),
          );
          assert.equal(
            federationManifest.devDependencies["@foundation/federation-build"],
            "0.1.0-next.0",
          );
          assert.equal(
            federationManifest.dependencies["@foundation/core"],
            "0.1.0-next.0",
          );
          for (const file of [
            "rspack.config.mjs",
            "react-native.config.cjs",
            "federation/host.js",
            "federation/remote.js",
            "federation/bundle-remote.mjs",
            "federation/modules.json",
          ])
            assert.ok(fs.existsSync(path.join(federationDestination, file)));
        }
        if (platforms === "harmony") {
          const lifecycleDestination = destination + "Lifecycle";
          const lifecycleArgs = [...args];
          lifecycleArgs[lifecycleArgs.indexOf("--destination") + 1] =
            lifecycleDestination;
          lifecycleArgs.push("--lifecycle-har", fixtureHar);
          run(cli, lifecycleArgs, directory);
          const registration = fs.readFileSync(
            path.join(
              lifecycleDestination,
              "harmony/entry/src/main/ets/PackageProvider.ets",
            ),
            "utf8",
          );
          assert.equal(
            registration.split("new FoundationLifecyclePackage(ctx)").length -
              1,
            1,
          );
          assert.match(
            fs.readFileSync(
              path.join(
                lifecycleDestination,
                "harmony/entry/src/main/ets/entryability/EntryAbility.ets",
              ),
              "utf8",
            ),
            /HostLifecycle\.stageEvent/,
          );
          const securityDestination = destination + "Security";
          const securityArgs = [...args];
          securityArgs[securityArgs.indexOf("--destination") + 1] =
            securityDestination;
          securityArgs.push(
            "--security-har",
            fixtureHar,
            "--files-har",
            fixtureHar,
          );
          run(cli, securityArgs, directory);
          const securityProvider = fs.readFileSync(
            path.join(
              securityDestination,
              "harmony/entry/src/main/ets/PackageProvider.ets",
            ),
            "utf8",
          );
          assert.equal(
            securityProvider.split("new FoundationSecurityPackage(ctx)")
              .length - 1,
            1,
          );
          assert.equal(
            securityProvider.split("new FoundationFilesPackage(ctx)").length -
              1,
            1,
          );
          const readme = fs.readFileSync(
            path.join(destination, "harmony/README.md"),
            "utf8",
          );
          assert.match(readme, new RegExp(name));
          assert.doesNotMatch(readme, /APP_NAME/);
        }
      }
    }
    // Exercise the new profile through the physically installed CLI too.
    // HARs are path fixtures only; this does not assert Harmony compilation.
    for (const name of ["FoundationA", "FoundationB"]) {
      for (const platform of ["android,ios", "harmony"]) {
        const destination = path.join(
          directory,
          name + (platform === "harmony" ? "HarmonyBase" : "CombinedBase"),
        );
        const args = [
          "--base",
          "foundation",
          "--name",
          name,
          "--application-id",
          "org.example." + name.toLowerCase(),
          "--platforms",
          platform,
          "--registry",
          "https://packages.example.test/",
          "--destination",
          destination,
        ];
        if (platform === "harmony")
          for (const har of [
            "rnoh",
            "boot",
            "session",
            "http",
            "security",
            "files",
          ])
            args.push("--" + har + "-har", fixtureHar);
        else args.push("--bundler", "federation");
        const receipt = JSON.parse(run(cli, args, directory));
        assert.equal(receipt.base, "foundation");
        assert.equal(receipt.nativeRuntimeVerified, false);
        const generated = JSON.parse(
          fs.readFileSync(path.join(destination, "package.json")),
        );
        assert.equal(
          generated.dependencies["@foundation/session"],
          currentSdkVersion("@foundation/session"),
        );
        assert.equal(
          generated.dependencies["@foundation/native-session"],
          currentSdkVersion("@foundation/native-session"),
        );
        assertCurrentSdkCoordinates(generated);
        if (platform === "harmony") {
          const adapter = fs.readFileSync(
            path.join(
              destination,
              "harmony/entry/src/main/ets/HostNativeServices.ets",
            ),
            "utf8",
          );
          assert.match(
            adapter,
            /private identity\(value: HttpSessionIdentity\): SessionIdentity/,
          );
          assert.match(
            adapter,
            /private fence\(value: HttpSessionFence\): SessionFence/,
          );
          assert.doesNotMatch(adapter, /withFence<T>\(identity, fence/);
          const cmake = fs.readFileSync(
            path.join(destination, "harmony/entry/src/main/cpp/CMakeLists.txt"),
            "utf8",
          );
          assert.match(cmake, /@foundation\/native-http\/include"/);
          assert.doesNotMatch(
            cmake,
            /@foundation\/native-http\/src\/main\/cpp/,
          );
        } else {
          assert.equal(receipt.bundler, "federation");
          assert.equal(
            generated.devDependencies["@foundation/federation-build"],
            "0.1.0-next.3",
          );
          const config = fs.readFileSync(
            path.join(destination, "react-native.config.cjs"),
            "utf8",
          );
          assert.match(config, /@callstack\/repack\/commands/);
          assert.match(config, /@foundation\/native-session/);
        }
      }
    }
    if (process.env.FOUNDATION_CLI_PACK_EVIDENCE_DIR) {
      const evidence = process.env.FOUNDATION_CLI_PACK_EVIDENCE_DIR;
      assert.equal(path.isAbsolute(evidence), true);
      assert.equal(fs.existsSync(evidence), false, "CLI receipt must be fresh");
      fs.mkdirSync(evidence, { recursive: true });
      const packedArchive = path.join(directory, packed.filename);
      fs.copyFileSync(packedArchive, path.join(evidence, packed.filename));
      fs.writeFileSync(
        path.join(evidence, "verification.json"),
        JSON.stringify(
          {
            schemaVersion: 1,
            status:
              "PASSED_PHYSICALLY_INSTALLED_CLI_BIN_GENERATION_NO_NATIVE_BUILD",
            name: manifest.name,
            version: manifest.version,
            archive: packed.filename,
            sha256: createHash("sha256")
              .update(fs.readFileSync(packedArchive))
              .digest("hex"),
            integrity: packed.integrity,
            files: paths,
            installedSymlink: false,
            profiles: [
              "default-connectivity-android-ios",
              "default-connectivity-federation",
              "default-connectivity-harmony",
              "harmony-lifecycle",
              "harmony-security-files",
              "foundation-federation-android-ios",
              "foundation-harmony-nominal-typed-mapper",
            ],
            identitiesPerProfile: 2,
            harmonyHarFixturesOnly: true,
            nativeBuildOrOsRun: false,
            credentialsInFixture: false,
          },
          null,
          2,
        ) + "\n",
      );
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
