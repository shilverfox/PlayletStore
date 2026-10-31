package com.boilerplate

import android.app.Activity
import android.content.Context

/** Production carries the public protocol but has no scanner/activity/camera dependency. */
internal object FoundationInternalDebugAdapter {
  fun hasCamera(context: Context) = false

  fun cameraPermission(context: Context) = "unavailable"

  fun launch(activity: Activity, id: String, requestCode: Int): Unit =
      throw UnsupportedOperationException("Scanner unavailable")

  fun cancelAndDrain(id: String) {}

  fun cancel(id: String) = Unit
}
