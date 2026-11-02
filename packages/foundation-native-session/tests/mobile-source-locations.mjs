import {
  beforeNativeFormatting,
  assertPreservedNativeDeclarations,
} from "../../../tools/native-format/preservation.mjs";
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
/** Exact historical extraction adapters. This function does not bless current
 * whole bodies: evolved current code uses explicit declaration boundaries below. */
export function legacyEquivalent(file, source) {
  return extractionEquivalent(file, beforeNativeFormatting(file, source));
}
// Only the original namespace/configuration/IO extraction edges. Callers using
// current evolved code must compare explicit preserved declarations, never claim
// that applying these edges proves current whole-body equivalence.
export function extractionEquivalent(file, source) {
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
      const host = originalSource(
        "apps/mobile/ios/Boilerplate/FoundationDebugIdentityRegistry.h",
      );
      const begin = host.indexOf(
        "// The module lock is deliberately acquired BEFORE",
      );
      assert.ok(begin >= 0 && source.includes(marker));
      const tail = host.slice(begin).trimEnd() + "\n";
      const interop = `// Shared pure object capture helpers, used by Network and Session/Debug.
#import "../../../../packages/foundation-native-http/ios/FoundationNetworkOwnerSnapshot.h"
// Implemented in FoundationSession.mm. Private plan/owners never cross the RN bridge.
FOUNDATION_EXPORT NSDictionary *FoundationSessionDebugCommand(NSString *op, NSDictionary *input, BOOL internal, id (^capture)(NSArray *owners));
FOUNDATION_EXPORT NSDictionary *FoundationSessionDebugPlan(NSDictionary *input);
FOUNDATION_EXPORT NSDictionary *FoundationSessionDebugFinish(NSDictionary *input, NSDictionary *plan);

FOUNDATION_EXPORT BOOL FoundationSessionDebugWithOwners(NSDictionary *input, void (^work)(NSArray *owners));
`;
      assert.ok(
        source.endsWith(interop),
        "Initial native interoperability declarations changed",
      );
      source = source.slice(0, -interop.length) + tail;
    }
  }
  return source;
}
const extraction = JSON.parse(
  fs.readFileSync(
    new URL("./fixtures/initial-library-extraction.json", import.meta.url),
    "utf8",
  ),
);
export function historicalExtractionSource(row) {
  let bytes = Buffer.from(originalSource(row.original));
  assert.equal(hash(bytes), row.originalSHA256);
  for (const edit of [...row.edits].sort(
    (a, b) => b.byteOffset - a.byteOffset,
  )) {
    const removed = Buffer.from(edit.removeUTF8);
    assert.ok(
      bytes
        .subarray(edit.byteOffset, edit.byteOffset + removed.length)
        .equals(removed),
      "Initial extraction patch boundary changed",
    );
    bytes = Buffer.concat([
      bytes.subarray(0, edit.byteOffset),
      Buffer.from(edit.insertUTF8),
      bytes.subarray(edit.byteOffset + removed.length),
    ]);
  }
  assert.equal(
    hash(bytes),
    row.extractedSHA256,
    "Initial library extraction capture changed",
  );
  return bytes.toString();
}
export function checkHistoricalExtraction() {
  assert.equal(extraction.files.length, original.length);
  return extraction.files.map((row) => {
    const initial = historicalExtractionSource(row);
    assert.equal(
      extractionEquivalent(path.basename(row.target), initial),
      originalSource(row.original),
      "Initial extraction differs beyond declared namespace/configuration/IO edges: " +
        row.target,
    );
    return {
      original: row.original,
      target: row.target,
      originalSHA256: row.originalSHA256,
      extractedSHA256: row.extractedSHA256,
      historicalBodyEqual: true,
    };
  });
}
// This is a declared invariant list, not an automatically selected set of passing
// declarations. Source3/business/typed authentication and pure parser evolution
// are tested by the actual native suites; they are not whole-body preservation.
const currentInvariants = {
  "FoundationSessionPackage.kt": [
    "root",
    "alias",
    "key",
    "hasKey",
    "file",
    "atomic",
    "installation",
    "crypt",
    "compositeCrypt",
    "sealExisting",
    "commitFloorPrefix",
    "commitFloor",
  ].map((n) => "FoundationSessionStore." + n),
  "FoundationCandidateEnrollmentGateV1.kt": [
    "configured",
    "observe",
    "preBootCheck",
    "beforeSessionLock",
    "beforeLegacyAccess",
    "beforeFreshMaterial",
    "recoverBeforeAttach",
  ].map((n) => "FoundationCandidateEnrollmentGateV1." + n),
  "FoundationSessionCandidateEnrollmentCodecV1.kt": [
    "floor",
    "source",
    "aad",
    "verifyBinding",
    "finalBindingHash",
  ].map((n) => "FoundationSessionCandidateEnrollmentCodecV1." + n),
  "FoundationSessionCandidateKeyProviderV1.kt": [
    "candidateBase",
    "latchBase",
    "scope",
    "keyAlias",
    "key",
    "readState",
    "scoped",
    "unchanged",
  ].map((n) => "FoundationSessionCandidateKeyProviderV1." + n),
  "FoundationSession.mm": [
    "FSRandom",
    "FSRead",
    "FSWrite",
    "FSHash",
    "FSAAD",
    "FSKeychainRead",
    "FSKeychainWrite",
    "FSCommitQuery",
    "FSCommitFloor",
    "FSWriteCommitFloor",
  ],
  "FoundationSessionCandidateEnrollmentGateV1.h": [
    "FCG1Require",
    "FCG1Root",
    "FCG1RootExists",
    "FCG1Tag",
    "FCG1Plain",
    "FCG1Final",
    "FoundationCandidateEnrollmentPreBootCheck",
    "FoundationCandidateEnrollmentBeforeLegacySessionLoad",
    "FoundationCandidateEnrollmentRecoverBeforeAttach",
  ],
  "FoundationSessionCandidateKeyProviderV1.h": [
    "FSCK1ScopeHash",
    "FSCK1AppHash",
    "FSCK1EncodeLatch",
    "FSCK1DecodeLatch",
    "FSCK1CopyTag",
  ],
};
function currentOwner(row, read) {
  const name = path.basename(row.path),
    platform = name.endsWith(".kt") ? "android" : "ios";
  const file = path.join(platform === "android" ? android : ios, name);
  const current = read(file, "utf8");
  if (platform === "android") {
    assert.match(
      current,
      /^package org\.foundation\.session\r?$/m,
      "Session must be library-owned",
    );
    assert.doesNotMatch(
      current,
      /import com\.boilerplate\./,
      "Library cannot import a host owner",
    );
    assert.equal(
      fs.existsSync(path.join(root, row.path)),
      false,
      "Duplicated host Session core: " + name,
    );
  } else if (fs.existsSync(path.join(root, row.path))) {
    const host = fs.readFileSync(path.join(root, row.path), "utf8");
    assert.match(
      host,
      new RegExp(
        "#import <FoundationNativeSession/" + name.replaceAll(".", "\\.") + ">",
      ),
    );
    if (name !== "FoundationDebugIdentityRegistry.h")
      assert.doesNotMatch(
        host,
        /(?:@implementation|static\s|inline\s)/,
        "Host compatibility header cannot implement the core",
      );
    else {
      const marker = "// The module lock is deliberately acquired BEFORE";
      const captured = originalSource(row.path);
      const ioStart = captured.indexOf(marker);
      const exportsStart = captured.indexOf(
        "// Shared pure object capture helpers",
        ioStart,
      );
      assert.ok(ioStart >= 0 && exportsStart > ioStart);
      assert.equal(
        host.slice(host.indexOf(marker)),
        captured.slice(ioStart, exportsStart).trimEnd() + "\n",
        "Host retains only original ModuleStorage IO; shared declarations belong to the library",
      );
    }
  }
  return { name, platform, file, current };
}
export function checkCurrentSessionOwnership(read = fs.readFileSync) {
  return original.map((row) => {
    const { file, current, platform } = currentOwner(row, read);
    return {
      path: path.relative(root, file),
      platform,
      actualSHA256: hash(current),
      currentWholeBodyEquivalent: false,
    };
  });
}
export function checkMobilePreservation(read = fs.readFileSync) {
  const historical = checkHistoricalExtraction();
  return original.map((row) => {
    const { name, platform, file, current } = currentOwner(row, read);
    const declarations = currentInvariants[name];
    if (declarations) {
      let normalized =
        name === "FoundationSessionPackage.kt"
          ? current
          : extractionEquivalent(name, current);
      if (name === "FoundationSessionCandidateEnrollmentCodecV1.kt") {
        // 762f8589 adds optional retained Source2 authentication. Its behavior
        // belongs to source2-authentication.test.mjs, not this source audit. Project only that declared new input
        // branch out of this OLD-contract comparison; the original schema/hash/
        // complete floor/digest binding body still undergoes real PSI equality.
        const fields =
          /setOf\("sessionSchema", "sessionCipherHash", "fullFloors"\) \+\s*if \(s\.has\("authentication"\)\) setOf\("authentication"\) else emptySet\(\)/;
        assert.ok(
          fields.test(normalized),
          "Explicit Source2 authentication field boundary missing",
        );
        normalized = normalized.replace(
          fields,
          'setOf("sessionSchema", "sessionCipherHash", "fullFloors")',
        );
        const auth =
          /    if \(s\.has\("authentication"\)\) \{[\s\S]*?\n    \}\n    val f = obj\(s\.get\("fullFloors"\)\)/;
        assert.ok(
          auth.test(normalized),
          "Explicit Source2 authentication branch boundary missing",
        );
        normalized = normalized.replace(
          auth,
          '    val f = obj(s.get("fullFloors"))',
        );
      }
      if (name === "FoundationSessionCandidateEnrollmentGateV1.h") {
        // Approved Source3 recovery adds an explicit existing-witness mode to
        // this constructor; every branch, return route and guard remains checked.
        const witness =
          "FSAV3Store ordinary(o.root, o.key, context, FSAV3HasWitness(o.root, YES));";
        assert.ok(
          normalized.includes(witness),
          "Explicit Source3 witness binding missing",
        );
        normalized = normalized.replace(
          witness,
          "FSAV3Store ordinary(o.root, o.key, context);",
        );
      }
      assertPreservedNativeDeclarations(
        name,
        normalized,
        originalSource(row.path),
        declarations,
      );
    }
    return {
      path: path.relative(root, file),
      originalSHA256: row.sha256,
      actualSHA256: hash(current),
      platform,
      historicalBodyEqual: historical.find((h) => h.original === row.path)
        .historicalBodyEqual,
      currentWholeBodyEquivalent: false,
      preservedDeclarations: declarations ?? [],
      currentOwnership:
        "unique library; thin compatibility/ModuleStorage adapters only",
    };
  });
}
