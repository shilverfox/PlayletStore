package org.foundation.storage

import android.content.Context
import java.io.File

/**
 * Generic Files cannot become a back door to the old Storage namespaces once the protected V3 owner
 * exists. The check and actual generic IO share its flock; absence of a host configuration or a
 * deleted head does not disable the guard.
 */
object FoundationStorageLegacyBarrierV3 {
  private val active = ThreadLocal<File>()

  fun <T> withTransaction(context: Context, work: () -> T): T =
      FoundationStorageManagedLockV3.locked(context) { base ->
        check(active.get() == null) { "E_STORAGE_LOCK_REENTRY" }
        active.set(base)
        try {
          work()
        } finally {
          active.remove()
        }
      }

  fun checkAccess(path: String) {
    val protected =
        listOf("pointers/storage", "pointers/storage-accounts").any {
          path == it || path.startsWith("$it/")
        }
    if (!protected) return
    val base = checkNotNull(active.get()) { "E_STORAGE_LEGACY_LOCK_REQUIRED" }
    check(!FoundationStorageManagedLockV3.managedPresent(base)) { "E_STORAGE_V3_REQUIRED" }
  }
}
