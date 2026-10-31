/** Native wire only. A token or this declaration is not authorization. The
 * consuming binary must configure the actual native Release/Network owners. */
export type ReleaseEnvironmentV3 = "development" | "staging" | "production";
export type ReleaseIdentityV3 = Readonly<{
  installation: string;
  appId: string;
  environment: ReleaseEnvironmentV3;
  accountId: string | null;
  generation: number;
}>;
export type ReleaseFenceV3 = Readonly<{
  installation: string;
  bootId: string;
  realmId: string;
  environment: ReleaseEnvironmentV3;
  generation: number;
  revision: number;
}>;
export type ReleaseCurrentV3 = Readonly<{
  protocolVersion: 3;
  identity: ReleaseIdentityV3;
  fence: ReleaseFenceV3;
}>;
export type ReleaseSignedArtifactV3 = Readonly<{
  manifest: Readonly<{
    schemaVersion: number;
    moduleId: string;
    artifactId: string;
    platform: string;
    engineId: string;
    bundleFormat: string;
    runtimeId: string;
    basePackageFingerprint: string;
    runtimeScope: string;
    files: readonly Readonly<{ path: string; size: number; sha256: string }>[];
  }>;
  signature: Readonly<{ algorithm: string; keyId: string; value: string }>;
}>;
export type ReleaseLaunchV3 = Readonly<{
  scopeKey: string;
  releaseId: string;
  launchId: string;
  generation: number;
  bootId: string;
}>;
export type ReleaseRuntimeV3 = Readonly<{
  protocolVersion: 3;
  runtimeToken: string;
  sessionId: string;
}>;
export type ReleaseFileOperationV3 =
  | "listChildren"
  | "mkdir"
  | "readText"
  | "removeTree"
  | "inspectFile"
  | "fileUrl"
  | "writeTextAtomic"
  | "moveDirectory";
export type ReleaseFileArgsV3<O extends ReleaseFileOperationV3> =
  O extends "moveDirectory"
    ? Readonly<{ source: string; target: string }>
    : O extends "writeTextAtomic"
      ? Readonly<{ path: string; text: string }>
      : Readonly<{ path: string }>;
export type ReleaseFileValueV3<O extends ReleaseFileOperationV3> =
  O extends "listChildren"
    ? ReadonlyArray<Readonly<{ name: string; isDirectory: boolean }>>
    : O extends "readText"
      ? string | null
      : O extends "fileUrl"
        ? string
        : O extends "inspectFile"
          ? Readonly<{ size: number; sha256: string }>
          : null;
export interface NativeReleaseSessionBindingV3 {
  openReleaseRuntimeV3(
    input: Readonly<{ protocolVersion: 3; current: ReleaseCurrentV3 }>,
  ): Promise<ReleaseRuntimeV3>;
  /** Negative close works after retirement. Resolves only after native physical drain. */
  closeReleaseRuntimeV3(
    input: Readonly<{ protocolVersion: 3; runtimeToken: string }>,
  ): Promise<
    Readonly<{ protocolVersion: 3; runtimeToken: string; status: "closed" }>
  >;
  /** Null borrows no JS lease: native acquires its own exact module/rc scope lock.
   * Historical reads do not grant current runtime compatibility or execution. */
  releaseModuleFileV3<O extends ReleaseFileOperationV3>(
    input: Readonly<{
      protocolVersion: 3;
      runtimeToken: string;
      current: ReleaseCurrentV3;
      moduleLockToken: string | null;
      operation: O;
      args: ReleaseFileArgsV3<O>;
    }>,
  ): Promise<Readonly<{ protocolVersion: 3; value: ReleaseFileValueV3<O> }>>;
  receiveReleaseTransferV3(
    input: Readonly<{
      protocolVersion: 3;
      runtimeToken: string;
      current: ReleaseCurrentV3;
      moduleLockToken: string;
      stage: string;
      artifact: ReleaseSignedArtifactV3;
      filePath: string;
      transferHandle: string;
    }>,
  ): Promise<Readonly<{ protocolVersion: 3; size: number; sha256: string }>>;
  /** Synchronous on the calling JS runtime. Native validates actual bytes,
   * Current, exact Boot launch, and a one-use execution admission. */
  evaluateReleaseScriptV3(
    input: Readonly<{
      protocolVersion: 3;
      runtimeToken: string;
      current: ReleaseCurrentV3;
      moduleLockToken: string | null;
      launch: ReleaseLaunchV3;
      namespace: string;
      moduleId: string;
      artifactId: string;
      relativePath: string;
    }>,
  ): boolean;
}
export interface NativeReleaseNetworkBindingV3 {
  downloadReleaseV3(
    input: Readonly<{
      protocolVersion: 3;
      runtimeToken: string;
      current: ReleaseCurrentV3;
      requestId: string;
      taskId: string;
      artifact: ReleaseSignedArtifactV3;
      filePath: string;
      grant: Readonly<{
        url: string;
        headers: Readonly<{ Authorization: string }>;
      }>;
    }>,
  ): Promise<
    Readonly<{
      requestId: string;
      handle: string;
      size: number;
      sha256: string;
    }>
  >;
  /** Missing task UUID is not proof of settlement. Uses captured native tasks
   * or a closed-and-drained runtime fact; never Promise/Future completion alone. */
  cancelAndDrainReleaseTaskV3(
    input: Readonly<{
      protocolVersion: 3;
      runtimeToken: string;
      taskId: string;
    }>,
  ): Promise<
    Readonly<{ protocolVersion: 3; taskId: string; status: "settled" }>
  >;
}
