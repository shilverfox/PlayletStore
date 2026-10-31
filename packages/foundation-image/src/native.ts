import {
  createImageIdentityCleanup,
  type ImageIdentityBinding,
} from "./identity-cleanup.ts";
import { Image, Platform, NativeModules } from "react-native";
import { ImageService } from "./index.ts";
import type { ImageCacheAdapter } from "./index.ts";
import { ScopedImageLoader } from "./controlled.ts";
import type { NativeImageBridge, ImageOwner } from "./controlled.ts";
export function createScopedNativeImageLoader(
  owner: ImageOwner,
): ScopedImageLoader {
  const module = NativeModules.FoundationImage;
  if (!module || module.protocolVersion !== 1)
    throw Error("unsupported: controlled native image loader");
  const bridge: NativeImageBridge = {
    capabilities: Object.freeze({ ...module.capabilities }),
    setAccount: (input) => module.setAccount(input),
    ...(typeof module.selectIdentity === "function"
      ? {
          selectIdentity: (
            input: Parameters<
              NonNullable<NativeImageBridge["selectIdentity"]>
            >[0],
          ) => module.selectIdentity(input),
        }
      : {}),
    load: (input) => module.load(input),
    cancel: (input) => module.cancel(input),
    query: (input) => module.query(input),
    clear: (input) => module.clear(input),
    release: (input) => module.release(input),
  };
  return new ScopedImageLoader(bridge, owner);
}
/** Public-image adapter only. Native HTTP caches are not isolated by account. */
export function createNativeImageService(): ImageService {
  const android = Platform.OS === "android";
  const adapter: ImageCacheAdapter = {
    capabilities: Object.freeze({
      cancelPreload: android && typeof Image.abortPrefetch === "function",
      queryCache: typeof Image.queryCache === "function",
      clearCache: false,
      privateCache: false,
    }),
    preload(uri) {
      let requestId: number | undefined;
      // RN 0.84 Android source supports callback although its public d.ts omits it.
      const prefetch = Image.prefetch as (
        url: string,
        callback?: (id: number) => void,
      ) => Promise<boolean>;
      const promise = android
        ? prefetch(uri, (id) => {
            requestId = id;
          })
        : prefetch(uri);
      return {
        promise,
        ...(android
          ? {
              cancel: () => {
                if (requestId !== undefined) Image.abortPrefetch?.(requestId);
              },
            }
          : {}),
      };
    },
    ...(Image.queryCache
      ? { queryCache: (uris: string[]) => Image.queryCache!(uris) }
      : {}),
  };
  return new ImageService(adapter);
}

/** Fails closed on pre-B12/Harmony bindings without the complete v2 provider. */
export function createNativeImageIdentityService() {
  const module = NativeModules.FoundationImage as
    | ImageIdentityBinding
    | undefined;
  if (!module) throw Error("E_IMAGE_IDENTITY_UNSUPPORTED");
  return createImageIdentityCleanup(module);
}

/** Public context only. NativeSession independently authorizes every producer;
 * returning an object from this callback never grants resource authority. */
export type NativeImageCurrentV3 = Readonly<{
  protocolVersion: 3;
  identity: Readonly<{
    installation: string;
    appId: string;
    environment: "development" | "staging" | "production";
    accountId: string | null;
    generation: number;
  }>;
  fence: Readonly<{
    installation: string;
    bootId: string;
    realmId: string;
    environment: "development" | "staging" | "production";
    generation: number;
    revision: number;
  }>;
}>;
function imageCurrentV3(value: NativeImageCurrentV3): NativeImageCurrentV3 {
  const exact = (input: object, keys: string[]) =>
    Object.keys(input).sort().join(",") === keys.sort().join(",");
  const id = (input: unknown): input is string =>
    typeof input === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(input);
  const uint = (input: unknown) =>
    typeof input === "number" && Number.isSafeInteger(input) && input >= 0;
  if (
    !value ||
    !exact(value, ["protocolVersion", "identity", "fence"]) ||
    value.protocolVersion !== 3 ||
    !value.identity ||
    !value.fence ||
    !exact(value.identity, [
      "installation",
      "appId",
      "environment",
      "accountId",
      "generation",
    ]) ||
    !exact(value.fence, [
      "installation",
      "bootId",
      "realmId",
      "environment",
      "generation",
      "revision",
    ]) ||
    !id(value.identity.installation) ||
    !id(value.identity.appId) ||
    !["development", "staging", "production"].includes(
      value.identity.environment,
    ) ||
    (value.identity.accountId !== null && !id(value.identity.accountId)) ||
    !uint(value.identity.generation) ||
    !id(value.fence.bootId) ||
    !id(value.fence.realmId) ||
    !uint(value.fence.revision) ||
    value.fence.installation !== value.identity.installation ||
    value.fence.environment !== value.identity.environment ||
    value.fence.generation !== value.identity.generation
  )
    throw Error("E_IMAGE_V3_CURRENT");
  return {
    protocolVersion: 3,
    identity: { ...value.identity },
    fence: { ...value.fence },
  };
}
/** Create one loader per coordinator identity. The callback must read its live
 * Current snapshot; stale loaders reject new-account requests before transport.
 * Ordinary account clearing remains cache clearing, not lifecycle retirement. */
export async function createScopedNativeImageLoaderV3(
  owner: ImageOwner,
  readCurrent: () => NativeImageCurrentV3,
): Promise<ScopedImageLoader> {
  const module = NativeModules.FoundationImage;
  if (!module || typeof module.getLifecycleCapabilitiesV3 !== "function")
    throw Error("E_IMAGE_V3_UNSUPPORTED");
  const capabilities = await module.getLifecycleCapabilitiesV3({
    protocolVersion: 3,
  });
  if (
    !capabilities ||
    capabilities.protocolVersion !== 3 ||
    capabilities.domain !== "image" ||
    capabilities.coverageRetirement !== 1 ||
    capabilities.recoverableCommit !== 1 ||
    capabilities.nativeProducerGate !== true
  )
    throw Error("E_IMAGE_V3_UNSUPPORTED");
  const initial = imageCurrentV3(readCurrent());
  const current = () => {
    const value = imageCurrentV3(readCurrent());
    if (
      value.identity.installation !== initial.identity.installation ||
      value.identity.appId !== initial.identity.appId ||
      value.identity.environment !== initial.identity.environment ||
      value.identity.accountId !== initial.identity.accountId ||
      value.identity.generation !== initial.identity.generation ||
      value.fence.bootId !== initial.fence.bootId ||
      value.fence.realmId !== initial.fence.realmId
    )
      throw Error("E_IMAGE_CANCELLED");
    return value;
  };
  const request = (input: Record<string, unknown>, task: boolean) => {
    const value = current();
    if (
      input.moduleId !== owner.moduleId ||
      input.sessionId !== owner.sessionId ||
      input.appId !== value.identity.appId ||
      input.environment !== value.identity.environment ||
      input.accountId !== value.identity.accountId ||
      input.accountGeneration !== value.identity.generation
    )
      throw Error("E_IMAGE_CANCELLED");
    return {
      protocolVersion: 3,
      current: value,
      ...owner,
      source: input.source,
      privacy: input.privacy,
      width: input.width,
      height: input.height,
      cachePolicy: input.cachePolicy,
      ...(task ? { requestId: input.requestId } : {}),
    };
  };
  const bridge: NativeImageBridge = {
    capabilities: Object.freeze({ ...module.capabilities, ...capabilities }),
    async setAccount(input) {
      const value = current();
      if (
        input.appId !== value.identity.appId ||
        input.environment !== value.identity.environment ||
        input.accountId !== value.identity.accountId ||
        input.generation !== value.identity.generation
      )
        throw Error("E_IMAGE_V3_CURRENT");
      // This configures the existing JS controller only. Actual access remains
      // gated by the live native Scope on each request and publication.
    },
    load: (input) => module.load(request(input, true)),
    query: (input) => module.query(request(input, false)),
    cancel: (input) => module.cancel(input),
    release: (input) => module.release(input),
    clear: (input) =>
      module.clear({
        protocolVersion: 3,
        current: current(),
        ...owner,
        scope: input.scope,
      }),
  };
  return new ScopedImageLoader(bridge, owner, {
    appId: initial.identity.appId,
    environment: initial.identity.environment,
    accountId: initial.identity.accountId,
    generation: initial.identity.generation,
  });
}
