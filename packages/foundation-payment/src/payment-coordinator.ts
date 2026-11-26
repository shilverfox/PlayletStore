import { PendingReceiptStore } from "./pending-receipt-store.ts";
import type {
  CreateOrderParams,
  PaymentCoordinatorDependencies,
  PaymentOrderState,
  PaymentPurchaseRequest,
  PaymentResult,
  PendingReceipt,
} from "./types.ts";

function sanitizeKeySegment(value: string): string {
  return value.trim().replace(/[^A-Za-z0-9._:-]/g, "_");
}

/**
 * Builds a deterministic idempotency key scoped to (userId, skuId, optional scopeKey).
 */
export function createIdempotencyKey(
  userId: string,
  skuId: string,
  scopeKey?: string,
): string {
  const userPart = sanitizeKeySegment(userId);
  const skuPart = sanitizeKeySegment(skuId);
  const scopePart = scopeKey ? sanitizeKeySegment(scopeKey) : "";
  return scopePart
    ? `pay:${userPart}:${skuPart}:${scopePart}`
    : `pay:${userPart}:${skuPart}`;
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }
  return fallback;
}

/**
 * Coordinates end-to-end purchase execution with:
 * - Anonymous purchase rejection (E_PAYMENT_AUTH_REQUIRED)
 * - In-flight single-flight deduplication per (userId, skuId, scopeKey)
 * - Crash-safe pending-receipt persistence BEFORE server verification
 * - Idempotent receipt recovery scoped strictly to (userId, sessionEpoch)
 */
export class PaymentCoordinator {
  private readonly receiptStore: PendingReceiptStore;
  private readonly deps: PaymentCoordinatorDependencies;
  private readonly now: () => string;
  private readonly inFlight = new Map<string, Promise<PaymentResult>>();

  constructor(deps: PaymentCoordinatorDependencies) {
    this.deps = deps;
    this.receiptStore = deps.receiptStore ?? new PendingReceiptStore();
    this.now = deps.now ?? (() => new Date().toISOString());
  }

  get pendingReceiptStore(): PendingReceiptStore {
    return this.receiptStore;
  }

  async purchase(request: PaymentPurchaseRequest): Promise<PaymentResult> {
    const userId = request.userId ? request.userId.trim() : "";
    if (
      !userId ||
      !Number.isInteger(request.sessionEpoch) ||
      request.sessionEpoch <= 0
    ) {
      return {
        ok: false,
        state: "failed",
        errorCode: "E_PAYMENT_AUTH_REQUIRED",
        errorMessage:
          "An authenticated user and valid session epoch are required to purchase.",
      };
    }

    const skuId = request.skuId.trim();
    if (!skuId) {
      return {
        ok: false,
        state: "failed",
        errorCode: "E_PAYMENT_INVALID_REQUEST",
        errorMessage: "A non-empty skuId is required.",
      };
    }

    const flightKey = createIdempotencyKey(userId, skuId, request.scopeKey);
    const existing = this.inFlight.get(flightKey);
    if (existing) {
      return existing;
    }

    const idempotencyKey =
      request.idempotencyKey && request.idempotencyKey.trim().length > 0
        ? request.idempotencyKey.trim()
        : flightKey;

    const execution = this.executePurchase({
      ...request,
      userId,
      skuId,
      idempotencyKey,
    }).finally(() => {
      this.inFlight.delete(flightKey);
    });

    this.inFlight.set(flightKey, execution);
    return execution;
  }

  async recoverPendingReceipts(
    userId: string,
    sessionEpoch: number,
  ): Promise<PaymentResult[]> {
    const trimmedUser = userId.trim();
    if (
      !trimmedUser ||
      !Number.isInteger(sessionEpoch) ||
      sessionEpoch <= 0
    ) {
      return [];
    }

    const pending = this.receiptStore.listForSession(trimmedUser, sessionEpoch);
    const results: PaymentResult[] = [];

    for (const receipt of pending) {
      results.push(await this.verifyAndSettle(receipt));
    }

    return results;
  }

  revokeSession(epoch: number): number {
    return this.receiptStore.revokeEpoch(epoch);
  }

  handleUserSwitch(
    nextUserId: string | null | undefined,
    nextEpoch: number,
  ): number {
    return this.receiptStore.clearForUserSwitch(nextUserId, nextEpoch);
  }

  private emitState(state: PaymentOrderState, orderId?: string): void {
    this.deps.onStateChange?.(state, orderId);
  }

  private async executePurchase(
    request: PaymentPurchaseRequest & {
      userId: string;
      skuId: string;
      idempotencyKey: string;
    },
  ): Promise<PaymentResult> {
    this.emitState("creating");

    const createParams: CreateOrderParams = {
      idempotencyKey: request.idempotencyKey,
      skuId: request.skuId,
      userId: request.userId,
      ...(request.playletId !== undefined
        ? { playletId: request.playletId }
        : {}),
      ...(request.episode !== undefined ? { episode: request.episode } : {}),
    };

    let order;
    try {
      order = await this.deps.createOrder(createParams);
    } catch (error) {
      this.emitState("failed");
      return {
        ok: false,
        state: "failed",
        errorCode: "E_PAYMENT_ORDER_CREATE_FAILED",
        errorMessage: getErrorMessage(error, "Failed to create payment order."),
      };
    }

    if (order.status === "FULFILLED") {
      this.receiptStore.markResolved(order.orderId);
      this.emitState("fulfilled", order.orderId);
      return {
        ok: true,
        state: "fulfilled",
        orderId: order.orderId,
      };
    }

    if (order.status === "FAILED") {
      this.emitState("failed", order.orderId);
      return {
        ok: false,
        state: "failed",
        orderId: order.orderId,
        errorCode: "E_PAYMENT_ORDER_CREATE_FAILED",
        errorMessage: "Payment order was rejected by server.",
      };
    }

    this.emitState("paying", order.orderId);

    let nativeRes;
    try {
      nativeRes = await this.deps.nativePay({
        orderId: order.orderId,
        idempotencyKey: request.idempotencyKey,
        skuId: request.skuId,
        amountCents: order.amountCents,
        userId: request.userId,
        sessionEpoch: request.sessionEpoch,
        platform: request.platform,
      });
    } catch (error) {
      this.emitState("failed", order.orderId);
      return {
        ok: false,
        state: "failed",
        orderId: order.orderId,
        errorCode: "E_PAYMENT_NATIVE_FAILED",
        errorMessage: getErrorMessage(error, "Native payment failed."),
      };
    }

    if (nativeRes.cancelled || nativeRes.errorCode === "E_PAYMENT_CANCELLED") {
      this.emitState("cancelled", order.orderId);
      return {
        ok: false,
        state: "cancelled",
        orderId: order.orderId,
        errorCode: "E_PAYMENT_CANCELLED",
        errorMessage: nativeRes.errorMessage ?? "User cancelled payment.",
      };
    }

    const receiptToken = nativeRes.receiptToken?.trim() ?? "";
    if (!nativeRes.ok || !receiptToken) {
      this.emitState("failed", order.orderId);
      return {
        ok: false,
        state: "failed",
        orderId: order.orderId,
        errorCode: nativeRes.errorCode ?? "E_PAYMENT_NATIVE_FAILED",
        errorMessage:
          nativeRes.errorMessage ?? "Native payment did not return a receipt.",
      };
    }

    // Persist pending receipt BEFORE calling verifyReceipt so a crash or network drop
    // can always be recovered idempotently on next launch or retry.
    const pendingReceipt: PendingReceipt = {
      orderId: order.orderId,
      idempotencyKey: request.idempotencyKey,
      skuId: request.skuId,
      userId: request.userId,
      sessionEpoch: request.sessionEpoch,
      receiptToken,
      platform: nativeRes.platform ?? request.platform,
      createdAt: this.now(),
    };
    this.receiptStore.enqueue(pendingReceipt);

    return this.verifyAndSettle(pendingReceipt);
  }

  private async verifyAndSettle(
    receipt: PendingReceipt,
  ): Promise<PaymentResult> {
    this.emitState("verifying", receipt.orderId);

    try {
      const verifyRes = await this.deps.verifyReceipt(receipt);
      if (verifyRes.ok && verifyRes.status !== "FAILED") {
        this.receiptStore.markResolved(receipt.orderId);
        this.emitState("fulfilled", receipt.orderId);
        return {
          ok: true,
          state: "fulfilled",
          orderId: receipt.orderId,
          ...(verifyRes.tierUpgradedTo !== undefined
            ? { tierUpgradedTo: verifyRes.tierUpgradedTo }
            : {}),
          ...(verifyRes.unlockedEpisodeKey !== undefined
            ? { unlockedEpisodeKey: verifyRes.unlockedEpisodeKey }
            : {}),
        };
      }

      if (verifyRes.terminal || verifyRes.status === "FAILED") {
        this.receiptStore.markResolved(receipt.orderId);
        this.emitState("failed", receipt.orderId);
        return {
          ok: false,
          state: "failed",
          orderId: receipt.orderId,
          errorCode: verifyRes.errorCode ?? "E_PAYMENT_VERIFY_FAILED",
          errorMessage:
            verifyRes.errorMessage ?? "Receipt verification rejected.",
        };
      }

      // Non-terminal / pending verification keeps the receipt queued for recovery.
      this.emitState("pending_recovery", receipt.orderId);
      return {
        ok: false,
        state: "pending_recovery",
        orderId: receipt.orderId,
        errorCode: verifyRes.errorCode ?? "E_PAYMENT_VERIFY_PENDING",
        errorMessage:
          verifyRes.errorMessage ??
          "Receipt verification is pending recovery.",
      };
    } catch (error) {
      // Network drop or transient server error: keep receipt in PendingReceiptStore!
      this.emitState("pending_recovery", receipt.orderId);
      return {
        ok: false,
        state: "pending_recovery",
        orderId: receipt.orderId,
        errorCode: "E_PAYMENT_VERIFY_PENDING",
        errorMessage: getErrorMessage(
          error,
          "Network error during receipt verification; queued for recovery.",
        ),
      };
    }
  }
}
