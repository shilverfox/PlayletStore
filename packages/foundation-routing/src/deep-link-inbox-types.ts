/** C05 v1 wire. This describes a required native provider, not an implementation.
 * Private links and delivery receipts must never be sent to public diagnostics. */
export type DeepLinkIdentity = Readonly<{
  installation: string;
  appId: string;
  environment: "development" | "staging" | "production";
  accountId: string | null;
  generation: number;
}>;
export type DeepLinkFence = Readonly<{
  installation: string;
  bootId: string;
  realmId: string;
  environment: string;
  generation: number;
  revision: number;
}>;
export type DeepLinkOwner = Readonly<{ moduleId: string; sessionId: string }>;
export type DeepLinkCurrent = Readonly<{
  protocolVersion: 1;
  identity: DeepLinkIdentity;
  fence: DeepLinkFence;
  owner: DeepLinkOwner;
}>;
export type DeepLinkCapabilities = Readonly<{
  protocolVersion: 1;
  nativeDeliveryTokens: true;
  durableInbox: true;
  sessionFence: true;
  durableHandoffBinding: true;
  durableExecutionBoundary: true;
}>;
export type DeepLinkReference = Readonly<{
  deliveryToken: string;
  claimId: string;
}>;
/** logicalAttemptId is exactly deliveryToken, not an additional attempt index. */
export type DeepLinkAttempt = DeepLinkReference &
  Readonly<{ logicalAttemptId: string }>;
export type DeepLinkClaim = DeepLinkCurrent &
  DeepLinkReference &
  Readonly<{ receivedAt: number; expiresAt: number; link: string }>;
export type DeepLinkDeliveryClaim = DeepLinkCurrent &
  DeepLinkAttempt &
  Readonly<{ receivedAt: number; expiresAt: number }>;
export type DeepLinkScope = Readonly<{
  debugSessionId: string;
  moduleId: string;
  namespace: string;
}>;
export type DeepLinkHandoff = DeepLinkScope &
  Readonly<{ link: string; digest: string; expiresAt: number }>;
export type DeepLinkExecutionBoundary = DeepLinkCurrent &
  DeepLinkAttempt &
  DeepLinkScope &
  Readonly<{ boundaryId: string }>;
export type DeepLinkOutcome =
  | "module-ready"
  | "rejected"
  | "cancelled"
  | "outcome-unknown";
export type DeepLinkClaimReply = DeepLinkCurrent &
  (
    | Readonly<{ status: "empty" }>
    | (DeepLinkReference &
        Readonly<{
          status: "claimed";
          receivedAt: number;
          expiresAt: number;
          link: string;
        }>)
  );
export type DeepLinkConsumeRequest = DeepLinkCurrent & DeepLinkReference;
export type DeepLinkConsumeReply = DeepLinkCurrent &
  DeepLinkAttempt &
  (
    | Readonly<{ status: "dispatch-granted"; firstDispatch: true }>
    | Readonly<{ status: "already-dispatched"; firstDispatch: false }>
  );
export type DeepLinkRegisterRequest = DeepLinkCurrent &
  DeepLinkAttempt &
  DeepLinkScope;
export type DeepLinkRegisterReply = DeepLinkRegisterRequest &
  Readonly<{ status: "registered" }>;
export type DeepLinkExecutingReply = DeepLinkRegisterRequest &
  Readonly<{ boundaryId: string }> &
  (
    | Readonly<{ status: "execution-granted"; firstExecution: true }>
    | Readonly<{
        status: "already-execution-boundary";
        firstExecution: false;
      }>
  );
export type DeepLinkRegisterHandoffRequest = DeepLinkCurrent &
  DeepLinkAttempt &
  DeepLinkHandoff;
/** The private link is not echoed in acknowledgement receipts. */
export type DeepLinkRegisterHandoffReply = DeepLinkRegisterRequest &
  Readonly<{
    status: "handoff-persisted";
    digest: string;
    expiresAt: number;
  }>;
export type DeepLinkConsumeHandoffReply = DeepLinkCurrent &
  (
    | Readonly<{ status: "empty" }>
    | Readonly<{
        status: "already-consumed";
        deliveryToken: string;
        logicalAttemptId: string;
      }>
    | Readonly<{
        status: "consumed";
        delivery: DeepLinkDeliveryClaim;
        handoff: DeepLinkHandoff;
      }>
  );
export type DeepLinkAckRequest = DeepLinkCurrent &
  DeepLinkAttempt &
  Readonly<{ outcome: DeepLinkOutcome }>;
export type DeepLinkAckReply = DeepLinkAckRequest &
  Readonly<{ status: "acknowledged" }>;
export type DeepLinkClearHandoffRequest = DeepLinkCurrent &
  DeepLinkAttempt &
  Readonly<{ digest: string }>;
export type DeepLinkClearHandoffReply = DeepLinkCurrent &
  DeepLinkAttempt &
  Readonly<{
    status: "cleared";
    digest: string;
    outcome: "cancelled";
  }>;
export type DeepLinkInspectReply = DeepLinkCurrent &
  DeepLinkReference &
  Readonly<{
    status: "inspected";
    logicalAttemptId: string | null;
    state:
      | "claimed"
      | "dispatched"
      | "handoff-persisted"
      | "handoff-consumed"
      | "execution-boundary"
      | "acknowledged";
    outcome: DeepLinkOutcome | null;
    executionBoundary: DeepLinkExecutionBoundary | null;
  }>;

/** Exact native I/O. Every authorised receipt echoes this request's Current;
 * a concurrent refresh may advance the live revision after that native reply. */
export interface DeepLinkInboxProtocol {
  getCapabilities(
    input: Readonly<{ protocolVersion: 1 }>,
  ): Promise<DeepLinkCapabilities>;
  claimNext(input: DeepLinkCurrent): Promise<DeepLinkClaimReply>;
  consume(input: DeepLinkConsumeRequest): Promise<DeepLinkConsumeReply>;
  registerIdentityDeliverySession(
    input: DeepLinkRegisterRequest,
  ): Promise<DeepLinkRegisterReply>;
  markIdentityDeliveryExecuting(
    input: DeepLinkRegisterRequest,
  ): Promise<DeepLinkExecutingReply>;
  registerIdentityDeliveryHandoff(
    input: DeepLinkRegisterHandoffRequest,
  ): Promise<DeepLinkRegisterHandoffReply>;
  consumeIdentityDeliveryHandoff(
    input: DeepLinkCurrent,
  ): Promise<DeepLinkConsumeHandoffReply>;
  clearIdentityDeliveryHandoff(
    input: DeepLinkClearHandoffRequest,
  ): Promise<DeepLinkClearHandoffReply>;
  ack(input: DeepLinkAckRequest): Promise<DeepLinkAckReply>;
  inspect(
    input: DeepLinkCurrent & DeepLinkReference,
  ): Promise<DeepLinkInspectReply>;
}
/** RN bridge responses are untrusted until decoded by the client. */
export type NativeDeepLinkInboxBinding = {
  [K in keyof DeepLinkInboxProtocol]: (
    input: Parameters<DeepLinkInboxProtocol[K]>[0],
  ) => Promise<unknown>;
};
export type DeepLinkInboxContext = Readonly<{
  current: DeepLinkCurrent;
  ready: boolean;
  cleanupPending: boolean;
  sessionExpiresAt: number | null;
  signal: AbortSignal;
}>;
