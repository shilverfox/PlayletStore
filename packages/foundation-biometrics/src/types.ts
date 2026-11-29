export type BiometricKind =
  | 'face_id'
  | 'touch_id'
  | 'fingerprint'
  | 'harmony_user_auth'
  | 'none';

export type RiskSignal =
  | 'rooted'
  | 'jailbroken'
  | 'debugger_attached'
  | 'hook_detected'
  | 'emulator';

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface RiskAssessment {
  level: RiskLevel;
  score: number;
  signals: RiskSignal[];
  blocked: boolean;
}

export interface EvaluateDeviceRiskOptions {
  blockOnCritical?: boolean;
}

export interface BiometricAuthRequest {
  reason: string;
  userId: string;
  sessionEpoch: number;
  allowDevicePasscodeFallback?: boolean;
  requireLowRisk?: boolean;
}

export type BiometricErrorCode =
  | 'E_BIOMETRICS_UNAVAILABLE'
  | 'E_BIOMETRICS_LOCKED_OUT'
  | 'E_BIOMETRICS_CANCELLED'
  | 'E_BIOMETRICS_EPOCH_STALE'
  | 'E_RISK_ENVIRONMENT_BLOCKED';

export interface BiometricAuthResult {
  ok: boolean;
  kind?: BiometricKind;
  errorCode?: BiometricErrorCode;
  message?: string;
}

export interface AntiReplayHeaders {
  'X-Foundation-Timestamp': string;
  'X-Foundation-Nonce': string;
  'X-Foundation-Signature': string;
}

export type AntiReplayErrorCode =
  | 'E_REPLAY_TIMESTAMP_EXPIRED'
  | 'E_REPLAY_NONCE_REUSED'
  | 'E_REPLAY_INVALID_SIGNATURE';

export interface AntiReplaySignInput {
  method: string;
  path: string;
  body?: string;
  secret: string;
  timestampSec?: number;
  nonce?: string;
}

export interface NonceReplayGuardOptions {
  windowSec?: number;
  maxEntries?: number;
}

export interface NonceReplayGuardLike {
  checkAndRecord(nonce: string, nowSec?: number): boolean;
}

export interface AntiReplayVerifyInput {
  method: string;
  path: string;
  body?: string;
  secret: string;
  headers: Partial<AntiReplayHeaders>;
  nowSec?: number;
  maxSkewSec?: number;
  nonceGuard?: NonceReplayGuardLike;
}

export interface AntiReplayVerifyResult {
  ok: boolean;
  errorCode?: AntiReplayErrorCode;
  message?: string;
}

export interface BiometricNativeDriver {
  getAvailableBiometricKind(): Promise<BiometricKind>;
  collectRiskSignals(): Promise<RiskSignal[]>;
  authenticate(request: BiometricAuthRequest): Promise<BiometricAuthResult>;
  onSessionChanged?(nextEpoch: number): void | Promise<void>;
}

export interface BiometricAndRiskGuardOptions {
  driver: BiometricNativeDriver;
  initialSessionEpoch?: number;
  blockOnCritical?: boolean;
}
