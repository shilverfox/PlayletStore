/** Native host operation supported by Android/iOS only; not a Harmony capability. */
export interface NativeReleaseRealmBinding {
  claimReleaseRealm(): Promise<string>;
}
/** Optional ASCII JSON transport for RN bridges that truncate embedded NULs. */
export interface NativeEncodedSecurityBinding {
  executeEncoded?(input: string): Promise<string>;
}
export interface NativeSecurityBinding extends NativeEncodedSecurityBinding {
  read(namespace: string, key: string): Promise<string | null>;
  write(namespace: string, key: string, value: string): Promise<void>;
  delete(namespace: string, key: string): Promise<void>;
  verify(input: {
    algorithm: "ecdsa-p256-sha256";
    payload: string;
    signature: string;
    publicKey: string;
  }): Promise<boolean>;
  sha256(payload: string): Promise<string>;
  inspectFile(handle: string): Promise<{ size: number; sha256: string }>;
}
export interface NativeIntegrityBinding extends NativeEncodedSecurityBinding {
  seal(scope: string, payload: string): Promise<string>;
  verifySeal(scope: string, payload: string, tag: string): Promise<boolean>;
}
/** At-rest state integrity. Keys stay in the platform secure store. */
export function createNativeIntegrity(
  binding: NativeIntegrityBinding,
  scope: string,
) {
  if (!/^[a-f0-9]{64}$/.test(scope)) throw new SecurityError("invalid-scope");
  if (
    !binding ||
    typeof binding.seal !== "function" ||
    typeof binding.verifySeal !== "function"
  )
    throw new SecurityError("capability-unavailable");
  function payload(value: string) {
    if (textBytes(value) > 1048576)
      throw new SecurityError("payload-too-large");
  }
  function tag(value: string) {
    // A 32-byte canonical base64 encoding has two zero padding bits.
    if (
      typeof value !== "string" ||
      !/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/.test(value)
    )
      throw new SecurityError("invalid-seal");
  }
  return {
    seal: async (value: string): Promise<string> => {
      payload(value);
      let result: string;
      try {
        result = await nativeCall(
          binding,
          "seal",
          { scope, payload: value },
          () => binding.seal(scope, value),
        );
      } catch {
        throw new SecurityError("integrity-unavailable");
      }
      tag(result);
      return result;
    },
    verify: async (value: string, seal: string): Promise<boolean> => {
      payload(value);
      tag(seal);
      let result: boolean;
      try {
        result = await nativeCall(
          binding,
          "verifySeal",
          { scope, payload: value, tag: seal },
          () => binding.verifySeal(scope, value, seal),
        );
      } catch {
        throw new SecurityError("integrity-unavailable");
      }
      if (typeof result !== "boolean")
        throw new SecurityError("invalid-verification-result");
      return result;
    },
  };
}
export class SecurityError extends Error {
  readonly code: string;
  readonly cause: unknown;
  constructor(code: string, cause?: unknown) {
    super(`Foundation security ${code}`);
    this.name = "SecurityError";
    this.code = code;
    this.cause = cause;
  }
}
const MAX_ENCODED_FRAME = 6 * 1048576 + 4096;
type EncodedOperation =
  | "read"
  | "write"
  | "delete"
  | "verify"
  | "sha256"
  | "inspectFile"
  | "seal"
  | "verifySeal";
async function nativeCall<T>(
  binding: NativeEncodedSecurityBinding,
  operation: EncodedOperation,
  args: Record<string, unknown>,
  legacy: () => Promise<T>,
): Promise<T> {
  if (binding.executeEncoded === undefined) return legacy();
  if (typeof binding.executeEncoded !== "function")
    throw new SecurityError("capability-unavailable");
  // Escape UTF-16 code units after JSON's own control-character escaping. Only
  // printable ASCII crosses the bridge; native JSON restores the original text.
  const input = JSON.stringify({
    protocolVersion: 1,
    operation,
    arguments: args,
  }).replace(
    /[^\x20-\x7e]/g,
    (unit) => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"),
  );
  if (input.length > MAX_ENCODED_FRAME)
    throw new SecurityError("payload-too-large");
  const raw = await binding.executeEncoded(input);
  if (
    typeof raw !== "string" ||
    raw.length > MAX_ENCODED_FRAME ||
    /[^\x20-\x7e]/.test(raw)
  )
    throw new SecurityError("invalid-native-envelope");
  let result: unknown;
  try {
    result = JSON.parse(raw);
  } catch {
    throw new SecurityError("invalid-native-envelope");
  }
  if (
    !result ||
    typeof result !== "object" ||
    Array.isArray(result) ||
    Object.keys(result).sort().join(",") !== "protocolVersion,value" ||
    (result as { protocolVersion: unknown }).protocolVersion !== 1
  )
    throw new SecurityError("invalid-native-envelope");
  if (
    (operation === "write" || operation === "delete") &&
    (result as { value: unknown }).value !== null
  )
    throw new SecurityError("invalid-native-envelope");
  return (result as { value: T }).value;
}
function segment(value: string): void {
  if (
    typeof value !== "string" ||
    value.length > 128 ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)
  )
    throw new SecurityError("invalid-namespace");
}
function textBytes(text: string): number {
  if (typeof text !== "string") throw new SecurityError("invalid-value");
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff))
        throw new SecurityError("invalid-unicode");
      bytes += 4;
    } else if (code >= 0xdc00 && code <= 0xdfff)
      throw new SecurityError("invalid-unicode");
    else bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : 3;
  }
  return bytes;
}
function base64(value: string, max: number): void {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > max ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      value,
    )
  )
    throw new SecurityError("invalid-base64");
}
function requireMethods(
  binding: NativeSecurityBinding,
  methods: (keyof NativeSecurityBinding)[],
): void {
  if (
    !binding ||
    methods.some((method) => typeof binding[method] !== "function")
  )
    throw new SecurityError("capability-unavailable");
}
export function createSecureStore(
  binding: NativeSecurityBinding,
  namespace: string,
) {
  segment(namespace);
  requireMethods(binding, ["read", "write", "delete"]);
  return {
    read: async (key: string) => {
      segment(key);
      let value: string | null;
      try {
        value = await nativeCall(binding, "read", { namespace, key }, () =>
          binding.read(namespace, key),
        );
      } catch (error) {
        throw new SecurityError("storage", error);
      }
      if (
        value !== null &&
        (typeof value !== "string" || textBytes(value) > 65536)
      )
        throw new SecurityError("invalid-record");
      return value;
    },
    write: async (key: string, value: string) => {
      segment(key);
      if (textBytes(value) > 65536) throw new SecurityError("value-too-large");
      try {
        await nativeCall(binding, "write", { namespace, key, value }, () =>
          binding.write(namespace, key, value),
        );
      } catch (error) {
        throw new SecurityError("storage", error);
      }
    },
    delete: async (key: string) => {
      segment(key);
      try {
        await nativeCall(binding, "delete", { namespace, key }, () =>
          binding.delete(namespace, key),
        );
      } catch (error) {
        throw new SecurityError("storage", error);
      }
    },
  };
}
export type SignedPayload = Readonly<{
  payload: string;
  signature: Readonly<{
    algorithm: "ecdsa-p256-sha256";
    keyId: string;
    value: string;
  }>;
}>;
export function createNativeSignatureVerifier(
  binding: NativeSecurityBinding,
  trustedKeys: Readonly<Record<string, string>>,
) {
  requireMethods(binding, ["verify"]);
  const keys = Object.freeze({ ...trustedKeys });
  for (const [keyId, key] of Object.entries(keys)) {
    segment(keyId);
    base64(key, 256);
    if (
      key.length !== 124 ||
      !key.startsWith("MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE") ||
      !key.endsWith("==")
    )
      throw new SecurityError("invalid-p256-key");
  }
  return {
    verify: async (input: SignedPayload): Promise<boolean> => {
      if (
        input.signature.algorithm !== "ecdsa-p256-sha256" ||
        !Object.hasOwn(keys, input.signature.keyId)
      )
        return false;
      if (textBytes(input.payload) > 1048576)
        throw new SecurityError("payload-too-large");
      base64(input.signature.value, 128);
      const request = {
        algorithm: "ecdsa-p256-sha256",
        payload: input.payload,
        signature: input.signature.value,
        publicKey: keys[input.signature.keyId]!,
      } as const;
      const result = await nativeCall(binding, "verify", request, () =>
        binding.verify(request),
      );
      if (typeof result !== "boolean")
        throw new SecurityError("invalid-verification-result");
      return result;
    },
  };
}
export function createNativeDigest(binding: NativeSecurityBinding) {
  requireMethods(binding, ["sha256"]);
  return async (payload: string) => {
    if (textBytes(payload) > 1048576)
      throw new SecurityError("payload-too-large");
    const result = await nativeCall(binding, "sha256", { payload }, () =>
      binding.sha256(payload),
    );
    if (typeof result !== "string" || !/^[a-f0-9]{64}$/.test(result))
      throw new SecurityError("invalid-digest");
    return result;
  };
}
export function createNativeFileInspector(binding: NativeSecurityBinding) {
  requireMethods(binding, ["inspectFile"]);
  return {
    inspectFile: async (handle: string) => {
      if (
        typeof handle !== "string" ||
        handle.length > 1024 ||
        !handle
          .split("/")
          .every(
            (part) =>
              /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(part) &&
              part !== "." &&
              part !== "..",
          )
      )
        throw new SecurityError("invalid-file-handle");
      const result = await nativeCall(binding, "inspectFile", { handle }, () =>
        binding.inspectFile(handle),
      );
      if (
        !result ||
        !Number.isSafeInteger(result.size) ||
        result.size < 0 ||
        result.size > 512 * 1024 * 1024 ||
        typeof result.sha256 !== "string" ||
        !/^[a-f0-9]{64}$/.test(result.sha256)
      )
        throw new SecurityError("invalid-file-digest");
      return result;
    },
  };
}
