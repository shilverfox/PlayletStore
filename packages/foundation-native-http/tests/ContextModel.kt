package android.content

import java.io.File
import android.app.Activity
import android.net.Uri
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor

/** Explicit JVM model only; ART probe separately verifies actual Android IO. */
open class Context(root: File) {
  val filesDir = File(root, "files").apply { mkdirs() }
  val cacheDir = File(root, "cache").apply { mkdirs() }
  val noBackupFilesDir = File(root, "no-backup").apply { mkdirs() }
  val packageName = "org.example.httpconsumer"
  val applicationContext: Context
    get() = this

  val contentResolver = ContentResolver()
}

class ContentResolver {
  fun openFileDescriptor(
      uri: Uri,
      mode: String,
      cancellation: CancellationSignal
  ): ParcelFileDescriptor? = throw UnsupportedOperationException("Picker requires ART probe")
}

class Intent(val action: String = "") {
  var data: Uri? = null
  var type: String? = null

  fun addCategory(value: String) = this

  fun addFlags(value: Int) = this

  fun putExtra(key: String, values: Array<String>) = this

  companion object {
    const val ACTION_OPEN_DOCUMENT = "open"
    const val CATEGORY_OPENABLE = "openable"
    const val FLAG_GRANT_READ_URI_PERMISSION = 1
    const val EXTRA_MIME_TYPES = "types"
  }
}
