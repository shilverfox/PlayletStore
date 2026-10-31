import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { iosRoot, iosNames, iosSource, packageRoot } from "./sources.mjs";

const enabled = process.env.FOUNDATION_NATIVE_DEEPLINK_IOS_TESTS === "1";
const repository = path.resolve(packageRoot, "../..");

test(
  "DeepLink candidate iOS independently links real Storage and an external facade-only consumer",
  { skip: !enabled },
  () => {
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-deeplink-ios-"),
    );
    const calls = [];
    function run(args, expectedFailure = false) {
      const result = spawnSync("/usr/bin/xcrun", args, {
        cwd: repository,
        env: {
          ...process.env,
          CLANG_MODULE_CACHE_PATH: path.join(work, "clang-cache"),
        },
        encoding: "utf8",
        timeout: 180000,
        maxBuffer: 16 * 1024 * 1024,
      });
      calls.push({ args, status: result.status, stderr: result.stderr });
      assert.equal(result.error, undefined, result.error?.message);
      if (expectedFailure) assert.notEqual(result.status, 0, result.stdout);
      else assert.equal(result.status, 0, result.stderr);
      return result;
    }
    try {
      assert.equal(process.platform, "darwin");
      const cache = ["-module-cache-path", path.join(work, "swift-cache")];
      // Compile the existing dependency as a separate module/library, not as a
      // second source file in the DeepLink target or a permissive replacement.
      const storage = path.join(work, "libFoundationNativeStorage.a");
      const storageObject = path.join(work, "StorageCrypto.o");
      run([
        "swiftc",
        "-swift-version",
        "5",
        ...cache,
        "-parse-as-library",
        "-emit-object",
        "-module-name",
        "FoundationNativeStorage",
        path.join(
          repository,
          "packages/foundation-native-storage/ios/FoundationSessionCrypto.swift",
        ),
        "-o",
        storageObject,
      ]);
      run(["libtool", "-static", "-o", storage, storageObject]);
      const crypto = path.join(work, "DeepLinkCrypto.o");
      run([
        "swiftc",
        "-swift-version",
        "5",
        ...cache,
        "-parse-as-library",
        "-emit-object",
        "-module-name",
        "FoundationNativeDeepLink",
        iosSource("FoundationDeepLinkInboxCryptoKitV1.swift"),
        "-o",
        crypto,
      ]);
      const flags = [
        "-std=c++20",
        "-fobjc-arc",
        "-fobjc-exceptions",
        "-fobjc-arc-exceptions",
        "-fexceptions",
        "-fblocks",
      ];
      const core = iosNames.filter((name) => name.endsWith(".mm"));
      const objects = [crypto];
      for (const name of [...core, "FoundationNativeDeepLink.mm"]) {
        const object = path.join(work, name + ".o");
        run([
          "clang++",
          ...flags,
          "-I",
          iosRoot,
          "-c",
          path.join(iosRoot, name),
          "-o",
          object,
        ]);
        objects.push(object);
      }
      const library = path.join(work, "libFoundationNativeDeepLink.a");
      run(["libtool", "-static", "-o", library, ...objects]);
      const podspec = fs.readFileSync(
        path.join(packageRoot, "FoundationNativeDeepLink.podspec"),
        "utf8",
      );
      assert.match(
        podspec,
        /s\.public_header_files = 'ios\/FoundationNativeDeepLink\.h'/,
      );
      const publicHeaders = path.join(work, "public");
      fs.mkdirSync(publicHeaders);
      fs.copyFileSync(
        path.join(iosRoot, "FoundationNativeDeepLink.h"),
        path.join(publicHeaders, "FoundationNativeDeepLink.h"),
      );
      const consumer = path.join(work, "consumer.m");
      fs.writeFileSync(
        consumer,
        `#import "FoundationNativeDeepLink.h"
int main(void) { @autoreleasepool {
  if (NSBundle.mainBundle.bundleIdentifier != nil) return 10;
  FDINativeInbox *inbox = [FDINativeInbox forCurrentApp];
  if (!inbox) return 11;
  for (NSUInteger n=0; n<6; n++) {
    NSError *error=nil; id result=nil;
    switch(n) {
      case 0: result=[inbox initializeOrResume:&error]; break;
      case 1: if([inbox seedInitialHeadOrResume:&error]) return 12; break;
      case 2: result=[inbox loadExisting:&error]; break;
      case 3: result=[inbox recoverExistingV1:&error]; break;
      case 4: result=[inbox migrateExistingV2:&error]; break;
      case 5: result=[inbox recoverExistingV2:&error]; break;
    }
    if(result || ![error.domain isEqualToString:@"E_INVALID_REQUEST"] ||
       ![error.localizedDescription isEqualToString:@"E_INVALID_REQUEST"] || error.code != 0 ||
       ![error.userInfo[@"originalExceptionName"] isEqualToString:@"FoundationDeepLinkInboxCodecV1"]) return 20+(int)n;
  }
  return 0;
} }
`,
      );
      const consumerObject = path.join(work, "consumer.o");
      run([
        "clang",
        "-fobjc-arc",
        "-I",
        publicHeaders,
        "-c",
        consumer,
        "-o",
        consumerObject,
      ]);
      const executable = path.join(work, "consumer");
      run([
        "swiftc",
        consumerObject,
        "-Xlinker",
        "-force_load",
        "-Xlinker",
        library,
        "-L",
        work,
        "-lFoundationNativeStorage",
        "-Xlinker",
        "-lc++",
        "-framework",
        "Foundation",
        "-framework",
        "Security",
        "-framework",
        "CryptoKit",
        "-framework",
        "LocalAuthentication",
        "-o",
        executable,
      ]);
      const execution = spawnSync(executable, [], {
        encoding: "utf8",
        timeout: 30000,
      });
      assert.equal(execution.error, undefined);
      assert.equal(execution.status, 0, execution.stderr);
      const hidden = path.join(work, "hidden.mm");
      fs.writeFileSync(
        hidden,
        '#import "FoundationDeepLinkInboxBootstrapV1.h"\n',
      );
      const hiddenResult = run(
        [
          "clang++",
          ...flags,
          "-I",
          publicHeaders,
          "-c",
          hidden,
          "-o",
          path.join(work, "hidden.o"),
        ],
        true,
      );
      assert.match(
        hiddenResult.stderr,
        /FoundationDeepLinkInboxBootstrapV1\.h.*file not found/,
      );
      // Source distributions are inspectable. Even with deliberately granted
      // private-header access, the original constructor must remain inaccessible.
      fs.writeFileSync(
        hidden,
        '#import "FoundationDeepLinkInboxBootstrapV1.h"\nvoid probe(){ FDIBS2::BootstrapComplete forged(@"x"); }\n',
      );
      const privateResult = run(
        [
          "clang++",
          ...flags,
          "-I",
          iosRoot,
          "-c",
          hidden,
          "-o",
          path.join(work, "private.o"),
        ],
        true,
      );
      assert.match(privateResult.stderr, /private/);
      assert.match(privateResult.stderr, /BootstrapComplete/);
      assert.doesNotMatch(
        privateResult.stderr,
        /file not found|unknown type name|undeclared identifier/,
      );
      console.log(
        JSON.stringify({
          compiledCoreFiles: core.length + 1,
          dependencyModule:
            "FoundationNativeStorage (separate static archive; current default Pods linkage)",
          externalConsumer:
            "Objective-C facade header only; six original E_INVALID_REQUEST results",
          hiddenHeaderError: hiddenResult.stderr,
          privateConstructorError: privateResult.stderr,
          productionMacros: true,
          appBuild: false,
          privateCorePromotions: 0,
        }),
      );
    } finally {
      if (process.env.FOUNDATION_NATIVE_DEEPLINK_IOS_REPORT)
        fs.writeFileSync(
          process.env.FOUNDATION_NATIVE_DEEPLINK_IOS_REPORT,
          JSON.stringify({ calls }, null, 2) + "\n",
          { flag: "wx" },
        );
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
