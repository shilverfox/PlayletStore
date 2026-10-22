/**
 * B15b reviewed lifecycle-core documentation snapshot. TYPES ONLY; no provider.
 * Root accepted core choices; A/I peer review converged. Storage exact wire and
 * producer subcontracts/budgets remain proposals, NOT complete v3 capabilities.
 * Conceptual authority: ../tasks/session-identity-retention-v3-contract.md.
 * Existing runtime/native/Host remain unchanged and frozen during B15a acceptance.
 * All objects have EXACT own keys; union branches reject other-branch keys.
 * Native must implement runtime validation: TS types do not provide it.
 */
export type Id = string; // /^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/; no trim/coercion.
export type PathSegment = string; // /^[A-Za-z0-9][A-Za-z0-9._-]*$/, <=256.
export type NativePath = string; // Native-derived relative safe path, never JS authority.
export type Digest = string; // Exactly 64 lower-case hexadecimal characters.
export type UInt = number; // Safe integer >=0; rejects boolean, NaN, infinity.
export type Watermark = number; // Safe integer >=-1; -1 allowed ONLY here.
export type Environment = "development" | "staging" | "production";
export type Domain = "debug" | "image" | "storage" | "network";
export type DomainMap<T> = { debug: T; image: T; storage: T; network: T };
export type Identity = Readonly<{
  installation: Id;
  appId: Id; // Must match real compiled binary ID, never trust JS config alone.
  environment: Environment;
  accountId: Id | null; // Preserve actual native/fenced-v2 ASCII scope.
  generation: UInt; // Includes first anonymous generation 0.
}>;
export type Fence = Readonly<{
  installation: Id;
  bootId: Id;
  realmId: Id;
  environment: Environment;
  generation: UInt;
  revision: UInt;
}>;
export type PublicSession = Readonly<{
  fence: Fence;
  accountId: Id | null;
  phase: "anonymous" | "authenticated" | "transitioning" | "blocked";
  cleanupPending: boolean;
  expiresAt: UInt | null;
}>; // Exact existing v2 public shape; no lifecycle fields added here.
export type Credentials = Readonly<{
  accessToken: string;
  refreshToken?: string; // Absent and present are distinct credential targets.
  expiresAt: UInt; // Same native token bounds/expiry checks as Session v2.
}>;
/** Approved limits, bytes of ACTUAL serialized/encrypted representations.
 * This is a declarative contract, not executable budget enforcement. */
export type MigrationBudgetLimits = Readonly<{
  compositePrepareBytes: 4194304; // 4MiB, NEW purpose only.
  metadataBytes: 65536; // 64KiB, excludes the two base64 candidate fields.
  transactionDiskBytes: 16777216; // 16MiB whole transaction peak, including temps.
  sessionWalBytes: 2097152; // Existing ordinary B15a WAL unchanged.
  sessionCandidateBytes: 1048576; // Existing Session active cipher unchanged.
}>;

/** Only ready anonymous/authenticated; cleanupPending=false, unexpired if auth.
 * identity matches public state, generation == fence.generation. */
export type CurrentV3 = Readonly<{
  protocolVersion: 3;
  identity: Identity;
  fence: Fence;
}>;
/** Transitioning after native cleanup ACK; candidate is NOT an active Current.
 * identity generation == currentFence.generation, ticket is exact live pending. */
export type CandidateContextV3 = Readonly<{
  protocolVersion: 3;
  identity: Identity;
  currentFence: Fence;
  transitionTicket: Id;
}>;
/** May be transitioning/blocked; exact native cleanupPrevious is authoritative.
 * previousIdentity.generation < currentFence.generation. Never extends Current. */
export type PendingCleanupV3 = Readonly<{
  protocolVersion: 3;
  previousIdentity: Identity;
  currentFence: Fence;
  cleanupTicket: Id;
}>;

export type LifecycleCapabilitiesV3 = Readonly<{
  protocolVersion: 3;
  coverageRetirement: 1;
  recoverableCommit: 1;
  nativeProducerGate: true;
  nativeCandidateBinding: true;
  nativeCleanupConfirmation: true;
  storageNativeLease: true;
  publicSessionProtocol: 2;
}>;
export type DomainCapabilitiesV3 = Readonly<{
  protocolVersion: 3;
  domain: Domain;
  coverageRetirement: 1;
  recoverableCommit: 1;
  nativeProducerGate: true;
}>;
export type Coverage = Readonly<{
  coverageId: Id; // Native random UUID, installation/domain/environment bound.
  startGeneration: UInt;
  retiredThrough: Watermark; // Initially startGeneration-1; monotonic.
}>;
export type Enrollment = Readonly<{
  coverageId: Id;
  environment: Environment;
  startGeneration: UInt;
}>;

export type EnsureLifecycleRequestV3 = Readonly<{
  protocolVersion: 3;
  operationId: Id;
  fence: Fence; // Post-single-attach fence, not a second attach/state peek.
}>;
type EnsureBase = EnsureLifecycleRequestV3 & Readonly<{ state: PublicSession }>;
export type EnsureLifecycleReplyV3 =
  | (EnsureBase &
      Readonly<{
        status: "ready";
        enrollment: DomainMap<Enrollment>; // All four, no partial readiness.
      }>)
  | (EnsureBase &
      Readonly<{
        status: "blocked";
        reason: "migration-required" | "recovery-required" | "capacity";
        domains: readonly Domain[]; // Unique 1..4, not a success authorization.
      }>);

export type PrepareCandidateRequestV3 = CandidateContextV3 &
  Readonly<{
    operationId: Id;
    credentials: Credentials | null; // null iff accountId=null. NEVER receipt/log.
  }>;
export type PrepareCandidateReplyV3 = CandidateContextV3 &
  Readonly<{
    operationId: Id;
    status: "prepared";
  }>;
export type AdmitIdentityRequestV3 =
  | Readonly<{
      protocolVersion: 3;
      domain: Domain;
      target: "current";
      current: CurrentV3;
    }>
  | Readonly<{
      protocolVersion: 3;
      domain: Domain;
      target: "candidate";
      candidate: CandidateContextV3;
    }>;
export type AdmitIdentityReplyV3 = AdmitIdentityRequestV3 &
  Readonly<{
    status: "admitted";
    coverageId: Id;
    headRevision: UInt;
  }>; // No empty resource row, epoch, namespace or business producer created.

export type CleanupBasis = "physical" | "covered-empty" | "retired-range";
export type DomainCleanupRequestV3 = PendingCleanupV3 &
  Readonly<{ domain: Domain }>;
type CleanupBase = DomainCleanupRequestV3 &
  Readonly<{
    coverageId: Id;
    headRevision: UInt;
  }>;
export type DomainCleanupReplyV3 =
  | (CleanupBase &
      Readonly<{
        status: "completed";
        basis: CleanupBasis;
      }>)
  | (CleanupBase &
      Readonly<{
        status: "pending" | "restart-required";
        basis: null;
      }>);

/** Local Query evidence is required by shared coordinator, NOT a native fifth
 * proof. Native can check association, cannot prove a JS QueryClient was cleared.
 * old-realm-settled requires real cancel+clear+settled; cold-realm-absent means
 * this genuinely new JS realm has no old Query heap. Never infer from timeout. */
export type QuerySettlementV3 = Readonly<{
  realmId: Id;
  cleanupTicket: Id;
  previousIdentity: Identity;
  status: "settled";
  mode: "old-realm-settled" | "cold-realm-absent";
}>;
export type AcknowledgeCleanupRequestV3 = PendingCleanupV3 &
  Readonly<{
    operationId: Id;
    query: QuerySettlementV3;
  }>; // Deliberately NO JS domain array/receipt/true booleans as authority.
export type NativeConfirmation = Readonly<{
  coverageId: Id;
  headRevision: UInt;
  basis: CleanupBasis;
}>;
export type AcknowledgeCleanupReplyV3 = PendingCleanupV3 &
  Readonly<{
    operationId: Id;
    status: "acknowledged";
    state: PublicSession; // Native ACK public revision advances normally.
    confirmations: DomainMap<NativeConfirmation>;
  }>;

/** Receipt query restores exact historical result, NOT live/current authority.
 * operationId namespace is shared with v2 and rejects cross-kind reuse. */
export type LifecycleOperationQueryV3 = Readonly<{
  protocolVersion: 3;
  bootId: Id;
  environment: Environment;
  operationId: Id;
}>;
export type LifecycleOperationReplyV3 = LifecycleOperationQueryV3 &
  Readonly<{
    status: "recorded" | "not-recorded";
    result:
      | EnsureLifecycleReplyV3
      | PrepareCandidateReplyV3
      | AcknowledgeCleanupReplyV3
      | null;
  }>; // recorded iff result nonnull, result.operationId matches input.

/** Range observation deliberately has NO target account/owner/namespace. */
export type InspectRetiredRequestV3 = Readonly<{
  protocolVersion: 3;
  domain: Domain;
  fence: Fence;
  generation: UInt;
}>;
export type InspectRetiredReplyV3 = InspectRetiredRequestV3 &
  Readonly<{
    status: "retired-covered";
    coverageId: Id;
    startGeneration: UInt;
    retiredThrough: Watermark;
  }>; // Never accepted as a domain Session confirmation or owner clear receipt.
export type CompactRequestV3 = Readonly<{
  protocolVersion: 3;
  domain: Domain;
  fence: Fence;
}>;
export type CompactReplyV3 = CompactRequestV3 &
  Readonly<{
    status: "completed" | "deferred";
    coverageId: Id;
    retiredThrough: Watermark;
    liveRecords: UInt;
    legacyRecords: UInt;
    headRevision: UInt;
  }>;

/** Types describe future native methods only, not a fake NativeModules binding.
 * Existing v2 attach/execute/inspect/getCapabilities remain exact v2 methods. */
export interface SessionLifecycleMethodsV3 {
  getLifecycleCapabilitiesV3(input: {
    protocolVersion: 3;
  }): Promise<LifecycleCapabilitiesV3>;
  ensureLifecycleV3(
    input: EnsureLifecycleRequestV3,
  ): Promise<EnsureLifecycleReplyV3>;
  prepareCandidateV3(
    input: PrepareCandidateRequestV3,
  ): Promise<PrepareCandidateReplyV3>;
  acknowledgeCleanupV3(
    input: AcknowledgeCleanupRequestV3,
  ): Promise<AcknowledgeCleanupReplyV3>;
  inspectLifecycleOperationV3(
    input: LifecycleOperationQueryV3,
  ): Promise<LifecycleOperationReplyV3>;
}
export interface DomainLifecycleMethodsV3 {
  getLifecycleCapabilitiesV3(input: {
    protocolVersion: 3;
  }): Promise<DomainCapabilitiesV3>;
  admitIdentityV3(input: AdmitIdentityRequestV3): Promise<AdmitIdentityReplyV3>;
  beginIdentityCleanupV3(
    input: DomainCleanupRequestV3,
  ): Promise<DomainCleanupReplyV3>;
  completeIdentityCleanupV3(
    input: DomainCleanupRequestV3,
  ): Promise<DomainCleanupReplyV3>;
  inspectRetiredIdentityV3(
    input: InspectRetiredRequestV3,
  ): Promise<InspectRetiredReplyV3>;
  compactIdentityMetadataV3(input: CompactRequestV3): Promise<CompactReplyV3>;
}

/** Unlike Current, target may be a retained historical identity. Native validates
 * currentFence then exact original mapping/owner/digest. Pruned => zero I/O. */
export type ClearHandoffRequestV3 = Readonly<{
  protocolVersion: 3;
  currentFence: Fence;
  targetIdentity: Identity;
  debugSessionId: PathSegment;
  moduleId: PathSegment;
  namespace: NativePath;
  owner: DebugOwner;
  digest: Digest;
}>;
export type ClearHandoffReplyV3 = ClearHandoffRequestV3 &
  Readonly<{ status: "cleared" }>;

// Native Storage: whole transaction owns its OS lock; NEVER wrap with the old
// ScopedStorage generic flock. No caller-supplied root/path/epoch/backup path.
export type StorageOpenRequestV3 = CurrentV3 &
  Readonly<{ moduleId: PathSegment }>;
export type StorageLease = Readonly<{
  leaseId: Id;
  identity: Identity;
  moduleId: PathSegment;
  accountEpoch: Id;
}>;
/** Root accepted bounded lease derivation principle. This native-private MAC
 * input does not replace live-state/retirement/manifest authorization. */
export type StorageLeaseBindingPrivate = Readonly<{
  formatVersion: 1;
  purpose: "storage-lease-v3";
  identity: Identity;
  moduleId: PathSegment;
  accountEpoch: Id;
  bootId: Id;
  realmId: Id;
}>; // Intentionally excludes revision; every operation separately checks fresh fence.
export type StorageOpenReplyV3 = StorageOpenRequestV3 &
  StorageLease &
  Readonly<{
    status: "opened";
    coverageId: Id;
    headRevision: UInt;
  }>;
export type StorageOperationV3 = CurrentV3 & Readonly<{ leaseId: Id }>;
export type StorageReadReplyV3 = StorageOperationV3 &
  Readonly<{
    status: "read";
    revision: UInt;
    data: string | null; // Canonical UTF-8 JSON text, null=never created, not JSON null.
  }>;
export type StorageWriteRequestV3 = StorageOperationV3 &
  Readonly<{
    operationId: Id;
    expectedRevision: UInt;
    data: string; // Strict bounded JSON; all schema migration publishes through CAS.
  }>;
export type StorageWriteReplyV3 = StorageOperationV3 &
  Readonly<{
    operationId: Id;
    status: "committed";
    revision: UInt;
  }>;
export type StorageWriteQueryV3 = StorageOperationV3 &
  Readonly<{ operationId: Id }>;
export type StorageWriteQueryReplyV3 = StorageWriteQueryV3 &
  Readonly<{
    status: "committed" | "pending";
    revision: UInt | null; // committed iff nonnull; missing/pruned=E_HISTORY_PRUNED.
  }>;
export interface StorageMethodsV3 extends DomainLifecycleMethodsV3 {
  openStorageLeaseV3(input: StorageOpenRequestV3): Promise<StorageOpenReplyV3>;
  readStorageV3(input: StorageOperationV3): Promise<StorageReadReplyV3>;
  writeStorageAtomicV3(
    input: StorageWriteRequestV3,
  ): Promise<StorageWriteReplyV3>;
  inspectStorageWriteV3(
    input: StorageWriteQueryV3,
  ): Promise<StorageWriteQueryReplyV3>;
  clearStorageIdentityV3(
    input: DomainCleanupRequestV3,
  ): Promise<DomainCleanupReplyV3>;
}

// Internal protected schema, NOT exposed as JS arbitrary write objects.
export type Candidate = Readonly<{ ticket: Id; identity: Identity }>;
export type CandidateAuthorization = Readonly<{
  ticket: Id;
  identity: Identity;
  credentialCommitment: string; // Native keyed, private; not exported digest/receipt.
  admitted: Partial<DomainMap<Id>>; // coverageIds, one bounded current pending slot.
}>;
export type MigrationTransaction = Readonly<{
  id: Id;
  phase: "preparing" | "publishing";
  sourceDigests: Partial<DomainMap<Digest>>;
  targetDigests: Partial<DomainMap<Digest>>;
  completedDomains: readonly Domain[]; // unique <=4.
  legacyNetworkAsset: LegacyNetworkAssetReference | null;
}>;
export type SessionLifecycleV3 = Readonly<{
  formatVersion: 3;
  producerClosedThrough: Watermark;
  enrollment: Partial<DomainMap<Enrollment>>;
  candidates: readonly Candidate[]; // <=4, no duplicates; unresolved refs pinned.
  candidateAuthorization: CandidateAuthorization | null; // <=1 current pending.
  cleanupConfirmation: null | Readonly<{
    ticket: Id;
    previous: Identity;
    domains: Partial<DomainMap<NativeConfirmation>>;
  }>;
  migration: MigrationTransaction | null; // <=1.
}>;
export type TransitionIntent =
  | "restore"
  | "switch"
  | "logout"
  | "expire"
  | "revoke";
export type AndroidTransitionPending = Readonly<{
  kind: "transition";
  ticket: Id;
  ownerBoot: Id;
  ownerRealm: Id;
  cleanupPrevious: PublicSession;
  acknowledged: boolean;
  intent: TransitionIntent;
}>;
export type AndroidRefreshPending = Readonly<{
  kind: "refresh";
  ticket: Id;
  ownerBoot: Id;
  ownerRealm: Id;
  deadline: UInt;
}>;
export type IOSTransitionPending = Readonly<{
  ticket: Id;
  intent: TransitionIntent;
  cleanupPrevious: PublicSession;
  acked: boolean;
  bootId: Id;
  realmId: Id;
}>;
export type IOSRefreshPending = Readonly<{
  ticket: Id;
  deadline: UInt;
  bootId: Id;
  realmId: Id;
}>;
export type LegacySessionReceiptEntry = Readonly<{
  requestHash: Digest;
  receipt: Readonly<{
    operationId: Id;
    status: "committed" | "rejected";
    code:
      | "OK"
      | "STALE_FENCE"
      | "STORAGE_UNAVAILABLE"
      | "CLEANUP_REQUIRED"
      | "EXPIRED"
      | "CANCELLED";
    state: PublicSession;
    ticket: Id | null;
  }>;
  cleanupPrevious?: PublicSession;
}>;
export type LifecycleReceiptEntry = Readonly<{
  operationId: Id;
  requestCommitment: string; // Private keyed when request contains credentials.
  result:
    | EnsureLifecycleReplyV3
    | PrepareCandidateReplyV3
    | AcknowledgeCleanupReplyV3;
}>;
type EmbeddedHeadsV3 = Readonly<{
  lifecycle: SessionLifecycleV3;
  debugHead: Extract<DomainHeadV3, { domain: "debug" }>;
  networkHead: Extract<DomainHeadV3, { domain: "network" }>;
  lifecycleReceipts: readonly LifecycleReceiptEntry[]; // Shared bytes/receipt budget.
}>;
/** Explicit new branches; no missing-field defaults upgrading schema2 in place.
 * Public v2 remains unchanged; old exact loaders reject these new branches. */
export type AndroidSessionPayloadV3 = EmbeddedHeadsV3 &
  Readonly<{
    schema: 3;
    state: PublicSession;
    credentials: Credentials | null;
    pending: AndroidTransitionPending | AndroidRefreshPending | null;
    receipts: readonly LegacySessionReceiptEntry[];
  }>;
export type IOSSessionPayloadV3 = EmbeddedHeadsV3 &
  Readonly<{
    formatVersion: 3;
    fence: Fence;
    phase: PublicSession["phase"];
    accountId: Id | null;
    expiresAt: UInt | null;
    credentials: Credentials | null;
    pending: IOSTransitionPending | null;
    refresh: IOSRefreshPending | null;
    receipts: Readonly<Record<Id, LegacySessionReceiptEntry>>;
    order: readonly Id[]; // Exactly the receipt keys, unique and existing bounds.
  }>;
export type DebugOwner = Readonly<{ moduleId: Id; sessionId: Id }>;
export type Repair = Readonly<{
  journal: NativePath;
  stage: NativePath;
  target: NativePath;
  quarantine: NativePath;
}>;
export type PrivateHandoff = Readonly<{
  link: string; // Private encrypted only; <=16384, existing trusted-link validation.
  digest: Digest;
  expiresAt: UInt;
}>;
export type DebugOwnedSessionV2 = Readonly<{
  debugSessionId: PathSegment;
  moduleId: PathSegment;
  namespace: NativePath; // exactly debug/<debugSessionId>/<moduleId>.
  owner: DebugOwner;
  creatorRealmId: Id;
  executionRealmId: Id | null;
  stages: readonly NativePath[]; // <=256, unique and validated ownership.
  repairs: readonly Repair[]; // <=256, unique journal, references registered stage.
  handoff: PrivateHandoff | null;
}>;
export type HandoffEscrowV2 = PrivateHandoff &
  Readonly<{
    sourceIdentity: Identity;
    targetGeneration: UInt;
    restoreTicket: Id;
    eligibleIdentity: Identity | null;
    debugSessionId: PathSegment;
    moduleId: PathSegment;
    namespace: NativePath;
  }>;
export type DebugPayload = Readonly<{
  sessions: readonly DebugOwnedSessionV2[];
}>; // <=64.
export type ImagePayload = Readonly<{
  namespace: NativePath;
  temporaryFiles: readonly NativePath[]; // <=256.
}>;
export type StoragePayload = Readonly<{
  accountEpoch: Id;
  scopes: readonly Readonly<{ moduleId: PathSegment; path: NativePath }>[]; // <=4096.
  writes: readonly Readonly<{
    id: Id;
    moduleId: PathSegment;
    temp: NativePath;
    target: NativePath;
    backup: NativePath | null;
  }>[]; // <=64, includes pending cleanup/atomic migration plans until recovered.
}>;
/** Native-owned logical scope file; schema migrations mutate only data through
 * the lease CAS. This is not a caller-replaceable authority envelope. */
export type StorageScopeEnvelopeV3 = Readonly<{
  formatVersion: 3;
  identity: Identity;
  moduleId: PathSegment;
  accountEpoch: Id;
  revision: UInt;
  data: string; // Bounded JSON text, may contain business schemaVersion.
  recentOperations: readonly Readonly<{
    operationId: Id;
    expectedRevision: UInt;
    committedRevision: UInt;
    dataDigest: Digest;
  }>[]; // Byte-bounded completed cache; unresolved writes remain head-pinned.
}>;
export type Empty = Readonly<Record<string, never>>;
type Resource<P> = Readonly<{
  identity: Identity;
  status: "prepared" | "retiring" | "completed";
  payload: P;
}>;
type LegacyResource<P> = Resource<P> &
  Readonly<{
    sourceVersion: 2;
    sourceDigest: Digest;
  }>;
type Head<D extends Domain, P, R> = Readonly<{
  formatVersion: 3;
  domain: D;
  installation: Id;
  appId: Id;
  revision: UInt; // Private head revision, NOT SessionFence.revision.
  environments: Partial<Record<Environment, Coverage>>; // <=3 fixed slots.
  live: readonly Resource<P>[]; // <=256 plus actual serialized-byte budget.
  legacy: readonly LegacyResource<P>[]; // <=256, verified v2 unresolved mappings.
  references: R;
}>;
export type DomainHeadV3 =
  | Head<
      "debug",
      DebugPayload,
      Readonly<{ handoffEscrow: HandoffEscrowV2 | null }>
    >
  | Head<"image", ImagePayload, Readonly<{ selection: Identity | null }>>
  | Head<"storage", StoragePayload, Empty>
  | Head<
      "network",
      Empty,
      Readonly<{
        legacyNegative: LegacyNetworkAssetReference | null;
      }>
    >;

// One immutable legacy negative asset per installation, NEVER append or prune
// from new v3 identities. Root accepted preserving existing <=12000 hashes.
export type CommitFloor = Readonly<{ version: UInt; digest: Digest }>;
export type AndroidSourceFloors = Readonly<{
  platform: "android";
  network: CommitFloor | null;
  debug: CommitFloor | null;
  commit: CommitFloor | null;
}>;
export type IOSSourceFloors = Readonly<{
  platform: "ios";
  sessionProtected: Readonly<{
    formatVersion: 1;
    version: UInt;
    digest: Digest;
    transactionId: Id;
  }> | null;
  sessionFileAnchor: Readonly<{
    payload: Readonly<{
      formatVersion: 2;
      installation: Id;
      revision: UInt;
      digest: Digest;
      phase: "committed";
    }>;
    tag: string; // Exact existing native HMAC base64, verified before migration.
  }>; // An active source Session cipher always requires its valid existing anchor.
}>; // Full stable native anchor records, not just version/digest projections.
export type LegacyNetworkSource = Readonly<{
  sourceVersion: 2;
  sourceSessionCipherHash: Digest;
  sourceSetDigest: Digest; // Existing retirementDigest, preserves original order.
  sourceCount: UInt; // <=12000, unique hashes, exact equality to asset keys length.
  sourceFloors: AndroidSourceFloors | IOSSourceFloors;
}>;
export type LegacyNetworkAssetReference = LegacyNetworkSource &
  Readonly<{
    formatVersion: 1;
    purpose: "network-legacy-negative-v3";
    installation: Id;
    appId: Id;
    domain: "network";
    assetId: Id;
    cipherHash: Digest; // Hash of exact immutable encrypted asset bytes.
  }>;
export type LegacyNetworkAssetPlaintext = LegacyNetworkSource &
  Readonly<{
    formatVersion: 1;
    purpose: "network-legacy-negative-v3";
    installation: Id;
    appId: Id;
    domain: "network";
    assetId: Id;
    keys: readonly Digest[]; // Original validated set/order; NEVER future inserts.
  }>;
export type FloorName =
  | "network"
  | "debug"
  | "commit"
  | "session-protected"
  | "session-file-anchor";
export type FloorChange<N extends FloorName = FloorName> = Readonly<{
  name: N;
  before: CommitFloor | null;
  after: CommitFloor | null;
}>;
export type AndroidSessionFloorChanges = readonly [
  FloorChange<"network">,
  FloorChange<"debug">,
  FloorChange<"commit"> & Readonly<{ after: CommitFloor }>,
];
export type IOSSessionFloorChanges = readonly [
  FloorChange<"session-protected"> & Readonly<{ after: CommitFloor }>,
  FloorChange<"session-file-anchor"> &
    Readonly<{ before: CommitFloor; after: CommitFloor }>,
];
/** NEW purpose, not a silent increase of B15a's 2MiB WAL. Root approved 4MiB
 * whole prepare / 64KiB metadata / 16MiB disk peak. Both exact encrypted
 * candidates must be durable here before asset or protected-floor publication. */
type NetworkLegacyMigrationPrepareBase = Readonly<{
  formatVersion: 1;
  purpose: "session-v3-network-legacy-migration";
  transactionId: Id;
  sessionTransactionId: Id; // Native-preallocated exact nested Session WAL ID.
  installation: Id;
  appId: Id;
  domain: "session";
  assetReference: LegacyNetworkAssetReference;
  assetCandidateCipher: string; // Strict canonical base64, exact hash matches ref.
  sessionCandidateHash: Digest;
  sessionCandidateCipher: string; // Exact original bytes, never re-encrypt on replay.
}>;
export type NetworkLegacyMigrationPrepare = NetworkLegacyMigrationPrepareBase &
  (
    | Readonly<{
        source: LegacyNetworkSource &
          Readonly<{ sourceFloors: AndroidSourceFloors }>;
        sessionFloors: AndroidSessionFloorChanges;
      }>
    | Readonly<{
        source: LegacyNetworkSource &
          Readonly<{ sourceFloors: IOSSourceFloors }>;
        sessionFloors: IOSSessionFloorChanges;
      }>
  ); // Exact platform tuple; no JS/dynamic floor selection or order.
/** Fixed native filename/purpose, private regular file, not generic Files API.
 * Cipher decrypts exactly NetworkLegacyMigrationPrepare; AAD fixes the purpose,
 * installation/app/domain/transaction before any payload field is trusted. */
export type NetworkLegacyMigrationEnvelope = Readonly<{
  formatVersion: 1;
  transactionId: Id;
  cipher: string; // Canonical base64 of authenticated encrypted prepare bytes.
}>;

/** Bridge rejects, not additions to the existing v2 SessionReceipt.code enum.
 * Unknown/cancelled response NEVER authorizes replacement operations/false ACK. */
export type LifecycleBridgeErrorV3 =
  | "E_LIFECYCLE_V3_REQUIRED"
  | "E_LIFECYCLE_UNSUPPORTED"
  | "E_INVALID_REQUEST"
  | "E_STALE_FENCE"
  | "E_CANDIDATE_MISMATCH"
  | "E_CLEANUP_REQUIRED"
  | "E_MIGRATION_REQUIRED"
  | "E_RECOVERY_REQUIRED"
  | "E_IDENTITY_METADATA_CAPACITY"
  | "E_HISTORY_PRUNED"
  | "E_RESTART_REQUIRED"
  | "E_OUTCOME_UNKNOWN"
  | "E_STORAGE_CAS_CONFLICT"
  | "E_MANAGED_PATH"
  | "E_IDENTITY_RETIRED";
