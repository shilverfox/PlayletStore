export interface NativeSecurityBinding {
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
export interface NativeIntegrityBinding {
  seal(scope: string, payload: string): Promise<string>;
  verifySeal(scope: string, payload: string, tag: string): Promise<boolean>;
}
/** At-rest state integrity. Keys stay in the platform secure store. */
export function createNativeIntegrity(binding: NativeIntegrityBinding, scope: string) {
  if (!/^[a-f0-9]{64}$/.test(scope)) throw new SecurityError("invalid-scope");
  if (!binding || typeof binding.seal !== "function" || typeof binding.verifySeal !== "function")
    throw new SecurityError("capability-unavailable");
  function payload(value: string) {
    if (textBytes(value) > 1048576) throw new SecurityError("payload-too-large");
  }
  function tag(value: string) {
    // A 32-byte canonical base64 encoding has two zero padding bits.
    if (typeof value !== "string" || !/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/.test(value))
      throw new SecurityError("invalid-seal");
  }
  return {
    seal: async (value: string): Promise<string> => {
      payload(value);
      let result: string;
      try { result = await binding.seal(scope, value); }
      catch { throw new SecurityError("integrity-unavailable"); }
      tag(result);
      return result;
    },
    verify: async (value: string, seal: string): Promise<boolean> => {
      payload(value);
      tag(seal);
      let result: boolean;
      try { result = await binding.verifySeal(scope, value, seal); }
      catch { throw new SecurityError("integrity-unavailable"); }
      if (typeof result !== "boolean") throw new SecurityError("invalid-verification-result");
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
        value = await binding.read(namespace, key);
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
        await binding.write(namespace, key, value);
      } catch (error) {
        throw new SecurityError("storage", error);
      }
    },
    delete: async (key: string) => {
      segment(key);
      try {
        await binding.delete(namespace, key);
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
      const result = await binding.verify({
        algorithm: "ecdsa-p256-sha256",
        payload: input.payload,
        signature: input.signature.value,
        publicKey: keys[input.signature.keyId]!,
      });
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
    const result = await binding.sha256(payload);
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
      const result = await binding.inspectFile(handle);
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
