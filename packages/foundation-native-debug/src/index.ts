import {
  ModuleScope,
  type ScopeIdentity,
} from "../../foundation-core/src/index.ts";
export type DebugOwnerRequest = ScopeIdentity & { requestId: string };
export type DebugCapabilities = {
  internalHost: boolean;
  scan: boolean;
  reload: boolean;
  cameraPermission: string;
};
export interface NativeDebugBinding {
  getCapabilities(): Promise<DebugCapabilities>;
  scan(request: DebugOwnerRequest): Promise<string>;
  reload(request: DebugOwnerRequest): Promise<{ accepted: true }>;
  cancel(request: DebugOwnerRequest): Promise<boolean>;
  cancelScope(owner: ScopeIdentity): Promise<number>;
}
export class NativeDebugError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "NativeDebugError";
    this.code = code;
  }
}
let sequence = 0;
/** Native QR data is untrusted. Pass it directly to DebugSessionController.open. */
export function createNativeDebug(
  binding: NativeDebugBinding,
  owner: ModuleScope,
) {
  const identity = owner.identity;
  for (const value of Object.values(identity))
    if (!value || value.length > 256 || /[\x00-\x1f]/.test(value))
      throw new NativeDebugError("E_INVALID_OWNER");
  let disposed = false;
  const tasks = new ModuleScope(identity);
  const quiet = (work: () => Promise<unknown>) => {
    try {
      void work().catch(() => {});
    } catch {}
  };
  const release = owner.add(() => {
    disposed = true;
    tasks.dispose();
    quiet(() => binding.cancelScope(identity));
  });
  async function capabilities(): Promise<DebugCapabilities> {
    if (disposed || owner.signal.aborted)
      throw new NativeDebugError("E_CANCELLED");
    const c = await binding.getCapabilities();
    if (
      !c ||
      typeof c.internalHost !== "boolean" ||
      typeof c.scan !== "boolean" ||
      typeof c.reload !== "boolean" ||
      typeof c.cameraPermission !== "string"
    )
      throw new NativeDebugError("E_PROTOCOL");
    return Object.freeze({ ...c });
  }
  async function run<T>(
    kind: "scan" | "reload",
    call: (r: DebugOwnerRequest) => Promise<T>,
    options: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<T> {
    if (disposed) throw new NativeDebugError("E_CANCELLED");
    return tasks.run(async (signal) => {
      const c = await capabilities();
      if (signal.aborted) throw new NativeDebugError("E_CANCELLED");
      if (!c.internalHost) throw new NativeDebugError("E_NOT_INTERNAL");
      if (!c[kind]) throw new NativeDebugError("E_UNAVAILABLE");
      const request = {
        ...identity,
        requestId: `debug-${Date.now()}-${++sequence}`,
      };
      const cancel = () => quiet(() => binding.cancel(request));
      signal.addEventListener("abort", cancel, { once: true });
      try {
        return await call(request);
      } catch (error) {
        // Do not retain native messages: they may contain a scanned session URL.
        const code =
          error &&
          typeof error === "object" &&
          "code" in error &&
          typeof error.code === "string" &&
          /^E_[A-Z_]+$/.test(error.code)
            ? error.code
            : "E_NATIVE";
        throw new NativeDebugError(code);
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    }, options);
  }
  return {
    capabilities,
    scan(options: { signal?: AbortSignal; timeoutMs?: number } = {}) {
      return run(
        "scan",
        async (request) => {
          const value = await binding.scan(request);
          if (
            typeof value !== "string" ||
            !value.length ||
            value.length > 16384
          )
            throw new NativeDebugError("E_PROTOCOL");
          return value;
        },
        { timeoutMs: 120000, ...options },
      );
    },
    reload(options: { signal?: AbortSignal; timeoutMs?: number } = {}) {
      return run(
        "reload",
        async (request) => {
          const result = await binding.reload(request);
          if (result?.accepted !== true)
            throw new NativeDebugError("E_PROTOCOL");
          return result;
        },
        { timeoutMs: 5000, ...options },
      );
    },
    dispose: release,
  };
}
