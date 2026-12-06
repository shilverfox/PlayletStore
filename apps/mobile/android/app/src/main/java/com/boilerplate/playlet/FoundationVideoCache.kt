package com.boilerplate.playlet

import android.content.Context
import android.net.Uri
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.CacheWriter
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.Future

/**
 * Commercial-grade Media3 disk cache & next-episode first-chunk prefetcher.
 *
 * Security & session isolation:
 * - Public streams are cached under `public:<uri>` for instant replay/swipe.
 * - Private streams are keyed under `private:<sessionEpoch>:<uri>` with per-request
 *   Authorization and X-Foundation-Video-Token headers.
 * - Calling `evictPrivateSession(epoch)` immediately cancels in-flight prefetches for that
 *   epoch and purges all matching private cache keys from disk so zero residual bytes leak
 *   across account switches (e.g. alice -> bob).
 */
@OptIn(UnstableApi::class)
object FoundationVideoCache {
  private const val TAG = "FoundationVideoCache"
  private const val CACHE_DIR_NAME = "foundation_video_media3_cache"
  private const val MAX_CACHE_BYTES: Long = 64L * 1024L * 1024L // 64 MB LRU disk cache
  private const val PREFETCH_CHUNK_BYTES: Long = 1536L * 1024L // 1.5 MB first-frame chunk
  private const val CONNECT_TIMEOUT_MS = 8_000
  private const val READ_TIMEOUT_MS = 10_000

  @Volatile
  private var simpleCache: SimpleCache? = null

  private val cacheLock = Any()
  private val prefetchExecutor: ExecutorService = Executors.newFixedThreadPool(2)
  private val activePrefetches = ConcurrentHashMap<String, Future<*>>()
  private val privateKeysByEpoch = ConcurrentHashMap<Int, MutableSet<String>>()

  fun getCache(context: Context): SimpleCache {
    simpleCache?.let { return it }
    synchronized(cacheLock) {
      simpleCache?.let { return it }
      val cacheDir = File(context.applicationContext.cacheDir, CACHE_DIR_NAME)
      if (!cacheDir.exists()) {
        cacheDir.mkdirs()
      }
      val evictor = LeastRecentlyUsedCacheEvictor(MAX_CACHE_BYTES)
      val dbProvider = StandaloneDatabaseProvider(context.applicationContext)
      return SimpleCache(cacheDir, evictor, dbProvider).also {
        simpleCache = it
      }
    }
  }

  fun buildCacheKey(uri: String, policy: String, sessionEpoch: Int): String {
    return if (policy == "private") {
      "private:$sessionEpoch:$uri"
    } else {
      "public:$uri"
    }
  }

  fun createDataSourceFactory(
    context: Context,
    headers: Map<String, String>,
  ): DataSource.Factory {
    val httpFactory = DefaultHttpDataSource.Factory()
      .setConnectTimeoutMs(CONNECT_TIMEOUT_MS)
      .setReadTimeoutMs(READ_TIMEOUT_MS)
      .setAllowCrossProtocolRedirects(true)
      .setDefaultRequestProperties(headers)

    val cache = getCache(context)
    return CacheDataSource.Factory()
      .setCache(cache)
      .setUpstreamDataSourceFactory(httpFactory)
      .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
  }

  fun isCached(context: Context, uri: String, policy: String, sessionEpoch: Int): Boolean {
    return try {
      val cache = getCache(context)
      val key = buildCacheKey(uri, policy, sessionEpoch)
      cache.getCachedBytes(key, 0L, PREFETCH_CHUNK_BYTES) > 0L
    } catch (_: Exception) {
      false
    }
  }

  /**
   * Prefetches the first 1.5 MB of an upcoming episode into Media3's SimpleCache
   * so vertical-swipe transitions render the first frame directly from local disk.
   */
  fun prefetchFirstChunk(
    context: Context,
    uri: String,
    policy: String,
    headers: Map<String, String>,
    sessionEpoch: Int,
  ) {
    val trimmed = uri.trim()
    if (trimmed.isEmpty()) return
    if (policy == "private" && headers.isEmpty()) return

    val cacheKey = buildCacheKey(trimmed, policy, sessionEpoch)
    if (activePrefetches.containsKey(cacheKey)) return

    if (policy == "private") {
      privateKeysByEpoch.computeIfAbsent(sessionEpoch) {
        ConcurrentHashMap.newKeySet()
      }.add(cacheKey)
    }

    val appContext = context.applicationContext
    val future = prefetchExecutor.submit {
      try {
        val cache = getCache(appContext)
        if (cache.getCachedBytes(cacheKey, 0L, PREFETCH_CHUNK_BYTES) >= PREFETCH_CHUNK_BYTES) {
          return@submit
        }
        val factory = createDataSourceFactory(appContext, headers)
        val cacheDataSource = factory.createDataSource() as CacheDataSource
        val dataSpec = DataSpec.Builder()
          .setUri(Uri.parse(trimmed))
          .setPosition(0L)
          .setLength(PREFETCH_CHUNK_BYTES)
          .setKey(cacheKey)
          .build()

        val writer = CacheWriter(cacheDataSource, dataSpec, null, null)
        writer.cache()
        Log.i(TAG, "Prefetched first chunk key=$cacheKey")
      } catch (e: Exception) {
        if (!Thread.currentThread().isInterrupted) {
          Log.d(TAG, "Prefetch skipped/failed for $cacheKey: ${e.message}")
        }
      } finally {
        activePrefetches.remove(cacheKey)
      }
    }
    activePrefetches[cacheKey] = future
  }

  /**
   * Immediately cancels in-flight prefetches and removes all disk-cached private chunks
   * belonging to `epoch` (or earlier) to guarantee zero cross-account media leakage.
   */
  fun evictPrivateSession(context: Context, epoch: Int) {
    val epochsToEvict = privateKeysByEpoch.keys.filter { it <= epoch }
    for (targetEpoch in epochsToEvict) {
      val keys = privateKeysByEpoch.remove(targetEpoch) ?: continue
      for (key in keys) {
        activePrefetches.remove(key)?.cancel(true)
        try {
          simpleCache?.removeResource(key)
        } catch (e: Exception) {
          Log.w(TAG, "Failed to evict private cache key=$key: ${e.message}")
        }
      }
    }
    // Also sweep any persisted private keys from earlier app launches for epochs <= epoch
    try {
      val cache = simpleCache ?: return
      for (key in cache.keys.toList()) {
        if (key.startsWith("private:")) {
          val parts = key.split(":", limit = 3)
          val keyEpoch = parts.getOrNull(1)?.toIntOrNull()
          if (keyEpoch != null && keyEpoch <= epoch) {
            cache.removeResource(key)
          }
        }
      }
    } catch (e: Exception) {
      Log.w(TAG, "Sweep private cache failed: ${e.message}")
    }
  }
}
