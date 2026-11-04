import { androidNativeSourceClosure } from "../../tooling/tests/android-native-closure.mjs";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync as originalSpawnSync, spawn } from "node:child_process";
import { root } from "./mobile-source-locations.mjs";
import { sessionDebugPolicySource } from "./kotlin-declaration-source.mjs";
import {
  iosSessionHarnessClosure,
  iosHostModuleStorageFixture,
} from "./ios-native-closure.mjs";
export { spawn };
/** Native harness compilation edges only. Production files are never rewritten.
 * Compiler includes resolve canonical library headers without requiring Pods or
 * copying implementations. Persistence harnesses install the real host config;
 * unexercised ModuleStorage operations explicitly reject, never fake success. */
export function spawnSync(program, args, options) {
  if (args.includes("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler")) {
    const extra = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-session-port-kotlin-"),
    );
    try {
      const next = [...args];
      const texts = args
        .filter(
          (a) => typeof a === "string" && a.endsWith(".kt") && fs.existsSync(a),
        )
        .map((file) => fs.readFileSync(file, "utf8"));
      const services = fs.readFileSync(
        path.join(
          root,
          "packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionNativeServices.kt",
        ),
        "utf8",
      );
      if (
        texts.some((s) =>
          s.includes("import org.foundation.session.SessionDebugPolicy"),
        ) &&
        !texts.some((s) => s.includes("object SessionDebugPolicy {"))
      ) {
        const file = path.join(extra, "SessionDebugPolicy.kt");
        fs.writeFileSync(
          file,
          "package org.foundation.session\nimport org.json.JSONObject\n" +
            sessionDebugPolicySource(services),
        );
        next.push(file);
      }
      if (
        texts.some((s) =>
          s.includes("import org.foundation.session.SessionTrustedOsBase"),
        ) &&
        !texts.some((s) => s.includes("class SessionTrustedOsBase("))
      ) {
        const start = services.indexOf("class SessionTrustedOsBase(");
        if (start < 0)
          throw Error("Actual Session trusted OS-base facade missing");
        const file = path.join(extra, "SessionTrustedOsBase.kt");
        fs.writeFileSync(
          file,
          "package org.foundation.session\nimport android.content.Context\n" +
            services.slice(start),
        );
        next.push(file);
      }
      if (
        texts.some(
          (s) =>
            s.includes("FoundationSessionHost.configuration()") ||
            s.includes("FoundationSessionHost.configure("),
        ) && !texts.some(s=>s.includes("object FoundationSessionHost {"))
      ) {
        const configuration = path.join(
          root,
          "packages/foundation-native-session/android/src/main/java/org/foundation/session/SessionHostConfiguration.kt",
        );
        if (!next.includes(configuration)) next.push(configuration);
      }
      if(texts.some(source=>source.includes("FoundationSessionSource2Authentication") || source.includes("object FoundationSessionHost {"))) {
        for(const relative of [
          "packages/foundation-native-session/android/src/main/java/org/foundation/session/SessionAuthentication.kt",
          "packages/foundation-native-session/android/src/main/java/org/foundation/session/SessionSource2Authentication.kt",
          "packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationResourceJsonV3.kt",
          "packages/foundation-native-storage/android/src/main/java/org/foundation/storage/ResourceSessionAuthorityV3.kt",
        ]) {const source=path.join(root,relative);if(!next.includes(source))next.push(source);}
      }
      if(next.some(source=>typeof source==="string" && source.endsWith("SessionHostConfiguration.kt"))) {
        const guard=path.join(root,"packages/foundation-native-files/android/src/main/java/org/foundation/files/FoundationReleaseModuleFilesGuardV3.kt");if(!next.includes(guard))next.push(guard);
      }
      const sourceFiles = next.filter(value => typeof value === "string" && value.endsWith(".kt") && fs.existsSync(value));
      for (const file of androidNativeSourceClosure(sourceFiles)) {
        if (!sourceFiles.some(source => path.resolve(source) === file)) next.push(file);
      }
      return originalSpawnSync(program, next, options);
    } finally {
      fs.rmSync(extra, { recursive: true, force: true });
    }
  }
  if (!program.endsWith("xcrun") || !args.includes("clang++"))
    return originalSpawnSync(program, args, options);
  const include = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-session-port-headers-"),
  );
  try {
    for (const [name, folder] of [
      ["FoundationNativeSession", "foundation-native-session"],
      ["FoundationNativeStorage", "foundation-native-storage"],
      ["FoundationNativeHttp", "foundation-native-http"],
      ["FoundationNativeBoot", "foundation-native-boot"],
      ["FoundationNativeFiles", "foundation-native-files"],
    ])
      fs.symlinkSync(
        path.join(root, "packages", folder, "ios"),
        path.join(include, name),
        "dir",
      );
    const next = [
      ...args,
      "-I",
      include,
      "-I",
      path.join(root, "packages/foundation-native-session/ios"),
      "-I",
      path.join(root, "packages/foundation-native-storage/ios"),
      "-I",
      path.join(root, "packages/foundation-native-boot/ios"),
      "-I",
      path.join(root, "packages/foundation-native-http/ios"),
    ];
    let needsConfig = false;
    const closureSources = new Set();
    for (const file of args.filter(
      (a) => typeof a === "string" && a.endsWith(".mm") && fs.existsSync(a),
    )) {
      const full = path.resolve(file);
      if (full.startsWith(root + path.sep)) continue;
      const closure = iosSessionHarnessClosure(fs.readFileSync(full, "utf8"));
      const source = closure.source;
      for (const dependency of closure.sources) closureSources.add(dependency);
      if (
        !source.includes("FoundationSessionRequiredHostConfiguration()") ||
        source.includes("SessionPortFixtureLoader")
      )
        continue;
      const fixture = String.raw`
#import "FoundationSessionHostInternal.h"
@interface SessionPortUnusedModuleStorage:NSObject<FoundationSessionModuleStoragePort>
@end
@implementation SessionPortUnusedModuleStorage
-(id)withExclusiveLock:(id(^)(void))work { @throw [NSException exceptionWithName:@"UnexercisedModuleStoragePort" reason:@"Persistence-only harness must not imply a successful ModuleStorage authority" userInfo:nil]; }
-(void)validateDebugInventory:(id)registry { @throw [NSException exceptionWithName:@"UnexercisedModuleStoragePort" reason:@"Persistence-only harness does not supply directory inventory" userInfo:nil]; }
@end
@interface SessionPortFixtureLoader:NSObject
@end
@implementation SessionPortFixtureLoader
+(void)load { if(!FoundationSessionConfigureHost([[FoundationSessionHostConfiguration alloc]initWithModuleStorage:[SessionPortUnusedModuleStorage new]]))abort(); }
@end
`;
      const hostFixture = iosHostModuleStorageFixture(source);
      // Append after TestSearch's macro; the real FDModuleRoot must not use HOME.
      fs.writeFileSync(
        full,
        hostFixture
          ? '#import "FoundationSessionHostInternal.h"\n' + source + hostFixture
          : fixture + source,
      );
      needsConfig = true;
    }
    if (needsConfig && !args.includes("-c"))
      next.push(
        "-x",
        "objective-c++",
        path.join(
          root,
          "packages/foundation-native-session/ios/FoundationSessionHostConfiguration.m",
        ),
        path.join(root,"packages/foundation-native-files/ios/FoundationReleaseModuleFilesGuardV3.m"),
        path.join(root,"packages/foundation-native-session/ios/FoundationSessionAuthentication.m"),
        path.join(root,"packages/foundation-native-session/ios/FoundationSessionSource2Authentication.m"),
        path.join(root,"packages/foundation-native-storage/ios/FoundationResourceJsonV3.mm"),
        path.join(root,"packages/foundation-native-storage/ios/ResourceSessionAuthorityV3.m"),
      );
    if (!args.includes("-c")) next.push(...closureSources);
    return originalSpawnSync(program, next, options);
  } finally {
    fs.rmSync(include, { recursive: true, force: true });
  }
}
