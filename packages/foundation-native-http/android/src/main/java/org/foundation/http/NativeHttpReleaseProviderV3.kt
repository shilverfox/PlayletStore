package org.foundation.http

import com.facebook.react.bridge.ReactApplicationContext
import org.foundation.storage.ResourceFenceV3
import org.foundation.storage.ResourceIdentityV3
import org.json.JSONObject

/** Trusted native lifetime, not a JS grant. Close follows actual physical settlement. */
interface NativeReleaseWorkV3 : AutoCloseable {
  val sessionId: String

  fun recordDrainFailure(error: Exception)

  fun checkpoint()

  fun cancelWith(key: Any, cancel: () -> Unit)

  fun retainTransfer(handle: String, revoke: () -> Unit)
}

data class NativeReleaseDownloadV3(
    val identity: ResourceIdentityV3,
    val fence: ResourceFenceV3,
    val sessionId: String,
    val url: String,
    val authorization: String,
    val size: Long,
    val sha256: String,
    val work: NativeReleaseWorkV3
) {
  override fun toString() = "NativeReleaseDownloadV3(<redacted>)"
}

interface NativeHttpReleaseProviderV3 {
  fun prepareReleaseDownload(
      caller: ReactApplicationContext,
      input: JSONObject
  ): NativeReleaseDownloadV3

  fun acquireReleaseControl(
      caller: ReactApplicationContext,
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      sessionId: String
  ): NativeReleaseWorkV3

  fun checkReleaseRuntime(caller: ReactApplicationContext, token: String)
}
