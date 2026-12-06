package com.boilerplate.playlet

import android.content.Context
import android.os.SystemClock
import android.util.Log
import android.view.TextureView
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

/**
 * Commercial-grade hardware-accelerated native video ViewManager (`FoundationVideoView`)
 * backed by AndroidX Media3 (`ExoPlayer` + `DefaultLoadControl` + `SimpleCache` disk preloading).
 *
 * Short-drama optimizations:
 * - Tuned `DefaultLoadControl` (400ms playback buffer / 800ms rebuffer) for instant vertical-swipe start.
 * - `FoundationVideoCache` (64 MB LRU `SimpleCache`) + `preloadUri` prop prefetches the next episode's
 *   first 1.5 MB chunk onto disk in the background.
 * - Supports progressive MP4 (HTTP 206 Range) and HLS (`.m3u8`) seamlessly via Media3.
 *
 * Security & session isolation:
 * - Attaches Authorization and X-Foundation-Video-Token headers ONLY when policy == "private"
 *   and authToken is non-empty.
 * - Public streams are prepared with NO auth headers.
 * - Changing sessionEpoch immediately stops & clears ExoPlayer, purges active headers,
 *   and evicts all disk-cached private chunks for that epoch so zero residual private frames
 *   leak across account switches (e.g. alice -> bob).
 */
@OptIn(UnstableApi::class)
class FoundationVideoViewManager : SimpleViewManager<FrameLayout>() {

  override fun getName(): String = REACT_CLASS

  override fun createViewInstance(reactContext: ThemedReactContext): FrameLayout {
    return FoundationVideoSurfaceView(reactContext)
  }

  @ReactProp(name = "sourceUri")
  fun setSourceUri(view: FrameLayout, sourceUri: String?) {
    (view as? FoundationVideoSurfaceView)?.setSourceUri(sourceUri)
  }

  @ReactProp(name = "preloadUri")
  fun setPreloadUri(view: FrameLayout, preloadUri: String?) {
    (view as? FoundationVideoSurfaceView)?.setPreloadUri(preloadUri)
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

    // Short-drama low-latency buffer profile
    private const val MIN_BUFFER_MS = 2_500
    private const val MAX_BUFFER_MS = 15_000
    private const val BUFFER_FOR_PLAYBACK_MS = 400
    private const val BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS = 800
  }

  private class FoundationVideoSurfaceView(context: Context) : FrameLayout(context) {

    private val textureView: TextureView = TextureView(context).apply {
      layoutParams = LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT,
      )
      isOpaque = false
    }

    private var exoPlayer: ExoPlayer? = null
    private var sourceDirty: Boolean = false
    private var preloadDirty: Boolean = false
    private var prepareStartElapsedMs: Long = 0L
    private var firstFrameLogged: Boolean = false
    private var currentCacheHit: Boolean = false

    private var sourceUri: String? = null
    private var preloadUri: String? = null
    private var policy: String = "public"
    private var authToken: String? = null
    private var sessionEpoch: Int = 0
    private var hasSessionEpoch: Boolean = false
    private var paused: Boolean = false
    private var muted: Boolean = false
    private var playbackRate: Float = 1.0f
    private var pendingSeekMs: Long = -1L
    private var activeHeaders: Map<String, String> = emptyMap()

    private val playerListener = object : Player.Listener {
      override fun onRenderedFirstFrame() {
        if (!firstFrameLogged) {
          firstFrameLogged = true
          val ttffMs = (SystemClock.elapsedRealtime() - prepareStartElapsedMs).coerceAtLeast(0L)
          Log.i(TAG, "FoundationVideoView TTFF=${ttffMs}ms engine=Media3 cacheHit=$currentCacheHit")
        }
      }

      override fun onPlaybackStateChanged(playbackState: Int) {
        if (playbackState == Player.STATE_READY && pendingSeekMs >= 0L) {
          exoPlayer?.seekTo(pendingSeekMs)
          pendingSeekMs = -1L
        }
      }

      override fun onPlayerError(error: PlaybackException) {
        Log.w(TAG, "Media3 ExoPlayer error code=${error.errorCodeName}: ${error.message}")
      }
    }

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

    fun setPreloadUri(uri: String?) {
      val normalized = uri?.trim().orEmpty().ifEmpty { null }
      if (normalized != preloadUri) {
        preloadUri = normalized
        preloadDirty = true
      }
    }

    fun setPolicy(newPolicy: String?) {
      val normalized = if (newPolicy == "private") "private" else "public"
      if (normalized != policy) {
        policy = normalized
        sourceDirty = true
        preloadDirty = true
      }
    }

    fun setAuthToken(token: String?) {
      val normalized = extractRawToken(token)
      if (normalized != authToken) {
        authToken = normalized
        sourceDirty = true
        preloadDirty = true
      }
    }

    fun setSessionEpoch(epoch: Int) {
      if (hasSessionEpoch && epoch != sessionEpoch) {
        val previousEpoch = sessionEpoch
        resetPlayerAndHeaders()
        FoundationVideoCache.evictPrivateSession(context, previousEpoch)
        pendingSeekMs = -1L
        sourceDirty = true
        preloadDirty = true
      }
      sessionEpoch = epoch
      hasSessionEpoch = true
    }

    fun setPaused(shouldPause: Boolean) {
      paused = shouldPause
      val player = exoPlayer ?: return
      player.playWhenReady = !paused
      if (!paused) {
        player.playbackParameters = PlaybackParameters(playbackRate)
      }
    }

    fun setMuted(shouldMute: Boolean) {
      muted = shouldMute
      exoPlayer?.volume = if (muted) 0f else 1f
    }

    fun setPlaybackRate(rate: Float) {
      if (rate <= 0f || rate.isNaN() || rate.isInfinite()) return
      playbackRate = rate
      exoPlayer?.playbackParameters = PlaybackParameters(playbackRate)
    }

    fun setSeekToSec(seekSec: Double) {
      if (!seekSec.isFinite() || seekSec < 0.0) return
      val targetMs = (seekSec * 1000.0).toLong().coerceAtLeast(0L)
      pendingSeekMs = targetMs
      val player = exoPlayer ?: return
      if (player.playbackState == Player.STATE_READY || player.playbackState == Player.STATE_BUFFERING) {
        player.seekTo(targetMs)
        pendingSeekMs = -1L
      }
    }

    fun commitPendingChanges() {
      if (sourceDirty) {
        sourceDirty = false
        prepareCurrentSourceIfReady()
      }
      if (preloadDirty) {
        preloadDirty = false
        triggerPreloadIfReady()
      }
    }

    private fun buildActiveHeaders(): Map<String, String> {
      val token = authToken
      return if (policy == "private" && !token.isNullOrEmpty()) {
        mapOf(
          HEADER_AUTHORIZATION to "Bearer $token",
          HEADER_VIDEO_TOKEN to token,
        )
      } else {
        emptyMap()
      }
    }

    private fun prepareCurrentSourceIfReady() {
      val uriStr = sourceUri
      if (uriStr.isNullOrEmpty()) {
        resetPlayerAndHeaders()
        return
      }

      if (policy == "private" && authToken.isNullOrEmpty()) {
        // Private streams without an authToken must never prepare or display stale frames.
        resetPlayerAndHeaders()
        return
      }

      val headers = buildActiveHeaders()
      activeHeaders = headers

      val player = ensurePlayer()
      val cacheKey = FoundationVideoCache.buildCacheKey(uriStr, policy, sessionEpoch)
      currentCacheHit = FoundationVideoCache.isCached(context, uriStr, policy, sessionEpoch)
      firstFrameLogged = false
      prepareStartElapsedMs = SystemClock.elapsedRealtime()

      try {
        val dataSourceFactory = FoundationVideoCache.createDataSourceFactory(context, headers)
        val mediaSourceFactory = DefaultMediaSourceFactory(context)
          .setDataSourceFactory(dataSourceFactory)
        val mediaItem = MediaItem.Builder()
          .setUri(uriStr)
          .setCustomCacheKey(cacheKey)
          .build()

        player.setMediaSource(mediaSourceFactory.createMediaSource(mediaItem))
        player.repeatMode = Player.REPEAT_MODE_ONE
        player.volume = if (muted) 0f else 1f
        player.playbackParameters = PlaybackParameters(playbackRate)
        player.playWhenReady = !paused
        player.prepare()
        if (pendingSeekMs >= 0L) {
          player.seekTo(pendingSeekMs)
          pendingSeekMs = -1L
        }
      } catch (e: Exception) {
        activeHeaders = emptyMap()
        Log.w(TAG, "Failed to prepare Media3 ExoPlayer: ${e.message}")
      }
    }

    private fun triggerPreloadIfReady() {
      val nextUri = preloadUri ?: return
      if (nextUri == sourceUri) return
      if (policy == "private" && authToken.isNullOrEmpty()) return
      val headers = buildActiveHeaders()
      FoundationVideoCache.prefetchFirstChunk(
        context = context,
        uri = nextUri,
        policy = policy,
        headers = headers,
        sessionEpoch = sessionEpoch,
      )
    }

    private fun ensurePlayer(): ExoPlayer {
      exoPlayer?.let { return it }
      val loadControl = DefaultLoadControl.Builder()
        .setBufferDurationsMs(
          MIN_BUFFER_MS,
          MAX_BUFFER_MS,
          BUFFER_FOR_PLAYBACK_MS,
          BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS,
        )
        .setPrioritizeTimeOverSizeThresholds(true)
        .build()

      return ExoPlayer.Builder(context)
        .setLoadControl(loadControl)
        .build()
        .also { player ->
          player.addListener(playerListener)
          player.setVideoTextureView(textureView)
          exoPlayer = player
        }
    }

    private fun resetPlayerAndHeaders() {
      activeHeaders = emptyMap()
      firstFrameLogged = false
      val player = exoPlayer ?: return
      try {
        player.stop()
        player.clearMediaItems()
      } catch (_: Exception) {
        // Ignore if player is already released.
      }
    }

    fun releaseResources() {
      resetPlayerAndHeaders()
      try {
        exoPlayer?.removeListener(playerListener)
        exoPlayer?.clearVideoTextureView(textureView)
        exoPlayer?.release()
      } catch (_: Exception) {
        // Ignore.
      }
      exoPlayer = null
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
