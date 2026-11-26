package org.foundation.payment

import java.util.Collections
import java.util.LinkedHashMap

enum class PaymentOrderState(val wireValue: String) {
  IDLE("idle"),
  CREATING("creating"),
  PAYING("paying"),
  VERIFYING("verifying"),
  FULFILLED("fulfilled"),
  FAILED("failed"),
  CANCELLED("cancelled"),
  PENDING_RECOVERY("pending_recovery"),
}

enum class PaymentBillingChannel(val wireValue: String) {
  GOOGLE_PLAY_BILLING("android"),
  MOCK("mock"),
}

data class NativePayRequest(
  val orderId: String,
  val idempotencyKey: String,
  val skuId: String,
  val amountCents: Long,
  val userId: String,
  val sessionEpoch: Long,
)

data class NativePayResult(
  val ok: Boolean,
  val state: PaymentOrderState,
  val orderId: String,
  val receiptToken: String? = null,
  val channel: PaymentBillingChannel = PaymentBillingChannel.GOOGLE_PLAY_BILLING,
  val errorCode: String? = null,
  val errorMessage: String? = null,
)

data class PendingNativeReceipt(
  val orderId: String,
  val idempotencyKey: String,
  val skuId: String,
  val userId: String,
  val sessionEpoch: Long,
  val receiptToken: String,
  val channel: PaymentBillingChannel,
)

/**
 * Contract implemented by Google Play Billing and Mock adapters on Android.
 */
interface PaymentBillingAdapter {
  fun launchPurchase(request: NativePayRequest): NativePayResult

  fun queryPendingReceipts(userId: String, sessionEpoch: Long): List<PendingNativeReceipt>

  fun acknowledgePurchase(orderId: String): Boolean

  fun revokeSession(epoch: Long): Int
}

/**
 * Android Google Play Billing / Mock payment adapter with strict per-user sessionEpoch isolation.
 * Enforces anonymous purchase rejection (E_PAYMENT_AUTH_REQUIRED) and purges stale receipts on revokeSession().
 */
class FoundationPaymentAdapter(
  private val channel: PaymentBillingChannel = PaymentBillingChannel.GOOGLE_PLAY_BILLING,
) : PaymentBillingAdapter {
  companion object {
    const val ERROR_AUTH_REQUIRED = "E_PAYMENT_AUTH_REQUIRED"
    const val ERROR_INVALID_REQUEST = "E_PAYMENT_INVALID_REQUEST"
    const val ERROR_CANCELLED = "E_PAYMENT_CANCELLED"
  }

  private val lock = Any()
  private val pendingReceipts: MutableMap<String, PendingNativeReceipt> = LinkedHashMap()

  override fun launchPurchase(request: NativePayRequest): NativePayResult {
    synchronized(lock) {
      val trimmedUser = request.userId.trim()
      if (trimmedUser.isEmpty() || request.sessionEpoch <= 0L) {
        return NativePayResult(
          ok = false,
          state = PaymentOrderState.FAILED,
          orderId = request.orderId,
          channel = channel,
          errorCode = ERROR_AUTH_REQUIRED,
          errorMessage = "Authentication and positive sessionEpoch are required for Android billing.",
        )
      }

      val trimmedOrder = request.orderId.trim()
      val trimmedSku = request.skuId.trim()
      if (trimmedOrder.isEmpty() || trimmedSku.isEmpty() || request.amountCents <= 0L) {
        return NativePayResult(
          ok = false,
          state = PaymentOrderState.FAILED,
          orderId = request.orderId,
          channel = channel,
          errorCode = ERROR_INVALID_REQUEST,
          errorMessage = "orderId, skuId, and positive amountCents are required.",
        )
      }

      val existing = pendingReceipts[trimmedOrder]
      if (existing != null && existing.userId == trimmedUser && existing.sessionEpoch == request.sessionEpoch) {
        return NativePayResult(
          ok = true,
          state = PaymentOrderState.VERIFYING,
          orderId = trimmedOrder,
          receiptToken = existing.receiptToken,
          channel = existing.channel,
        )
      }

      val prefix = if (channel == PaymentBillingChannel.GOOGLE_PLAY_BILLING) "gp_receipt" else "mock_receipt"
      val receiptToken = "${prefix}_${trimmedOrder}_${request.sessionEpoch}"
      val receipt = PendingNativeReceipt(
        orderId = trimmedOrder,
        idempotencyKey = request.idempotencyKey.trim(),
        skuId = trimmedSku,
        userId = trimmedUser,
        sessionEpoch = request.sessionEpoch,
        receiptToken = receiptToken,
        channel = channel,
      )
      pendingReceipts[trimmedOrder] = receipt

      return NativePayResult(
        ok = true,
        state = PaymentOrderState.VERIFYING,
        orderId = trimmedOrder,
        receiptToken = receiptToken,
        channel = channel,
      )
    }
  }

  override fun queryPendingReceipts(userId: String, sessionEpoch: Long): List<PendingNativeReceipt> {
    synchronized(lock) {
      val trimmedUser = userId.trim()
      if (trimmedUser.isEmpty() || sessionEpoch <= 0L) {
        return emptyList()
      }
      val matched = pendingReceipts.values.filter {
        it.userId == trimmedUser && it.sessionEpoch == sessionEpoch
      }
      return Collections.unmodifiableList(matched)
    }
  }

  override fun acknowledgePurchase(orderId: String): Boolean {
    synchronized(lock) {
      return pendingReceipts.remove(orderId.trim()) != null
    }
  }

  /**
   * Immediately revokes and purges all pending receipts belonging to sessionEpoch <= epoch.
   */
  override fun revokeSession(epoch: Long): Int {
    synchronized(lock) {
      val iterator = pendingReceipts.entries.iterator()
      var purged = 0
      while (iterator.hasNext()) {
        val entry = iterator.next()
        if (entry.value.sessionEpoch <= epoch) {
          iterator.remove()
          purged += 1
        }
      }
      return purged
    }
  }
}
