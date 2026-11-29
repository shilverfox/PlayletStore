package org.foundation.mediapicker

import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong

/**
 * Android unified media picker & upload isolation bridge for @foundation/media-picker.
 *
 * - Uses ActivityResultContracts.PickVisualMedia for photo/video library selection
 *   and ActivityResultContracts.TakePicture for camera capture.
 * - Enforces runtime permission checks before launching camera/photos contracts.
 * - Guards MIME allowlist (image/jpeg, image/png, image/webp, video/mp4) and maxBytes.
 * - Atomically aborts active uploads and wipes resume offsets on cancelForUserSwitch(epoch).
 */
class FoundationMediaPickerBridge(
    private val context: Context,
    private val defaultMaxBytes: Long = DEFAULT_MAX_BYTES,
    allowedMimes: Set<String> = ALLOWED_MEDIA_MIMES,
) {
    companion object {
        const val E_MEDIA_PERMISSION_DENIED = "E_MEDIA_PERMISSION_DENIED"
        const val E_MEDIA_UNSUPPORTED_MIME = "E_MEDIA_UNSUPPORTED_MIME"
        const val E_MEDIA_TOO_LARGE = "E_MEDIA_TOO_LARGE"
        const val E_MEDIA_UPLOAD_ABORTED = "E_MEDIA_UPLOAD_ABORTED"
        const val E_MEDIA_AUTH_REQUIRED = "E_MEDIA_AUTH_REQUIRED"
        const val E_MEDIA_CHUNK_FAILED = "E_MEDIA_CHUNK_FAILED"

        const val DEFAULT_MAX_BYTES: Long = 50L * 1024L * 1024L

        val ALLOWED_MEDIA_MIMES: Set<String> = setOf(
            "image/jpeg",
            "image/png",
            "image/webp",
            "video/mp4",
        )
    }

    data class ValidationResult(
        val ok: Boolean,
        val errorCode: String? = null,
        val message: String? = null,
    )

    private val normalizedAllowedMimes: Set<String> =
        allowedMimes.map { it.trim().lowercase() }.toSet()

    private val currentSessionEpoch = AtomicLong(0L)
    private val activeUploadEpochs = ConcurrentHashMap<String, Long>()
    private val resumeOffsets = ConcurrentHashMap<String, Long>()

    val sessionEpoch: Long
        get() = currentSessionEpoch.get()

    fun checkPermission(source: String): Boolean {
        val permission = when (source) {
            "camera" -> android.Manifest.permission.CAMERA
            "photos" -> android.Manifest.permission.READ_MEDIA_IMAGES
            else -> return false
        }
        return ContextCompat.checkSelfPermission(context, permission) ==
            PackageManager.PERMISSION_GRANTED
    }

    fun validateAsset(
        mimeType: String,
        sizeBytes: Long,
        maxBytes: Long = defaultMaxBytes,
    ): ValidationResult {
        val normalized = mimeType.trim().lowercase()
        if (!normalizedAllowedMimes.contains(normalized)) {
            return ValidationResult(
                ok = false,
                errorCode = E_MEDIA_UNSUPPORTED_MIME,
                message = "Unsupported MIME type: $mimeType",
            )
        }
        if (maxBytes > 0L && sizeBytes > maxBytes) {
            return ValidationResult(
                ok = false,
                errorCode = E_MEDIA_TOO_LARGE,
                message = "Asset size ($sizeBytes bytes) exceeds maxBytes ($maxBytes)",
            )
        }
        return ValidationResult(ok = true)
    }

    fun launchPickVisualMedia(
        launcher: ActivityResultLauncher<PickVisualMediaRequest>,
        kind: String,
    ): ValidationResult {
        if (!checkPermission("photos")) {
            return ValidationResult(
                ok = false,
                errorCode = E_MEDIA_PERMISSION_DENIED,
                message = "Photos permission denied",
            )
        }
        val mediaType = if (kind == "video") {
            ActivityResultContracts.PickVisualMedia.VideoOnly
        } else {
            ActivityResultContracts.PickVisualMedia.ImageOnly
        }
        launcher.launch(PickVisualMediaRequest(mediaType))
        return ValidationResult(ok = true)
    }

    fun launchCameraCapture(
        launcher: ActivityResultLauncher<Uri>,
        outputUri: Uri,
    ): ValidationResult {
        if (!checkPermission("camera")) {
            return ValidationResult(
                ok = false,
                errorCode = E_MEDIA_PERMISSION_DENIED,
                message = "Camera permission denied",
            )
        }
        launcher.launch(outputUri)
        return ValidationResult(ok = true)
    }

    fun registerUpload(uploadId: String, epoch: Long): ValidationResult {
        val activeEpoch = currentSessionEpoch.get()
        if (epoch < activeEpoch) {
            return ValidationResult(
                ok = false,
                errorCode = E_MEDIA_UPLOAD_ABORTED,
                message = "Stale session epoch $epoch (current: $activeEpoch)",
            )
        }
        if (epoch > activeEpoch) {
            currentSessionEpoch.compareAndSet(activeEpoch, epoch)
        }
        activeUploadEpochs[uploadId] = epoch
        return ValidationResult(ok = true)
    }

    fun isUploadActive(uploadId: String, epoch: Long): Boolean {
        return activeUploadEpochs[uploadId] == epoch && currentSessionEpoch.get() == epoch
    }

    fun cancelForUserSwitch(epoch: Long): Int {
        currentSessionEpoch.updateAndGet { current ->
            if (epoch > current) epoch else current + 1L
        }
        val cancelled = activeUploadEpochs.size
        activeUploadEpochs.clear()
        resumeOffsets.clear()
        return cancelled
    }
}
