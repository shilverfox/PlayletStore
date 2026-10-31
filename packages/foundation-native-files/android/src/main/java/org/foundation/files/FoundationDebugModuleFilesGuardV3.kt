package org.foundation.files

/**
 * Frozen native host predicate; JS cannot disable the managed Debug namespace boundary. Controlled
 * Debug IO uses its own exact Scope+module-lock path.
 */
object FoundationDebugModuleFilesGuardV3 {
  @Volatile private var configured: Pair<String, () -> Boolean>? = null

  @Synchronized
  fun configure(applicationId: String, usesSchema3: () -> Boolean) {
    val before = configured
    check(before == null || before.first == applicationId) { "E_DEBUG_FILES_HOST" }
    if (before == null) configured = applicationId to usesSchema3
  }

  internal fun hidden(rawPath: String): Boolean {
    val path = rawPath.lowercase(java.util.Locale.ROOT)
    val debug =
        path == "installed/debug" ||
            path.startsWith("installed/debug/") ||
            path == "pointers/debug" ||
            path.startsWith("pointers/debug/") ||
            path.startsWith("staging/modules-debug-") ||
            path.startsWith("journals/debug-") ||
            path.startsWith("quarantine/debug-")
    return debug && (configured?.second?.invoke() ?: false)
  }

  internal fun check(path: String, mutating: Boolean) {
    val p = path.trimEnd('/').lowercase(java.util.Locale.ROOT)
    val debug =
        p == "installed/debug" ||
            p.startsWith("installed/debug/") ||
            p == "pointers/debug" ||
            p.startsWith("pointers/debug/") ||
            p.startsWith("staging/modules-debug-") ||
            p.startsWith("journals/debug-") ||
            p.startsWith("quarantine/debug-")
    val ancestor =
        mutating &&
            (p in setOf("installed", "pointers", "staging", "journals", "quarantine", "locks") ||
                p == "locks/foundation-modules.lock")
    if (!debug && !ancestor) return
    val host = configured ?: return
    check(!host.second()) { "E_DEBUG_V3_NATIVE_SCOPE_REQUIRED" }
  }
}
