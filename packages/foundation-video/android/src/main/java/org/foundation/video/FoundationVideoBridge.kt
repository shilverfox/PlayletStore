package org.foundation.video

import java.util.Collections
import java.util.LinkedHashMap

enum class VideoSourcePolicy(val wireValue: String) {
  PUBLIC("public"),
  PRIVATE("private");

  companion object {
    fun fromWire(value: String): VideoSourcePolicy =
      when (value.trim().lowercase()) {
        "private" -> PRIVATE
        else -> PUBLIC
      }
  }
}

enum class VideoPlaybackState {
  IDLE,
  LOADING,
  PLAYING,
  PAUSED,
  BUFFERING,
  ENDED,
  ERROR,
}

data class VideoPlaybackSnapshot(
  val state: VideoPlaybackState,
  val url: String?,
  val policy: VideoSourcePolicy,
  val sessionEpoch: Long,
  val positionMs: Long,
  val playbackRate: Float,
  val muted: Boolean,
  val errorCode: String? = null,
)

/**
 * Android session-aware video playback bridge.
 * Enforces private source header isolation and strips all private credentials on revokeSession().
 */
class FoundationVideoBridge {
  companion object {
    const val HEADER_AUTHORIZATION = "Authorization"
    const val HEADER_VIDEO_TOKEN = "X-Foundation-Video-Token"
    const val ERROR_AUTH_REQUIRED = "E_VIDEO_AUTH_REQUIRED"
    const val ERROR_INVALID_URL = "E_VIDEO_INVALID_URL"
    private val SUPPORTED_RATES = floatArrayOf(0.75f, 1.0f, 1.25f, 1.5f, 2.0f)
  }

  private val lock = Any()
  private var state: VideoPlaybackState = VideoPlaybackState.IDLE
  private var activeUrl: String? = null
  private var activePolicy: VideoSourcePolicy = VideoSourcePolicy.PUBLIC
  private var activeEpoch: Long = 0L
  private var positionMs: Long = 0L
  private var playbackRate: Float = 1.0f
  private var muted: Boolean = false
  private var errorCode: String? = null
  private val activeHeaders: MutableMap<String, String> = LinkedHashMap()

  fun prepare(
    url: String,
    policy: String,
    headers: Map<String, String> = emptyMap(),
    epoch: Long = 0L,
  ): Boolean = prepare(url, VideoSourcePolicy.fromWire(policy), headers, epoch)

  fun prepare(
    url: String,
    policy: VideoSourcePolicy,
    headers: Map<String, String> = emptyMap(),
    epoch: Long = 0L,
  ): Boolean {
    synchronized(lock) {
      val trimmedUrl = url.trim()
      if (trimmedUrl.isEmpty()) {
        clearActiveSourceLocked()
        state = VideoPlaybackState.ERROR
        errorCode = ERROR_INVALID_URL
        return false
      }

      if (policy == VideoSourcePolicy.PRIVATE) {
        val authValue = headers[HEADER_AUTHORIZATION]?.trim().orEmpty()
        val tokenValue = headers[HEADER_VIDEO_TOKEN]?.trim().orEmpty()
        if ((authValue.isEmpty() && tokenValue.isEmpty()) || epoch <= 0L) {
          clearActiveSourceLocked()
          state = VideoPlaybackState.ERROR
          errorCode = ERROR_AUTH_REQUIRED
          return false
        }
        activeHeaders.clear()
        for ((key, value) in headers) {
          if (key.isNotBlank() && value.isNotBlank()) {
            activeHeaders[key] = value
          }
        }
      } else {
        activeHeaders.clear()
        for ((key, value) in headers) {
          if (
            !key.equals(HEADER_AUTHORIZATION, ignoreCase = true) &&
            !key.equals(HEADER_VIDEO_TOKEN, ignoreCase = true) &&
            key.isNotBlank() &&
            value.isNotBlank()
          ) {
            activeHeaders[key] = value
          }
        }
      }

      activeUrl = trimmedUrl
      activePolicy = policy
      activeEpoch = if (policy == VideoSourcePolicy.PRIVATE) epoch else 0L
      positionMs = 0L
      errorCode = null
      state = VideoPlaybackState.PAUSED
      return true
    }
  }

  fun play(): Boolean {
    synchronized(lock) {
      if (activeUrl == null || state == VideoPlaybackState.ERROR) {
        return false
      }
      state = VideoPlaybackState.PLAYING
      return true
    }
  }

  fun pause(): Boolean {
    synchronized(lock) {
      if (activeUrl == null || state == VideoPlaybackState.ERROR) {
        return false
      }
      state = VideoPlaybackState.PAUSED
      return true
    }
  }

  fun seekTo(ms: Long): Long {
    synchronized(lock) {
      val clamped = if (ms < 0L) 0L else ms
      positionMs = clamped
      return positionMs
    }
  }

  fun setPlaybackRate(rate: Float): Boolean {
    synchronized(lock) {
      val supported = SUPPORTED_RATES.any { kotlin.math.abs(it - rate) < 0.001f }
      if (!supported) {
        return false
      }
      playbackRate = rate
      return true
    }
  }

  fun setMuted(isMuted: Boolean) {
    synchronized(lock) {
      muted = isMuted
    }
  }

  /**
   * Immediately stops playback and strips all private headers & source references
   * whenever the active private source belongs to the revoked epoch (or earlier).
   */
  fun revokeSession(epoch: Long) {
    synchronized(lock) {
      if (activePolicy == VideoSourcePolicy.PRIVATE && activeEpoch <= epoch) {
        clearActiveSourceLocked()
        state = VideoPlaybackState.IDLE
        errorCode = null
      } else {
        activeHeaders.remove(HEADER_AUTHORIZATION)
        activeHeaders.remove(HEADER_VIDEO_TOKEN)
      }
    }
  }

  fun getActiveHeaders(): Map<String, String> {
    synchronized(lock) {
      return Collections.unmodifiableMap(LinkedHashMap(activeHeaders))
    }
  }

  fun getSnapshot(): VideoPlaybackSnapshot {
    synchronized(lock) {
      return VideoPlaybackSnapshot(
        state = state,
        url = activeUrl,
        policy = activePolicy,
        sessionEpoch = activeEpoch,
        positionMs = positionMs,
        playbackRate = playbackRate,
        muted = muted,
        errorCode = errorCode,
      )
    }
  }

  private fun clearActiveSourceLocked() {
    activeHeaders.clear()
    activeUrl = null
    activePolicy = VideoSourcePolicy.PUBLIC
    activeEpoch = 0L
    positionMs = 0L
  }
}
