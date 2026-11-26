package org.foundation.push

enum class PushChannel(val wireValue: String) {
  FCM("fcm"),
  HMS("hms"),
  XIAOMI("xiaomi"),
  OPPO("oppo"),
  VIVO("vivo"),
  GETUI("getui"),
  MOCK("mock"),
}

enum class PushPermissionStatus(val wireValue: String) {
  GRANTED("granted"),
  DENIED("denied"),
}

data class PushRegistrationRecord(
  val channel: PushChannel,
  val deviceToken: String,
  val userId: String,
  val sessionEpoch: Long,
)

data class PushNotificationPayload(
  val notificationId: String,
  val title: String,
  val body: String,
  val deepLinkUri: String? = null,
  val targetUserId: String? = null,
  val badgeCount: Int? = null,
)

data class PushDeepLinkRouteResult(
  val routed: Boolean,
  val deepLinkUri: String? = null,
  val reason: String? = null,
)

/**
 * Vendor-neutral Android push channel provider implemented by FCM, HMS, Xiaomi, OPPO, vivo, or Mock.
 */
interface PushChannelProvider {
  val channel: PushChannel

  fun checkPermission(): PushPermissionStatus

  fun requestPermission(): PushPermissionStatus

  fun fetchDeviceToken(): String

  fun applyBadgeCount(count: Int)
}

/**
 * Android unified push bridge supporting FCM, HMS, and OEM vendor channels (Xiaomi / OPPO / vivo).
 * Enforces Privacy Consent Gate (E_CONSENT_REQUIRED), automatic token unbind + badge reset on
 * session change (unbindOnSessionChange), and cross-account deep-link target verification.
 */
class FoundationPushBridge(
  private val providers: Map<PushChannel, PushChannelProvider> = emptyMap(),
  private val defaultChannel: PushChannel = PushChannel.FCM,
  private val onUnbindToken: ((PushRegistrationRecord) -> Unit)? = null,
  private val onBindToken: ((PushRegistrationRecord) -> Unit)? = null,
) {
  companion object {
    const val ERROR_CONSENT_REQUIRED = "E_CONSENT_REQUIRED"
    const val ERROR_PERMISSION_DENIED = "E_PUSH_PERMISSION_DENIED"
    const val ERROR_USER_MISMATCH = "E_PUSH_USER_MISMATCH"
    const val ERROR_NO_DEEPLINK = "E_PUSH_NO_DEEPLINK"

    /**
     * Resolves the preferred Android push channel from device OEM and available push services.
     */
    fun resolveChannel(
      manufacturer: String,
      hasGms: Boolean,
      hasHms: Boolean,
    ): PushChannel {
      val normalized = manufacturer.trim().lowercase()
      return when {
        normalized.contains("huawei") || normalized.contains("honor") ->
          if (hasHms) PushChannel.HMS else if (hasGms) PushChannel.FCM else PushChannel.HMS
        normalized.contains("xiaomi") || normalized.contains("redmi") || normalized.contains("poco") ->
          if (hasGms) PushChannel.FCM else PushChannel.XIAOMI
        normalized.contains("oppo") || normalized.contains("oneplus") || normalized.contains("realme") ->
          if (hasGms) PushChannel.FCM else PushChannel.OPPO
        normalized.contains("vivo") || normalized.contains("iqoo") ->
          if (hasGms) PushChannel.FCM else PushChannel.VIVO
        hasGms -> PushChannel.FCM
        hasHms -> PushChannel.HMS
        else -> PushChannel.MOCK
      }
    }
  }

  private val lock = Any()
  private var activeChannel: PushChannel = defaultChannel
  private var consentGranted: Boolean = false
  private var badgeCount: Int = 0
  private var activeRegistration: PushRegistrationRecord? = null

  fun selectChannel(manufacturer: String, hasGms: Boolean, hasHms: Boolean): PushChannel {
    synchronized(lock) {
      activeChannel = resolveChannel(manufacturer, hasGms, hasHms)
      return activeChannel
    }
  }

  fun getChannel(): PushChannel {
    synchronized(lock) {
      return activeChannel
    }
  }

  fun setConsentGranted(granted: Boolean) {
    synchronized(lock) {
      consentGranted = granted
    }
  }

  fun isConsentGranted(): Boolean {
    synchronized(lock) {
      return consentGranted
    }
  }

  fun getActiveRegistration(): PushRegistrationRecord? {
    synchronized(lock) {
      return activeRegistration
    }
  }

  fun getBadgeCount(): Int {
    synchronized(lock) {
      return badgeCount
    }
  }

  fun requestPermission(): PushPermissionStatus {
    synchronized(lock) {
      if (!consentGranted) {
        return PushPermissionStatus.DENIED
      }
      val provider = providers[activeChannel]
      return provider?.requestPermission() ?: PushPermissionStatus.GRANTED
    }
  }

  fun fetchDeviceToken(): String {
    synchronized(lock) {
      check(consentGranted) { ERROR_CONSENT_REQUIRED }
      val provider = providers[activeChannel]
      return provider?.fetchDeviceToken() ?: "${activeChannel.wireValue}_android_token"
    }
  }

  fun registerForUser(userId: String, sessionEpoch: Long): PushRegistrationRecord {
    synchronized(lock) {
      check(consentGranted) { ERROR_CONSENT_REQUIRED }
      val trimmedUser = userId.trim()
      require(trimmedUser.isNotEmpty() && sessionEpoch > 0L) {
        "Non-empty userId and positive sessionEpoch are required."
      }
      val permission = requestPermission()
      check(permission == PushPermissionStatus.GRANTED) { ERROR_PERMISSION_DENIED }

      val previous = activeRegistration
      if (previous != null && (previous.userId != trimmedUser || previous.sessionEpoch != sessionEpoch)) {
        onUnbindToken?.invoke(previous)
        activeRegistration = null
        if (previous.userId != trimmedUser) {
          setBadgeCountInternal(0)
        }
      }

      val token = fetchDeviceToken()
      val record = PushRegistrationRecord(
        channel = activeChannel,
        deviceToken = token,
        userId = trimmedUser,
        sessionEpoch = sessionEpoch,
      )
      onBindToken?.invoke(record)
      activeRegistration = record
      return record
    }
  }

  /**
   * Immediately unbinds the previous user's token and resets badge count to 0 when the session
   * epoch changes (logout or account switch).
   */
  fun unbindOnSessionChange(epoch: Long): Boolean {
    synchronized(lock) {
      val previous = activeRegistration
      setBadgeCountInternal(0)
      if (previous == null) {
        return false
      }
      if (epoch <= 0L || previous.sessionEpoch <= epoch) {
        onUnbindToken?.invoke(previous)
        activeRegistration = null
        return true
      }
      return false
    }
  }

  fun revokeConsent(): Boolean {
    synchronized(lock) {
      consentGranted = false
      val previous = activeRegistration
      activeRegistration = null
      setBadgeCountInternal(0)
      if (previous != null) {
        onUnbindToken?.invoke(previous)
        return true
      }
      return false
    }
  }

  fun setBadgeCount(count: Int): Int {
    synchronized(lock) {
      return setBadgeCountInternal(count)
    }
  }

  fun routeNotificationClick(payload: PushNotificationPayload): PushDeepLinkRouteResult {
    synchronized(lock) {
      val targetUser = payload.targetUserId?.trim()
      val currentUser = activeRegistration?.userId
      if (!targetUser.isNullOrEmpty() && targetUser != currentUser) {
        return PushDeepLinkRouteResult(
          routed = false,
          reason = ERROR_USER_MISMATCH,
        )
      }
      val uri = payload.deepLinkUri?.trim()
      if (uri.isNullOrEmpty()) {
        return PushDeepLinkRouteResult(
          routed = false,
          reason = ERROR_NO_DEEPLINK,
        )
      }
      return PushDeepLinkRouteResult(
        routed = true,
        deepLinkUri = uri,
      )
    }
  }

  private fun setBadgeCountInternal(count: Int): Int {
    val clamped = if (count < 0) 0 else count
    badgeCount = clamped
    providers[activeChannel]?.applyBadgeCount(clamped)
    return clamped
  }
}
