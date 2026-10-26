import { validateFilePath } from "./index.ts";
import type { FileAdapter, FileRecord } from "./index.ts";
export interface NativeFileBinding {
  writeBase64(path: string, value: string): Promise<void>;
  readBase64(path: string): Promise<string>;
  remove(path: string): Promise<void>;
  commit(temp: string, target: string): Promise<void>;
  list(prefix: string): Promise<FileRecord[]>;
  freeBytes(): Promise<number>;
}
/** Common existing installer/OS-lock bridge, separate from FileService's
 * bounded small-file adapter. Internal cleanup remains native-policy guarded. */
export interface NativeInstallationFileBinding extends NativeFileBinding {
  clearDebugNamespace(namespace: string): Promise<void>;
  listChildren(path: string): Promise<NativeFileChildRecord[]>;
  acquireModuleLock(name: string, timeoutMs: number): Promise<string>;
  releaseModuleLock(token: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  removeTree(path: string): Promise<void>;
  moveDirectory(source: string, destination: string): Promise<void>;
  readText(path: string): Promise<string | null>;
  writeTextAtomic(path: string, text: string): Promise<void>;
  fileUrl(path: string): Promise<string>;
}
export type NativeFileChildRecord = { name: string; isDirectory: boolean };
export type NativeFileInfo = { size: number; sha256: string };
/** Harmony provides this on Files; Android/iOS currently provide it through
 * FoundationSecurity. Compose the actual inspector instead of claiming parity. */
export interface NativeFileInspectionBinding {
  inspectFile(path: string): Promise<NativeFileInfo>;
}
const alphabet =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function encodeBytes(bytes: Uint8Array): string {
  let result = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!,
      b = bytes[i + 1] ?? 0,
      c = bytes[i + 2] ?? 0;
    const n = (a << 16) | (b << 8) | c;
    result +=
      alphabet[(n >>> 18) & 63]! +
      alphabet[(n >>> 12) & 63]! +
      (i + 1 < bytes.length ? alphabet[(n >>> 6) & 63] : "=") +
      (i + 2 < bytes.length ? alphabet[n & 63] : "=");
  }
  return result;
}
export function decodeBytes(value: string): Uint8Array {
  if (
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      value,
    )
  )
    throw new Error("Invalid base64");
  const result = new Uint8Array(
    (value.length / 4) * 3 -
      (value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0),
  );
  let offset = 0;
  for (let i = 0; i < value.length; i += 4) {
    const n =
      (alphabet.indexOf(value[i]!) << 18) |
      (alphabet.indexOf(value[i + 1]!) << 12) |
      ((value[i + 2] === "=" ? 0 : alphabet.indexOf(value[i + 2]!)) << 6) |
      (value[i + 3] === "=" ? 0 : alphabet.indexOf(value[i + 3]!));
    for (const shift of [16, 8, 0])
      if (offset < result.length) result[offset++] = (n >>> shift) & 255;
  }
  return result;
}
/** Bounded small-file bridge. Large transfers need controlled URI/native task APIs. */
export function createNativeFileAdapter(
  binding: NativeFileBinding,
): FileAdapter {
  for (const method of [
    "writeBase64",
    "readBase64",
    "remove",
    "commit",
    "list",
    "freeBytes",
  ] as const)
    if (typeof binding?.[method] !== "function")
      throw new Error("Native file binding unavailable");
  return {
    write: async (path, bytes) => {
      validateFilePath(path);
      if (bytes.length > 1048576) throw new Error("Small-file limit");
      await binding.writeBase64(path, encodeBytes(bytes));
    },
    read: async (path) => {
      validateFilePath(path);
      const value = await binding.readBase64(path);
      if (typeof value !== "string" || value.length > 1398104)
        throw new Error("Invalid or oversized native data");
      const bytes = decodeBytes(value);
      if (bytes.length > 1048576) throw new Error("Small-file limit");
      return bytes;
    },
    remove: async (path) => {
      validateFilePath(path);
      await binding.remove(path);
    },
    commit: async (temp, target) => {
      validateFilePath(temp);
      validateFilePath(target);
      await binding.commit(temp, target);
    },
    list: async (prefix) => {
      validateFilePath(prefix);
      const records = await binding.list(prefix);
      for (const record of records) {
        validateFilePath(record.path);
        if (
          !record.path.startsWith(prefix + "/") ||
          !Number.isSafeInteger(record.size) ||
          record.size < 0
        )
          throw new Error("Invalid native inventory");
      }
      return records;
    },
    freeBytes: async () => {
      const bytes = await binding.freeBytes();
      if (!Number.isFinite(bytes) || bytes < 0)
        throw new Error("Invalid free space");
      return bytes;
    },
  };
}
