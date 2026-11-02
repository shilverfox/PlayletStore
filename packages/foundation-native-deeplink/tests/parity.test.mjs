// Requires the same native-preservation tools documented in tools/native-format/README.md:
// SHA-pinned ktfmt0.64/JDK17 (KTFMT_JAR) and Xcode clang/clang-format
// (NATIVE_FORMAT_XCODE_BIN). Missing tools are errors, never accepted parity.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  reviewedFormattingOutput,
  assertPreservedNativeTokens,
} from "../../../tools/native-format/preservation.mjs";
import {
  deepLinkAndroidRoot,
  deepLinkIosRoot,
  deepLinkKotlinPackage,
} from "../../tooling/tests/deeplink-native-sources.mjs";
import {
  androidNames,
  iosNames,
  androidSource,
  iosSource,
  androidRoot,
  iosRoot,
} from "./sources.mjs";

const baseline = JSON.parse(
  fs.readFileSync(
    new URL("./fixtures/host-extraction-hashes.json", import.meta.url),
    "utf8",
  ),
);
const digest = (value) => createHash("sha256").update(value).digest("hex");

const formatting = JSON.parse(
  fs.readFileSync(
    new URL("./fixtures/host-extraction-formatting.json", import.meta.url),
    "utf8",
  ),
);
const nativeEnabled = process.env.FOUNDATION_NATIVE_PRESERVATION_TESTS === "1";
test("original captures and exact historical outputs retain all 72 byte hashes without native tool qualification", () => {
  for (const [platform, names, source] of [
    ["android", androidNames, androidSource],
    ["ios", iosNames, iosSource],
  ]) {
    for (const name of names) {
      const captured = baseline.files.find(
        (r) => r.platform === platform && r.file === name,
      );
      const approved = formatting.files.find(
        (r) => r.platform === platform && r.file === name,
      );
      const actual = fs.readFileSync(source(name), "utf8");
      const restore = (s) =>
        platform === "android"
          ? s
              .replace(
                /^package org\.foundation\.deeplink\r?$/m,
                "package com.boilerplate",
              )
              .replace(
                /^import org\.foundation\.deeplink\./gm,
                "import com.boilerplate.",
              )
          : s;
      if (approved) {
        assert.equal(digest(approved.beforeUTF8), approved.beforeSHA256);
        assert.equal(digest(restore(approved.beforeUTF8)), captured.sha256);
        assert.equal(digest(actual), approved.afterSHA256);
      } else assert.equal(digest(restore(actual)), captured.sha256);
    }
  }
});
const reproduced = new Map();
const style =
  "{BasedOnStyle: LLVM, ColumnLimit: 100, IndentWidth: 2, SortIncludes: Never, SortUsingDeclarations: Never, ReflowComments: false, BreakStringLiterals: false, FixNamespaceComments: false, AllowShortFunctionsOnASingleLine: None, AllowShortIfStatementsOnASingleLine: Never, AllowShortLoopsOnASingleLine: false}";
function reproduceOrdinaryBodies(row) {
  let output = Buffer.from(row.beforeUTF8);
  for (const body of [...row.ordinaryFunctionBodyFormatting].sort(
    (a, b) => b.startByte - a.startByte,
  )) {
    const input = Buffer.from(row.beforeUTF8).subarray(
      body.startByte,
      body.endByte,
    );
    assert.equal(
      digest(input),
      body.beforeBodySHA256,
      "Historical body boundary changed",
    );
    assert.doesNotMatch(input.toString(), /^\s*#/m);
    const bin =
      process.env.NATIVE_FORMAT_XCODE_BIN ??
      "/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin";
    const result = spawnSync(
      path.join(bin, "clang-format"),
      ["-style=" + style, "--assume-filename=fixture.mm"],
      {
        input: Buffer.concat([
          Buffer.from("void __foundation_format_body__() {"),
          input,
          Buffer.from("}\n"),
        ]),
      },
    );
    assert.equal(
      result.status,
      0,
      "Required native-preservation clang-format unavailable: " +
        String(result.error ?? result.stderr),
    );
    const formatted = result.stdout;
    const replacement = formatted.subarray(
      formatted.indexOf(123) + 1,
      formatted.lastIndexOf(125),
    );
    output = Buffer.concat([
      output.subarray(0, body.startByte),
      replacement,
      output.subarray(body.endByte),
    ]);
  }
  assert.equal(
    digest(output),
    row.afterSHA256,
    "Named-body recipe must reproduce the historical approved output",
  );
  return output.toString();
}
function historicalBody(platform, file, actual) {
  const row = formatting.files.find(
    (r) => r.platform === platform && r.file === file,
  );
  if (!row) return actual;
  const original = baseline.files.find(
    (r) => r.platform === platform && r.file === file,
  );
  assert.equal(
    row.originalHostSHA256,
    original.sha256,
    "Historical host hash changed",
  );
  assert.equal(
    digest(row.beforeUTF8),
    row.beforeSHA256,
    "Historical formatting input changed",
  );
  if (!reproduced.has(file)) {
    const output = row.ordinaryFunctionBodyFormatting
      ? reproduceOrdinaryBodies(row)
      : reviewedFormattingOutput(row);
    // KotlinFormat checks real PSI itself. For ObjC retain token spelling and
    // exact preprocessor directives, including the two one-line feature defines.
    if (platform === "ios") {
      assertPreservedNativeTokens(file, output, row.beforeUTF8);
      const directives = (s) =>
        s.split("\n").filter((line) => /^\s*#/.test(line));
      assert.deepEqual(directives(output), directives(row.beforeUTF8));
    }
    reproduced.set(file, output);
  }
  assert.equal(
    actual,
    reproduced.get(file),
    "Source differs from reviewed formatting output: " + file,
  );
  return row.beforeUTF8;
}

test(
  "Android original migration bytes survive only the declared namespace edge and reproducible approved formatting",
  { skip: !nativeEnabled },
  () => {
    assert.equal(androidNames.length, 25);
    for (const name of androidNames) {
      const actual = historicalBody(
        "android",
        name,
        fs.readFileSync(androidSource(name), "utf8"),
      );
      assert.match(actual, /^package org\.foundation\.deeplink\r?$/m);
      const restored = actual
        .replace(
          /^package org\.foundation\.deeplink\r?$/m,
          "package com.boilerplate",
        )
        .replace(
          /^import org\.foundation\.deeplink\./gm,
          "import com.boilerplate.",
        );
      const before = baseline.files.find(
        (row) => row.platform === "android" && row.file === name,
      );
      assert.ok(before, name);
      assert.equal(digest(restored), before.sha256, name);
    }
  },
);

test(
  "iOS original migration bytes survive only reproducible approved formatting",
  { skip: !nativeEnabled },
  () => {
    assert.equal(iosNames.length, 47);
    for (const name of iosNames) {
      const before = baseline.files.find(
        (row) => row.platform === "ios" && row.file === name,
      );
      assert.ok(before, name);
      assert.equal(
        digest(
          historicalBody("ios", name, fs.readFileSync(iosSource(name), "utf8")),
        ),
        before.sha256,
        name,
      );
    }
  },
);

test("all DeepLink harnesses resolve the unique library owner without host fallback", () => {
  assert.equal(androidRoot, deepLinkAndroidRoot);
  assert.equal(iosRoot, deepLinkIosRoot);
  assert.equal(deepLinkKotlinPackage, "org.foundation.deeplink");
  for (const name of androidNames) {
    assert.equal(path.dirname(androidSource(name)), androidRoot);
    assert.equal(
      fs.existsSync(
        new URL(
          "../../../apps/mobile/android/app/src/main/java/com/boilerplate/" +
            name,
          import.meta.url,
        ),
      ),
      false,
    );
  }
  for (const name of iosNames) {
    assert.equal(path.dirname(iosSource(name)), iosRoot);
    assert.equal(
      fs.existsSync(
        new URL(
          "../../../apps/mobile/ios/Boilerplate/" + name,
          import.meta.url,
        ),
      ),
      false,
    );
  }
});

// A current edit cannot enroll itself in the historical formatter allowlist.
test(
  "approved DeepLink formatting rejects a changed declaration and unrecorded output",
  { skip: !nativeEnabled },
  () => {
    const androidFile = "FoundationDeepLinkInboxHeadWriterV1.kt";
    const actual = fs.readFileSync(androidSource(androidFile), "utf8");
    const mutant = actual.replace(
      "FoundationDeepLinkInboxHeadWriterV1",
      "UnexpectedDeepLinkHeadWriter",
    );
    assert.notEqual(mutant, actual);
    assert.throws(
      () => historicalBody("android", androidFile, mutant),
      /reviewed formatting output/,
    );
    const iosFile = "FoundationDeepLinkInboxHeadV1.mm";
    assert.throws(
      () =>
        historicalBody(
          "ios",
          iosFile,
          fs.readFileSync(iosSource(iosFile), "utf8") + "\n",
        ),
      /reviewed formatting output/,
    );
  },
);
