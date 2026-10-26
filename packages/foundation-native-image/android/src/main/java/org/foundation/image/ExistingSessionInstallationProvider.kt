package org.foundation.image

import android.content.Context
import java.io.File
import org.foundation.storage.FoundationCommitAndroidFiles

/** Explicit compatibility adapter for the existing Session-owned installation material. Never creates it. */
object ExistingSessionInstallationProvider : InstallationProvider {
  override fun readExisting(context: Context): String {
    val file = File(context.noBackupFilesDir, "foundation-session-v2/installation.id")
    require(!FoundationCommitAndroidFiles.isSymbolicLink(file.parentFile!!) && !FoundationCommitAndroidFiles.isSymbolicLink(file) && file.isFile && file.length() == 36L) { "E_IMAGE_HOST_IDENTITY" }
    return file.readText(Charsets.US_ASCII).also { require(it.matches(Regex("[a-f0-9-]{36}"))) { "E_IMAGE_HOST_IDENTITY" } }
  }
}
