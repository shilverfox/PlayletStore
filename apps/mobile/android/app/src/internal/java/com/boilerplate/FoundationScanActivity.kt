package com.boilerplate

/** Legacy host name; the scanner and its native drain are owned by the SDK. */
class FoundationScanActivity : org.foundation.debugtools.FoundationScannerActivity() {
  companion object {
    fun prepare(id: String) = org.foundation.debugtools.FoundationScannerActivity.prepare(id)
    fun cancel(id: String) = org.foundation.debugtools.FoundationScannerActivity.cancel(id)
    fun cancelAndDrain(id: String) = org.foundation.debugtools.FoundationScannerActivity.cancelAndDrain(id)
  }
}
