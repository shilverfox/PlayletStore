import { NativeModules } from "react-native";
import { ScriptManager } from "@callstack/repack/client";
import { createReleaseNativeIOV3 } from "@foundation/release-runtime/native-io-v3";

/** Consumer configuration and real Host resources belong to the application. */
export function createReleaseIO(
  options: Omit<
    Parameters<typeof createReleaseNativeIOV3>[0],
    "native" | "network" | "locks" | "scriptManager"
  >,
) {
  return createReleaseNativeIOV3({
    ...options,
    native: NativeModules.FoundationSession,
    network: NativeModules.FoundationNetwork,
    locks: NativeModules.FoundationFiles,
    scriptManager: ScriptManager.shared,
  });
}
