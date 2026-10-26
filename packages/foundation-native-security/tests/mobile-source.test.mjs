import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "../../..");
const base = "packages/foundation-native-security";
const read = (name) => readFileSync(path.join(root, name), "utf8");
const hash = (value) => createHash("sha256").update(value).digest("hex");
test("complete Security implementations retain pre-extraction bytes except Android namespace and separately tested additive ASCII wire and iOS BOM decoding", () => {
  for (const [name, expected] of [
    [
      "FoundationSecurityModule.kt",
      "5f70160faa63f16122007983d626b58af24e6c8fcc9f7c0a18267fd03417103e",
    ],
    [
      "FoundationSecurityPackage.kt",
      "757485586212df68a90327b43dc656c79d8dbee6aea18e036b76a29ac935f5d8",
    ],
  ]) {
    const source = read(
      `${base}/android/src/main/java/org/foundation/security/${name}`,
    );
    assert.equal(
      hash(
        source
          .replace(
            /\n  \/\/ ASCII wire[\s\S]*?(?=  override fun invalidate\(\))/,
            "",
          )
          .replace(
            /import (?:org\.json\.JSONObject|android\.util\.JsonReader|android\.util\.JsonToken|java\.io\.StringReader)\n/g,
            "",
          )
          .replace(
            "package org.foundation.security\n",
            "package com.boilerplate\n",
          ),
      ),
      expected,
    );
    assert.doesNotMatch(
      source,
      /com\.boilerplate|BuildConfig|Foundation(?:Boot|Session|Debug|Files)/,
    );
  }
  for (const [name, expected] of [
    [
      "FoundationSecurity.h",
      "e654edaea276ff0412175d40384ddcaf09807cc4d5c7a036589472fe3fc063ed",
    ],
    [
      "FoundationSecurity.mm",
      "86617b955d3d66818ebaca1ff2df9fcdd129ceb469970e9367c4ff3b3fb5b9df",
    ],
  ])
    assert.equal(
      hash(
        read(`${base}/ios/${name}`)
          .replace(/\n\/\/ ASCII wire[\s\S]*?(?=\n@end\n)/, "")
          .replace(
            "NSString *value=[self credentialText:data];",
            "NSString *value=[[NSString alloc]initWithData:data encoding:NSUTF8StringEncoding];",
          ),
      ),
      expected,
    );
});
test("host consumes one independent implementation and no source copy", () => {
  for (const old of [
    "apps/mobile/android/app/src/main/java/com/boilerplate/FoundationSecurityModule.kt",
    "apps/mobile/android/app/src/main/java/com/boilerplate/FoundationSecurityPackage.kt",
    "apps/mobile/ios/Boilerplate/FoundationSecurity.h",
    "apps/mobile/ios/Boilerplate/FoundationSecurity.mm",
  ])
    assert.equal(existsSync(path.join(root, old)), false, old);
  const main = read(
    "apps/mobile/android/app/src/main/java/com/boilerplate/MainApplication.kt",
  );
  assert.equal(main.match(/add\(FoundationSecurityPackage\(\)\)/g)?.length, 1);
  assert.match(
    main,
    /import org\.foundation\.security\.FoundationSecurityPackage/,
  );
  assert.equal(
    read("apps/mobile/android/settings.gradle").match(
      /include ':foundation-native-security'/g,
    )?.length,
    1,
  );
  assert.equal(
    read("apps/mobile/android/app/build.gradle").match(
      /implementation project\(":foundation-native-security"\)/g,
    )?.length,
    1,
  );
  assert.equal(
    read("apps/mobile/ios/Podfile").match(/pod 'FoundationNativeSecurity'/g)
      ?.length,
    1,
  );
  assert.doesNotMatch(
    read("apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj"),
    /FoundationSecurity\.(?:h|mm)/,
  );
  assert.match(
    read(`${base}/android/build.gradle`),
    /implementation project\(":foundation-native-storage"\)/,
  );
});
