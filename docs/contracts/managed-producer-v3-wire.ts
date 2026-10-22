/** B15b managed Debug + Network producer PROPOSAL, not frozen/implemented.
 * No native provider or loader is created by these types. Frozen lifecycle core
 * is imported by type only; operation UUID limits follow the approved supplement.
 * Every object exact-keys. All authority/permits are native issued and verified.
 */
import type {
  CurrentV3,
  Digest,
  Id,
  NativePath,
  PathSegment,
  UInt,
} from "./session-lifecycle-v3-wire.js";

export type OwnerV3 = Readonly<{ moduleId: Id; sessionId: Id }>;
export type NativeTaskPermitV3 = Readonly<{
  issuerRealm: Id;
  ordinal: UInt;
  token: Id; // Native issued identity/owner/context binding; not JS requestId.
}>;
export type CoveragePairV3 = Readonly<{ debug: Id; network: Id }>;
export type ArtifactIdV3 = string; // /^sha256:[a-f0-9]{64}$/.
export type ArtifactFileV3 = Readonly<{
  path: string; // Safe inventory-relative path, never absolute/URL or parent climb.
  size: UInt;
  sha256: Digest;
}>;
export type DebugScopeV3 = Readonly<{
  debugSessionId: PathSegment;
  moduleId: PathSegment;
  namespace: NativePath; // Exactly debug/<debugSessionId>/<moduleId>.
  owner: OwnerV3;
}>;
export type DebugCurrentV3 = Readonly<{
  current: CurrentV3;
  coverage: CoveragePairV3;
  scope: DebugScopeV3;
}>;
export type PermitKindV3 =
  | "debug-scope"
  | "debug-attempt"
  | "debug-transaction"
  | "debug-artifact"
  | "debug-stage"
  | "debug-repair"
  | "debug-execution";
/** Opaque issued permit + native monotonic ordinal, not an arbitrary JS UUID.
 * MAC is insufficient alone: current/native registry/retirement must also match.
 * Ordinals never reused. Persist exact context/kind and protected prunedThrough;
 * this reference is not a replayable one-shot execution grant. */
export type PermitRefV3<K extends PermitKindV3 = PermitKindV3> = Readonly<{
  kind: K;
  permitId: Id;
  ordinal: UInt;
}>;
export type RegisterDebugScopeRequestV3 = DebugCurrentV3 &
  Readonly<{
    protocolVersion: 3;
    expiresAt: UInt;
  }>;
export type RegisterDebugScopeReplyV3 = RegisterDebugScopeRequestV3 &
  Readonly<{
    status: "registered";
    permit: PermitRefV3<"debug-scope">;
  }>;
export type RegisterDebugArtifactRequestV3 = DebugCurrentV3 &
  Readonly<{
    protocolVersion: 3;
    scopePermit: PermitRefV3<"debug-scope">;
    signedArtifactText: string; // Exact bounded envelope, shared signature checks remain.
    artifactBaseUrl: string; // Private, native stores URL; no public diagnostics/logs.
  }>;
export type RegisterDebugArtifactReplyV3 = DebugCurrentV3 &
  Readonly<{
    protocolVersion: 3;
    scopePermit: PermitRefV3<"debug-scope">;
    artifactId: ArtifactIdV3;
    inventoryDigest: Digest;
    status: "registered";
    permit: PermitRefV3<"debug-artifact">;
  }>; // Registration is identity/IO authority, NOT native compiled-trust attestation.

export type StageRequestV3 = DebugCurrentV3 &
  Readonly<{
    protocolVersion: 3;
    scopePermit: PermitRefV3<"debug-scope">;
    artifactPermit: PermitRefV3<"debug-artifact">;
    transactionPermit: PermitRefV3<"debug-transaction">;
  }>;
export type StageReplyV3 = StageRequestV3 &
  Readonly<{
    status: "created";
    permit: PermitRefV3<"debug-stage">;
    stageId: Id; // Native generated, no JS arbitrary mkdir/stage path.
  }>;
export type DebugStageCurrentV3 = StageRequestV3 &
  Readonly<{
    stagePermit: PermitRefV3<"debug-stage">;
  }>;
export type DebugDownloadRequestV3 = DebugStageCurrentV3 &
  Readonly<{
    taskPermit: NativeTaskPermitV3;
    requestId: Id;
    taskId: Id;
    file: string; // Exact registered inventory relative path; URL derived natively.
  }>; // No destinationHandle/URL/Authorization injection from JS.
export type DebugDownloadReplyV3 = DebugDownloadRequestV3 &
  Readonly<{
    status: "downloaded";
    size: UInt;
    sha256: Digest;
  }>;
export type DebugDownloadProgressV3 = DebugDownloadRequestV3 &
  Readonly<{
    status: "progress";
    direction: "download";
    transferredBytes: UInt;
    totalBytes: UInt;
    progressSequence: UInt;
  }>; // Native publication gate; paths/private URL/token absent.
export type CancelDebugTransferRequestV3 = Readonly<{
  protocolVersion: 3;
  taskPermit: NativeTaskPermitV3;
  issuedCurrent: CurrentV3;
  owner: OwnerV3;
}>; // Release-only issued context, never requestId lookup or fresh-ready auth.
export type CancelDebugTransferReplyV3 = CancelDebugTransferRequestV3 &
  Readonly<{
    status: "cancelled" | "already-terminal";
  }>; // Captured exact Task + barrier, never delayed cancel by reusable owner alone.
export type InspectStageFileRequestV3 = DebugStageCurrentV3 &
  Readonly<{ file: string }>;
export type InspectStageFileReplyV3 = InspectStageFileRequestV3 &
  Readonly<{
    status: "inspected";
    size: UInt;
    sha256: Digest;
  }>;
export type WriteStageManifestReplyV3 = DebugStageCurrentV3 &
  Readonly<{ status: "written" }>;
// Native writes the already-registered exact artifact envelope, not caller text.
export type DiscardStageReplyV3 = DebugStageCurrentV3 &
  Readonly<{ status: "discarded" }>;

export type ModuleTransactionOpenV3 = DebugCurrentV3 &
  Readonly<{
    protocolVersion: 3;
    scopePermit: PermitRefV3<"debug-scope">;
    timeoutMs: UInt;
  }>;
export type ModuleTransactionOpenReplyV3 = ModuleTransactionOpenV3 &
  Readonly<{
    status: "opened";
    transactionPermit: PermitRefV3<"debug-transaction">;
  }>; // Actual native-held foundation-modules OS lock, not a generic JS lock token.
export type ModuleTransactionCurrentV3 = DebugCurrentV3 &
  Readonly<{
    protocolVersion: 3;
    scopePermit: PermitRefV3<"debug-scope">;
    transactionPermit: PermitRefV3<"debug-transaction">;
  }>;
export type ModuleTransactionCloseV3 = Readonly<{
  protocolVersion: 3;
  transactionPermit: PermitRefV3<"debug-transaction">;
  openedCurrent: CurrentV3; // Compare to exact issued owner, NOT current-ready auth.
  scope: DebugScopeV3;
}>; // Release-only: works after identity change/abort; grants no new I/O/ACK.
export type ModuleTransactionCloseReplyV3 = ModuleTransactionCloseV3 &
  Readonly<{
    status: "closed";
  }>;
export type DebugPointerV3 = Readonly<{
  generation: UInt;
  current: ArtifactIdV3 | null;
  previous: ArtifactIdV3 | null;
  candidate: ArtifactIdV3 | null;
  launching: ArtifactIdV3 | null;
  failures?: Readonly<Record<ArtifactIdV3, UInt>>;
  blocked?: readonly ArtifactIdV3[];
  launchStartedAt?: UInt;
}>;
export type PointerReadRequestV3 = ModuleTransactionCurrentV3;
export type PointerReadReplyV3 = PointerReadRequestV3 &
  Readonly<{
    status: "read";
    pointer: DebugPointerV3 | null;
  }>;
export type PointerWriteRequestV3 = PointerReadRequestV3 &
  Readonly<{
    expectedGeneration: UInt;
    pointer: DebugPointerV3;
  }>;
export type PointerWriteReplyV3 = PointerWriteRequestV3 &
  Readonly<{ status: "written" }>;
export type ArtifactMetadataReadRequestV3 = DebugCurrentV3 &
  Readonly<{
    protocolVersion: 3;
    scopePermit: PermitRefV3<"debug-scope">;
    artifactPermit: PermitRefV3<"debug-artifact">;
    metadata: "signed-artifact" | "federation-manifest";
  }>;
export type ArtifactMetadataReadReplyV3 = ArtifactMetadataReadRequestV3 &
  Readonly<{
    status: "read";
    text: string; // Only the two exact metadata files, never JS/chunk arbitrary readText.
  }>;

export type RegisterRepairRequestV3 = DebugStageCurrentV3;
export type RegisterRepairReplyV3 = RegisterRepairRequestV3 &
  Readonly<{
    status: "registered";
    permit: PermitRefV3<"debug-repair">;
    repairId: Id;
  }>; // Native derives journal/stage/target/quarantine from exact owned inventory.
export type RepairCurrentV3 = DebugStageCurrentV3 &
  Readonly<{
    repairPermit: PermitRefV3<"debug-repair">;
  }>;
export type RepairStepV3 =
  | "inspect"
  | "prepare"
  | "isolate"
  | "publish"
  | "finalize"
  | "recover";
export type RepairStepRequestV3 = RepairCurrentV3 &
  Readonly<{ step: RepairStepV3 }>;
export type RepairStepReplyV3 = RepairStepRequestV3 &
  Readonly<{
    status: "pending" | "completed";
    phase: "registered" | "prepared" | "isolated" | "published" | "completed";
  }>; // Each actual I/O re-enters native gate; no caller-selected rename/delete paths.

export type BeginManualAttemptRequestV3 = DebugCurrentV3 &
  Readonly<{
    protocolVersion: 3;
    scopePermit: PermitRefV3<"debug-scope">;
  }>;
export type BeginManualAttemptReplyV3 = BeginManualAttemptRequestV3 &
  Readonly<{
    status: "created";
    attemptPermit: PermitRefV3<"debug-attempt">;
  }>;
export type ExecutionAttemptV3 =
  | Readonly<{
      kind: "manual";
      attemptPermit: PermitRefV3<"debug-attempt">;
    }>
  | Readonly<{
      kind: "os-delivery";
      deliveryToken: Id;
      claimId: Id;
      logicalAttemptId: Id; // Exactly deliveryToken; native verifies active claim/boundary.
    }>;
export type PrepareExecutionRequestV3 = DebugCurrentV3 &
  Readonly<{
    protocolVersion: 3;
    scopePermit: PermitRefV3<"debug-scope">;
    artifactPermit: PermitRefV3<"debug-artifact">;
    launchGeneration: UInt; // Actual installer/native launch authority must match.
    logicalAttempt: ExecutionAttemptV3;
  }>;
export type PrepareExecutionReplyV3 = PrepareExecutionRequestV3 &
  Readonly<{
    status: "prepared";
    permit: PermitRefV3<"debug-execution">;
  }>; // Preparation is NOT first execution grant.
export type ExecutionLocatorRequestV3 = PrepareExecutionRequestV3 &
  Readonly<{
    executionPermit: PermitRefV3<"debug-execution">;
  }>;
export type ExecutionLocatorReplyV3 = ExecutionLocatorRequestV3 &
  Readonly<{
    status: "located";
    locator: string; // Opaque native loader scheme; NEVER bare file:// fallback.
  }>;
/** Native internal loader input, NOT a JS-callable consume-then-fileUrl bridge.
 * Real evaluator/loader must atomically consume exact root grant itself. */
export type LoaderConsumeV3 = Readonly<{
  protocolVersion: 3;
  locator: string;
  loadKind: "root" | "chunk";
  file: string; // Exact registered inventory item, never fetchRemote fallback.
}>;
export type LoaderConsumeResultV3 =
  | Readonly<{ status: "first-root-grant"; executionOrdinal: UInt }>
  | Readonly<{ status: "same-execution-chunk"; executionOrdinal: UInt }>
  | Readonly<{
      status: "no-grant";
      reason: "already-consumed" | "retired" | "unknown";
    }>;

export interface ManagedDebugProducerMethodsV3 {
  registerDebugScopeV3(
    input: RegisterDebugScopeRequestV3,
  ): Promise<RegisterDebugScopeReplyV3>;
  registerDebugArtifactV3(
    input: RegisterDebugArtifactRequestV3,
  ): Promise<RegisterDebugArtifactReplyV3>;
  beginManualDebugAttemptV3(
    input: BeginManualAttemptRequestV3,
  ): Promise<BeginManualAttemptReplyV3>;
  openDebugModuleTransactionV3(
    input: ModuleTransactionOpenV3,
  ): Promise<ModuleTransactionOpenReplyV3>;
  closeDebugModuleTransactionV3(
    input: ModuleTransactionCloseV3,
  ): Promise<ModuleTransactionCloseReplyV3>;
  readDebugPointerV3(input: PointerReadRequestV3): Promise<PointerReadReplyV3>;
  writeDebugPointerV3(
    input: PointerWriteRequestV3,
  ): Promise<PointerWriteReplyV3>;
  readDebugArtifactMetadataV3(
    input: ArtifactMetadataReadRequestV3,
  ): Promise<ArtifactMetadataReadReplyV3>;
  createDebugStageV3(input: StageRequestV3): Promise<StageReplyV3>;
  downloadDebugFileV3(
    input: DebugDownloadRequestV3,
  ): Promise<DebugDownloadReplyV3>;
  cancelDebugTransferV3(
    input: CancelDebugTransferRequestV3,
  ): Promise<CancelDebugTransferReplyV3>;
  inspectDebugStageFileV3(
    input: InspectStageFileRequestV3,
  ): Promise<InspectStageFileReplyV3>;
  writeDebugStageManifestV3(
    input: DebugStageCurrentV3,
  ): Promise<WriteStageManifestReplyV3>;
  discardDebugStageV3(input: DebugStageCurrentV3): Promise<DiscardStageReplyV3>;
  registerDebugRepairV3(
    input: RegisterRepairRequestV3,
  ): Promise<RegisterRepairReplyV3>;
  advanceDebugRepairV3(input: RepairStepRequestV3): Promise<RepairStepReplyV3>;
  prepareDebugExecutionV3(
    input: PrepareExecutionRequestV3,
  ): Promise<PrepareExecutionReplyV3>;
  executionLocatorV3(
    input: ExecutionLocatorRequestV3,
  ): Promise<ExecutionLocatorReplyV3>;
}

export type FencedNetworkRequestV3 = Readonly<{
  protocolVersion: 3;
  taskPermit: NativeTaskPermitV3;
  current: CurrentV3;
  networkCoverageId: Id;
  owner: OwnerV3;
  requestId: Id;
  taskId: Id;
  authentication: "native-session" | "none";
  url: string;
  method: string;
  headers: Readonly<Record<string, string>>; // Any case Authorization is rejected.
  body?: string;
  maxResponseBytes: UInt;
}>;
export type FencedNetworkReplyV3 = Readonly<{
  protocolVersion: 3;
  taskPermit: NativeTaskPermitV3;
  current: CurrentV3;
  networkCoverageId: Id;
  owner: OwnerV3;
  requestId: Id;
  taskId: Id;
  status: UInt; // HTTP 100..599, native checks full fence at actual publication.
  headers: Readonly<Record<string, string>>;
  bodyText: string;
}>;
export type ManagedUploadSourceV3 = Readonly<{
  kind: "debug-stage-file";
  debug: DebugStageCurrentV3;
  file: string;
}>; // Other domain exports need their own frozen native permit, no raw sourceHandle.
export type PrepareManagedTaskRequestV3 = Readonly<{
  protocolVersion: 3;
  current: CurrentV3;
  networkCoverageId: Id;
  owner: OwnerV3;
  requestId: Id;
  taskId: Id;
  context:
    | Readonly<{ kind: "request" }>
    | Readonly<{
        kind: "debug-download";
        stage: DebugStageCurrentV3;
        file: string;
      }>
    | Readonly<{ kind: "debug-upload"; source: ManagedUploadSourceV3 }>;
}>;
export type PrepareManagedTaskReplyV3 = PrepareManagedTaskRequestV3 &
  Readonly<{
    status: "prepared";
    taskPermit: NativeTaskPermitV3;
  }>; // No socket/temp yet; unknown prepare reply cannot dispatch without permit.
export type FencedUploadRequestV3 = Omit<
  FencedNetworkRequestV3,
  "body" | "method"
> &
  Readonly<{
    method: "POST" | "PUT" | "PATCH";
    source: ManagedUploadSourceV3;
    expectedSize: UInt;
    expectedSha256: Digest;
    maxBytes: UInt;
    contentType: string;
  }>;
export type FencedUploadReplyV3 = FencedNetworkReplyV3 &
  Readonly<{
    size: UInt;
    sha256: Digest;
  }>;
export type NetworkTaskCurrentV3 = Readonly<{
  protocolVersion: 3;
  taskPermit: NativeTaskPermitV3;
  current: CurrentV3;
  networkCoverageId: Id;
  owner: OwnerV3;
  requestId: Id;
  taskId: Id;
}>;
export type CancelManagedTaskRequestV3 = CancelDebugTransferRequestV3;
export type NetworkTaskProgressV3 = NetworkTaskCurrentV3 &
  Readonly<{
    direction: "upload";
    transferredBytes: UInt;
    totalBytes: UInt;
    progressSequence: UInt;
  }>;
export interface ManagedNetworkMethodsV3 {
  prepareManagedTaskV3(
    input: PrepareManagedTaskRequestV3,
  ): Promise<PrepareManagedTaskReplyV3>;
  requestFencedV3(input: FencedNetworkRequestV3): Promise<FencedNetworkReplyV3>;
  uploadFencedV3(input: FencedUploadRequestV3): Promise<FencedUploadReplyV3>;
  cancelFencedV3(
    input: CancelManagedTaskRequestV3,
  ): Promise<
    CancelManagedTaskRequestV3 &
      Readonly<{ status: "cancelled" | "already-terminal" }>
  >;
}

/** Public control-plane purpose is independent from Session/managed permits.
 * Fixed native build policy determines allowed origin/route/method; owner label
 * is never authorization. This does NOT add native release-signature validation. */
export type PublicTransportPurposeV3 =
  | "configuration-control"
  | "upgrade-control"
  | "release-control";
export type PublicTransportOpenV3 = Readonly<{
  protocolVersion: 3;
  bootId: Id;
  realmId: Id;
  purpose: PublicTransportPurposeV3;
}>;
export type PublicTransportPermitV3 = Readonly<{
  permitId: Id;
  policyId: Id; // Compiled native origin/route/method + credential provider map.
}>;
export type PublicTransportOpenReplyV3 = PublicTransportOpenV3 &
  Readonly<{
    status: "opened";
    permit: PublicTransportPermitV3;
  }>;
export type PublicControlRequestV3 = PublicTransportOpenV3 &
  Readonly<{
    permit: PublicTransportPermitV3;
    requestId: Id;
    routeId: Id; // Native compiled route template, never arbitrary URL/path.
    parameters: Readonly<Record<string, string>>; // Exact compiled route schema.
    authentication: "none" | "public-purpose";
  }>; // No Session identity/native-session, arbitrary headers/body/destination.
export type PublicControlReplyV3 = PublicTransportOpenV3 &
  Readonly<{
    permit: PublicTransportPermitV3;
    requestId: Id;
    routeId: Id;
    status: UInt;
    headers: Readonly<Record<string, string>>;
    bodyText: string;
  }>;
export interface PublicControlTransportMethodsV3 {
  openPublicTransportV3(
    input: PublicTransportOpenV3,
  ): Promise<PublicTransportOpenReplyV3>;
  requestPublicControlV3(
    input: PublicControlRequestV3,
  ): Promise<PublicControlReplyV3>;
}

/** Native private bounded producer registry proposal. Not JS write authority.
 * All real in-flight/unknown/execution pins retained; bytes budgets still need
 * A/I freeze before capability. Count ceiling alone is not an allocation promise. */
export type ProducerPermitHeadV3 = Readonly<{
  formatVersion: 3;
  installation: Id;
  appId: Id;
  issuedThrough: UInt;
  prunedThrough: UInt;
  records: readonly Readonly<{
    ordinal: UInt;
    kind: PermitKindV3;
    scope: DebugScopeV3;
    currentIdentity: CurrentV3["identity"];
    bootId: Id;
    realmId: Id;
    coverage: CoveragePairV3;
    expiresAt: UInt;
    state: "active" | "consumed" | "retiring" | "unknown" | "completed";
    contextDigest: Digest; // Native canonical binding, NOT a JS-attested digest.
  }>[];
}>;
