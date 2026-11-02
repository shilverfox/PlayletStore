import {
  beforeNativeFormatting,
  assertPreservedNativeDeclarations,
} from "../../../tools/native-format/preservation.mjs";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
export const root = fileURLToPath(new URL("../../../", import.meta.url));
export const candidate = path.join(root, "packages/foundation-native-session");
export const names = [
  "FoundationSessionLifecyclePolicyV3",
  "FoundationSessionPayloadCodecV3",
  "FoundationSessionCandidateCommitmentV3",
  "FoundationSessionCandidateKeyPossessionV1",
];
export const android =
  "packages/foundation-native-session/android/src/main/java/org/foundation/session";
export const ios = "packages/foundation-native-session/ios";
export const digest = (value) =>
  crypto.createHash("sha256").update(value).digest("hex");
// Payload V3 intentionally gained typed domain validation and equivalent parser
// optimizations. Preserve the explicit old scalar/format entry declarations; do
// not translate those approved changes into a whole-source formatting exemption.
const payloadAndroidPreserved = [
  "MAX",
  "fail",
  "check",
  "cap",
  "obj",
  "arr",
  "text",
  "exact",
  "nul",
  "bool",
  "integer",
  "envs",
  "domains",
  "env",
  "version",
  "json",
  "same",
  "tree",
  ...[
    "fence",
    "identity",
    "publicState",
    "credentials",
    "coverage",
    "enrollment",
    "confirmations",
    "floor",
    "asset",
    "path",
    "namespace",
    "hash",
    "handoff",
    "result",
    "migration",
    "validate",
  ].map((n) => "Validator." + n),
  "validate",
  "encode",
  "decode",
  "Strict.p",
  "Strict.ws",
  "Strict.take",
  "Strict.parse",
].map((n) => "FoundationSessionPayloadCodecV3." + n);
const payloadIOSPreserved = [
  "FSC3Fail",
  "FSC3Check",
  "FSC3Cap",
  "FSC3Obj",
  "FSC3Arr",
  "FSC3Text",
  "FSC3Null",
  "FSC3Bool",
  "FSC3Exact",
  "FSC3Match",
  "FSC3Id",
  "FSC3Digest",
  "FSC3Segment",
  "FSC3Integer",
  "FSC3Domains",
  "FSC3Envs",
  "FSC3Env",
  "FSC3Version",
  "FSC3JSON",
  "FSC3Tree",
  "FSC3Hash",
  "FSC3Validate",
  "FSC3Encode",
  "FSC3Decode",
];
export function preservePayloadDeclarations(file, current, original) {
  const declarations = file.endsWith(".kt")
    ? payloadAndroidPreserved
    : payloadIOSPreserved;
  assertPreservedNativeDeclarations(file, current, original, declarations);
  return declarations;
}
export function payloadEvolution(platform, current) {
  return {
    currentSourceSHA256: digest(current),
    currentWholeBodyEquivalent: false,
    behaviorStatus:
      "not executed by this source/ownership check; run the explicit native suites",
    approvedChanges:
      platform === "android"
        ? [
            {
              regions: ["id", "segment", "digest"],
              approval: "f98b963d",
              suite:
                "packages/foundation-native-session/tests/ascii-validation-differential.test.mjs",
            },
            {
              regions: ["Validator.head"],
              approval: "e271f890",
              suite:
                "packages/foundation-native-session/tests/business-reducer-v3.test.mjs",
            },
            {
              regions: ["Strict.string", "Strict.value"],
              approval: "08564904",
              suite: "tests/native/mobile-host/session-payload-native.test.mjs",
            },
          ]
        : [
            {
              regions: ["FSC3Validator"],
              approval: "e271f890",
              suite:
                "packages/foundation-native-session/tests/business-reducer-v3.test.mjs",
            },
            {
              regions: ["FSC3Parser.string"],
              approval: "21c1f35e",
              suite:
                "packages/foundation-native-session/tests/parser-string-differential-ios.test.mjs",
            },
          ],
  };
}

export function checkSourceEquivalence(
  read = (file) => fs.readFileSync(path.join(root, file)),
  { nativePreservation = true } = {},
) {
  const rows = [];
  const baseline = JSON.parse(
    fs.readFileSync(
      new URL("./fixtures/mobile-original.json", import.meta.url),
      "utf8",
    ),
  );
  for (const name of names)
    for (const platform of ["android", "ios"]) {
      const original =
        (platform === "android"
          ? "apps/mobile/android/app/src/main/java/com/boilerplate/"
          : "apps/mobile/ios/Boilerplate/") +
        name +
        (platform === "android" ? ".kt" : ".h");
      const target =
        (platform === "android" ? android : ios) +
        "/" +
        name +
        (platform === "android" ? ".kt" : ".h");
      const recorded = baseline.files.filter((row) => row.path === original);
      assert.equal(
        recorded.length,
        1,
        "Captured original missing: " + original,
      );
      const before = Buffer.from(recorded[0].utf8Source),
        after = read(target);
      assert.equal(
        digest(before),
        recorded[0].sha256,
        "Captured original hash mismatch",
      );
      const expected =
        platform === "android"
          ? Buffer.from(
              before
                .toString("utf8")
                .replace(
                  /^package com\.boilerplate\n/,
                  "package org.foundation.session\n",
                ),
            )
          : before;
      const evolved = name === "FoundationSessionPayloadCodecV3";
      let preservedDeclarations;
      if (evolved && nativePreservation)
        preservedDeclarations = preservePayloadDeclarations(
          target,
          after.toString(),
          before.toString(),
        );
      else if (!evolved)
        assert.ok(
          Buffer.from(
            beforeNativeFormatting(
              target,
              after.toString("utf8"),
              "Source differs beyond allowed package edge",
            ),
          ).equals(expected),
          "Source differs beyond allowed package edge: " + target,
        );
      assert.equal(
        fs.existsSync(path.join(root, original)),
        false,
        "Candidate core cannot remain duplicated in the host",
      );
      if (platform === "android")
        assert.ok(before.toString().startsWith("package com.boilerplate\n"));
      rows.push({
        platform,
        original,
        target,
        originalSHA256: digest(before),
        candidateSHA256: digest(after),
        allowedChange: evolved
          ? "Explicit preserved declarations only; approved payload evolution has separate actual native suites"
          : platform === "android"
            ? "Only package edge and exact reviewed formatting"
            : "Exact original bytes or reviewed formatting",
        completeBodyEqual: !evolved,
        ...(evolved
          ? {
              preservedDeclarations,
              nativeDeclarationsValidated: nativePreservation,
              evolution: payloadEvolution(platform, after),
            }
          : {}),
      });
    }
  const manifest = JSON.parse(
    fs.readFileSync(path.join(candidate, "package.json")),
  );
  const workspace = JSON.parse(
    fs.readFileSync(path.join(root, "package.json")),
  );
  const catalog = JSON.parse(
    fs.readFileSync(path.join(root, "foundation.packages.json")),
  );
  assert.notEqual(manifest.private, true);
  assert.ok(
    workspace.workspaces.includes("packages/foundation-native-session"),
  );
  assert.ok(catalog.packages.some((p) => p.name === manifest.name));
  return rows;
}

export function checkCandidateOwnership(read) {
  return checkSourceEquivalence(read, { nativePreservation: false });
}
