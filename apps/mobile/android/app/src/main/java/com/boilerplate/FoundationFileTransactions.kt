package com.boilerplate

/** Caller must validate controlled paths before invoking this internal syscall bridge. */
object FoundationFileTransactions {
  init { System.loadLibrary("appmodules") }
  @JvmStatic
  @Throws(java.io.IOException::class)
  external fun moveNoReplace(source: String, destination: String)
}
