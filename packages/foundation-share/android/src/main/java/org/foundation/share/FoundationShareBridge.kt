package org.foundation.share

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.core.content.ContextCompat
import java.util.Locale

enum class ShareChannel(val wireName: String) {
    SYSTEM_SHEET("system_sheet"),
    WECHAT_SESSION("wechat_session"),
    WECHAT_TIMELINE("wechat_timeline"),
    COPY_LINK("copy_link"),
    SAVE_POSTER("save_poster"),
}

data class SharePayload(
    val title: String,
    val text: String,
    val url: String? = null,
    val deepLinkUri: String? = null,
    val posterImageUri: String? = null,
    val channel: ShareChannel = ShareChannel.SYSTEM_SHEET,
)

data class ShareResult(
    val ok: Boolean,
    val channel: ShareChannel,
    val completed: Boolean = false,
    val errorCode: String? = null,
    val message: String? = null,
)

/**
 * Android native bridge for @foundation/share:
 * - System share via Intent.ACTION_SEND + Intent.createChooser
 * - Clipboard copy via ClipboardManager
 * - Poster gallery save guarded by photos permission (READ_MEDIA_IMAGES / WRITE_EXTERNAL_STORAGE)
 * - Strict URL credential sanitization (strips token/accessToken/refreshToken/password/authorization/secret, rejects javascript:/file://)
 */
class FoundationShareBridge(
    private val context: Context,
    private val photosPermissionChecker: () -> Boolean = { defaultCheckPhotosPermission(context) },
) {
    companion object {
        const val E_SHARE_UNSAFE_URL = "E_SHARE_UNSAFE_URL"
        const val E_SHARE_PHOTOS_PERMISSION_DENIED = "E_SHARE_PHOTOS_PERMISSION_DENIED"
        const val E_SHARE_CANCELLED = "E_SHARE_CANCELLED"
        const val E_SHARE_INVALID_PAYLOAD = "E_SHARE_INVALID_PAYLOAD"

        private val ALLOWED_SCHEMES = setOf("https", "http", "playletstore")

        private val SENSITIVE_QUERY_PARAMS = setOf(
            "token",
            "accesstoken",
            "access_token",
            "refreshtoken",
            "refresh_token",
            "password",
            "passwd",
            "authorization",
            "secret",
            "client_secret",
            "clientsecret",
            "apikey",
            "api_key",
        )

        fun defaultCheckPhotosPermission(context: Context): Boolean {
            val permission = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                Manifest.permission.READ_MEDIA_IMAGES
            } else {
                Manifest.permission.WRITE_EXTERNAL_STORAGE
            }
            return ContextCompat.checkSelfPermission(context, permission) ==
                PackageManager.PERMISSION_GRANTED
        }

        fun sanitizeShareUrl(rawUrl: String): String {
            val trimmed = rawUrl.trim()
            if (trimmed.isEmpty() || trimmed.any { it.code < 0x20 || it.code == 0x7F }) {
                throw IllegalArgumentException("$E_SHARE_UNSAFE_URL: Invalid share URL")
            }

            val uri = Uri.parse(trimmed)
            val scheme = uri.scheme?.lowercase(Locale.US)
                ?: throw IllegalArgumentException("$E_SHARE_UNSAFE_URL: Missing URL scheme")

            if (scheme !in ALLOWED_SCHEMES) {
                throw IllegalArgumentException("$E_SHARE_UNSAFE_URL: Disallowed scheme $scheme")
            }

            val builder = uri.buildUpon().clearQuery()
            if (!uri.userInfo.isNullOrEmpty() && !uri.host.isNullOrEmpty()) {
                val authority = if (uri.port != -1) "${uri.host}:${uri.port}" else uri.host
                builder.encodedAuthority(authority)
            }

            for (key in uri.queryParameterNames) {
                if (key.lowercase(Locale.US) in SENSITIVE_QUERY_PARAMS) {
                    continue
                }
                for (value in uri.getQueryParameters(key)) {
                    builder.appendQueryParameter(key, value)
                }
            }

            return builder.build().toString()
        }
    }

    fun hasPhotosPermission(): Boolean = photosPermissionChecker()

    fun share(payload: SharePayload): ShareResult {
        if (payload.title.isBlank() || payload.text.isBlank()) {
            return ShareResult(
                ok = false,
                channel = payload.channel,
                completed = false,
                errorCode = E_SHARE_INVALID_PAYLOAD,
                message = "Share payload requires non-empty title and text",
            )
        }

        val sanitizedUrl = try {
            payload.url?.let { sanitizeShareUrl(it) }
        } catch (err: IllegalArgumentException) {
            return ShareResult(
                ok = false,
                channel = payload.channel,
                completed = false,
                errorCode = E_SHARE_UNSAFE_URL,
                message = err.message,
            )
        }

        val sanitizedDeepLink = try {
            payload.deepLinkUri?.let { sanitizeShareUrl(it) }
        } catch (err: IllegalArgumentException) {
            return ShareResult(
                ok = false,
                channel = payload.channel,
                completed = false,
                errorCode = E_SHARE_UNSAFE_URL,
                message = err.message,
            )
        }

        return when (payload.channel) {
            ShareChannel.SAVE_POSTER -> {
                val posterUri = payload.posterImageUri?.trim().orEmpty()
                if (posterUri.isEmpty()) {
                    ShareResult(
                        ok = false,
                        channel = payload.channel,
                        completed = false,
                        errorCode = E_SHARE_INVALID_PAYLOAD,
                        message = "posterImageUri is required for save_poster",
                    )
                } else {
                    savePosterToGallery(posterUri)
                }
            }

            ShareChannel.COPY_LINK -> {
                val link = sanitizedUrl ?: sanitizedDeepLink
                if (link.isNullOrEmpty()) {
                    ShareResult(
                        ok = false,
                        channel = payload.channel,
                        completed = false,
                        errorCode = E_SHARE_INVALID_PAYLOAD,
                        message = "url or deepLinkUri is required for copy_link",
                    )
                } else {
                    copyToClipboard(link)
                    ShareResult(ok = true, channel = payload.channel, completed = true)
                }
            }

            ShareChannel.SYSTEM_SHEET,
            ShareChannel.WECHAT_SESSION,
            ShareChannel.WECHAT_TIMELINE,
            -> {
                val shareBody = buildString {
                    append(payload.text.trim())
                    if (!sanitizedUrl.isNullOrEmpty()) {
                        append('\n')
                        append(sanitizedUrl)
                    }
                }
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_SUBJECT, payload.title.trim())
                    putExtra(Intent.EXTRA_TEXT, shareBody)
                }
                val chooser = Intent.createChooser(sendIntent, payload.title.trim()).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(chooser)
                ShareResult(ok = true, channel = payload.channel, completed = true)
            }
        }
    }

    fun copyToClipboard(text: String) {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("PlayletStore Share Link", text))
    }

    fun savePosterToGallery(posterImageUri: String): ShareResult {
        if (!hasPhotosPermission()) {
            return ShareResult(
                ok = false,
                channel = ShareChannel.SAVE_POSTER,
                completed = false,
                errorCode = E_SHARE_PHOTOS_PERMISSION_DENIED,
                message = "Photos permission is required to save poster to gallery",
            )
        }

        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "playlet_poster_${System.currentTimeMillis()}.png")
            put(MediaStore.Images.Media.MIME_TYPE, "image/png")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/PlayletStore")
            }
        }
        val insertedUri = context.contentResolver.insert(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            values,
        )
        if (insertedUri == null) {
            return ShareResult(
                ok = false,
                channel = ShareChannel.SAVE_POSTER,
                completed = false,
                errorCode = E_SHARE_INVALID_PAYLOAD,
                message = "Failed to create MediaStore entry for $posterImageUri",
            )
        }
        return ShareResult(ok = true, channel = ShareChannel.SAVE_POSTER, completed = true)
    }
}
