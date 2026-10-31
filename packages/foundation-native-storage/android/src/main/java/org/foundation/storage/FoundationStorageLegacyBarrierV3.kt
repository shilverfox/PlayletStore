package org.foundation.storage

import android.content.Context
import java.io.File
import java.util.Locale

/**
 * Generic Files cannot become a back door to the old Storage namespaces once the protected V3 owner
 * exists. The check and actual generic IO share its flock; absence of a host configuration or a
 * deleted head does not disable the guard.
 */
object FoundationStorageLegacyBarrierV3 {
  private val active = ThreadLocal<File>()
  private val activeContext = ThreadLocal<Context>()
  @Volatile private var sourceGuard: ((Context) -> Boolean)? = null

  /** Native Session registers its authenticated read-only classifier before RN starts. */
  @Synchronized
  fun configureSourceGuard(guard: (Context) -> Boolean) {
    check(sourceGuard == null || sourceGuard === guard) { "E_STORAGE_SOURCE_GUARD_CONFIGURED" }
    sourceGuard = guard
  }

  fun <T> withTransaction(context: Context, work: () -> T): T =
      FoundationStorageManagedLockV3.locked(context) { base ->
        check(active.get() == null) { "E_STORAGE_LOCK_REENTRY" }
        active.set(base)
        activeContext.set(context.applicationContext)
        try {
          work()
        } finally {
          active.remove()
          activeContext.remove()
        }
      }

  fun checkAccess(path: String) {
    val reservedPath = path.lowercase(Locale.ROOT)
    val protected =
        listOf("pointers/storage", "pointers/storage-accounts").any {
          reservedPath == it || reservedPath.startsWith("$it/")
        }
    if (!protected) return
    val base = checkNotNull(active.get()) { "E_STORAGE_LEGACY_LOCK_REQUIRED" }
    val sourceManaged =
        sourceGuard?.let { guard ->
          try {
            guard(checkNotNull(activeContext.get()))
          } catch (_: Exception) {
            true
          }
        } ?: false
    check(!sourceManaged) { "E_STORAGE_V3_REQUIRED" }
    check(!FoundationStorageManagedLockV3.managedPresent(base)) { "E_STORAGE_V3_REQUIRED" }
  }
}
