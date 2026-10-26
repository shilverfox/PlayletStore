import { beforeNativeFormatting } from "../../../tools/native-format/preservation.mjs";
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
