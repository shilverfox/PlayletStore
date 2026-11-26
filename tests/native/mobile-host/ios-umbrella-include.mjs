import { mkdirSync, symlinkSync } from "node:fs";
import path from "node:path";

/**
 * Creates a temporary umbrella include root containing:
 *   <includeDir>/FoundationNativeSession -> <repoRoot>/packages/foundation-native-session/ios/lite
 *
 * This mirrors Xcode's CocoaPods umbrella header layout so standalone clang++
 * tests compile `#import <FoundationNativeSession/...>` without needing
 * `#if __has_include(...)` fallback macros.
 */
export function createSessionLiteUmbrellaIncludeDir(workDir, repoRoot) {
  const includeDir = path.join(workDir, "include");
  mkdirSync(includeDir, { recursive: true });
  const liteDir = path.join(
    repoRoot,
    "packages/foundation-native-session/ios/lite",
  );
  const umbrellaLink = path.join(includeDir, "FoundationNativeSession");
  symlinkSync(liteDir, umbrellaLink, "dir");
  return includeDir;
}
