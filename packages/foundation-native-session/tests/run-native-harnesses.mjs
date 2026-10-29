import {
  deepLinkAndroidNames,
  deepLinkIosNames,
  deepLinkAndroidRelativeSource,
  deepLinkIosRelativeSource,
} from "../../tooling/tests/deeplink-native-sources.mjs";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import {
  root,
  android,
  ios,
  digest,
  checkSourceEquivalence,
  names,
} from "./candidate-sources.mjs";

export const harnesses = [
  "android-lifecycle-v3-policy.test.mjs",
  "ios-lifecycle-policy.test.mjs",
  "session-payload-native.test.mjs",
  "candidate-commitment-native.test.mjs",
  "key-possession-native.test.mjs",
];
/** Only test lookup/namespace/child-process-observation edges change. Native
 * algorithms, fixture constructors, assertions and expected results stay intact. */
export function adaptHarness(original, shim) {
  let source = original;
  const edits = [];
  function replace(before, after, required = false) {
    const count = source.split(before).length - 1;
    if (required) assert.ok(count > 0, "Expected harness edge: " + before);
    if (count) {
      source = source.split(before).join(after);
      edits.push({ before, after, count });
    }
  }
  const rootMatch = source.match(
    /const ROOT\s*=\s*path\.resolve\(import\.meta\.dirname,\s*["']\.\.\/\.\.\/\.\.["']\);/,
  );
  assert.ok(rootMatch, "Harness ROOT lookup must be explicit");
  replace(rootMatch[0], "const ROOT = " + JSON.stringify(root) + ";", true);
  for (const quote of ['"', "'"]) {
    replace(
      quote + "../../../packages/tooling/tests/android-native-sources.mjs" + quote,
      JSON.stringify(
        pathToFileURL(
          path.join(root, "packages/tooling/tests/android-native-sources.mjs"),
        ).href,
      ),
    );
    replace(
      quote + "node:child_process" + quote,
      JSON.stringify(pathToFileURL(shim).href),
    );
    replace(
      quote +
        "../../../packages/foundation-native-session/tests/native-port-process.mjs" +
        quote,
      JSON.stringify(pathToFileURL(shim).href),
    );
    replace(
      quote +
        "../../../packages/foundation-native-session/tests/native-source-locator.mjs" +
        quote,
      JSON.stringify(
        pathToFileURL(
          path.join(
            root,
            "packages/foundation-native-session/tests/native-source-locator.mjs",
          ),
        ).href,
      ),
    );
    for (const [from, to] of [
      ["apps/mobile/android/app/src/main/java/com/boilerplate", android],
      ["apps/mobile/ios/Boilerplate", ios],
    ]) {
      replace(quote + from + quote, JSON.stringify(to));
      for (const name of names) {
        const suffix = from.endsWith("com/boilerplate") ? ".kt" : ".h";
        replace(
          quote + from + "/" + name + suffix + quote,
          JSON.stringify(to + "/" + name + suffix),
        );
      }
    }
  }
  replace(
    "String.raw`package com.boilerplate\n",
    "String.raw`package org.foundation.session\n",
  );
  for (const runner of [
    "LifecycleRunnerKt",
    "PayloadRunnerKt",
    "CandidateRunnerKt",
    "PossessionRunnerKt",
  ])
    replace("com.boilerplate." + runner, "org.foundation.session." + runner);
  // Deliberately do not replace the fixture's com.boilerplate application ID.
  assert.equal(
    (source.match(/assert\./g) ?? []).length,
    (original.match(/assert\./g) ?? []).length,
  );
  return { source, edits };
}

function main() {
  const args = process.argv.slice(2);
  if (args.length > 1)
    throw Error(
      "Usage: node tests/run-native-harnesses.mjs [NEW_EVIDENCE_DIR]",
    );
  const out = path.resolve(
    args[0] ??
      path.join(
        root,
        "artifacts/foundation-v2/testing-20261025-mobile/native-r1",
      ),
  );
  const allowed =
    path.join(root, "artifacts/foundation-v2/testing-20261025-mobile") +
    path.sep;
  if (!out.startsWith(allowed) || fs.existsSync(out))
    throw Error(
      "New evidence directory inside testing-20261025-mobile required",
    );
  fs.mkdirSync(out, { recursive: true });
  const callsDirectory = path.join(out, "calls");
  fs.mkdirSync(callsDirectory);
  const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-session-candidate-harness-"),
  );
  const protectedPaths = [
    "package.json",
    "package-lock.json",
    "foundation.packages.json",
  ];
  for (const [directory, suffixes] of [
    ["apps/mobile/android/app/src/main/java/com/boilerplate", [".kt"]],
    ["apps/mobile/ios/Boilerplate", [".h", ".m", ".mm"]],
  ]) {
    for (const file of fs.readdirSync(path.join(root, directory)))
      if (
        suffixes.includes(path.extname(file)) &&
        !deepLinkAndroidNames.includes(file) &&
        !deepLinkIosNames.includes(file)
      )
        protectedPaths.push(directory + "/" + file);
  }
  protectedPaths.push(
    ...deepLinkAndroidNames.map(deepLinkAndroidRelativeSource),
    ...deepLinkIosNames
      .filter((file) => [".h", ".m", ".mm"].includes(path.extname(file)))
      .map(deepLinkIosRelativeSource),
  );
  const protectedInputs = protectedPaths.sort().map((file) => ({
    path: file,
    sha256: digest(fs.readFileSync(path.join(root, file))),
  }));
  const snapshots = checkSourceEquivalence();
  const sourceDir = path.join(root, "tests/native/mobile-host");
  const inputs = [
    ...harnesses.map((f) => path.join(sourceDir, f)),
    ...[
      "session-lifecycle-v3-policy.json",
      "session-payload-v3.json",
      "candidate-commitment-v1.json",
      "key-possession-v1.json",
    ].map((f) => path.join(sourceDir, "test-cases", f)),
    path.join(root, "packages/tooling/tests/android-native-sources.mjs"),
  ];
  const inputRecords = inputs.map((file) => ({
    path: path.relative(root, file),
    sha256: digest(fs.readFileSync(file)),
  }));
  const report = {
    status: "RUNNING",
    scope:
      "Published NativeSession pure-policy native bodies: JVM/macOS native execution plus Android/iOS SDK compilation; no OS keychain/keystore or full Session owner runtime",
    sources: snapshots,
    reusedInputs: inputRecords,
    harnesses: [],
    childProcessResults: [],
    temporary,
    syntheticKeys:
      "Existing published fixture HMAC keys and original lifecycle host-model AES key only; no AndroidKeyStore/Keychain/HUKS enrollment",
  };
  let result;
  try {
    const shim = path.join(temporary, "record-child.mjs");
    fs.writeFileSync(
      shim,
      `import fs from 'node:fs';\nimport path from 'node:path';\nimport {spawnSync as original} from ${JSON.stringify(pathToFileURL(path.join(root, "packages/foundation-native-session/tests/native-port-process.mjs")).href)};\nlet serial=0;\nexport function spawnSync(program,args,options){const started=Date.now();const result=original(program,args,options);const record={program,args,cwd:options?.cwd,status:result.status,signal:result.signal,error:result.error?String(result.error):null,stdout:result.stdout??'',stderr:result.stderr??'',elapsedMs:Date.now()-started};fs.writeFileSync(path.join(${JSON.stringify(callsDirectory)},process.pid+'-'+(++serial)+'.json'),JSON.stringify(record,null,2)+'\\n');return result;}\n`,
    );
    fs.symlinkSync(
      path.join(sourceDir, "test-cases"),
      path.join(temporary, "test-cases"),
    );
    const files = [];
    for (const name of harnesses) {
      const original = fs.readFileSync(path.join(sourceDir, name), "utf8");
      const adapted = adaptHarness(original, shim),
        file = path.join(temporary, name);
      fs.writeFileSync(file, adapted.source);
      files.push(file);
      report.harnesses.push({
        source: path.relative(root, path.join(sourceDir, name)),
        originalSHA256: digest(original),
        adaptedSHA256: digest(adapted.source),
        edits: adapted.edits,
        adaptedUTF8Source: adapted.source,
      });
    }
    const childTemp = path.join(temporary, "native-work");
    fs.mkdirSync(childTemp);
    const argv = [
      "--test",
      "--test-concurrency=1",
      "--test-reporter=spec",
      ...files,
    ];
    result = spawnSync(process.execPath, argv, {
      cwd: root,
      encoding: "utf8",
      timeout: 600000,
      maxBuffer: 32 * 1024 * 1024,
      env: {
        ...process.env,
        TMPDIR: childTemp,
        FOUNDATION_NATIVE_LIFECYCLE_V3_TESTS: "1",
        FOUNDATION_NATIVE_LIFECYCLE_TESTS: "1",
        FOUNDATION_NATIVE_PAYLOAD_TESTS: "1",
        FOUNDATION_NATIVE_CANDIDATE_TESTS: "1",
        FOUNDATION_NATIVE_KEY_POSSESSION_TESTS: "1",
      },
    });
    fs.writeFileSync(
      path.join(out, "native-tests.log"),
      (result.stdout ?? "") + (result.stderr ?? ""),
    );
    report.command = [process.execPath, ...argv];
    report.exitCode = result.status;
    assert.equal(
      result.status,
      0,
      (result.stderr ?? "") + (result.stdout ?? ""),
    );
    assert.match(result.stdout, /tests 18\b/);
    assert.match(result.stdout, /pass 18\b/);
    assert.match(result.stdout, /skipped 0\b/);
    const calls = fs.readdirSync(callsDirectory).map((f) => ({
      file: "calls/" + f,
      ...JSON.parse(fs.readFileSync(path.join(callsDirectory, f))),
    }));
    assert.ok(calls.length > 20);
    assert.ok(calls.every((c) => c.status === 0));
    const kotlinCalls = calls.filter((c) =>
      c.args.includes("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler"),
    );
    for (const name of names)
      assert.ok(
        kotlinCalls.some((c) =>
          c.args.includes(path.join(root, android, name + ".kt")),
        ),
        "Candidate source was not compiled: " + name,
      );
    for (const call of kotlinCalls)
      assert.ok(
        !call.args.some((a) =>
          a.includes("apps/mobile/android/app/src/main/java/com/boilerplate"),
        ),
        "Old host source compiled by adapted harness",
      );
    report.childProcessResults = calls.map(
      ({ file, program, args, status, elapsedMs }) => ({
        file,
        program,
        args,
        status,
        elapsedMs,
      }),
    );
    report.nativeVectorOutputs = calls
      .filter(
        (c) =>
          !c.args.includes("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler") &&
          c.stdout.trim().match(/^[\[{]/),
      )
      .map((c) => ({
        file: c.file,
        program: c.program,
        outputSHA256: digest(c.stdout),
        result: JSON.parse(c.stdout),
      }));
    report.results = {
      tests: 18,
      passed: 18,
      failed: 0,
      skipped: 0,
      kotlinCompilerCalls: kotlinCalls.length,
      objcCompilerCalls: calls.filter(
        (c) => c.program === "xcrun" && c.args[0] === "clang++",
      ).length,
    };
    report.status = "PASSED_NATIVE_POLICY_HARNESSES_NO_OS_RUN";
  } catch (error) {
    report.status = "FAILED";
    report.error = error.stack;
    process.exitCode = 1;
  } finally {
    for (const input of inputRecords)
      assert.equal(
        digest(fs.readFileSync(path.join(root, input.path))),
        input.sha256,
        "Original harness/fixture changed",
      );
    assert.deepEqual(checkSourceEquivalence(), snapshots);
    for (const input of protectedInputs)
      assert.equal(
        digest(fs.readFileSync(path.join(root, input.path))),
        input.sha256,
        "Protected host/root input changed",
      );
    report.protectedHostAndRootInputs = protectedInputs;
    report.hostSourceChanged = false;
    fs.rmSync(temporary, { recursive: true, force: true });
    report.temporaryRemoved = !fs.existsSync(temporary);
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(
      path.join(out, "verification.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
  }
  console.log(
    JSON.stringify(
      {
        status: report.status,
        results: report.results,
        report: path.join(out, "verification.json"),
      },
      null,
      2,
    ),
  );
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main();
