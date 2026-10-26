import { beforeNativeFormatting } from "../../../tools/native-format/preservation.mjs";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
export const root = path.resolve(import.meta.dirname, "../../..");
export const android = path.join(
  root,
  "packages/foundation-native-session/android/src/main/java/org/foundation/session",
);
export const ios = path.join(root, "packages/foundation-native-session/ios");
export const original = JSON.parse(
  fs.readFileSync(
    new URL("./fixtures/mobile-original.json", import.meta.url),
    "utf8",
  ),
).files;
export const hash = (value) => createHash("sha256").update(value).digest("hex");
export function originalSource(file) {
  const rows = original.filter((row) => row.path === file);
  assert.equal(rows.length, 1, "Captured original missing: " + file);
  assert.equal(
    hash(rows[0].utf8Source),
    rows[0].sha256,
    "Captured original hash mismatch",
  );
  return rows[0].utf8Source;
}
function replace(source, from, to) {
  assert.ok(source.includes(from), "Declared extraction edge missing: " + from);
  return source.split(from).join(to);
}
/** Inverse only of reviewed package/config/IO call edges. Persistence, reducer,
 * format, error, key/AAD and lock bodies are compared without AST rewriting. */
export function legacyEquivalent(file, source) {
  source = beforeNativeFormatting(file, source);
  if (file.endsWith(".kt")) {
    source = replace(
      source,
      "package org.foundation.session",
      "package com.boilerplate",
    );
    if (
      [
        "FoundationSessionPackage.kt",
        "FoundationSessionDebugIdentity.kt",
      ].includes(file)
    )
      source = replace(
        source,
        "\nimport org.foundation.boot.FoundationBootLedger\n",
        "",
      );
    for (const [from, to] of [
      [
        "FoundationSessionHost.configuration().internalHost",
        "BuildConfig.FOUNDATION_INTERNAL_HOST",
      ],
      [
        "FoundationSessionHost.configuration().applicationId",
        "BuildConfig.APPLICATION_ID",
      ],
      [
        "FoundationSessionHost.configuration().candidateKeyProviderEnabled",
        "BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED",
      ],
      [
        "FoundationSessionHost.configuration().candidateKeySigningPolicyHash",
        "BuildConfig.FOUNDATION_CANDIDATE_KEY_SIGNING_POLICY_HASH",
      ],
      [
        "FoundationSessionHost.configuration().moduleStorage.withExclusiveLock(context)",
        "FoundationDebugIdentityFiles.locked(context)",
      ],
      [
        "FoundationSessionHost.configuration().moduleStorage.validateEmptyLegacyInventory(context)",
        "FoundationDebugIdentityFiles.legacyEmpty(context)",
      ],
    ])
      if (source.includes(from)) source = replace(source, from, to);
    if (file === "FoundationDebugIdentityRegistry.kt")
      source = replace(
        source,
        "class DebugIdentityException(",
        "internal class DebugIdentityException(",
      );
  } else {
    for (const [from, to] of [
      [
        '#import <FoundationNativeHttp/FoundationNetworkFenceGuard.h>\n#import "FoundationSessionNativeServices.h"\n#import "FoundationSessionHostInternal.h"',
        '#import "FoundationNetworkFenceGuard.h"',
      ],
      [
        "#import <FoundationNativeBoot/FoundationBoot.h>",
        '#import "FoundationBoot.h"',
      ],
      [
        "#import <FoundationNativeStorage/FoundationRecoverableMetadataCommit.h>",
        '#import "FoundationRecoverableMetadataCommit.h"',
      ],
      ["(void)FoundationSessionRequiredHostConfiguration();", ""],
      [
        'FoundationSessionValidateModuleInventory(state[@"debugRegistry"])',
        'FDInventory(FDModuleRoot(),state[@"debugRegistry"])',
      ],
      [
        "FoundationSessionWithModuleStorageLock(^id{",
        "FDWithModuleLock(FDModuleRoot(),^id{",
      ],
      [
        "FoundationSessionRequiredHostConfiguration().candidateBuildConfiguration",
        "NSBundle.mainBundle.infoDictionary",
      ],
      [
        "#import <FoundationNativeHttp/FoundationNetworkOwnerSnapshot.h>",
        '#import "../../../../packages/foundation-native-http/ios/FoundationNetworkOwnerSnapshot.h"',
      ],
    ])
      if (source.includes(from)) source = replace(source, from, to);
    if (file === "FoundationDebugIdentityRegistry.h") {
      const marker =
        "// Shared pure object capture helpers, used by Network and Session/Debug.";
      const host = fs.readFileSync(
        path.join(
          root,
          "apps/mobile/ios/Boilerplate/FoundationDebugIdentityRegistry.h",
        ),
        "utf8",
      );
      const begin = host.indexOf(
        "// The module lock is deliberately acquired BEFORE",
      );
      assert.ok(begin >= 0 && source.includes(marker));
      const tail = host.slice(begin).trimEnd() + "\n";
      source = source.replace(marker, tail + marker);
    }
  }
  return source;
}
export function checkMobilePreservation(read = fs.readFileSync) {
  return original.map((row) => {
    const name = path.basename(row.path),
      platform = row.path.endsWith(".kt") ? "android" : "ios",
      file = path.join(platform === "android" ? android : ios, name);
    assert.equal(
      legacyEquivalent(name, read(file, "utf8")),
      originalSource(row.path),
      "Unexpected native behavior change: " + file,
    );
    return {
      path: path.relative(root, file),
      originalSHA256: row.sha256,
      actualSHA256: hash(read(file)),
      platform,
    };
  });
}
