import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateSuppliedArchives } from "../../../tools/delivery/consumer-smoke.mjs";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
export function assertNativeStats(stats) {
  assert.ok(stats && typeof stats === "object");
  assert.ok(Object.hasOwn(stats, "errorsCount"));
  assert.equal(typeof stats.errorsCount, "number");
  assert.equal(stats.errorsCount, 0);
  assert.ok(Object.hasOwn(stats, "errors") && Array.isArray(stats.errors));
  assert.equal(stats.errors.length, 0);
  for (const child of stats.children ?? []) assertNativeStats(child);
}
export function verifyNativePostflight({ reportPath, ledgerPath, outputPath }) {
  reportPath = path.resolve(reportPath);
  ledgerPath = path.resolve(ledgerPath);
  outputPath = path.resolve(outputPath);
  if (fs.existsSync(outputPath)) throw Error("New offline report required");
  const original = read(reportPath),
    ledger = fs.readFileSync(ledgerPath),
    archives = JSON.parse(ledger);
  assert.equal(original.ledger.sha256, sha(ledger));
  assert.equal(archives.length, 26);
  const capturedCatalog = {
    packages: archives.map((item) => ({
      name: item.name,
      manifest: { version: item.version },
    })),
  };
  validateSuppliedArchives(archives, capturedCatalog);
  const expectedCatalogFailure =
    original.status === "FAILED" &&
    original.error.includes(
      "Supplied archives must exactly match current catalog name/version identities",
    );
  assert.ok(
    original.status === "PASSED_NATIVE_BUILDS_NO_OS_RUN" ||
      expectedCatalogFailure,
  );
  assert.equal(original.consumers.length, 2);
  assert.equal(original.liveWorkRetained, true);
  assert.ok(fs.statSync(original.work).isDirectory());
  const originalInputs = read(
    path.join(path.dirname(reportPath), "executed-inputs.json"),
  );
  assert.equal(
    sha(fs.readFileSync(originalInputs.tool.path)),
    originalInputs.tool.sha256,
    "Executing native driver source remained unchanged",
  );
  const checks = [];
  for (const c of original.consumers) {
    const base = path.join(path.dirname(reportPath), c.name);
    const identity = read(path.join(c.app, "consumer.json"));
    assert.equal(identity.applicationId, c.applicationId);
    assert.equal(identity.name, c.name);
    assert.equal(sha(fs.readFileSync(c.android.apk)), c.android.sha256);
    for (const count of Object.values(c.android.classDefCounts))
      assert.equal(count, 1);
    assert.equal(sha(fs.readFileSync(c.ios.archive)), c.ios.sha256);
    assert.equal(
      sha(fs.readFileSync(path.join(c.ios.retainedApp, c.name))),
      c.ios.executableSHA256,
    );
    assert.equal(
      sha(fs.readFileSync(path.join(c.ios.retainedApp, "main.jsbundle"))),
      c.ios.bundleSHA256,
    );
    assert.equal(
      fs.existsSync(path.join(original.work, "derived-" + c.name)),
      false,
    );
    const commands = original.commands.filter((cmd) =>
      ["ios-release-" + c.name, "android-debug-" + c.name].includes(cmd.label),
    );
    assert.equal(
      commands.filter((cmd) => cmd.label === "ios-release-" + c.name).length,
      1,
    );
    for (const command of commands) assert.equal(command.status, 0);
    if (c.android.inheritedBuild)
      assert.equal(c.android.inheritedBuild.originalCommand.status, 0);
    else
      assert.equal(
        commands.filter((cmd) => cmd.label === "android-debug-" + c.name)
          .length,
        1,
      );
    const members = read(path.join(base, "installed-members-before.json"));
    assert.deepEqual(
      read(path.join(base, "installed-members-after.json")),
      members,
    );
    for (const member of members) {
      const file = path.join(
        c.app,
        "node_modules",
        member.package,
        member.path,
      );
      assert.ok(fs.existsSync(file));
      assert.equal(sha(fs.readFileSync(file)), member.sha256);
    }
    const nativeInputs = read(
      path.join(base, "native-tool-inputs-before.json"),
    );
    for (const input of nativeInputs) {
      const file = path.join(c.app, input.path);
      assert.ok(
        fs.existsSync(file),
        "Tracked native input removed: " + input.path,
      );
      assert.equal(sha(fs.readFileSync(file)), input.sha256);
    }
    const authored = read(path.join(base, "application-inputs-before.json"));
    const recorded = read(path.join(base, "application-input-changes.json"));
    for (const input of authored) {
      const file = path.join(c.app, input.path);
      assert.ok(
        fs.existsSync(file),
        "Application input removed: " + input.path,
      );
      if (sha(fs.readFileSync(file)) !== input.sha256) {
        assert.ok(
          [
            `ios/${c.name}/Info.plist`,
            `ios/${c.name}.xcodeproj/project.pbxproj`,
          ].includes(input.path),
        );
        const change = recorded.find((item) => item.path === input.path);
        assert.ok(change);
        assert.equal(change.after, sha(fs.readFileSync(file)));
      }
    }
    const stats = read(c.ios.compilerStats);
    assertNativeStats(stats);
    const identifiers = new Set();
    const core = fs.realpathSync(
      path.join(c.app, "node_modules/@foundation/core/dist/index.js"),
    );
    function visit(v) {
      if (!v || typeof v !== "object") return;
      if (
        typeof v.identifier === "string" &&
        v.identifier.includes("babelSwcLoader") &&
        v.identifier.split("!").at(-1) === core
      )
        identifiers.add(v.identifier);
      for (const field of Object.values(v))
        if (typeof field === "object")
          Array.isArray(field) ? field.forEach(visit) : visit(field);
    }
    visit(stats);
    assert.equal(identifiers.size, 1);
    const map = read(c.ios.map);
    assert.ok(Array.isArray(map.sources));
    assert.equal(
      map.sources.filter((s) => s.includes("@foundation/core/dist/index.js"))
        .length,
      1,
    );
    for (const s of map.sources)
      assert.doesNotMatch(s, /foundation-core\/src\/|@foundation\/core\/src\//);
    for (const name of [
      "@foundation/federation-build",
      "@foundation/core",
      "@foundation/connectivity",
    ]) {
      const a = archives.find((item) => item.name === name);
      for (const member of a.files) {
        const expected = spawnSync(
          "tar",
          ["-xOf", a.path, "package/" + member],
          { maxBuffer: 20e6 },
        );
        assert.equal(expected.status, 0);
        assert.deepEqual(
          fs.readFileSync(path.join(c.app, "node_modules", name, member)),
          expected.stdout,
        );
      }
    }
    checks.push({
      name: c.name,
      applicationId: c.applicationId,
      trackedNativeInputs: nativeInputs.length,
      applicationInputs: authored.length,
      allTrackedInputsExist: true,
      unrecordedInputChanges: 0,
      strictStatsFieldsPresent: true,
      coreResource: [...identifiers],
      coreMapCount: 1,
      artifactHashesMatch: true,
    });
  }
  const source = fs.readFileSync(fileURLToPath(import.meta.url));
  const qualified = {
    ...original,
    status: "PASSED_NATIVE_BUILDS_NO_OS_RUN",
    scope:
      "Qualified native build outcomes from the referenced raw receipt, with its exact inherited-build chain retained. No original failed report is relabeled or overwritten.",
    qualification: {
      originalReport: reportPath,
      originalReportSHA256: sha(fs.readFileSync(reportPath)),
      originalStatus: original.status,
      expectedLiveCatalogMismatchOnly: expectedCatalogFailure,
      frozen26Ledger: { path: ledgerPath, sha256: sha(ledger) },
      postflightValidatedAgainstCaptured26Identities: true,
      currentMutableRootCatalogDeliberatelyNotUsed: true,
      checks,
      source: {
        path: fileURLToPath(import.meta.url),
        sha256: sha(source),
        utf8Source: source.toString("utf8"),
      },
    },
    scopeLimits: [
      ...original.scopeLimits,
      "Offline qualification performs no rebuild, install, device or runtime action. No one-shot fresh four-native-build claim. Native-driver guard followups are observation-tool fixes, not product-source changes.",
    ],
  };
  fs.writeFileSync(outputPath, JSON.stringify(qualified, null, 2) + "\n");
  return qualified;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2),
    options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (
      !["--report", "--ledger", "--output"].includes(args[i]) ||
      !args[i + 1] ||
      Object.hasOwn(options, args[i])
    )
      throw Error("Expected unique --report --ledger --output arguments");
    options[args[i]] = args[i + 1];
  }
  for (const name of ["--report", "--ledger", "--output"])
    if (!options[name]) throw Error("Missing " + name);
  verifyNativePostflight({
    reportPath: options["--report"],
    ledgerPath: options["--ledger"],
    outputPath: options["--output"],
  });
}
