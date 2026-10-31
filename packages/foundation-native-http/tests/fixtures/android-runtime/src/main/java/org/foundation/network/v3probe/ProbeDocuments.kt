package org.foundation.network.v3probe

import android.database.Cursor
import android.database.MatrixCursor
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract.Document
import android.provider.DocumentsContract.Root
import android.provider.DocumentsProvider
import java.io.File

/** User-visible isolated fixture source. Never points into a consumer namespace. */
class ProbeDocuments : DocumentsProvider() {
  override fun onCreate() = true

  private val columns =
      arrayOf(
          Document.COLUMN_DOCUMENT_ID,
          Document.COLUMN_DISPLAY_NAME,
          Document.COLUMN_MIME_TYPE,
          Document.COLUMN_FLAGS,
          Document.COLUMN_SIZE)

  override fun queryRoots(projection: Array<out String>?): Cursor =
      MatrixCursor(
              arrayOf(
                  Root.COLUMN_ROOT_ID,
                  Root.COLUMN_DOCUMENT_ID,
                  Root.COLUMN_TITLE,
                  Root.COLUMN_FLAGS,
                  Root.COLUMN_MIME_TYPES))
          .apply {
            addRow(
                arrayOf(
                    "fixture",
                    "root",
                    "Foundation Network Fixture",
                    Root.FLAG_SUPPORTS_IS_CHILD,
                    "*/*"))
          }

  override fun queryDocument(id: String, projection: Array<out String>?): Cursor =
      MatrixCursor(columns).apply {
        addRow(
            if (id == "root")
                arrayOf(
                    "root",
                    "Foundation Network Fixture",
                    Document.MIME_TYPE_DIR,
                    Document.FLAG_DIR_PREFERS_GRID,
                    0)
            else arrayOf("upload", "upload.txt", "application/octet-stream", 0, 12))
      }

  override fun queryChildDocuments(
      id: String,
      projection: Array<out String>?,
      sort: String?
  ): Cursor =
      MatrixCursor(columns).apply {
        if (id == "root") addRow(arrayOf("upload", "upload.txt", "application/octet-stream", 0, 12))
      }

  override fun openDocument(
      id: String,
      mode: String,
      signal: CancellationSignal?
  ): ParcelFileDescriptor {
    require(id == "upload" && mode == "r")
    val file = File(checkNotNull(context).cacheDir, "selected-source.txt")
    file.writeText("local-upload")
    return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
  }

  override fun isChildDocument(parent: String, child: String) =
      parent == "root" && child == "upload"
}
