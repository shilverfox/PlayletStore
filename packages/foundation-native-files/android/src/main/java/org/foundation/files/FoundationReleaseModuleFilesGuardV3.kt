package org.foundation.files

/** Native-only early classifier. Controlled Release IO never traverses the raw bridge. */
object FoundationReleaseModuleFilesGuardV3 {
  @Volatile private var configured: Pair<String, () -> Boolean>? = null

  @Synchronized
  fun configure(applicationId: String, managed: () -> Boolean) {
    check(applicationId.isNotEmpty()) { "E_RELEASE_FILES_HOST" }
    check(configured == null || configured!!.first == applicationId) { "E_RELEASE_FILES_HOST" }
    if (configured == null) configured = applicationId to managed
  }

  private fun owned(raw: String): Boolean {
    val p = raw.trimEnd('/').lowercase(java.util.Locale.ROOT)
    return p == "installed/release" ||
        p.startsWith("installed/release/") ||
        p == "pointers/release" ||
        p.startsWith("pointers/release/") ||
        p == "pointers/release-combos" ||
        p.startsWith("pointers/release-combos/") ||
        p.startsWith("staging/modules-release-v3-") ||
        p.startsWith("journals/release-v3-") ||
        p.startsWith("quarantine/release-v3-")
  }

  internal fun hidden(path: String): Boolean =
      owned(path) && (configured?.second?.invoke() ?: false)

  internal fun check(path: String, mutating: Boolean) {
    val p = path.trimEnd('/').lowercase(java.util.Locale.ROOT)
    if (!owned(p) &&
        !(mutating && p.startsWith("locks/rc-")) &&
        !(mutating &&
            p in
                setOf(
                    "installed",
                    "pointers",
                    "staging",
                    "journals",
                    "quarantine",
                    "locks",
                    "locks/foundation-modules.lock")))
        return
    check(!(configured?.second?.invoke() ?: false)) { "E_RELEASE_V3_NATIVE_SCOPE_REQUIRED" }
  }
}
