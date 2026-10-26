package org.foundation.image

import android.content.Context

fun interface InstallationProvider {
  /** Read existing authoritative installation material; never create a replacement identity. */
  fun readExisting(context: Context): String
}
internal fun verifiedInstallation(context: Context, provider: InstallationProvider?): String =
  (provider ?: error("E_IMAGE_HOST_IDENTITY")).readExisting(context).also {
    require(it.matches(Regex("[a-f0-9-]{36}"))) { "E_IMAGE_HOST_IDENTITY" }
  }
