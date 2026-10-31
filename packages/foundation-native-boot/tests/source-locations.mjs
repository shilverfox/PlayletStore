import {
  beforeNativeFormatting,
  assertPreservedNativeDeclarations,
} from "../../../tools/native-format/preservation.mjs";
import assert from "node:assert/strict";

function once(source, from, to) {
  assert.equal(
    source.split(from).length,
    2,
    "Expected one declared adaptation: " + from,
  );
  return source.replace(from, to);
}

/** Test-only inverse of explicitly declared extraction adaptations. No ledger,
 * crypto, persistence, recovery or bridge method body is otherwise normalized. */
export function legacyEquivalentIOSBoot(source) {
  source = beforeNativeFormatting("FoundationBoot.mm", source);
  source = once(
    source,
    '#import "FoundationBootConfiguration.h"',
    '#import "FoundationCandidateEnrollmentGate.h"',
  );
  const start = source.indexOf(
    "// Native host configuration only; the ledger/mutex/queue remain process singletons.\n",
  );
  const end = source.indexOf("static NSString *BootRoot(void) {", start);
  assert.ok(start >= 0 && end > start);
  source = source.slice(0, start) + source.slice(end);
  return once(
    source,
    "BootPreflightCheck();return work();",
    "FoundationCandidateEnrollmentPreBootCheck();return work();",
  );
}

export function legacyEquivalentAndroidLedger(source) {
  source = beforeNativeFormatting("FoundationBootLedger.kt", source);
  source = once(
    source,
    "package org.foundation.boot",
    "package com.boilerplate",
  );
  source = once(
    source,
    "private fun binary(context: Context): String = FoundationBootHost.binaryIdentity(context)",
    'private fun binary(context: Context): String = "${BuildConfig.VERSION_NAME}:${BuildConfig.VERSION_CODE}:${context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime}"',
  );
  return once(
    source,
    "FoundationBootHost.preflight(context); work()",
    "FoundationCandidateEnrollmentGateV1.preBootCheck(context); work()",
  );
}

export function legacyEquivalentAndroidPackage(source) {
  source = beforeNativeFormatting("FoundationBootPackage.kt", source);
  source = once(
    source,
    "package org.foundation.boot",
    "package com.boilerplate",
  );
  return once(
    source,
    "FoundationBootHost.snapshotChanged(state)",
    "(context.applicationContext as MainApplication).bootSnapshot = state",
  );
}

// Scope is explicit: failure-journal schema/transition changes and the new lazy
// release gate are tested as behavior, never inverted into an old whole file.
export const unchangedAndroidLedgerDeclarations = [
  "KEY",
  "LIMIT",
  "THRESHOLD",
  "memory",
  "realmAttached",
  "root",
  "secret",
  "hasSecret",
  "tag",
  "fresh",
  "read",
  "write",
  "locked",
  "snapshotValue",
  "beginHostBoot",
  "snapshot",
  "attachRealm",
  "prepareReload",
  "current",
  "withSessionGate",
  "hostReady",
  "getPolicyCancellation",
  "ackPolicyCancellation",
  "prepareReleaseHealth",
  "getReleaseHealth",
  "ackReleaseHealth",
  "cancelRelease",
  "releaseOutcome",
  "retryHost",
].map((name) => "FoundationBootLedger." + name);
export const unchangedIOSBootDeclarations = [
  "BootError",
  "BootRequire",
  "BootRoot",
  "BootReadBounded",
  "BootExistingServiceKey",
  "BootValidService",
  "BootSaveInstallation",
  "BootService",
  "BootHasKey",
  "BootKey",
  "BootTag",
  "BootBinary",
  "BootFresh",
  "BootReleaseId",
  "BootInteger",
  "BootRead",
  "BootWrite",
  "BootLocked",
  "BootNow",
  "BootSnapshot",
  "BootCurrent",
  "BootRecoveryPresentation",
  "withSessionGate",
  "beginHostBoot",
  "snapshot",
  "prepareReload",
  "retryHostBoot",
  "recoveryControllerWithRetry",
  "recoveryControllerWithSnapshot",
  "requiresMainQueueSetup",
  "result",
];
export const originalBootBridgeMethods = [
  "getState",
  "markHostReady",
  "beginRelease",
  "beginReleaseScoped",
  "getPolicyCancellation",
  "ackPolicyCancellation",
  "prepareReleaseHealth",
  "getReleaseHealth",
  "ackReleaseHealth",
  "cancelRelease",
  "markRelease",
];
export const failureJournalBridgeMethods = [
  "prepareReleaseFailure",
  "getReleaseFailure",
  "ackReleaseFailure",
];
export function preserveAndroidBootStorage(current, original) {
  const adapted = current.replace(
    "FoundationBootHost.preflight(context)",
    "FoundationCandidateEnrollmentGateV1.preBootCheck(context)",
  );
  assertPreservedNativeDeclarations(
    "FoundationBootLedger.kt",
    adapted,
    original,
    unchangedAndroidLedgerDeclarations,
  );
  const failureTail = (source) => {
    const method = source.indexOf("private fun failRelease("),
      start = source.indexOf(
        'val failures = state.getJSONObject("releaseFailures")',
        method,
      ),
      end = source.indexOf("private fun snapshotValue(", start);
    assert(
      method >= 0 && start > method && end > start,
      "Declared legacy failure-tail boundary changed",
    );
    return (
      "fun legacyFailureTail(state:JSONObject,pending:JSONObject) {" +
      source.slice(start, end)
    );
  };
  assertPreservedNativeDeclarations(
    "FailureTail.kt",
    failureTail(current),
    failureTail(original),
    ["legacyFailureTail"],
  );
}
export function preserveAndroidBootBridge(current, original) {
  const adapted = current.replace(
    "FoundationBootHost.snapshotChanged(state)",
    "(context.applicationContext as MainApplication).bootSnapshot = state",
  );
  assertPreservedNativeDeclarations(
    "FoundationBootPackage.kt",
    adapted,
    original,
    [
      "attached",
      "attachedBootId",
      "getName",
      "result",
      "jsonMap",
      ...originalBootBridgeMethods,
    ]
      .map((n) => "FoundationBootModule." + n)
      .concat([
        "FoundationBootPackage.createNativeModules",
        "FoundationBootPackage.createViewManagers",
      ]),
  );
}
export function preserveIOSBootStorageAndBridge(current, original) {
  const adapted = current.replaceAll(
    "BootPreflightCheck",
    "FoundationCandidateEnrollmentPreBootCheck",
  );
  assertPreservedNativeDeclarations("FoundationBoot.mm", adapted, original, [
    ...unchangedIOSBootDeclarations,
    ...originalBootBridgeMethods.filter(
      (n) => !["beginRelease", "beginReleaseScoped"].includes(n),
    ),
  ]);
  const failureTail = (source) => {
    const method = source.indexOf("static void BootFailRelease("),
      tail = source
        .slice(method)
        .match(
          /NSMutableDictionary\s*\*failures\s*=\s*state\[@"releaseFailures"\]/,
        ),
      start = tail ? method + tail.index : -1,
      end = source.indexOf("static NSDictionary *BootSnapshot(", start);
    assert(
      method >= 0 && start > method && end > start,
      "Declared legacy failure-tail boundary changed",
    );
    return (
      "static void LegacyFailureTail(NSMutableDictionary *state,NSDictionary *pending) {" +
      source.slice(start, end)
    );
  };
  assertPreservedNativeDeclarations(
    "FailureTail.mm",
    failureTail(current),
    failureTail(original),
    ["LegacyFailureTail"],
  );
}
