import { Script, ScriptManager } from "@callstack/repack/client";
import { Platform } from "react-native";

// Only this binary's main compilation may use its host chunk locations.
// Containers and signed module chunks keep their own controlled resolvers.
ScriptManager.shared.addResolver(
  (scriptId, caller) => {
    if (
      caller !== "main" ||
      typeof scriptId !== "string" ||
      !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,1023}$/.test(scriptId) ||
      scriptId.includes("..")
    )
      return undefined;
    if (__DEV__)
      return {
        url: Script.getDevServerURL(scriptId),
        cache: false,
        query: { platform: Platform.OS },
      };
    // Repack's native loader resolves this against APK assets / NSBundle.
    // A missing embedded chunk must fail; there is no network fallback.
    return { url: Script.getFileSystemURL(scriptId) };
  },
  { key: "foundation-host-main-chunks" },
);
