package org.foundation.permissions

import android.content.Context
import android.content.pm.PackageManager

/** Native-only immutable policy; no JS method can alter it. */
enum class CameraAvailability {
  UNAVAILABLE,
  SYSTEM_FEATURE_CAMERA_ANY;

  internal fun hasCamera(context:Context):Boolean = when(this) {
    UNAVAILABLE -> false
    SYSTEM_FEATURE_CAMERA_ANY -> context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)
  }
}

/** The process broker freezes this value at configuration or first availability use. */
data class PermissionsHostConfiguration(val cameraAvailability:CameraAvailability=CameraAvailability.UNAVAILABLE)
