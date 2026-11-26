package com.boilerplate.playlet

import android.content.Context
import android.graphics.SurfaceTexture
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.util.Log
import android.view.Surface
import android.view.TextureView
import android.view.ViewGroup
import android.widget.FrameLayout
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

/**
 * Hardware-accelerated native video ViewManager (`FoundationVideoView`) backed by
 * TextureView + android.media.MediaPlayer.
 *
 * Security & session isolation:
 * - Attaches Authorization and X-Foundation-Video-Token headers ONLY when policy == "private"
 *   and authToken is non-empty.
 * - Public streams are prepared with NO auth headers.
 * - Changing sessionEpoch immediately stops & resets MediaPlayer and clears active headers
 *   so zero residual private frames leak across account switches (e.g. alice -> bob).
 */
class FoundationVideoViewManager : SimpleViewManager<FrameLayout>() {

  override fun getName(): String = REACT_CLASS

  override fun createViewInstance(reactContext: ThemedReactContext): FrameLayout {
    return FoundationVideoSurfaceView(reactContext)
  }

  @ReactProp(name = "sourceUri")
  fun setSourceUri(view: FrameLayout, sourceUri: String?) {
    (view as? FoundationVideoSurfaceView)?.setSourceUri(sourceUri)
  }

  @ReactProp(name = "policy")
  fun setPolicy(view: FrameLayout, policy: String?) {
    (view as? FoundationVideoSurfaceView)?.setPolicy(policy)
  }

  @ReactProp(name = "authToken")
  fun setAuthToken(view: FrameLayout, authToken: String?) {
    (view as? FoundationVideoSurfaceView)?.setAuthToken(authToken)
  }

  @ReactProp(name = "sessionEpoch", defaultInt = 0)
  fun setSessionEpoch(view: FrameLayout, sessionEpoch: Int) {
    (view as? FoundationVideoSurfaceView)?.setSessionEpoch(sessionEpoch)
  }

  @ReactProp(name = "paused", defaultBoolean = false)
  fun setPaused(view: FrameLayout, paused: Boolean) {
    (view as? FoundationVideoSurfaceView)?.setPaused(paused)
  }

  @ReactProp(name = "muted", defaultBoolean = false)
  fun setMuted(view: FrameLayout, muted: Boolean) {
    (view as? FoundationVideoSurfaceView)?.setMuted(muted)
  }

  @ReactProp(name = "playbackRate", defaultFloat = 1.0f)
  fun setPlaybackRate(view: FrameLayout, playbackRate: Float) {
    (view as? FoundationVideoSurfaceView)?.setPlaybackRate(playbackRate)
  }

  @ReactProp(name = "seekToSec", defaultDouble = -1.0)
  fun setSeekToSec(view: FrameLayout, seekToSec: Double) {
    (view as? FoundationVideoSurfaceView)?.setSeekToSec(seekToSec)
  }

  override fun onAfterUpdateTransaction(view: FrameLayout) {
    super.onAfterUpdateTransaction(view)
    (view as? FoundationVideoSurfaceView)?.commitPendingChanges()
  }

  override fun onDropViewInstance(view: FrameLayout) {
    (view as? FoundationVideoSurfaceView)?.releaseResources()
    super.onDropViewInstance(view)
  }

  companion object {
    const val REACT_CLASS = "FoundationVideoView"
    private const val TAG = "FoundationVideoView"
    private const val HEADER_AUTHORIZATION = "Authorization"
    private const val HEADER_VIDEO_TOKEN = "X-Foundation-Video-Token"
  }

  private class FoundationVideoSurfaceView(context: Context) :
    FrameLayout(context), TextureView.SurfaceTextureListener {

    private val textureView: TextureView = TextureView(context).apply {
      layoutParams = LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT,
      )
      isOpaque = false
      surfaceTextureListener = this@FoundationVideoSurfaceView
    }

    private var mediaPlayer: MediaPlayer? = null
    private var surface: Surface? = null
    private var isPrepared: Boolean = false
    private var isPreparing: Boolean = false
    private var sourceDirty: Boolean = false
    private var prepareStartElapsedMs: Long = 0L

    private var sourceUri: String? = null
    private var policy: String = "public"
    private var authToken: String? = null
    private var sessionEpoch: Int = 0
    private var hasSessionEpoch: Boolean = false
    private var paused: Boolean = false
    private var muted: Boolean = false
    private var playbackRate: Float = 1.0f
    private var pendingSeekMs: Int = -1
    private var activeHeaders: Map<String, String> = emptyMap()

    init {
      addView(textureView)
    }

    fun setSourceUri(uri: String?) {
      val normalized = uri?.trim().orEmpty().ifEmpty { null }
      if (normalized != sourceUri) {
        sourceUri = normalized
        sourceDirty = true
      }
    }

    fun setPolicy(newPolicy: String?) {
      val normalized = if (newPolicy == "private") "private" else "public"
      if (normalized != policy) {
        policy = normalized
        sourceDirty = true
      }
    }

    fun setAuthToken(token: String?) {
      val normalized = extractRawToken(token)
      if (normalized != authToken) {
        authToken = normalized
        sourceDirty = true
      }
    }

    fun setSessionEpoch(epoch: Int) {
      if (hasSessionEpoch && epoch != sessionEpoch) {
        // Immediately stop & reset MediaPlayer and clear headers on sessionEpoch change
        // so zero residual private frames leak across account switches (alice -> bob).
        resetMediaPlayerAndHeaders()
        pendingSeekMs = -1
        sourceDirty = true
      }
      sessionEpoch = epoch
      hasSessionEpoch = true
    }

    fun setPaused(shouldPause: Boolean) {
      paused = shouldPause
      val mp = mediaPlayer ?: return
      if (!isPrepared) return
      try {
        if (paused) {
          if (mp.isPlaying) {
            mp.pause()
          }
        } else {
          if (!mp.isPlaying) {
            mp.start()
          }
          applyPlaybackRate(mp)
        }
      } catch (e: IllegalStateException) {
        Log.w(TAG, "Failed to update pause state: ${e.message}")
      }
    }

    fun setMuted(shouldMute: Boolean) {
      muted = shouldMute
      applyVolume(mediaPlayer)
    }

    fun setPlaybackRate(rate: Float) {
      if (rate <= 0f || rate.isNaN() || rate.isInfinite()) return
      playbackRate = rate
      val mp = mediaPlayer ?: return
      if (isPrepared) {
        applyPlaybackRate(mp)
      }
    }

    fun setSeekToSec(seekSec: Double) {
      if (!seekSec.isFinite() || seekSec < 0.0) return
      val targetMs = (seekSec * 1000.0).toInt().coerceAtLeast(0)
      pendingSeekMs = targetMs
      val mp = mediaPlayer ?: return
      if (isPrepared) {
        try {
          mp.seekTo(targetMs)
          pendingSeekMs = -1
        } catch (e: IllegalStateException) {
          Log.w(TAG, "Failed to seek MediaPlayer: ${e.message}")
        }
      }
    }

    fun commitPendingChanges() {
      if (sourceDirty) {
        sourceDirty = false
        prepareCurrentSourceIfReady()
      }
    }

    override fun onSurfaceTextureAvailable(
      surfaceTexture: SurfaceTexture,
      width: Int,
      height: Int,
    ) {
      surface?.release()
      surface = Surface(surfaceTexture)
      val mp = mediaPlayer
      if (mp != null) {
        try {
          mp.setSurface(surface)
        } catch (e: IllegalStateException) {
          Log.w(TAG, "Failed to attach surface to existing MediaPlayer: ${e.message}")
        }
      }
      if (!isPrepared && !isPreparing && sourceUri != null) {
        prepareCurrentSourceIfReady()
      }
    }

    override fun onSurfaceTextureSizeChanged(
      surfaceTexture: SurfaceTexture,
      width: Int,
      height: Int,
    ) {
      // TextureView handles scaling automatically.
    }

    override fun onSurfaceTextureDestroyed(surfaceTexture: SurfaceTexture): Boolean {
      try {
        mediaPlayer?.setSurface(null)
      } catch (_: IllegalStateException) {
        // Ignore if already released.
      }
      surface?.release()
      surface = null
      return true
    }

    override fun onSurfaceTextureUpdated(surfaceTexture: SurfaceTexture) {
      // Frame rendered.
    }

    private fun prepareCurrentSourceIfReady() {
      val uriStr = sourceUri
      if (uriStr.isNullOrEmpty()) {
        resetMediaPlayerAndHeaders()
        return
      }

      if (policy == "private" && authToken.isNullOrEmpty()) {
        // Private streams without an authToken must never prepare or display stale frames.
        resetMediaPlayerAndHeaders()
        return
      }

      val activeSurface = surface ?: return
      resetMediaPlayerAndHeaders()

      val mp = ensureMediaPlayer()
      isPrepared = false
      isPreparing = true
      prepareStartElapsedMs = SystemClock.elapsedRealtime()

      try {
        mp.setSurface(activeSurface)
        mp.isLooping = true
        applyVolume(mp)

        val parsedUri = Uri.parse(uriStr)
        val token = authToken
        if (policy == "private" && !token.isNullOrEmpty()) {
          val headers = mapOf(
            HEADER_AUTHORIZATION to "Bearer $token",
            HEADER_VIDEO_TOKEN to token,
          )
          activeHeaders = headers
          mp.setDataSource(context, parsedUri, headers)
        } else {
          activeHeaders = emptyMap()
          mp.setDataSource(context, parsedUri)
        }

        mp.setOnPreparedListener { preparedPlayer ->
          isPreparing = false
          isPrepared = true
          val ttffMs = (SystemClock.elapsedRealtime() - prepareStartElapsedMs).coerceAtLeast(0L)
          Log.i(TAG, "FoundationVideoView TTFF=${ttffMs}ms")

          applyVolume(preparedPlayer)
          if (pendingSeekMs >= 0) {
            try {
              preparedPlayer.seekTo(pendingSeekMs)
            } catch (e: IllegalStateException) {
              Log.w(TAG, "Deferred seek failed: ${e.message}")
            }
            pendingSeekMs = -1
          }

          if (!paused) {
            try {
              preparedPlayer.start()
              applyPlaybackRate(preparedPlayer)
            } catch (e: IllegalStateException) {
              Log.w(TAG, "Start on prepared failed: ${e.message}")
            }
          }
        }

        mp.setOnErrorListener { _, what, extra ->
          isPreparing = false
          isPrepared = false
          Log.w(TAG, "MediaPlayer error what=$what extra=$extra")
          true
        }

        mp.prepareAsync()
      } catch (e: Exception) {
        isPreparing = false
        isPrepared = false
        activeHeaders = emptyMap()
        Log.w(TAG, "Failed to prepare MediaPlayer: ${e.message}")
      }
    }

    private fun ensureMediaPlayer(): MediaPlayer {
      return mediaPlayer ?: MediaPlayer().also { mediaPlayer = it }
    }

    private fun resetMediaPlayerAndHeaders() {
      isPrepared = false
      isPreparing = false
      activeHeaders = emptyMap()
      val mp = mediaPlayer ?: return
      try {
        if (mp.isPlaying) {
          mp.stop()
        }
      } catch (_: IllegalStateException) {
        // Ignore if player was not started.
      }
      try {
        mp.reset()
      } catch (_: IllegalStateException) {
        // Ignore if player was already released.
      }
    }

    private fun applyVolume(mp: MediaPlayer?) {
      if (mp == null) return
      val volume = if (muted) 0f else 1f
      try {
        mp.setVolume(volume, volume)
      } catch (_: IllegalStateException) {
        // Ignore if not in valid state.
      }
    }

    private fun applyPlaybackRate(mp: MediaPlayer) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        try {
          mp.playbackParams = mp.playbackParams.setSpeed(playbackRate)
        } catch (e: Exception) {
          Log.w(TAG, "Unable to apply playbackRate=$playbackRate: ${e.message}")
        }
      }
    }

    fun releaseResources() {
      resetMediaPlayerAndHeaders()
      try {
        mediaPlayer?.setSurface(null)
      } catch (_: IllegalStateException) {
        // Ignore.
      }
      try {
        mediaPlayer?.release()
      } catch (_: Exception) {
        // Ignore.
      }
      mediaPlayer = null
      surface?.release()
      surface = null
      textureView.surfaceTextureListener = null
    }

    private fun extractRawToken(raw: String?): String? {
      val trimmed = raw?.trim().orEmpty()
      if (trimmed.isEmpty()) return null
      return if (trimmed.startsWith("Bearer ", ignoreCase = true)) {
        trimmed.substring("Bearer ".length).trim().ifEmpty { null }
      } else {
        trimmed
      }
    }
  }
}
