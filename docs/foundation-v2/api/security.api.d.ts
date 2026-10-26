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
    inspectFile(handle: string): Promise<{
        size: number;
        sha256: string;
    }>;
}
export interface NativeIntegrityBinding extends NativeEncodedSecurityBinding {
    seal(scope: string, payload: string): Promise<string>;
    verifySeal(scope: string, payload: string, tag: string): Promise<boolean>;
}
/** At-rest state integrity. Keys stay in the platform secure store. */
export declare function createNativeIntegrity(binding: NativeIntegrityBinding, scope: string): {
    seal: (value: string) => Promise<string>;
    verify: (value: string, seal: string) => Promise<boolean>;
};
export declare class SecurityError extends Error {
    readonly code: string;
    readonly cause: unknown;
    constructor(code: string, cause?: unknown);
}
export declare function createSecureStore(binding: NativeSecurityBinding, namespace: string): {
    read: (key: string) => Promise<string | null>;
    write: (key: string, value: string) => Promise<void>;
    delete: (key: string) => Promise<void>;
};
export type SignedPayload = Readonly<{
    payload: string;
    signature: Readonly<{
        algorithm: "ecdsa-p256-sha256";
        keyId: string;
        value: string;
    }>;
}>;
export declare function createNativeSignatureVerifier(binding: NativeSecurityBinding, trustedKeys: Readonly<Record<string, string>>): {
    verify: (input: SignedPayload) => Promise<boolean>;
};
export declare function createNativeDigest(binding: NativeSecurityBinding): (payload: string) => Promise<string>;
export declare function createNativeFileInspector(binding: NativeSecurityBinding): {
    inspectFile: (handle: string) => Promise<{
        size: number;
        sha256: string;
    }>;
};
