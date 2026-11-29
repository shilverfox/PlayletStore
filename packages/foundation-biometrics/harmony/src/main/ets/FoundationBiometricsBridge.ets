import { userAuth } from '@kit.UserAuthenticationKit';

export interface HarmonyBiometricAuthRequest {
  reason: string;
  userId: string;
  sessionEpoch: number;
  allowDevicePasscodeFallback?: boolean;
  requireLowRisk?: boolean;
}

export interface HarmonyBiometricAuthResult {
  ok: boolean;
  kind?: 'harmony_user_auth' | 'none';
  errorCode?:
    | 'E_BIOMETRICS_UNAVAILABLE'
    | 'E_BIOMETRICS_LOCKED_OUT'
    | 'E_BIOMETRICS_CANCELLED'
    | 'E_BIOMETRICS_EPOCH_STALE'
    | 'E_RISK_ENVIRONMENT_BLOCKED';
  message?: string;
}

export type HarmonyRiskSignal =
  | 'rooted'
  | 'jailbroken'
  | 'debugger_attached'
  | 'hook_detected'
  | 'emulator';

/**
 * HarmonyOS ArkTS biometrics & device risk bridge backed by @kit.UserAuthenticationKit.
 * Enforces session-epoch isolation so an account switch cancels any in-flight userAuth session.
 */
export class FoundationBiometricsBridge {
  private currentEpoch: number = 0;
  private activeInstance: userAuth.UserAuthInstance | null = null;
  private riskProbe: () => HarmonyRiskSignal[];

  constructor(initialEpoch: number = 0, riskProbe?: () => HarmonyRiskSignal[]) {
    this.currentEpoch = initialEpoch;
    this.riskProbe = riskProbe ?? (() => []);
  }

  getSessionEpoch(): number {
    return this.currentEpoch;
  }

  onSessionChanged(epoch: number): void {
    this.currentEpoch = epoch;
    if (this.activeInstance !== null) {
      try {
        this.activeInstance.cancel();
      } catch (_err) {
        // Ignore cancellation errors if auth already terminated
      }
      this.activeInstance = null;
    }
  }

  getAvailableBiometricKind(): 'harmony_user_auth' | 'none' {
    try {
      userAuth.getAvailableStatus(
        userAuth.UserAuthType.FACE,
        userAuth.AuthTrustLevel.ATL3,
      );
      return 'harmony_user_auth';
    } catch (_faceErr) {
      // Fallback to fingerprint check
    }
    try {
      userAuth.getAvailableStatus(
        userAuth.UserAuthType.FINGERPRINT,
        userAuth.AuthTrustLevel.ATL3,
      );
      return 'harmony_user_auth';
    } catch (_fpErr) {
      return 'none';
    }
  }

  collectRiskSignals(): HarmonyRiskSignal[] {
    return this.riskProbe();
  }

  authenticate(
    request: HarmonyBiometricAuthRequest,
  ): Promise<HarmonyBiometricAuthResult> {
    if (request.sessionEpoch !== this.currentEpoch) {
      return Promise.resolve({
        ok: false,
        errorCode: 'E_BIOMETRICS_EPOCH_STALE',
        message: `Session epoch mismatch: expected ${this.currentEpoch}, got ${request.sessionEpoch}`,
      });
    }

    if (request.requireLowRisk) {
      const signals = this.collectRiskSignals();
      if (signals.length > 0) {
        return Promise.resolve({
          ok: false,
          errorCode: 'E_RISK_ENVIRONMENT_BLOCKED',
          message: `Risk environment blocked: ${signals.join(',')}`,
        });
      }
    }

    const authTypes: userAuth.UserAuthType[] = [
      userAuth.UserAuthType.FACE,
      userAuth.UserAuthType.FINGERPRINT,
    ];
    if (request.allowDevicePasscodeFallback) {
      authTypes.push(userAuth.UserAuthType.PIN);
    }

    const authParam: userAuth.AuthParam = {
      challenge: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
      authType: authTypes,
      authTrustLevel: userAuth.AuthTrustLevel.ATL3,
    };

    const widgetParam: userAuth.WidgetParam = {
      title: request.reason,
    };

    return new Promise<HarmonyBiometricAuthResult>((resolve) => {
      try {
        const instance = userAuth.getUserAuthInstance(authParam, widgetParam);
        this.activeInstance = instance;

        instance.on('result', {
          onResult: (result: userAuth.UserAuthResult) => {
            if (this.activeInstance === instance) {
              this.activeInstance = null;
            }
            if (this.currentEpoch !== request.sessionEpoch) {
              resolve({
                ok: false,
                errorCode: 'E_BIOMETRICS_EPOCH_STALE',
                message: 'Session changed while HarmonyOS userAuth was active',
              });
              return;
            }
            if (result.result === userAuth.UserAuthResultCode.SUCCESS) {
              resolve({ ok: true, kind: 'harmony_user_auth' });
              return;
            }
            resolve({
              ok: false,
              errorCode: this.mapResultCode(result.result),
              message: `HarmonyOS userAuth failed with code ${result.result}`,
            });
          },
        });

        instance.start();
      } catch (_err) {
        this.activeInstance = null;
        resolve({
          ok: false,
          errorCode: 'E_BIOMETRICS_UNAVAILABLE',
          message: 'HarmonyOS userAuth is unavailable',
        });
      }
    });
  }

  private mapResultCode(
    code: number,
  ): 'E_BIOMETRICS_UNAVAILABLE' | 'E_BIOMETRICS_LOCKED_OUT' | 'E_BIOMETRICS_CANCELLED' {
    if (code === userAuth.UserAuthResultCode.CANCELED) {
      return 'E_BIOMETRICS_CANCELLED';
    }
    if (code === userAuth.UserAuthResultCode.LOCKED) {
      return 'E_BIOMETRICS_LOCKED_OUT';
    }
    return 'E_BIOMETRICS_UNAVAILABLE';
  }
}
