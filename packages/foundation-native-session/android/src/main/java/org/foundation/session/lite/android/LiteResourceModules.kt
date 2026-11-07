package org.foundation.session.lite

import com.facebook.react.bridge.*

/** Public RN names use the same Session owner/backend, never a second identity store. */
class LiteFilesModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {
  override fun getName() = "FoundationFiles"

  private fun session() =
    checkNotNull(context.getNativeModule(FoundationSessionLiteModule::class.java))

  @ReactMethod
  fun storageGet(input: ReadableMap, promise: Promise) = session().storageGet(input, promise)

  @ReactMethod
  fun storageSet(input: ReadableMap, promise: Promise) = session().storageSet(input, promise)

  @ReactMethod
  fun readScoped(input: ReadableMap, promise: Promise) = session().readScoped(input, promise)

  @ReactMethod
  fun compareAndSetScoped(input: ReadableMap, promise: Promise) =
    session().compareAndSetScoped(input, promise)
}

class LiteNetworkModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {
  override fun getName() = "FoundationNetwork"

  @ReactMethod
  fun cancel(input: ReadableMap, promise: Promise) =
    checkNotNull(context.getNativeModule(FoundationSessionLiteModule::class.java))
      .cancelNetworkRequest(input, promise)

  @ReactMethod
  fun request(input: ReadableMap, promise: Promise) =
    checkNotNull(context.getNativeModule(FoundationSessionLiteModule::class.java))
      .networkRequest(input, promise)
}
