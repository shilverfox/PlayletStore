import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";

test(
  "actual Simulator Swift SDK imports actual Boot public header and fail-closed startup (RN protocol type port only)",
  {
    skip:
      process.env.FOUNDATION_BOOT_CONSUMER_PORTS !== "1" ||
      process.platform !== "darwin",
  },
  () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-boot-swift-types-"),
    );
    function run(args) {
      const r = spawnSync("xcrun", args, {
        encoding: "utf8",
        timeout: 120000,
        maxBuffer: 4e6,
      });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      return r.stdout.trim();
    }
    try {
      // Only the unused RN protocol declaration is ported. Foundation/UIKit,
      // Objective-C -> Swift nullability/importer rules and Boot declarations
      // come from the real SDK + unchanged actual public header.
      fs.mkdirSync(path.join(work, "React"));
      fs.writeFileSync(
        path.join(work, "React/RCTBridgeModule.h"),
        "#import <Foundation/Foundation.h>\n@protocol RCTBridgeModule <NSObject>\n@end\n",
      );
      const bridge = path.join(work, "Bridge.h");
      fs.writeFileSync(
        bridge,
        `#import "${path.join(root, "packages/foundation-native-boot/ios/FoundationBoot.h")}"\n#import "${path.join(import.meta.dirname, "boot-fixture/FoundationFreshBootPolicy.h")}"\n`,
      );
      const source = path.join(work, "Startup.swift");
      // Read the actual Python string value; quote style and layout are not
      // part of the generated Swift contract. Do not execute the builder.
      const extracted = spawnSync(
        "python3",
        [
          "-c",
          "import ast,json,sys; tree=ast.parse(open(sys.argv[1]).read()); print(json.dumps([n.value for n in ast.walk(tree) if isinstance(n,ast.Constant) and isinstance(n.value,str) and 'FoundationConfigureNativeBootPreflight {' in n.value]))",
          path.join(import.meta.dirname, "boot-installed-consumer.py"),
        ],
        { encoding: "utf8" },
      );
      assert.equal(extracted.status, 0, extracted.stderr);
      const snippets = JSON.parse(extracted.stdout);
      assert.equal(snippets.length, 1);
      const snippet = snippets[0];
      fs.writeFileSync(
        source,
        "import Foundation\nfunc initializeNativeBoot() {\n" +
          snippet +
          "\n}\n",
      );
      run([
        "swiftc",
        "-typecheck",
        "-target",
        "arm64-apple-ios15.1-simulator",
        "-sdk",
        run(["--sdk", "iphonesimulator", "--show-sdk-path"]),
        "-I",
        work,
        "-import-objc-header",
        bridge,
        "-module-cache-path",
        path.join(work, "module-cache"),
        source,
      ]);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
