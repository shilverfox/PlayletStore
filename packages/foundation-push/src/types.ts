export type PushChannel =
  | 'fcm'
  | 'hms'
  | 'xiaomi'
  | 'oppo'
  | 'vivo'
  | 'apns'
  | 'harmony_push'
  | 'getui'
  | 'mock';

export type PushPermissionStatus = 'granted' | 'denied';

export type PushErrorCode =
  | 'E_CONSENT_REQUIRED'
  | 'E_PUSH_PERMISSION_DENIED'
  | 'E_PUSH_INVALID_USER'
  | 'E_PUSH_INVALID_TOKEN'
  | 'E_PUSH_USER_MISMATCH'
  | 'E_PUSH_NO_DEEPLINK';

export interface PushRegistration {
  channel: PushChannel;
  deviceToken: string;
  userId: string | null;
  sessionEpoch: number;
  registeredAt: string;
}

export interface PushNotificationPayload {
  notificationId: string;
  title: string;
  body: string;
  deepLinkUri?: string;
  targetUserId?: string;
  badgeCount?: number;
  receivedAt: string;
}

export interface PushDeviceBindingInput {
  channel: PushChannel;
  deviceToken: string;
  userId: string;
  sessionEpoch: number;
}

export interface PushBackendAdapter {
  bindDeviceToken(input: PushDeviceBindingInput): Promise<void>;
  unbindDeviceToken(input: PushDeviceBindingInput): Promise<void>;
}

export interface PushNativeBridge {
  getChannel(): PushChannel;
  requestPermission(): Promise<PushPermissionStatus>;
  fetchDeviceToken(): Promise<string>;
  setBadgeCount(count: number): Promise<void>;
}

export type PushRegistrationResult =
  | { ok: true; registration: PushRegistration }
  | { ok: false; errorCode: PushErrorCode; message: string };

export type PushNotificationClickResult =
  | { routed: true; deepLinkUri: string; notificationId: string }
  | {
      routed: false;
      reason: 'E_PUSH_USER_MISMATCH' | 'E_PUSH_NO_DEEPLINK';
      notificationId: string;
    };

export interface PushCoordinatorOptions {
  nativeBridge: PushNativeBridge;
  backendAdapter: PushBackendAdapter;
  initialConsentGranted?: boolean;
  now?: () => string;
}
