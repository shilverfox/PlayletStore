package com.boilerplate

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat

/** Included only in the explicit debug/release internal source sets. */
internal object FoundationInternalDebugAdapter {
  fun hasCamera(context: Context) =
      context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)

  fun cameraPermission(context: Context) =
      if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
          PackageManager.PERMISSION_GRANTED)
          "granted"
      else "not-granted"

  fun launch(activity: Activity, id: String, requestCode: Int) {
    FoundationScanActivity.prepare(id)
    activity.startActivityForResult(
        Intent(activity, FoundationScanActivity::class.java).putExtra("requestId", id), requestCode)
  }

  fun cancel(id: String) = FoundationScanActivity.cancel(id)

  fun cancelAndDrain(id: String) = FoundationScanActivity.cancelAndDrain(id)
}
