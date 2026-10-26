#!/usr/bin/env node
// Portable invocation of the preserved native harnesses. Requires Node24,
// existing shared Gradle compiler dependencies, JDK17 and Xcode/SDK/Pods for
// explicitly scoped translation-unit checks. This is never device acceptance.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
const root = path.resolve(import.meta.dirname, "../../..");
const files = [
  "tests/native/mobile-host/android-candidate-existing-root.test.mjs",
  "tests/native/mobile-host/android-candidate-enrollment-records.test.mjs",
  "tests/native/mobile-host/android-recoverable-commit.test.mjs",
  "tests/native/mobile-host/android-deep-link-inbox-bootstrap.test.mjs",
  "tests/native/mobile-host/android-network-legacy-composite.test.mjs",
  "tests/native/mobile-host/android-metadata-adapters.test.mjs",
  "tests/native/mobile-host/android-identity.test.mjs",
  "tests/native/mobile-host/android-candidate-enrollment-builder.test.mjs",
  "tests/native/mobile-host/android-enrollment-publication.test.mjs",
  "tests/native/mobile-host/key-possession-native.test.mjs",
  "tests/native/mobile-host/session-deep-link-commit-p1.test.mjs",
  "tests/native/mobile-host/android-retained-composite.test.mjs",
  "tests/native/mobile-host/android-lifecycle-v3-policy.test.mjs",
  "tests/native/mobile-host/android-deep-link-inbox-files.test.mjs",
  "tests/native/mobile-host/android-session-v3-persistence.test.mjs",
  "tests/native/mobile-host/android-candidate-enrollment-gate.test.mjs",
  "tests/native/mobile-host/android-retained-commit.test.mjs",
  "tests/native/mobile-host/android-candidate-composite-stage.test.mjs",
  "tests/native/mobile-host/android-prepared-commit.test.mjs",
  "tests/native/mobile-host/session-payload-native.test.mjs",
  "tests/native/mobile-host/candidate-commitment-native.test.mjs",
  "tests/native/mobile-host/ios-identity.test.mjs",
  "tests/native/mobile-host/android-candidate-key-provider.test.mjs",
  "tests/native/mobile-host/ios-lifecycle-policy.test.mjs",
  "tests/native/mobile-host/metadata/ios-candidate-key-provider.test.mjs",
  "tests/native/mobile-host/metadata/ios-candidate-enrollment-gate.test.mjs",
  "tests/native/mobile-host/metadata/ios-candidate-enrollment-publication.test.mjs",
  "tests/native/mobile-host/metadata/ios-candidate-bound-publication.test.mjs",
  "tests/native/mobile-host/metadata/ios-candidate-retained-commit.test.mjs",
  "tests/native/mobile-host/metadata/ios-schema3-attach-caller.test.mjs",
  "tests/native/mobile-host/metadata/ios-prepared-commit.test.mjs",
  "tests/native/mobile-host/metadata/ios-session-v3-persistence.test.mjs",
  "tests/native/mobile-host/metadata/ios-candidate-enrollment-formal.test.mjs",
  "tests/native/mobile-host/metadata/ios-schema3-attach.test.mjs",
  "tests/native/mobile-host/metadata/ios-candidate-enrollment-gate-tu.test.mjs",
  "tests/native/mobile-host/metadata/ios-candidate-key-enrollment.test.mjs",
  "tests/native/mobile-host/metadata/ios-network-legacy-composite.test.mjs",
  "tests/native/mobile-host/metadata/ios-commit.test.mjs",
];
const switches = {
  FOUNDATION_ANDROID_EXISTING_ROOT_TESTS: "1",
  FOUNDATION_ANDROID_ENROLLMENT_RECORD_TESTS: "1",
  FOUNDATION_NATIVE_METADATA_COMMIT_TESTS: "1",
  FOUNDATION_ANDROID_INBOX_BOOTSTRAP_TESTS: "1",
  FOUNDATION_NATIVE_NETWORK_COMPOSITE_TESTS: "1",
  FOUNDATION_NATIVE_DEBUG_IDENTITY_TESTS: "1",
  FOUNDATION_NATIVE_CANDIDATE_BUILDER_TESTS: "1",
  FOUNDATION_NATIVE_ENROLLMENT_PUBLICATION_TESTS: "1",
  FOUNDATION_NATIVE_KEY_POSSESSION_TESTS: "1",
  FOUNDATION_S4_COMMIT_HOST_TESTS: "1",
  FOUNDATION_NATIVE_RETAINED_COMPOSITE_TESTS: "1",
  FOUNDATION_NATIVE_LIFECYCLE_V3_TESTS: "1",
  FOUNDATION_ANDROID_INBOX_FILES_TESTS: "1",
  FOUNDATION_NATIVE_SESSION_V3_PERSISTENCE_TESTS: "1",
  FOUNDATION_NATIVE_CANDIDATE_GATE_TESTS: "1",
  FOUNDATION_NATIVE_RETAINED_COMMIT_TESTS: "1",
  FOUNDATION_NATIVE_CANDIDATE_STAGE_TESTS: "1",
  FOUNDATION_NATIVE_PREPARED_COMMIT_TESTS: "1",
  FOUNDATION_NATIVE_PAYLOAD_TESTS: "1",
  FOUNDATION_NATIVE_CANDIDATE_TESTS: "1",
  FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_TESTS: "1",
  FOUNDATION_NATIVE_LIFECYCLE_TESTS: "1",
  FOUNDATION_IOS_CANDIDATE_PROVIDER_TESTS: "1",
  FOUNDATION_IOS_CANDIDATE_GATE_TESTS: "1",
  FOUNDATION_IOS_CANDIDATE_ENROLLMENT_PUBLICATION_TESTS: "1",
  FOUNDATION_IOS_CANDIDATE_PUBLICATION_TESTS: "1",
  FOUNDATION_IOS_CANDIDATE_RETAINED_TESTS: "1",
  FOUNDATION_IOS_SCHEMA3_ATTACH_CALLER_TESTS: "1",
  FOUNDATION_IOS_PREPARED_COMMIT_TESTS: "1",
  FOUNDATION_IOS_SESSION_V3_PERSISTENCE_TESTS: "1",
  FOUNDATION_IOS_CANDIDATE_FORMAL_TESTS: "1",
  FOUNDATION_IOS_SCHEMA3_ATTACH_TESTS: "1",
  FOUNDATION_IOS_CANDIDATE_GATE_TU_TESTS: "1",
  FOUNDATION_IOS_CANDIDATE_ENROLLMENT_TESTS: "1",
  FOUNDATION_IOS_NETWORK_COMPOSITE_TESTS: "1",
  FOUNDATION_IOS_METADATA_TESTS: "1",
};
const group = process.argv[2] ?? "all";
if (process.argv.length > 3 || !["legacy", "owner", "all"].includes(group))
  throw Error("Usage: run-session-native-regressions.mjs [legacy|owner|all]");
if (Number(process.versions.node.split(".")[0]) !== 24)
  throw Error("Node24 required");
const owner = [
  "packages/foundation-native-session/tests",
  "packages/foundation-native-boot/tests",
].flatMap((dir) =>
  fs
    .readdirSync(path.join(root, dir))
    .filter(
      (f) =>
        f.endsWith(".test.mjs") &&
        (dir.includes("native-session") || f.startsWith("mobile-")),
    )
    .map((f) => dir + "/" + f),
);
const selected =
  group === "legacy" ? files : group === "owner" ? owner : [...files, ...owner];
const env = {
  ...process.env,
  ...switches,
  FOUNDATION_NATIVE_SESSION_PORTS: "1",
  FOUNDATION_NATIVE_BOOT_PORTS: "1",
};
const result = spawnSync(
  process.execPath,
  ["--test", "--test-concurrency=2", ...selected],
  { cwd: root, env, stdio: "inherit" },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
