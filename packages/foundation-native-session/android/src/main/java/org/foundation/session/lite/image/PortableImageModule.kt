package org.foundation.session.lite.image

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.widget.ImageView
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import org.foundation.session.lite.*

/** Trusted composition only; a producer never creates a replacement Session. */
interface PortableImageHost {
  val domain: LiteImageDomain

  fun port(input: ReadableMap): LiteIdentityPort

  fun <T> submit(work: () -> T): CompletableFuture<T>

  fun lifecycle(operation: String, input: ReadableMap, promise: Promise) {
    promise.reject("E_IMAGE_PROTOCOL", "No V3 lifecycle in Lite")
  }

  fun close() {}
}

class PortableImageRegistry {
  internal class Grant(
      val asset: LiteImageAsset,
      val port: LiteIdentityPort,
      val ticket: IdentityTicket
  )

  internal val grants = ConcurrentHashMap<String, Grant>()
  internal val jobs = ConcurrentHashMap<String, CompletableFuture<LiteImageAsset>>()
  internal val closers = ConcurrentHashMap.newKeySet<() -> Unit>()
  @Volatile internal var closed = false

  fun close() {
    closed = true
    closers.toList().forEach { it() }
    closers.clear()
    jobs.values.forEach { it.cancel(true) }
    jobs.clear()
    grants.values.forEach { it.asset.close() }
    grants.clear()
  }

  companion object {
    private val registries = java.util.WeakHashMap<ReactApplicationContext, PortableImageRegistry>()

    @Synchronized
    fun forContext(context: ReactApplicationContext) =
        registries.getOrPut(context) { PortableImageRegistry() }
  }
}

@com.facebook.react.module.annotations.ReactModule(name = "FoundationImage")
class PortableImageModule(
    context: ReactApplicationContext,
    private val host: PortableImageHost,
    private val registry: PortableImageRegistry = PortableImageRegistry.forContext(context),
) : ReactContextBaseJavaModule(context) {
  override fun getName() = "FoundationImage"

  override fun getConstants(): Map<String, Any> = mapOf("portableImage" to 1)

  @ReactMethod
  fun loadPortable(input: ReadableMap, promise: Promise) {
    host
        .submit {
          check(!registry.closed)
          check(input.toHashMap().keys == setOf("ticket", "moduleId", "uri", "public", "requestId"))
          val id = checkNotNull(input.getString("requestId"))
          require(id.matches(Regex("[A-Za-z0-9-]{1,128}")))
          check(!registry.jobs.containsKey(id))
          val source = host.port(input)
          val ticket = source.capture()
          val port =
              object : LiteIdentityPort {
                override fun capture(): IdentityTicket {
                  source.assertCurrent(ticket)
                  return ticket
                }

                override fun assertCurrent(value: IdentityTicket) = source.assertCurrent(value)

                override fun enter(value: IdentityTicket, cancel: () -> Unit) =
                    source.enter(value, cancel)

                override fun <T> withCurrent(value: IdentityTicket, work: () -> T) =
                    source.withCurrent(value, work)
              }
          val job =
              synchronized(registry.jobs) {
                check(!registry.jobs.containsKey(id))
                host.domain
                    .load(port, checkNotNull(input.getString("uri")), input.getBoolean("public"))
                    .also { registry.jobs[id] = it }
              }
          job.whenComplete { asset, error ->
            registry.jobs.remove(id, job)
            if (error != null) promise.reject("E_IMAGE_UNAVAILABLE", "Image load rejected")
            else
                try {
                  source.assertCurrent(ticket)
                  check(!registry.closed)
                  val token = UUID.randomUUID().toString()
                  check(registry.grants.size < 64)
                  val render = if (source is V3ImageIdentityPort) source.renderPort() else source
                  registry.grants[token] = PortableImageRegistry.Grant(asset, render, ticket)
                  if (registry.closed) {
                    registry.grants.remove(token)?.asset?.close()
                    error("E_IMAGE_CLOSED")
                  }
                  promise.resolve(Arguments.createMap().apply { putString("token", token) })
                } catch (e: Throwable) {
                  asset.close()
                  promise.reject("E_IMAGE_STALE", "Image owner revoked")
                }
          }
        }
        .whenComplete { _, error ->
          if (error != null) promise.reject("E_IMAGE_REQUEST", "Image request rejected")
        }
  }

  /** Acceptance of cancellation, not a claim of physical drain; identity cleanup waits the port. */
  @ReactMethod
  fun cancelPortable(id: String, promise: Promise) =
      promise.resolve(registry.jobs[id]?.cancel(true) ?: false)

  @ReactMethod
  fun releasePortable(token: String, promise: Promise) {
    registry.grants.remove(token)?.asset?.close()
    promise.resolve(null)
  }

  // removed in P3c: delegate actual V3 lifecycle, never fabricate receipts or fall back to V1.
  @ReactMethod
  fun getLifecycleCapabilitiesV3(input: ReadableMap, p: Promise) =
      host.lifecycle("capabilities", input, p)

  @ReactMethod
  fun admitIdentityV3(input: ReadableMap, p: Promise) = host.lifecycle("admit", input, p)

  @ReactMethod
  fun beginIdentityCleanupV3(input: ReadableMap, p: Promise) = host.lifecycle("begin", input, p)

  @ReactMethod
  fun completeIdentityCleanupV3(input: ReadableMap, p: Promise) =
      host.lifecycle("complete", input, p)

  @ReactMethod
  fun inspectRetiredIdentityV3(input: ReadableMap, p: Promise) = host.lifecycle("inspect", input, p)

  @ReactMethod
  fun compactIdentityMetadataV3(input: ReadableMap, p: Promise) =
      host.lifecycle("compact", input, p)

  override fun invalidate() {
    registry.close()
    host.close()
    super.invalidate()
  }
}

/** Decode off main. A port lease lasts through physical bitmap clearing, including late decode. */
class PortableImageView(
    context: android.content.Context,
    private val registry: PortableImageRegistry
) : ImageView(context) {
  private var bitmap: Bitmap? = null
  private var decodedBytes = 0
  private var token: String? = null
  private var stop: (() -> Unit)? = null
  private val main = Handler(Looper.getMainLooper())

  private fun clear() {
    stop?.invoke()
    stop = null
    setImageDrawable(null)
    bitmap?.recycle()
    bitmap = null
    if (decodedBytes > 0) {
      decodedMemory.release(decodedBytes)
      decodedBytes = 0
    }
  }

  fun bind(value: String?) {
    check(Looper.myLooper() == Looper.getMainLooper())
    clear()
    token = value
    if (value == null || registry.closed) return
    val grant = registry.grants[value] ?: return
    val cancelled = AtomicBoolean()
    val pending = AtomicBoolean(true)
    lateinit var stopView: () -> Unit
    val closeView: () -> Unit = {
      cancelled.set(true)
      main.post { if (stop === stopView) clear() }
      Unit
    }
    val lease =
        try {
          grant.port.enter(grant.ticket, closeView)
        } catch (_: Throwable) {
          return
        }
    stopView = {
      cancelled.set(true)
      if (!pending.get()) {
        lease.close()
        registry.closers.remove(closeView)
      }
      Unit
    }
    stop = stopView
    val displayStop = stopView
    registry.closers.add(closeView)
    workers.execute {
      var decoded: Bitmap? = null
      var reservation = 0
      try {
        check(!cancelled.get())
        val bytes = grant.asset.bytes()
        try {
          AndroidPortableImages.validate(bytes)
          val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
          BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
          val options = BitmapFactory.Options().apply { inSampleSize = 1 }
          while (bounds.outWidth.toLong() * bounds.outHeight /
              (options.inSampleSize.toLong() * options.inSampleSize) > 4194304) options
              .inSampleSize *= 2
          val required =
              ((bounds.outWidth + options.inSampleSize - 1) / options.inSampleSize) *
                  ((bounds.outHeight + options.inSampleSize - 1) / options.inSampleSize) *
                  4
          check(decodedMemory.tryAcquire(required)) { "E_IMAGE_DECODE_MEMORY" }
          reservation = required
          decoded = checkNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options))
          check(!cancelled.get())
          grant.port.assertCurrent(grant.ticket)
        } finally {
          bytes.fill(0)
        }
      } catch (_: Throwable) {
        cancelled.set(true)
      }
      val result = decoded
      main.post {
        try {
          if (cancelled.get() || stop !== displayStop || registry.closed) {
            result?.recycle()
            return@post
          }
          grant.port.withCurrent(grant.ticket) {
            bitmap = result
            decodedBytes = reservation
            setImageBitmap(result)
          }
          pending.set(false)
        } catch (_: Throwable) {
          if (bitmap === result) {
            setImageDrawable(null)
            bitmap = null
            decodedBytes = 0
          }
          result?.recycle()
        } finally {
          if (pending.get()) {
            if (reservation > 0) decodedMemory.release(reservation)
            lease.close()
            registry.closers.remove(closeView)
          }
        }
      }
    }
  }

  override fun onDetachedFromWindow() {
    clear()
    super.onDetachedFromWindow()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    bind(token)
  }

  companion object {
    private val decodedMemory = java.util.concurrent.Semaphore(33554432)
    private val workers =
        java.util.concurrent.Executors.newFixedThreadPool(2) {
          Thread(it, "FoundationLite-ImageDecode").apply { isDaemon = true }
        }
  }
}

class PortableImageViewManager : SimpleViewManager<PortableImageView>() {
  override fun getName() = "FoundationPortableImageView"

  override fun createViewInstance(context: ThemedReactContext) =
      PortableImageView(context, PortableImageRegistry.forContext(context.reactApplicationContext))

  @ReactProp(name = "token") fun token(view: PortableImageView, value: String?) = view.bind(value)
}
