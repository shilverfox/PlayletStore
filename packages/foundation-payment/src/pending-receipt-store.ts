import type { PaymentKvAdapter, PendingReceipt } from "./types.ts";

const DEFAULT_STORAGE_KEY = "@foundation/payment:pending_receipts:v1";

export class InMemoryPaymentKvAdapter implements PaymentKvAdapter {
  private readonly store = new Map<string, string>();

  get(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  set(key: string, value: string): void {
    this.store.set(key, value);
  }

  remove(key: string): void {
    this.store.delete(key);
  }
}

export interface PendingReceiptStoreOptions {
  kv?: PaymentKvAdapter;
  storageKey?: string;
}

function isValidPendingReceipt(value: unknown): value is PendingReceipt {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.orderId === "string" &&
    candidate.orderId.trim().length > 0 &&
    typeof candidate.idempotencyKey === "string" &&
    candidate.idempotencyKey.trim().length > 0 &&
    typeof candidate.skuId === "string" &&
    candidate.skuId.trim().length > 0 &&
    typeof candidate.userId === "string" &&
    candidate.userId.trim().length > 0 &&
    typeof candidate.sessionEpoch === "number" &&
    Number.isInteger(candidate.sessionEpoch) &&
    candidate.sessionEpoch > 0 &&
    typeof candidate.receiptToken === "string" &&
    candidate.receiptToken.trim().length > 0 &&
    typeof candidate.platform === "string" &&
    typeof candidate.createdAt === "string"
  );
}

function cloneReceipt(receipt: PendingReceipt): PendingReceipt {
  return {
    orderId: receipt.orderId,
    idempotencyKey: receipt.idempotencyKey,
    skuId: receipt.skuId,
    userId: receipt.userId,
    sessionEpoch: receipt.sessionEpoch,
    receiptToken: receipt.receiptToken,
    platform: receipt.platform,
    createdAt: receipt.createdAt,
  };
}

/**
 * Per-user (userId + sessionEpoch) durable pending-receipt queue.
 * Backed by a pluggable KV adapter (defaults to in-memory) with strict zero cross-account leakage.
 */
export class PendingReceiptStore {
  private readonly kv: PaymentKvAdapter;
  private readonly storageKey: string;
  private readonly receipts = new Map<string, PendingReceipt>();

  constructor(options: PendingReceiptStoreOptions = {}) {
    this.kv = options.kv ?? new InMemoryPaymentKvAdapter();
    this.storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
    this.loadFromKv();
  }

  get size(): number {
    return this.receipts.size;
  }

  enqueue(receipt: PendingReceipt): boolean {
    if (!isValidPendingReceipt(receipt)) {
      return false;
    }
    const normalized: PendingReceipt = {
      ...cloneReceipt(receipt),
      orderId: receipt.orderId.trim(),
      idempotencyKey: receipt.idempotencyKey.trim(),
      skuId: receipt.skuId.trim(),
      userId: receipt.userId.trim(),
      receiptToken: receipt.receiptToken.trim(),
    };
    this.receipts.set(normalized.orderId, normalized);
    this.persistToKv();
    return true;
  }

  listForSession(userId: string, epoch: number): PendingReceipt[] {
    const trimmedUser = userId.trim();
    if (!trimmedUser || !Number.isInteger(epoch) || epoch <= 0) {
      return [];
    }
    const matched: PendingReceipt[] = [];
    for (const receipt of this.receipts.values()) {
      if (receipt.userId === trimmedUser && receipt.sessionEpoch === epoch) {
        matched.push(cloneReceipt(receipt));
      }
    }
    return matched;
  }

  markResolved(orderId: string): boolean {
    const trimmed = orderId.trim();
    if (!trimmed) {
      return false;
    }
    const deleted = this.receipts.delete(trimmed);
    if (deleted) {
      this.persistToKv();
    }
    return deleted;
  }

  revokeEpoch(epoch: number): number {
    if (!Number.isInteger(epoch) || epoch < 0) {
      return 0;
    }
    let purged = 0;
    for (const [orderId, receipt] of this.receipts.entries()) {
      if (receipt.sessionEpoch <= epoch) {
        this.receipts.delete(orderId);
        purged += 1;
      }
    }
    if (purged > 0) {
      this.persistToKv();
    }
    return purged;
  }

  clearForUserSwitch(
    nextUserId: string | null | undefined,
    nextEpoch: number,
  ): number {
    const trimmedNextUser = nextUserId ? nextUserId.trim() : "";
    const validNextEpoch =
      Number.isInteger(nextEpoch) && nextEpoch > 0 ? nextEpoch : 0;

    let purged = 0;
    for (const [orderId, receipt] of this.receipts.entries()) {
      const keep =
        trimmedNextUser.length > 0 &&
        validNextEpoch > 0 &&
        receipt.userId === trimmedNextUser &&
        receipt.sessionEpoch === validNextEpoch;
      if (!keep) {
        this.receipts.delete(orderId);
        purged += 1;
      }
    }
    if (purged > 0) {
      this.persistToKv();
    }
    return purged;
  }

  private loadFromKv(): void {
    const raw = this.kv.get(this.storageKey);
    if (!raw) {
      return;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return;
      }
      for (const item of parsed) {
        if (isValidPendingReceipt(item)) {
          this.receipts.set(item.orderId.trim(), cloneReceipt(item));
        }
      }
    } catch {
      // Ignore corrupted persisted payloads rather than crashing recovery boot.
    }
  }

  private persistToKv(): void {
    if (this.receipts.size === 0) {
      this.kv.remove(this.storageKey);
      return;
    }
    const snapshot = Array.from(this.receipts.values());
    this.kv.set(this.storageKey, JSON.stringify(snapshot));
  }
}
