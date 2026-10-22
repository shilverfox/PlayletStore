import {
  canonicalJson,
  type HostCompatibility,
} from "../../../../../../../packages/foundation-module-runtime/src/index.ts";
import {
  NativeModuleStorage,
  type NativeModuleFileBinding,
} from "../../../../../../../packages/foundation-module-runtime/src/native-storage.ts";
import { createPortableManifestValidator } from "../../../../../../../packages/foundation-module-runtime/src/portable-validator.ts";
import {
  ReleaseRuntime,
  createReleaseValidator,
  type ComboStorage,
} from "../../../../../../../packages/foundation-release-runtime/src/index.ts";
import { NativeComboStorage } from "../../../../../../../packages/foundation-release-runtime/src/native-storage.ts";
import { createNativeReleaseInstaller } from "../../../../../../../packages/foundation-release-runtime/src/native-installer.ts";
import {
  createNativeNetworkTransport,
  type NativeNetworkBinding,
} from "../../../../../../../packages/foundation-native-network/src/index.ts";
import type { NativeDownloadBinding } from "../../../../../../../packages/foundation-native-network/src/download.ts";
import {
  createNativeDigest,
  createNativeIntegrity,
  createNativeSignatureVerifier,
  createSecureStore,
  type NativeSecurityBinding,
  type NativeIntegrityBinding,
} from "../../../../../../../packages/foundation-security/src/index.ts";
import {
  parseHarmonyReleasePolicy,
  PreparationError,
  need,
  freeze,
} from "./HarmonyReleasePolicy.ts";
export type PreparationState = Readonly<{
  status:
    | "disabled"
    | "idle"
    | "resolving"
    | "installing"
    | "checking-cache"
    | "prepared"
    | "cache-verified"
    | "empty"
    | "recovery-required"
    | "rejected"
    | "disposed";
  executionReady: false;
  releaseId?: string;
  generation?: number;
  records?: readonly Readonly<{ releaseId: string; generation: number }>[];
  code?: string;
}>;
export interface HarmonyReleasePreparation {
  snapshot(): PreparationState;
  synchronize(signal: AbortSignal): Promise<PreparationState>;
  inspectCached(signal: AbortSignal): Promise<PreparationState>;
  dispose(): Promise<void>;
}
export type CredentialRequest = Readonly<{
  audienceId: string;
  scope: Readonly<{ appId: string; environment: string; channel: string }>;
  signal: AbortSignal;
}>;
export type PreparationOptions = {
  policy: unknown;
  installationId?: string;
  credentials?: (request: CredentialRequest) => Promise<unknown>;
  files?: NativeModuleFileBinding;
  security?: NativeSecurityBinding & NativeIntegrityBinding;
  network?: NativeNetworkBinding & NativeDownloadBinding;
  createId?: () => string;
  operationTimeoutMs?: number;
  testOnlyLoopback?: boolean;
};
import { createHarmonyReleaseContext } from "./HarmonyReleaseContext.ts";
/** Preparation API deliberately excludes internal execution authority. */
export async function createHarmonyReleasePreparation(
  input: PreparationOptions,
): Promise<HarmonyReleasePreparation> {
  const context = await createHarmonyReleaseContext(input);
  return Object.freeze({
    snapshot: context.snapshot,
    synchronize: context.synchronize,
    inspectCached: context.inspectCached,
    dispose: context.dispose,
  });
}

/** Actual Harmony host assembly. Production callers provide their installation
 * identity and scoped credential producer; QR/debug/test trust is not accepted. */
export async function createHarmonyReleaseHost(
  options: Omit<
    PreparationOptions,
    "files" | "security" | "network" | "testOnlyLoopback"
  > & {
    getNative: (
      name: "FoundationFiles" | "FoundationSecurity" | "FoundationNetwork",
    ) => unknown;
  },
): Promise<HarmonyReleasePreparation> {
  const policy = parseHarmonyReleasePolicy(options.policy);
  if (!policy.enabled) return createHarmonyReleasePreparation({ policy });
  need(
    typeof options.getNative === "function" &&
      typeof options.credentials === "function" &&
      typeof options.createId === "function" &&
      typeof options.installationId === "string",
    "release-host-unconfigured",
  );
  const getNative = options.getNative;
  return createHarmonyReleasePreparation({
    policy,
    installationId: options.installationId,
    credentials: options.credentials,
    createId: options.createId,
    operationTimeoutMs: options.operationTimeoutMs,
    files: getNative("FoundationFiles") as NativeModuleFileBinding,
    security: getNative("FoundationSecurity") as NativeSecurityBinding &
      NativeIntegrityBinding,
    network: getNative("FoundationNetwork") as NativeNetworkBinding &
      NativeDownloadBinding,
  });
}
