import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../../", import.meta.url));
// One library owner per platform. Source lookup must never fall back to a host copy.
export const deepLinkAndroidRelativeRoot =
  "packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink";
export const deepLinkIosRelativeRoot =
  "packages/foundation-native-deeplink/ios";
export const deepLinkAndroidRoot = path.join(
  repository,
  deepLinkAndroidRelativeRoot,
);
export const deepLinkIosRoot = path.join(repository, deepLinkIosRelativeRoot);
export const deepLinkKotlinPackage = "org.foundation.deeplink";
export const deepLinkKotlinClass = (simpleName) =>
  `${deepLinkKotlinPackage}.${simpleName}`;

export const deepLinkAndroidNames = Object.freeze([
  "FoundationDeepLinkInboxBootstrapCodecV1.kt",
  "FoundationDeepLinkInboxBootstrapFilesV1.kt",
  "FoundationDeepLinkInboxBootstrapKeysV1.kt",
  "FoundationDeepLinkInboxBootstrapV1.kt",
  "FoundationDeepLinkInboxCodecV1.kt",
  "FoundationDeepLinkInboxCryptoV1.kt",
  "FoundationDeepLinkInboxExistingLoaderV1.kt",
  "FoundationDeepLinkInboxFilesV1.kt",
  "FoundationDeepLinkInboxHeadBootstrapV1.kt",
  "FoundationDeepLinkInboxHeadProviderV1.kt",
  "FoundationDeepLinkInboxHeadWriterV1.kt",
  "FoundationDeepLinkInboxJournalV1.kt",
  "FoundationDeepLinkInboxKeyProviderV1.kt",
  "FoundationDeepLinkInboxNamespaceV1.kt",
  "FoundationDeepLinkInboxPreparedCodecV1.kt",
  "FoundationDeepLinkInboxPreparedCryptoV1.kt",
  "FoundationDeepLinkInboxProcessOwnerV1.kt",
  "FoundationDeepLinkInboxStoreCodecV2.kt",
  "FoundationDeepLinkInboxStoreCryptoV2.kt",
  "FoundationDeepLinkInboxStoreJournalV2.kt",
  "FoundationDeepLinkInboxStorePreparedCodecV2.kt",
  "FoundationDeepLinkInboxStorePreparedCryptoV2.kt",
  "FoundationDeepLinkIngressReducerV1.kt",
  "FoundationSessionDeepLinkCommitV1.kt",
  "FoundationSessionDeepLinkFloorV1.kt",
]);

export const deepLinkIosNames = Object.freeze([
  "FoundationDeepLinkInboxBootstrapCodecV1.h",
  "FoundationDeepLinkInboxBootstrapCodecV1.mm",
  "FoundationDeepLinkInboxBootstrapFilesV1.h",
  "FoundationDeepLinkInboxBootstrapFilesV1.mm",
  "FoundationDeepLinkInboxBootstrapKeysV1.h",
  "FoundationDeepLinkInboxBootstrapKeysV1.mm",
  "FoundationDeepLinkInboxBootstrapV1.h",
  "FoundationDeepLinkInboxBootstrapV1.mm",
  "FoundationDeepLinkInboxCodecV1.h",
  "FoundationDeepLinkInboxCryptoKitV1.swift",
  "FoundationDeepLinkInboxCryptoV1.h",
  "FoundationDeepLinkInboxCryptoV1.mm",
  "FoundationDeepLinkInboxFilesV1.h",
  "FoundationDeepLinkInboxFilesV1.mm",
  "FoundationDeepLinkInboxHeadBootstrapV1.h",
  "FoundationDeepLinkInboxHeadBootstrapV1.mm",
  "FoundationDeepLinkInboxHeadV1.h",
  "FoundationDeepLinkInboxHeadV1.mm",
  "FoundationDeepLinkInboxJournalV1.h",
  "FoundationDeepLinkInboxJournalV1.mm",
  "FoundationDeepLinkInboxKeyProviderV1.h",
  "FoundationDeepLinkInboxKeyProviderV1.mm",
  "FoundationDeepLinkInboxKeychainV1.h",
  "FoundationDeepLinkInboxKeychainV1.mm",
  "FoundationDeepLinkInboxNamespaceV1.h",
  "FoundationDeepLinkInboxNamespaceV1.mm",
  "FoundationDeepLinkInboxPreparedCodecV1.h",
  "FoundationDeepLinkInboxPreparedCodecV1.mm",
  "FoundationDeepLinkInboxPreparedCryptoV1.h",
  "FoundationDeepLinkInboxPreparedCryptoV1.mm",
  "FoundationDeepLinkInboxProcessOwnerV1.h",
  "FoundationDeepLinkInboxProcessOwnerV1.mm",
  "FoundationDeepLinkInboxStoreCodecV2.h",
  "FoundationDeepLinkInboxStoreCodecV2.mm",
  "FoundationDeepLinkInboxStoreCryptoV2.h",
  "FoundationDeepLinkInboxStoreCryptoV2.mm",
  "FoundationDeepLinkInboxStoreJournalV2.h",
  "FoundationDeepLinkInboxStoreJournalV2.mm",
  "FoundationDeepLinkInboxStorePreparedCodecV2.h",
  "FoundationDeepLinkInboxStorePreparedCodecV2.mm",
  "FoundationDeepLinkInboxStorePreparedCryptoV2.h",
  "FoundationDeepLinkInboxStorePreparedCryptoV2.mm",
  "FoundationDeepLinkIngressReducerV1.h",
  "FoundationSessionDeepLinkCommitV1.h",
  "FoundationSessionDeepLinkCommitV1.mm",
  "FoundationSessionDeepLinkFloorV1.h",
  "FoundationSessionDeepLinkFloorV1.mm",
]);

const androidNames = new Set(deepLinkAndroidNames);
const iosNames = new Set(deepLinkIosNames);
function source(root, names, name) {
  const expected = path.join(root, name);
  if (!names.has(name))
    throw new Error(`Unmapped DeepLink source: ${expected}`);
  if (!fs.existsSync(expected) || !fs.statSync(expected).isFile()) {
    throw new Error(`Missing DeepLink source: ${expected}`);
  }
  return expected;
}
export const deepLinkAndroidSource = (name) =>
  source(deepLinkAndroidRoot, androidNames, name);
export const deepLinkIosSource = (name) =>
  source(deepLinkIosRoot, iosNames, name);
const relative = (absolute) =>
  path.relative(repository, absolute).split(path.sep).join("/");
export const deepLinkAndroidRelativeSource = (name) =>
  relative(deepLinkAndroidSource(name));
export const deepLinkIosRelativeSource = (name) =>
  relative(deepLinkIosSource(name));
