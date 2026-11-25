export type ImageState = "idle" | "loading" | "loaded" | "error" | "disposed";
export {
  ControlledImage,
  type ControlledImagePolicy,
  type ControlledImageProps,
} from "./ControlledImage.tsx";
export { ScopedImageLoader, validateImageRequest } from "./controlled.ts";
export type {
  ImageAccount,
  ControlledImageSource,
  ImageRequest,
  ImageOwner,
  ImageToken,
  ImageBinding,
  NativeImageBridge,
} from "./controlled.ts";
export type ResourceScope = {
  signal: AbortSignal;
  add(release: () => void): () => void;
};
export class ImageLoadController {
  private generation = 0;
  private status: ImageState = "idle";
  private notify: (state: ImageState) => void;
  constructor(notify: (state: ImageState) => void = () => {}) {
    this.notify = notify;
  }
  get state() {
    return this.status;
  }
  begin(): number {
    if (this.status === "disposed") throw Error("Image disposed");
    this.generation++;
    this.status = "loading";
    this.notify(this.status);
    return this.generation;
  }
  complete(generation: number, success: boolean): boolean {
    if (generation !== this.generation || this.status !== "loading")
      return false;
    this.status = success ? "loaded" : "error";
    this.notify(this.status);
    return true;
  }
  dispose() {
    if (this.status === "disposed") return;
    this.generation++;
    this.status = "disposed";
    this.notify(this.status);
  }
}
export type CacheLocation = "memory" | "disk" | "disk/memory";
export type ImageCacheAdapter = {
  capabilities: Readonly<{
    cancelPreload: boolean;
    queryCache: boolean;
    clearCache: boolean;
    privateCache: false;
  }>;
  preload: (uri: string) => { promise: Promise<boolean>; cancel?: () => void };
  queryCache?: (uris: string[]) => Promise<Record<string, CacheLocation>>;
  clearCache?: () => Promise<void>;
};
/** Public remote images only; file access requires the future controlled-file adapter. */
export function validatePublicImageUri(uri: unknown): string {
  if (typeof uri !== "string" || !uri || uri !== uri.trim())
    throw Error("Invalid image URL");
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    throw Error("Invalid image URL");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw Error(
      "Only public HTTP images without embedded credentials are supported",
    );
  return uri;
}
export class ImageService {
  private adapter: ImageCacheAdapter;
  constructor(adapter: ImageCacheAdapter) {
    this.adapter = adapter;
  }
  get capabilities() {
    return this.adapter.capabilities;
  }
  preload(uri: string, scope: ResourceScope): Promise<boolean> {
    try {
      validatePublicImageUri(uri);
    } catch (error) {
      return Promise.reject(error);
    }
    if (scope.signal.aborted)
      return Promise.reject(Error("Image preload cancelled"));
    return new Promise((resolve, reject) => {
      let done = false;
      let request: ReturnType<ImageCacheAdapter["preload"]> | undefined;
      let release: (() => void) | undefined;
      const cleanup = () => {
        scope.signal.removeEventListener("abort", cancel);
        release?.();
      };
      const finish = (error: unknown, result?: boolean) => {
        if (done) return;
        done = true;
        cleanup();
        if (error) reject(error);
        else resolve(result ?? false);
      };
      const cancel = () => {
        if (done) return;
        finish(Error("Image preload cancelled"));
        try {
          request?.cancel?.();
        } catch {
          /* JS cancellation still has a single terminal outcome. */
        }
      };
      scope.signal.addEventListener("abort", cancel, { once: true });
      release = scope.add(cancel);
      try {
        request = this.adapter.preload(uri);
        request.promise.then(
          (value) => finish(null, value),
          (error) => finish(error || Error("Image preload failed")),
        );
      } catch (error) {
        finish(error);
      }
    });
  }
  queryCache(uris: string[]): Promise<Record<string, CacheLocation>> {
    if (!this.adapter.capabilities.queryCache || !this.adapter.queryCache)
      return Promise.reject(Error("unsupported: queryCache"));
    return this.adapter.queryCache(uris);
  }
  clearCache(): Promise<void> {
    if (!this.adapter.capabilities.clearCache || !this.adapter.clearCache)
      return Promise.reject(Error("unsupported: clearCache"));
    return this.adapter.clearCache();
  }
}
