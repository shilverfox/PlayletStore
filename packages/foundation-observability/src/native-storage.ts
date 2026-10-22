import type { ModuleScope } from "../../foundation-core/src/index.ts";
import {
  DiagnosticError,
  Observability,
  type Options,
  type Storage,
} from "./index.ts";
export interface NativeDiagnosticsFiles {
  acquireModuleLock(name: string, timeoutMs: number): Promise<string>;
  releaseModuleLock(token: string): Promise<void>;
  readText(path: string): Promise<string | null>;
  writeTextAtomic(path: string, text: string): Promise<void>;
}
export type NativeStorageOptions = {
  namespace: string;
  maxBytes?: number;
  lockTimeoutMs?: number;
  owner?: ModuleScope;
  onDisposeError?: (error: unknown) => void;
};
/** Match native UTF-8 encoding; malformed surrogate strings are rejected. */
export function utf8Bytes(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const n = text.charCodeAt(i);
    if (n >= 0xd800 && n <= 0xdbff) {
      const next = text.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff))
        throw new DiagnosticError("invalid-unicode");
      count += 4;
    } else if (n >= 0xdc00 && n <= 0xdfff)
      throw new DiagnosticError("invalid-unicode");
    else count += n <= 127 ? 1 : n <= 2047 ? 2 : 3;
  }
  return count;
}
export class NativeDiagnosticsStorage implements Storage {
  readonly path: string;
  private binding: NativeDiagnosticsFiles;
  private token: string;
  private maxBytes: number;
  private queue: Promise<unknown> = Promise.resolve();
  private closing = false;
  private disposal: Promise<void> | null = null;
  private constructor(
    binding: NativeDiagnosticsFiles,
    options: NativeStorageOptions,
    token: string,
  ) {
    this.binding = binding;
    this.token = token;
    this.maxBytes = options.maxBytes ?? 262144;
    this.path = `pointers/observability/${options.namespace}.json`;
  }
  static async open(
    binding: NativeDiagnosticsFiles,
    options: NativeStorageOptions,
  ): Promise<NativeDiagnosticsStorage> {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(options.namespace))
      throw new DiagnosticError("invalid-storage-namespace");
    const max = options.maxBytes ?? 262144,
      timeout = options.lockTimeoutMs ?? 30000;
    if (
      !Number.isSafeInteger(max) ||
      max < 1 ||
      max > 1048576 ||
      !Number.isSafeInteger(timeout) ||
      timeout < 1 ||
      timeout > 60000
    )
      throw new DiagnosticError("invalid-storage-options");
    for (const name of [
      "acquireModuleLock",
      "releaseModuleLock",
      "readText",
      "writeTextAtomic",
    ] as const)
      if (typeof binding?.[name] !== "function")
        throw new DiagnosticError("native-storage-unavailable");
    if (options.owner && !options.onDisposeError)
      throw new DiagnosticError("dispose-error-handler-required");
    if (options.owner?.signal.aborted) throw new DiagnosticError("disposed");
    const token = await binding.acquireModuleLock(
      `foundation-observe-${options.namespace}`,
      timeout,
    );
    if (typeof token !== "string" || !token || token.length > 256)
      throw new DiagnosticError("invalid-lock-token");
    const storage = new NativeDiagnosticsStorage(binding, options, token);
    try {
      await storage.read();
      if (options.owner?.signal.aborted) throw new DiagnosticError("disposed");
      options.owner?.add(() => {
        void storage.dispose().catch((error) => {
          options.onDisposeError!(error);
        });
      });
      return storage;
    } catch (error) {
      try {
        await storage.dispose();
      } catch (releaseError) {
        throw new AggregateError(
          [error, releaseError],
          "Diagnostics initialization and lock release failed",
        );
      }
      throw error;
    }
  }
  private check(text: unknown): asserts text is string {
    if (typeof text !== "string")
      throw new DiagnosticError("invalid-native-text");
    if (utf8Bytes(text) > this.maxBytes)
      throw new DiagnosticError("storage-byte-limit");
  }
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new DiagnosticError("disposed"));
    const result = this.queue.then(work, work);
    this.queue = result.catch(() => {});
    return result;
  }
  read(): Promise<string | null> {
    return this.enqueue(async () => {
      const value = await this.binding.readText(this.path);
      if (value !== null) this.check(value);
      return value;
    });
  }
  writeAtomic(value: string): Promise<void> {
    try {
      this.check(value);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.enqueue(async () => {
      const result = await this.binding.writeTextAtomic(this.path, value);
      if (result !== undefined && result !== null)
        throw new DiagnosticError("invalid-native-write-result");
    });
  }
  dispose(): Promise<void> {
    if (this.disposal) return this.disposal;
    this.closing = true;
    this.disposal = this.queue.then(async () => {
      const result = await this.binding.releaseModuleLock(this.token);
      if (result !== undefined && result !== null)
        throw new DiagnosticError("invalid-native-release-result");
    });
    return this.disposal;
  }
}
/** Factory owns cleanup even when core schema restoration fails after native lock acquisition. */
export async function createNativeObservability(
  options: Omit<Options, "storage"> & {
    binding: NativeDiagnosticsFiles;
    storageOptions: NativeStorageOptions;
  },
) {
  if (
    options.owner &&
    options.storageOptions.owner &&
    options.owner !== options.storageOptions.owner
  )
    throw new DiagnosticError("owner-mismatch");
  const owner = options.owner ?? options.storageOptions.owner;
  if (
    (options.maxBytes ?? 262144) > (options.storageOptions.maxBytes ?? 262144)
  )
    throw new DiagnosticError("storage-capacity-mismatch");
  const storage = await NativeDiagnosticsStorage.open(options.binding, {
    ...options.storageOptions,
    owner,
  });
  try {
    const client = await Observability.create({ ...options, owner, storage });
    return {
      client,
      storage,
      dispose: async () => {
        client.dispose();
        await storage.dispose();
      },
    };
  } catch (error) {
    try {
      await storage.dispose();
    } catch (releaseError) {
      throw new AggregateError(
        [error, releaseError],
        "Diagnostics startup cleanup failed",
      );
    }
    throw error;
  }
}
