const phases = [
  "session-prepare",
  "session-fetch",
  "session-validate",
  "cleanup",
  "module-register",
  "artifact-fetch",
  "artifact-validate",
  "install",
  "prepare",
  "execute",
  "confirm",
] as const;
const causes = [
  "scope-timeout",
  "scope-cancelled",
  "scope-disposed",
  "network-cancelled",
  "network-timeout",
  "network-tls",
  "network-connection",
  "network-http",
  "network-parse",
  "network-auth",
  "network-invalid-request",
  "network-v3-busy",
  "network-v3-cancellation-backlog",
  "network-v3-cancelled",
  "network-v3-capability-timeout",
  "network-v3-control-session-forbidden",
  "network-v3-credential-mode",
  "network-v3-digest",
  "network-v3-disposed",
  "network-v3-download-reply",
  "network-v3-headers",
  "network-v3-limits",
  "network-v3-multipart",
  "network-v3-native",
  "network-v3-owner-session",
  "network-v3-picker-options",
  "network-v3-picker-reply",
  "network-v3-response",
  "network-v3-scope",
  "network-v3-stale-delivery",
  "network-v3-stale-runtime",
  "network-v3-transfer-handle",
  "network-v3-transfer-size",
  "network-v3-unavailable",
  "network-v3-unicode",
  "network-v3-upload-reply",
  "network-v3-url",
  "E_DEBUG_CALLER_REALM",
  "E_DEBUG_CONFIGURATION",
  "E_DEBUG_MODULE_IDENTITY",
  "E_DEBUG_MODULE_UNDECLARED",
  "E_DEBUG_NAMESPACE",
  "E_DEBUG_NO_EXECUTION",
  "E_DEBUG_NO_LAUNCH",
  "E_DEBUG_ORIGIN",
  "E_DEBUG_RECEIPT",
  "E_DEBUG_RENDER_FAILED",
  "E_DEBUG_RESPONSE",
  "E_DEBUG_SCRIPT_OWNER",
  "E_DEBUG_SESSION",
  "E_DEBUG_TRANSFER_OWNER",
  "E_DEBUG_TRANSFER_RECEIPT",
  "E_DEBUG_UNREGISTERED_FETCH",
  "E_DEBUG_V3_REQUIRED",
  "E_DEBUG_UNAVAILABLE",
  "E_NATIVE",
  "E_SESSION_UNAVAILABLE",
  "E_STALE_FENCE",
  "E_IDENTITY_RETIRED",
  "E_RESOURCE_RETIRED",
  "E_CANCELLED",
  "E_DISPOSED",
  "E_INVALID_REQUEST",
  "E_BUSY",
  "E_DUPLICATE",
  "E_NOT_INTERNAL",
] as const;
export type DebugFailurePhase = (typeof phases)[number];
export type DebugFailureCauseCode = (typeof causes)[number];
const phaseSet: ReadonlySet<string> = new Set(phases);
const causeSet: ReadonlySet<string> = new Set(causes);
export class DebugControllerError extends Error {
  readonly code: string;
  readonly phase?: DebugFailurePhase;
  readonly causeCode?: DebugFailureCauseCode;
  constructor(
    code: string,
    diagnostic: {
      phase?: string | undefined;
      causeCode?: string | undefined;
    } = {},
  ) {
    super(code);
    this.name = "DebugControllerError";
    this.code = code;
    if (typeof diagnostic.phase === "string" && phaseSet.has(diagnostic.phase))
      this.phase = diagnostic.phase as DebugFailurePhase;
    if (
      typeof diagnostic.causeCode === "string" &&
      causeSet.has(diagnostic.causeCode)
    )
      this.causeCode = diagnostic.causeCode as DebugFailureCauseCode;
  }
}
