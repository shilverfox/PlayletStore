import { deepLinkAndroidSource } from "./deeplink-native-sources.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const session = path.join(
  root,
  "packages/foundation-native-session/android/src/main/java/org/foundation/session",
);
const sessionNames = new Set([
  "FoundationMetadataCommitPolicy.kt",
  "FoundationSessionPersistenceV3.kt",
  "FoundationSessionNativeServices.kt",
  "FoundationSessionCandidateEnrollmentPublicationV1.kt",
  "FoundationSessionCandidateKeyPossessionV1.kt",
  "FoundationSessionCandidateEnrollmentCodecV1.kt",
  "FoundationSessionDebugIdentity.kt",
  "SessionHostConfiguration.kt",
  "FoundationSessionAttachV3.kt",
  "FoundationSessionCandidateCompositeStageV1.kt",
  "FoundationSessionPackage.kt",
  "FoundationSessionCandidateEnrollmentSidecarsV1.kt",
  "FoundationNetworkLegacyComposite.kt",
  "FoundationSessionCandidateCommitmentV3.kt",
  "FoundationCandidateEnrollmentGateV1.kt",
  "FoundationSessionCandidateEnrollmentBudgetV1.kt",
  "FoundationDebugIdentityRegistry.kt",
  "FoundationSessionLifecyclePolicyV3.kt",
  "FoundationNetworkLegacyFiles.kt",
  "FoundationSessionPayloadCodecV3.kt",
  "FoundationSessionCandidateKeyProviderV1.kt",
]);
const storage = path.join(
  root,
  "packages/foundation-native-storage/android/src/main/java/org/foundation/storage",
);
const boot = path.join(
  root,
  "packages/foundation-native-boot/android/src/main/java/org/foundation/boot",
);
const bootNames = new Set([
  "FoundationBootLedger.kt",
  "FoundationBootPackage.kt",
  "BootHostConfiguration.kt",
]);
const image = path.join(
  root,
  "packages/foundation-native-image/android/src/main/java/org/foundation/image",
);
const appInfo = path.join(
  root,
  "packages/foundation-native-app-info/android/src/main/java/org/foundation/appinfo",
);
const files = path.join(
  root,
  "packages/foundation-native-files/android/src/main/java/org/foundation/files",
);
const filesNames = new Set([
  "FoundationFilesModule.kt",
  "FilesHostConfiguration.kt",
]);
const http = path.join(
  root,
  "packages/foundation-native-http/android/src/main/java/org/foundation/http",
);
const httpNames = new Set([
  "FoundationNetworkModule.kt",
  "FoundationNetworkPackage.kt",
  "FoundationNetworkFenceGuard.kt",
  "FoundationOwnedTaskSnapshot.kt",
  "HttpHostConfiguration.kt",
  "NativeHttpSessionService.kt",
]);
const storageNames = new Set([
  "CommitContracts.kt",
  "FoundationFileTransactions.kt",
  "FoundationCommitAndroidFiles.kt",
  "FoundationRecoverableCommit.kt",
]);
const imageNames = new Set([
  "FoundationImageModule.kt",
  "FoundationImageMetadataPolicy.kt",
  "InstallationProvider.kt",
  "ExistingSessionInstallationProvider.kt",
]);
/** Exact source ownership map; no old-path fallback or copied compatibility source. */
export function androidNativeSource(host, name) {
  if (/^Foundation(?:DeepLink|SessionDeepLink)/u.test(name))
    return deepLinkAndroidSource(name);
  if (sessionNames.has(name)) return path.join(session, name);
  if (bootNames.has(name)) return path.join(boot, name);
  if (name === "FoundationAppInfoPackage.kt") return path.join(appInfo, name);
  if (filesNames.has(name)) return path.join(files, name);
  if (httpNames.has(name)) return path.join(http, name);
  if (storageNames.has(name)) return path.join(storage, name);
  if (imageNames.has(name)) return path.join(image, name);
  return path.join(host, name);
}
/** Whole production compilation units, with the extracted public contracts included. */
export function androidNativeCompileSources(host, name) {
  const files = [androidNativeSource(host, name)];
  if (name === "FoundationBootLedger.kt") {
    files.push(path.join(boot, "BootHostConfiguration.kt"));
    // Existing host calls retain the compatibility type name, with no second object.
    files.push(path.join(host, "FoundationBootLedger.kt"));
  }
  if (name === "FoundationFilesModule.kt")
    files.push(androidNativeSource(host, "FilesHostConfiguration.kt"));
  if (name === "FoundationRecoverableCommit.kt")
    files.unshift(path.join(storage, "CommitContracts.kt"));
  if (name === "FoundationMetadataCommitPolicy.kt")
    files.push(path.join(image, "FoundationImageMetadataPolicy.kt"));
  return files;
}
export function androidNativeRelativeSource(name) {
  return path
    .relative(
      root,
      androidNativeSource(
        path.join(
          root,
          "apps/mobile/android/app/src/main/java/com/boilerplate",
        ),
        name,
      ),
    )
    .split(path.sep)
    .join("/");
}

/** Existing host stores now reference the real trusted OS-base guard. Primitive
 * harnesses compile its actual body, never a permissive replacement implementation. */
export function trustedOsBaseKotlin() {
  const source = fs.readFileSync(
    path.join(
      root,
      "packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionCandidateKeyProviderV1.kt",
    ),
    "utf8",
  );
  const start = source.indexOf(
    "internal class FoundationCandidateTrustedOsBaseV1",
  );
  if (start < 0) throw Error("Trusted OS-base source declaration missing");
  return source.slice(start);
}
