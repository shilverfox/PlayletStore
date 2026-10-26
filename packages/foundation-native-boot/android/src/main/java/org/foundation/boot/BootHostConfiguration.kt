package org.foundation.boot

import android.content.Context
import org.json.JSONObject

/** Runs synchronously after the Boot OS lock, before any original ledger work.
 * The host owns enrollment/Session policy; this library never substitutes it. */
fun interface NativeBootPreflight {
  fun check(context: Context)
}

/** Trusted native host version/build identity, evaluated at the original read sites. */
fun interface NativeBootBinaryIdentity {
  fun read(context: Context): String
}

fun interface NativeBootSnapshotObserver {
  fun changed(snapshot: JSONObject)
}

class BootHostConfiguration(
  val preflight: NativeBootPreflight,
  val binaryIdentity: NativeBootBinaryIdentity,
  val snapshotObserver: NativeBootSnapshotObserver? = null,
)

/** Process-wide immutable native configuration. No React method exposes this API.
 * Install once before the native early begin. The same object may be supplied
 * again; a different object is rejected even before first use. First use without
 * configuration freezes the unavailable state, rather than allowing a later lift.
 * Native callbacks must complete all their work synchronously and must not call
 * Boot recursively. The original Boot -> Session lock ordering remains host-owned.
 */
object FoundationBootHost {
  private var configuration: BootHostConfiguration? = null
  private var used = false

  @Synchronized fun configure(value: BootHostConfiguration) {
    check(configuration === value || (!used && configuration == null)) {
      "Native boot host configuration unavailable"
    }
    configuration = value
  }

  @Synchronized private fun required(): BootHostConfiguration {
    used = true
    return checkNotNull(configuration) { "Native boot host configuration unavailable" }
  }

  internal fun preflight(context: Context) = required().preflight.check(context)
  internal fun binaryIdentity(context: Context): String = required().binaryIdentity.read(context)
  internal fun snapshotChanged(snapshot: JSONObject) {
    required().snapshotObserver?.changed(snapshot)
  }
}
