export type PaymentOrderState =
  | "idle"
  | "creating"
  | "paying"
  | "verifying"
  | "fulfilled"
  | "failed"
  | "cancelled"
  | "pending_recovery";

export type PaymentPlatform = "android" | "ios" | "harmony" | "mock";

export type PaymentErrorCode =
  | "E_PAYMENT_AUTH_REQUIRED"
  | "E_PAYMENT_INVALID_REQUEST"
  | "E_PAYMENT_ORDER_CREATE_FAILED"
  | "E_PAYMENT_CANCELLED"
  | "E_PAYMENT_NATIVE_FAILED"
  | "E_PAYMENT_VERIFY_PENDING"
  | "E_PAYMENT_VERIFY_FAILED"
  | "E_PAYMENT_SESSION_REVOKED";

export interface PaymentProduct {
  skuId: string;
  title: string;
  subtitle: string;
  amountCents: number;
  currency: string;
  kind: "subscription" | "consumable";
}

export interface PaymentOrder {
  orderId: string;
  idempotencyKey: string;
  skuId: string;
  userId: string;
  amountCents: number;
  status: "PENDING" | "FULFILLED" | "FAILED";
  playletId?: string;
  episode?: number;
  createdAt: string;
}

export interface PendingReceipt {
  orderId: string;
  idempotencyKey: string;
  skuId: string;
  userId: string;
  sessionEpoch: number;
  receiptToken: string;
  platform: PaymentPlatform;
  createdAt: string;
}

export interface PaymentResult {
  ok: boolean;
  state: PaymentOrderState;
  orderId?: string;
  tierUpgradedTo?: "vip" | "standard";
  unlockedEpisodeKey?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface PaymentKvAdapter {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export interface PaymentPurchaseRequest {
  userId: string | null | undefined;
  sessionEpoch: number;
  skuId: string;
  platform: PaymentPlatform;
  scopeKey?: string;
  playletId?: string;
  episode?: number;
  idempotencyKey?: string;
}

export interface CreateOrderParams {
  idempotencyKey: string;
  skuId: string;
  userId: string;
  playletId?: string;
  episode?: number;
}

export interface NativePayParams {
  orderId: string;
  idempotencyKey: string;
  skuId: string;
  amountCents: number;
  userId: string;
  sessionEpoch: number;
  platform: PaymentPlatform;
}

export interface NativePayResponse {
  ok: boolean;
  cancelled?: boolean;
  receiptToken?: string;
  platform?: PaymentPlatform;
  errorCode?: string;
  errorMessage?: string;
}

export interface VerifyReceiptResponse {
  ok: boolean;
  status?: "PENDING" | "FULFILLED" | "FAILED";
  terminal?: boolean;
  tierUpgradedTo?: "vip" | "standard";
  unlockedEpisodeKey?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface PaymentCoordinatorDependencies {
  receiptStore?: import("./pending-receipt-store.ts").PendingReceiptStore;
  createOrder: (params: CreateOrderParams) => Promise<PaymentOrder>;
  nativePay: (params: NativePayParams) => Promise<NativePayResponse>;
  verifyReceipt: (receipt: PendingReceipt) => Promise<VerifyReceiptResponse>;
  now?: () => string;
  onStateChange?: (state: PaymentOrderState, orderId?: string) => void;
}
