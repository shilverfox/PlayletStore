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
