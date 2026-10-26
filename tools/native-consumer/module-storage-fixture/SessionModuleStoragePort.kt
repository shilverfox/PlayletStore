package org.foundation.session
import android.content.Context
/** Interface type port only; no Session implementation is copied into the fixture. */
interface SessionModuleStoragePort {
  fun <T> withExclusiveLock(context: Context, work: () -> T): T
  fun validateEmptyLegacyInventory(context: Context)
}
