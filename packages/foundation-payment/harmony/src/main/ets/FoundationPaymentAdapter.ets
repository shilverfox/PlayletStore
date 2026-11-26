import { iap } from '@kit.IAPKit';
import type { common } from '@kit.AbilityKit';

export type PaymentOrderState =
  | 'idle'
  | 'creating'
  | 'paying'
  | 'verifying'
  | 'fulfilled'
  | 'failed'
  | 'cancelled'
  | 'pending_recovery';

export type PaymentPlatform = 'harmony' | 'mock';

export interface NativePaymentRequest {
  orderId: string;
  idempotencyKey: string;
  skuId: string;
  amountCents: number;
  userId: string;
  sessionEpoch: number;
  productType?: iap.ProductType;
}

export interface NativePaymentResult {
  ok: boolean;
  state: PaymentOrderState;
  orderId: string;
  receiptToken?: string;
  platform: PaymentPlatform;
  errorCode?: string;
  errorMessage?: string;
}

export interface PendingNativeReceipt {
  orderId: string;
  idempotencyKey: string;
  skuId: string;
  userId: string;
  sessionEpoch: number;
  receiptToken: string;
  platform: PaymentPlatform;
}

/**
 * HarmonyOS @kit.IAPKit / Mock payment adapter.
 * Enforces E_PAYMENT_AUTH_REQUIRED for anonymous requests and strict per-(userId, sessionEpoch)
 * pending-receipt isolation with immediate purge on revokeSession().
 */
export class FoundationPaymentAdapter {
  private readonly platform: PaymentPlatform;
  private abilityContext: common.UIAbilityContext | null = null;
  private readonly pendingReceipts: Map<string, PendingNativeReceipt> = new Map();

  constructor(platform: PaymentPlatform = 'harmony') {
    this.platform = platform;
  }

  attachContext(context: common.UIAbilityContext): void {
    this.abilityContext = context;
  }

  async launchPurchase(request: NativePaymentRequest): Promise<NativePaymentResult> {
    const trimmedUser = request.userId.trim();
    if (!trimmedUser || !Number.isInteger(request.sessionEpoch) || request.sessionEpoch <= 0) {
      return {
        ok: false,
        state: 'failed',
        orderId: request.orderId,
        platform: this.platform,
        errorCode: 'E_PAYMENT_AUTH_REQUIRED',
        errorMessage: 'HarmonyOS IAP requires an authenticated userId and positive sessionEpoch.',
      };
    }

    const trimmedOrder = request.orderId.trim();
    const trimmedSku = request.skuId.trim();
    if (!trimmedOrder || !trimmedSku || request.amountCents <= 0) {
      return {
        ok: false,
        state: 'failed',
        orderId: request.orderId,
        platform: this.platform,
        errorCode: 'E_PAYMENT_INVALID_REQUEST',
        errorMessage: 'orderId, skuId, and positive amountCents are required.',
      };
    }

    const existing = this.pendingReceipts.get(trimmedOrder);
    if (
      existing &&
      existing.userId === trimmedUser &&
      existing.sessionEpoch === request.sessionEpoch
    ) {
      return {
        ok: true,
        state: 'verifying',
        orderId: trimmedOrder,
        receiptToken: existing.receiptToken,
        platform: existing.platform,
      };
    }

    let receiptToken = '';
    if (this.platform === 'harmony' && this.abilityContext) {
      const iapResult = await iap.createPurchase(this.abilityContext, {
        productId: trimmedSku,
        productType: request.productType ?? iap.ProductType.CONSUMABLE,
        developerPayload: request.idempotencyKey,
      });
      receiptToken = iapResult.purchaseData;
    } else {
      receiptToken = `harmony_mock_receipt_${trimmedOrder}_${request.sessionEpoch}`;
    }

    const pending: PendingNativeReceipt = {
      orderId: trimmedOrder,
      idempotencyKey: request.idempotencyKey.trim(),
      skuId: trimmedSku,
      userId: trimmedUser,
      sessionEpoch: request.sessionEpoch,
      receiptToken,
      platform: this.platform,
    };
    this.pendingReceipts.set(trimmedOrder, pending);

    return {
      ok: true,
      state: 'verifying',
      orderId: trimmedOrder,
      receiptToken,
      platform: this.platform,
    };
  }

  listPendingReceipts(userId: string, sessionEpoch: number): PendingNativeReceipt[] {
    const trimmedUser = userId.trim();
    if (!trimmedUser || !Number.isInteger(sessionEpoch) || sessionEpoch <= 0) {
      return [];
    }
    const matched: PendingNativeReceipt[] = [];
    this.pendingReceipts.forEach((receipt) => {
      if (receipt.userId === trimmedUser && receipt.sessionEpoch === sessionEpoch) {
        matched.push({
          orderId: receipt.orderId,
          idempotencyKey: receipt.idempotencyKey,
          skuId: receipt.skuId,
          userId: receipt.userId,
          sessionEpoch: receipt.sessionEpoch,
          receiptToken: receipt.receiptToken,
          platform: receipt.platform,
        });
      }
    });
    return matched;
  }

  async acknowledgeReceipt(orderId: string): Promise<boolean> {
    const trimmedOrder = orderId.trim();
    const pending = this.pendingReceipts.get(trimmedOrder);
    if (!pending) {
      return false;
    }
    if (this.platform === 'harmony' && this.abilityContext) {
      await iap.finishPurchase(this.abilityContext, {
        productType: iap.ProductType.CONSUMABLE,
        purchaseToken: pending.receiptToken,
        purchaseOrderId: pending.orderId,
      });
    }
    return this.pendingReceipts.delete(trimmedOrder);
  }

  revokeSession(epoch: number): number {
    let purged = 0;
    const keysToDelete: string[] = [];
    this.pendingReceipts.forEach((receipt, key) => {
      if (receipt.sessionEpoch <= epoch) {
        keysToDelete.push(key);
      }
    });
    for (const key of keysToDelete) {
      this.pendingReceipts.delete(key);
      purged += 1;
    }
    return purged;
  }

  clearForUserSwitch(nextUserId: string | null, nextEpoch: number): number {
    const trimmedNext = nextUserId ? nextUserId.trim() : '';
    let purged = 0;
    const keysToDelete: string[] = [];
    this.pendingReceipts.forEach((receipt, key) => {
      const keep =
        trimmedNext.length > 0 &&
        nextEpoch > 0 &&
        receipt.userId === trimmedNext &&
        receipt.sessionEpoch === nextEpoch;
      if (!keep) {
        keysToDelete.push(key);
      }
    });
    for (const key of keysToDelete) {
      this.pendingReceipts.delete(key);
      purged += 1;
    }
    return purged;
  }
}
