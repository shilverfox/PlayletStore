import { QueryClient } from "@tanstack/react-query";
import { createHostSessionV3 } from "@foundation/session/host-v3";
import type {
  LifecycleIdentityV3,
  NativeSessionV2,
  NativeSessionLifecycleV3,
  NativeDomainLifecycleV3,
} from "@foundation/session/fenced-v2";
import type { SessionAuthProvider } from "@foundation/session/restoration";
import {
  createFencedNativeSessionNetworkProviderV3,
  type NativeNetworkBindingV3,
} from "@foundation/native-network/v3";
import type { NativeStorageBindingV3 } from "@foundation/scoped-storage/v3";
import {
  createNativeDigest,
  type NativeSecurityBinding,
} from "@foundation/security";

export type FoundationSiteV3 = {
  environment: "development" | "staging" | "production";
  baseUrl: string | null;
  authentication: "anonymous-only" | "trusted-provider";
  authProvider?: SessionAuthProvider;
  // The generated App has no JS Debug controller producer. Add the actual
  // settlement callback before introducing a Debug controller or business UI.
  settleDebug?: (
    identity: LifecycleIdentityV3,
    signal: AbortSignal,
  ) => Promise<void>;
};
let operation = 0;
export async function attachResourceHostV3(input: {
  native: Record<string, unknown>;
  session: NativeSessionV2;
  site: FoundationSiteV3;
  signal: AbortSignal;
  bootId: string;
}) {
  const mode = (input.session as { authenticationMode?: unknown })
    .authenticationMode;
  if (!input.site.baseUrl)
    throw Error("Foundation V3 requires the real site baseUrl");
  const origin = new URL(input.site.baseUrl);
  if (
    origin.protocol !== "https:" ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    !origin.pathname.endsWith("/")
  )
    throw Error("Foundation V3 site origin must be reviewed HTTPS");
  if (mode !== input.site.authentication)
    throw Error("Native and site authentication modes differ");
  if (mode === "trusted-provider" && !input.site.authProvider)
    throw Error("Real business authentication provider required");
  if (mode === "anonymous-only" && input.site.authProvider)
    throw Error("Anonymous-only site cannot supply credentials");
  const required = <T>(name: string, methods: readonly string[]): T => {
    const value = input.native[name] as Record<string, unknown> | undefined;
    if (!value || methods.some((method) => typeof value[method] !== "function"))
      throw Error(`Native ${name} V3 unavailable`);
    return value as T;
  };
  const lifecycle = [
    "getLifecycleCapabilitiesV3",
    "admitIdentityV3",
    "beginIdentityCleanupV3",
    "completeIdentityCleanupV3",
    "inspectRetiredIdentityV3",
    "compactIdentityMetadataV3",
  ] as const;
  const binding = required<NativeNetworkBindingV3>("FoundationNetwork", [
    ...lifecycle,
    "requestV3",
    "downloadV3",
    "uploadV3",
    "pickUploadV3",
    "releaseTransferV3",
    "cancel",
    "cancelScope",
  ]);
  const storage = required<NativeStorageBindingV3>("FoundationFiles", [
    ...lifecycle,
    "openStorageLeaseV3",
    "readStorageV3",
    "writeStorageAtomicV3",
    "inspectStorageWriteV3",
  ]);
  const digest = createNativeDigest(
    required<NativeSecurityBinding>("FoundationSecurity", ["sha256"]),
  );
  const network = await createFencedNativeSessionNetworkProviderV3(binding, {
    appId: "__APPLICATION_ID__",
    environment: input.site.environment,
    baseUrl: input.site.baseUrl,
    moduleId: "host-session",
    digest,
  });
  const unavailable = (): Promise<never> =>
    Promise.reject(Error("Anonymous-only host does not authenticate accounts"));
  return createHostSessionV3({
    appId: "__APPLICATION_ID__",
    environment: input.site.environment,
    native: input.session as NativeSessionV2 & NativeSessionLifecycleV3,
    bootId: input.bootId,
    signal: input.signal,
    operationId: () => `base:${input.bootId}:${Date.now()}:${++operation}`,
    authProvider: input.site.authProvider ?? {
      validate: unavailable,
      refresh: unavailable,
    },
    beforeRestore: (state) => {
      if (
        mode === "anonymous-only" &&
        (state.accountId !== null || state.phase === "authenticated")
      )
        throw Error(
          "Existing business account requires its real authentication provider",
        );
    },
    digest,
    storage,
    network,
    domains: {
      debug: required<NativeDomainLifecycleV3>("FoundationDebug", lifecycle),
      image: required<NativeDomainLifecycleV3>("FoundationImage", lifecycle),
      storage: required<NativeDomainLifecycleV3>("FoundationFiles", lifecycle),
      network: required<NativeDomainLifecycleV3>(
        "FoundationNetwork",
        lifecycle,
      ),
    },
    createQuery: () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      }),
    settleDebug:
      input.site.settleDebug ??
      (async (_identity, signal) => {
        if (signal.aborted) throw Error("Foundation host disposed");
        // This thin shell creates no JS Debug controllers. Native physical Debug
        // resources still require the real native domain cleanup confirmation.
      }),
  });
}
