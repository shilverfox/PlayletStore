package org.foundation.push

/**
 * Configuration for GeTui (个推) Android Push SDK.
 */
data class GeTuiConfig(
  val appId: String,
  val appKey: String,
  val appSecret: String? = null,
  val enableVendorChannels: Boolean = true,
)

/**
 * Thin SDK driver interface wrapping GeTui Android PushManager APIs:
 * - PushManager.getInstance().initialize(context)
 * - PushManager.getInstance().getClientid(context)
 * - PushManager.getInstance().bindAlias(context, alias, sn)
 * - PushManager.getInstance().unBindAlias(context, alias, isSelf, sn)
 * - PushManager.getInstance().setBadgeNum(context, count)
 * - PushManager.getInstance().turnOffPush(context)
 */
interface GeTuiSdkDriver {
  fun initialize(config: GeTuiConfig)

  fun getClientid(): String

  fun bindAlias(alias: String, sn: String): Boolean

  fun unBindAlias(alias: String, sn: String, isSelf: Boolean = true): Boolean

  fun setBadgeNum(count: Int)

  fun turnOffPush()

  fun checkPermission(): PushPermissionStatus

  fun requestPermission(): PushPermissionStatus
}

/**
 * Android GeTui (个推) push channel provider implementing PushChannelProvider with strict
 * MIIT privacy compliance:
 * - driver.initialize(config) is strictly deferred until setConsentGranted(true).
 * - fetchDeviceToken() / bindAlias() throw IllegalStateException(E_CONSENT_REQUIRED) before consent.
 * - revokeConsent() immediately calls driver.turnOffPush() and resets badge to 0.
 */
class GeTuiPushProvider(
  private val config: GeTuiConfig,
  private val driver: GeTuiSdkDriver,
) : PushChannelProvider {
  override val channel: PushChannel = PushChannel.GETUI

  private val lock = Any()
  private var consentGranted: Boolean = false
  private var initialized: Boolean = false
  private var badgeCount: Int = 0
  private var seqCounter: Long = 0L

  fun setConsentGranted(granted: Boolean) {
    synchronized(lock) {
      consentGranted = granted
      if (granted && !initialized) {
        driver.initialize(config)
        initialized = true
      }
    }
  }

  fun isConsentGranted(): Boolean {
    synchronized(lock) {
      return consentGranted
    }
  }

  fun isInitialized(): Boolean {
    synchronized(lock) {
      return initialized
    }
  }

  fun getBadgeCount(): Int {
    synchronized(lock) {
      return badgeCount
    }
  }

  override fun checkPermission(): PushPermissionStatus {
    synchronized(lock) {
      if (!consentGranted) {
        return PushPermissionStatus.DENIED
      }
      return driver.checkPermission()
    }
  }

  override fun requestPermission(): PushPermissionStatus {
    synchronized(lock) {
      if (!consentGranted) {
        return PushPermissionStatus.DENIED
      }
      ensureInitializedLocked()
      return driver.requestPermission()
    }
  }

  override fun fetchDeviceToken(): String {
    synchronized(lock) {
      check(consentGranted) { FoundationPushBridge.ERROR_CONSENT_REQUIRED }
      ensureInitializedLocked()
      return driver.getClientid()
    }
  }

  override fun applyBadgeCount(count: Int) {
    synchronized(lock) {
      val clamped = if (count < 0) 0 else count
      badgeCount = clamped
      driver.setBadgeNum(clamped)
    }
  }

  fun bindAlias(userId: String, sessionEpoch: Long): Boolean {
    synchronized(lock) {
      check(consentGranted) { FoundationPushBridge.ERROR_CONSENT_REQUIRED }
      val trimmed = userId.trim()
      require(trimmed.isNotEmpty() && sessionEpoch > 0L) {
        "Non-empty userId and positive sessionEpoch are required."
      }
      ensureInitializedLocked()
      val sn = nextSequenceNumberLocked("bind", trimmed, sessionEpoch)
      return driver.bindAlias(trimmed, sn)
    }
  }

  fun unbindAlias(userId: String, sessionEpoch: Long): Boolean {
    synchronized(lock) {
      val trimmed = userId.trim()
      if (trimmed.isEmpty()) {
        return false
      }
      val sn = nextSequenceNumberLocked("unbind", trimmed, sessionEpoch)
      return driver.unBindAlias(trimmed, sn, isSelf = true)
    }
  }

  fun revokeConsent() {
    synchronized(lock) {
      consentGranted = false
      initialized = false
      badgeCount = 0
      driver.turnOffPush()
      driver.setBadgeNum(0)
    }
  }

  private fun ensureInitializedLocked() {
    check(consentGranted) { FoundationPushBridge.ERROR_CONSENT_REQUIRED }
    if (!initialized) {
      driver.initialize(config)
      initialized = true
    }
  }

  private fun nextSequenceNumberLocked(prefix: String, userId: String, sessionEpoch: Long): String {
    seqCounter += 1L
    return "${prefix}_${userId}_${sessionEpoch}_${seqCounter}"
  }
}
