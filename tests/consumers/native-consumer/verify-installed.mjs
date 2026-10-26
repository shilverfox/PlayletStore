import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { generate } from "../../../tools/native-consumer/generate.mjs";

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.status !== 0)
    throw Error(`${command} failed: ${result.stderr}\n${result.stdout}`);
  return result.stdout;
}
export function verifyInstalled(archive) {
  if (!path.isAbsolute(archive) || !fs.statSync(archive).isFile())
    throw Error("Expected absolute package .tgz path");
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-native-consumers-"),
  );
  const receipts = [];
  const compiler = fileURLToPath(
    new URL("../../../node_modules/typescript/bin/tsc", import.meta.url),
  );
  try {
    for (const name of ["ConsumerA", "ConsumerB"]) {
      const destination = path.join(directory, name);
      const result = generate({
        destination,
        name,
        "application-id": "org.example." + name.toLowerCase(),
        package: archive,
      });
      // Separate contract profile avoids installing duplicate RN/native toolchains just for a JS test.
      // The generated full application manifest is left unchanged, but is NOT installed/typechecked here.
      const contract = path.join(destination, "js-contract");
      fs.mkdirSync(contract);
      fs.writeFileSync(
        path.join(contract, "package.json"),
        JSON.stringify({
          private: true,
          type: "module",
          dependencies: { "@foundation/connectivity": "file:" + archive },
        }),
      );
      for (const filename of ["consumer.ts", "contract.test.mjs"])
        fs.copyFileSync(
          path.join(destination, filename),
          path.join(contract, filename),
        );
      run(
        "npm",
        ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund"],
        contract,
      );
      const installedPath = path.join(
        contract,
        "node_modules/@foundation/connectivity",
      );
      const installed = JSON.parse(
        fs.readFileSync(path.join(installedPath, "package.json")),
      );
      const lock = JSON.parse(
        fs.readFileSync(path.join(contract, "package-lock.json")),
      );
      if (
        installed.name !== "@foundation/connectivity" ||
        fs.lstatSync(installedPath).isSymbolicLink() ||
        !lock.packages["node_modules/@foundation/connectivity"]?.integrity
      )
        throw Error("Expected real integrity-locked package install");
      run(
        process.execPath,
        [
          compiler,
          "--noEmit",
          "--strict",
          "--module",
          "NodeNext",
          "--moduleResolution",
          "NodeNext",
          "--target",
          "ES2022",
          "consumer.ts",
        ],
        contract,
      );
      const output = run(
        process.execPath,
        ["--test", "--test-reporter=tap", "contract.test.mjs"],
        contract,
      );
      if (!/# pass 1\b/.test(output) || !/# fail 0\b/.test(output))
        throw Error("Contract test did not pass");
      const pbx = path.join(
        destination,
        "ios",
        name + ".xcodeproj/project.pbxproj",
      );
      // plutil validates syntax only. It does not resolve Pods or compile Swift/native libraries.
      if (process.platform === "darwin") {
        const project = JSON.parse(
          run(
            "/usr/bin/plutil",
            ["-convert", "json", "-o", "-", pbx],
            destination,
          ),
        );
        const objects = project.objects;
        const phaseEntry = Object.entries(objects).find(
          ([, object]) =>
            object.isa === "PBXShellScriptBuildPhase" &&
            object.name === "Bundle React Native code and images",
        );
        const target = Object.values(objects).find(
          (object) => object.isa === "PBXNativeTarget",
        );
        if (!phaseEntry || !target.buildPhases.includes(phaseEntry[0]))
          throw Error("iOS target is missing its Release bundle phase");
        const script = phaseEntry[1].shellScript;
        if (
          !script.includes("scripts/xcode/with-environment.sh") ||
          !script.includes("scripts/react-native-xcode.sh") ||
          script.includes("\\n")
        )
          throw Error("Invalid iOS bundling script");
        const syntax = spawnSync("/bin/sh", ["-n"], {
          input: script,
          encoding: "utf8",
        });
        if (syntax.status !== 0)
          throw Error(
            "iOS bundle phase shell syntax invalid: " + syntax.stderr,
          );
      }
      receipts.push({
        name,
        applicationId: result.applicationId,
        installedPackage: installed.name,
        version: installed.version,
        workspaceLink: false,
        installedDeclarationTypecheck: true,
        mockBridgeContractTestsPassed: 1,
        iosProjectPlistParsed: process.platform === "darwin",
        iosReleaseBundlePhaseSyntaxValidated: process.platform === "darwin",
        fullAppDependenciesInstalled: false,
        fullAppTypechecked: false,
        nativeBuilt: false,
        deviceRun: false,
      });
    }
    return {
      schemaVersion: 1,
      scope:
        "Two external JS-contract consumers plus generated Android/iOS shell structure; no native build or device acceptance",
      archive: fs.realpathSync(archive),
      sha256: createHash("sha256")
        .update(fs.readFileSync(archive))
        .digest("hex"),
      consumers: receipts,
      temporaryInputsRemoved: true,
      harmonyConsumerGeneratedByThisCheck: false,
      harmonyNativeVerifiedByThisCheck: false,
    };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    console.log(JSON.stringify(verifyInstalled(process.argv[2]), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
