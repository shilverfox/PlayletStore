import { beforeNativeFormatting } from "../../../tools/native-format/preservation.mjs";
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
export function checkSourceEquivalence(
  read = (file) => fs.readFileSync(path.join(root, file)),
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
      if (platform === "android")
        assert.ok(before.toString().startsWith("package com.boilerplate\n"));
      rows.push({
        platform,
        original,
        target,
        originalSHA256: digest(before),
        candidateSHA256: digest(after),
        allowedChange:
          platform === "android"
            ? "Only package com.boilerplate -> org.foundation.session"
            : "None: exact original bytes",
        completeBodyEqual: true,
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
