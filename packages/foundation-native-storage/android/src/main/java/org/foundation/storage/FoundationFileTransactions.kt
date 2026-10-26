package org.foundation.storage

/** Caller must validate controlled paths before invoking this internal syscall bridge. */
object FoundationFileTransactions {
  init { System.loadLibrary("foundation_storage") }
  @JvmStatic
  @Throws(java.io.IOException::class)
  external fun moveNoReplace(source: String, destination: String)
}
