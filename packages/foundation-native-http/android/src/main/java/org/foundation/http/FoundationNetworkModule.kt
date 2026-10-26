package org.foundation.http

import org.foundation.storage.*

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.ReadableType
import com.facebook.react.module.annotations.ReactModule
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.net.SocketTimeoutException
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.util.ArrayDeque
import java.util.Locale
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import okhttp3.Call
import okhttp3.Callback
import okhttp3.CookieJar
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.RequestBody
import okio.BufferedSink
import java.util.concurrent.Executors
import com.facebook.react.modules.core.DeviceEventManagerModule

@ReactModule(name = FoundationNetworkModule.NAME)
class FoundationNetworkModule(context: ReactApplicationContext, private val configuration: HttpHostConfiguration = HttpHostConfiguration()) : ReactContextBaseJavaModule(context) {
  companion object {
    const val NAME = "FoundationNetwork"
    private const val MAX_BYTES = 8 * 1024 * 1024
    private const val MAX_ACTIVE = 64
    private const val HISTORY_SIZE = 10000
  }
  private class Task(val id: String, val moduleId: String, val sessionId: String, var call: Call?, val promise: Promise, val maxBytes: Int, val destination: File? = null, val partial: File? = null, val expectedSize: Long? = null) {
    var fencedIdentity: Map<String,Any?>? = null
    var fencedSession: Map<String,Any?>? = null
    var authentication = "none"
    val finished = AtomicBoolean(false)
    var downloadOperation = "prepare"
    var uploadFile: File? = null
    var uploadSize = 0L
    var uploadHash: String? = null
    var lastProgress = 0L
  }
  private val lock = Any()
  private val uploads = Executors.newFixedThreadPool(2)
  private val tasks = mutableMapOf<String, Task>()
  private val retired = mutableSetOf<String>()
  private val history = ArrayDeque<String>()
  private var closed = false
  private val destinations = mutableSetOf<String>()
  // Dedicated transport: no shared RN cookies, cache, redirect, authenticator or policy retry.
  private val client = OkHttpClient.Builder()
    .retryOnConnectionFailure(false)
    .followRedirects(false)
    .followSslRedirects(false)
    .cookieJar(CookieJar.NO_COOKIES)
    .cache(null)
    .connectTimeout(30, TimeUnit.SECONDS)
    .readTimeout(60, TimeUnit.SECONDS)
    .writeTimeout(60, TimeUnit.SECONDS)
    .callTimeout(60, TimeUnit.SECONDS)
    .build()
  override fun getName(): String = NAME

  private fun text(input: ReadableMap, key: String): String {
    require(input.hasKey(key) && input.getType(key) == ReadableType.String) { "Missing string" }
    val value = input.getString(key) ?: throw IllegalArgumentException("Missing string")
    require(value.isNotBlank() && value.length <= 256 && !value.any { it.code < 32 }) { "Invalid identity" }
    return value
  }
  private fun finishRaw(task: Task, code: String? = null, value: Any? = null, errorMessage: String? = null, error: Throwable? = null): Boolean {
    synchronized(lock) {
      if (!FoundationOwnedTaskSnapshot.isCurrent(tasks,task.id,task) || !task.finished.compareAndSet(false, true)) return false
      task.uploadFile?.delete()
      tasks.remove(task.id)
      task.destination?.let { destinations.remove(it.absolutePath) }
      if (code != null) task.partial?.delete()
      retired.add(task.id)
      history.addLast(task.id)
      while (history.size > HISTORY_SIZE) retired.remove(history.removeFirst())
    }
    if (code == null) task.promise.resolve(value) else task.promise.reject(code, errorMessage ?: "Native network request failed", error)
    return true
  }
  private fun finish(task:Task,code:String?=null,value:Any?=null,errorMessage:String?=null,error:Throwable?=null):Boolean {
    if(task.finished.get())return false
    val identity=task.fencedIdentity ?: return finishRaw(task,code,value,errorMessage,error)
    return try {withSessionFence(identity,task.fencedSession!!,task.authentication){finishRaw(task,code,value,errorMessage,error)}}
    catch(e:Exception){finishRaw(task,if(e is NetworkFenceException)e.code else "E_SESSION_UNAVAILABLE")}
  }
  private fun sessionService(): NativeHttpSessionService = configuration.sessionService ?: throw NetworkFenceException("E_SESSION_UNAVAILABLE")
  private fun <T> withSessionFence(identity: Map<String,Any?>, fence: Map<String,Any?>, authentication: String, invalid: () -> Unit = {}, work: (String?) -> T): T {
    val scope = NativeHttpCallbackScope(invalid)
    var captured: (() -> T)? = null
    try {
      sessionService().withFence(identity, fence, authentication) { authorization -> scope.enter(); val value = work(authorization); captured = { value }; scope.workReturned(); value }
      scope.complete()
      return checkNotNull(captured).invoke()
    } finally { scope.close() }
  }
  private fun <T> withRetirement(identity: Map<String,Any?>, work: () -> T): T {
    val scope = NativeHttpCallbackScope()
    var captured: (() -> T)? = null
    try {
      sessionService().retireIdentity(identity) { scope.enter(); val value = work(); captured = { value }; scope.workReturned(); value }
      scope.complete()
      return checkNotNull(captured).invoke()
    } finally { scope.close() }
  }
  private fun requireLegacyInput(input: ReadableMap) {
    require(input.toHashMap().keys.none { it in setOf("nativeSession", "identity", "fence", "authentication") }) { "Reserved fenced request fields" }
  }
  private data class FencedInput(val identity:Map<String,Any?>,val fence:Map<String,Any?>,val authentication:String)
  @ReactMethod fun getCapabilities(input:ReadableMap,promise:Promise) {
    try {require(input.toHashMap().keys==setOf("protocolVersion") && input.getType("protocolVersion")==ReadableType.Number && input.getDouble("protocolVersion")==2.0)
      sessionService()
      promise.resolve(Arguments.makeNativeMap(mapOf("protocolVersion" to 2,"nativeRequestFence" to true,"durableIdentityRetirement" to true,"credentialInjection" to "native")))
    }catch(e:Exception){promise.reject(if(e is NetworkFenceException)e.code else "E_INVALID_REQUEST","Invalid network capability request")}
  }
  @ReactMethod fun requestFenced(input:ReadableMap,promise:Promise) {
    try {
      val keys=setOf("protocolVersion","requestId","taskId","moduleId","sessionId","url","method","headers","maxResponseBytes","identity","fence","authentication")
      require(input.toHashMap().keys==keys || input.toHashMap().keys==keys+"body")
      require(input.getType("protocolVersion")==ReadableType.Number && input.getDouble("protocolVersion")==2.0)
      val identity=FoundationNetworkFenceGuard.identity(input.getMap("identity")!!.toHashMap())
      val fence=FoundationNetworkFenceGuard.fence(input.getMap("fence")!!.toHashMap())
      val authentication=text(input,"authentication");require(authentication in setOf("native-session","none"))
      FoundationNetworkFenceGuard.headers(input.getMap("headers")!!.toHashMap())
      require(input.getType("method")==ReadableType.String && input.getType("url")==ReadableType.String && input.getType("maxResponseBytes")==ReadableType.Number)
      if(input.hasKey("body"))require(input.getType("body")==ReadableType.String && !input.isNull("body"))
      performRequest(input,promise,FencedInput(identity,fence,authentication))
    }catch(e:Exception){promise.reject(if(e is NetworkFenceException)e.code else "E_INVALID_REQUEST","Fenced network request rejected")}
  }
  @ReactMethod fun retireIdentity(input:ReadableMap,promise:Promise) {
    val settled = AtomicBoolean(false)
    try {
      require(input.toHashMap().keys==setOf("protocolVersion","identity") && input.getType("protocolVersion")==ReadableType.Number && input.getDouble("protocolVersion")==2.0)
      val identity=FoundationNetworkFenceGuard.identity(input.getMap("identity")!!.toHashMap());val key=FoundationNetworkFenceGuard.key(identity)
      val receipt = withRetirement(identity){
        val owned=synchronized(lock){tasks.values.filter{it.fencedIdentity?.let{target->FoundationNetworkFenceGuard.key(target)==key}==true}}
        for(task in owned){finishRaw(task,"E_IDENTITY_RETIRED");task.call?.cancel()}
        Arguments.makeNativeMap(mapOf("protocolVersion" to 2,"identity" to identity,"status" to "retired"))
      }
      if(settled.compareAndSet(false,true))promise.resolve(receipt)
    }catch(e:Exception){if(settled.compareAndSet(false,true))promise.reject(if(e is NetworkFenceException)e.code else "E_SESSION_UNAVAILABLE","Network identity retirement rejected")}
  }
  private fun tlsFailure(error: Throwable): Boolean {
    var current: Throwable? = error
    repeat(8) { if(current is javax.net.ssl.SSLException || current is java.security.cert.CertificateException) return true; current=current?.cause }
    return false
  }
  private fun cancelTask(task: Task): Boolean {
    val won = finish(task, "E_CANCELLED")
    if (won) task.call?.cancel()
    return won
  }
  @ReactMethod
  fun request(input: ReadableMap, promise: Promise) = performRequest(input,promise,null)
  private fun performRequest(input:ReadableMap,promise:Promise,fenced:FencedInput?) {
    var task: Task? = null
    try {
      if(fenced==null)requireLegacyInput(input)
      require(input.hasKey("protocolVersion") && input.getType("protocolVersion")==ReadableType.Number && input.getDouble("protocolVersion") == (if(fenced==null)1.0 else 2.0)) { "Unsupported protocol" }
      val id = text(input, "requestId")
      text(input, "taskId")
      val moduleId = text(input, "moduleId")
      val sessionId = text(input, "sessionId")
      val urlText = input.getString("url") ?: throw IllegalArgumentException("Missing URL")
      require(urlText.length <= 4096) { "URL too long" }
      val url = urlText.toHttpUrlOrNull() ?: throw IllegalArgumentException("Invalid URL")
      require(url.username.isEmpty() && url.password.isEmpty() && url.fragment == null) { "URL credentials invalid" }
      require(configuration.transportPolicy.allows(url)) { "URL not permitted" }
      val method = (input.getString("method") ?: "GET").uppercase(Locale.ROOT)
      require(method in setOf("GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE")) { "Unsupported method" }
      val limitNumber = if (input.hasKey("maxResponseBytes")) input.getDouble("maxResponseBytes") else 1024.0 * 1024.0
      require(limitNumber.isFinite() && limitNumber >= 1 && limitNumber <= MAX_BYTES && limitNumber % 1 == 0.0) { "Invalid response limit" }
      val builder = Request.Builder().url(url)
      val headers = input.getMap("headers") ?: throw IllegalArgumentException("Missing headers")
      val keys = headers.keySetIterator()
      var count = 0
      var contentType: String? = null
      while (keys.hasNextKey()) {
        require(++count <= 100) { "Too many headers" }
        val key = keys.nextKey()
        require(headers.getType(key) == ReadableType.String) { "Invalid header" }
        val value = headers.getString(key) ?: throw IllegalArgumentException("Invalid header")
        require(key.length <= 256 && value.length <= 8192 && !value.any { it == '\r' || it == '\n' || it.code == 0 }) { "Invalid header" }
        builder.header(key, value)
        if (key.equals("content-type", ignoreCase = true)) contentType = value
      }
      val bodyText = if (input.hasKey("body") && !input.isNull("body")) input.getString("body") else null
      val bytes = bodyText?.toByteArray(Charsets.UTF_8)
      require(bytes == null || bytes.size <= MAX_BYTES) { "Request body too large" }
      require(!(method in setOf("GET", "HEAD") && bytes != null)) { "Body not permitted" }
      val body = if (bytes != null) bytes.toRequestBody(contentType?.toMediaTypeOrNull()) else if (method in setOf("POST", "PUT", "PATCH")) ByteArray(0).toRequestBody(null) else null
      val dispatch:(String?)->Unit = dispatch@{ authorization ->
      if(authorization!=null)builder.header("Authorization",authorization)
      val call = client.newCall(builder.method(method, body).build())
      val candidate = Task(id, moduleId, sessionId, call, promise, limitNumber.toInt())
      candidate.fencedIdentity=fenced?.identity;candidate.fencedSession=fenced?.fence;candidate.authentication=fenced?.authentication ?: "none"
      synchronized(lock) {
        if (closed) { promise.reject("E_DISPOSED", "Native module disposed"); return@dispatch }
        if (tasks.containsKey(id) || retired.contains(id)) { promise.reject("E_DUPLICATE", "Duplicate request identifier"); return@dispatch }
        if (tasks.size >= MAX_ACTIVE) { promise.reject("E_BUSY", "Too many active requests"); return@dispatch }
        tasks[id] = candidate
      }
      task = candidate
      call.enqueue(object : Callback {
        override fun onFailure(call: Call, error: IOException) {
          finish(candidate, if (call.isCanceled()) "E_CANCELLED" else if (tlsFailure(error)) "E_TLS" else if (error is SocketTimeoutException || error.message == "timeout") "E_TIMEOUT" else "E_CONNECTION")
        }
        override fun onResponse(call: Call, response: Response) {
          response.use {
            try {
              val responseBody = it.body
              if ((responseBody?.contentLength() ?: 0L) > candidate.maxBytes) {
                finish(candidate, "E_RESPONSE_TOO_LARGE"); call.cancel(); return
              }
              val output = ByteArrayOutputStream()
              responseBody?.byteStream()?.use { stream ->
                val buffer = ByteArray(8192)
                while (!candidate.finished.get()) {
                  val read = stream.read(buffer)
                  if (read < 0) break
                  if (output.size().toLong() + read > candidate.maxBytes) {
                    finish(candidate, "E_RESPONSE_TOO_LARGE"); call.cancel(); return
                  }
                  output.write(buffer, 0, read)
                }
              }
              if (candidate.finished.get()) return
              val decoded = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(output.toByteArray())).toString()
              val result = Arguments.createMap()
              result.putString("requestId", candidate.id)
              result.putInt("status", it.code)
              val resultHeaders = Arguments.createMap()
              for (name in it.headers.names()) resultHeaders.putString(name.lowercase(Locale.ROOT), it.headers.values(name).joinToString(", "))
              result.putMap("headers", resultHeaders)
              result.putString("bodyText", decoded)
              finish(candidate, value = result)
            } catch (_: java.nio.charset.CharacterCodingException) { finish(candidate, "E_DECODE") }
            catch (_: Exception) { finish(candidate, if (call.isCanceled()) "E_CANCELLED" else "E_CONNECTION") }
          }
        }
      })
      }
      if(fenced==null)dispatch(null) else withSessionFence(fenced.identity,fenced.fence,fenced.authentication, invalid = {
        task?.let { finishRaw(it,"E_SESSION_UNAVAILABLE"); it.call?.cancel() }
      }){authorization->dispatch(authorization)}
    } catch (error: Exception) {
      val code=if(error is NetworkFenceException)error.code else if(fenced!=null && error !is IllegalArgumentException)"E_SESSION_UNAVAILABLE" else "E_INVALID_REQUEST"
      if (task != null) { finishRaw(task, code); task.call?.cancel() }
      else promise.reject(code, "Invalid native network request")
    }
  }
  private fun controlledFile(handle: String): File {
    require(handle.length <= 1024 && handle.startsWith("staging/") && handle.split('/').all { it.matches(Regex("[A-Za-z0-9_][A-Za-z0-9._-]*")) && it != "." && it != ".." }) { "Invalid staging handle" }
    val root = File(reactApplicationContext.filesDir, "foundation").apply { mkdirs() }
    require(!FoundationCommitAndroidFiles.isSymbolicLink(root)) { "Invalid root" }
    var file = root
    handle.split('/').forEach { part -> file = File(file, part); require(!FoundationCommitAndroidFiles.isSymbolicLink(file)) { "Symlink forbidden" } }
    require(file.canonicalPath.startsWith(root.canonicalPath + File.separator)) { "Outside root" }
    return file
  }
  @ReactMethod
  fun download(input: ReadableMap, promise: Promise) {
    var owned: Task? = null
    try {
      requireLegacyInput(input)
      require(input.getDouble("protocolVersion") == 1.0) { "Unsupported protocol" }
      val id = text(input, "requestId")
      text(input, "taskId")
      val moduleId = text(input, "moduleId")
      val sessionId = text(input, "sessionId")
      val urlText = input.getString("url") ?: throw IllegalArgumentException("Missing URL")
      require(urlText.length <= 4096) { "URL too long" }
      val url = urlText.toHttpUrlOrNull() ?: throw IllegalArgumentException("Invalid URL")
      require(url.username.isEmpty() && url.password.isEmpty() && url.fragment == null && (configuration.transportPolicy.allows(url))) { "URL not permitted" }
      val handle = input.getString("destinationHandle") ?: throw IllegalArgumentException("Missing destination")
      require(handle.length <= 1024) { "Handle too long" }
      val destination = controlledFile(handle)
      val expected = input.getDouble("expectedSize")
      val maximum = input.getDouble("maxBytes")
      require(expected.isFinite() && maximum.isFinite() && expected >= 0 && expected % 1 == 0.0 && maximum >= 1 && maximum % 1 == 0.0 && maximum <= 512.0 * 1024 * 1024 && expected <= maximum) { "Invalid download size" }
      val builder = Request.Builder().url(url).get()
      val headers = if (input.hasKey("headers")) input.getMap("headers") else null
      if (headers != null) {
        val keys = headers.keySetIterator(); var count = 0
        while (keys.hasNextKey()) {
          require(++count <= 100) { "Too many headers" }
          val key = keys.nextKey(); require(headers.getType(key) == ReadableType.String) { "Invalid header" }
          val value = headers.getString(key) ?: throw IllegalArgumentException("Invalid header")
          require(key.length <= 256 && value.length <= 8192) { "Header too long" }
          builder.header(key, value)
        }
      }
      val suffix = MessageDigest.getInstance("SHA-256").digest(id.toByteArray()).joinToString("") { "%02x".format(it) }.take(32)
      val partial = File(destination.parentFile, destination.name + "." + suffix + ".partial")
      val call = client.newCall(builder.build())
      val candidate = Task(id, moduleId, sessionId, call, promise, maximum.toInt(), destination, partial, expected.toLong())
      synchronized(lock) {
        if (closed) { promise.reject("E_DISPOSED", "Native module disposed"); return }
        if (tasks.containsKey(id) || retired.contains(id)) { promise.reject("E_DUPLICATE", "Duplicate request identifier"); return }
        if (tasks.size >= MAX_ACTIVE) { promise.reject("E_BUSY", "Too many active requests"); return }
        require(!destinations.contains(destination.absolutePath) && !destination.exists()) { "Destination is not fresh" }
        require(destination.parentFile?.mkdirs() == true || destination.parentFile?.isDirectory == true) { "Cannot create staging directory" }
        controlledFile(handle)
        require(!FoundationCommitAndroidFiles.isSymbolicLink(partial) && partial.createNewFile()) { "Partial already exists" }
        tasks[id] = candidate; destinations.add(destination.absolutePath)
      }
      owned = candidate
      candidate.downloadOperation = "connect-response"
      call.enqueue(object : Callback {
        override fun onFailure(call: Call, error: IOException) {
          val errno = (error.cause as? android.system.ErrnoException)?.errno
          val causeClass = error.cause?.javaClass?.simpleName ?: "none"
          val message = "Native download operation=${candidate.downloadOperation} error=${error.javaClass.simpleName} causeClass=$causeClass" + (if (errno == null) "" else " errno=$errno")
          val safe = IOException(message).apply { stackTrace = error.stackTrace }
          android.util.Log.e(NAME, message, safe)
          finish(candidate, if (call.isCanceled()) "E_CANCELLED" else if (tlsFailure(error)) "E_TLS" else if (error is SocketTimeoutException || error.message == "timeout") "E_TIMEOUT" else "E_CONNECTION", errorMessage = message, error = safe)
        }
        override fun onResponse(call: Call, response: Response) {
          response.use {
            try {
              if (candidate.finished.get()) return
              if (it.code !in 200..299) { finish(candidate, "E_HTTP"); return }
              val body = it.body ?: throw IOException("No download body")
              if (body.contentLength() > candidate.maxBytes) { finish(candidate, "E_RESPONSE_TOO_LARGE"); call.cancel(); return }
              val digest = MessageDigest.getInstance("SHA-256")
              var count = 0L
              candidate.downloadOperation = "open-partial"
              FileOutputStream(partial, false).use { output ->
                body.byteStream().use { stream ->
                  val buffer = ByteArray(65536)
                  while (!candidate.finished.get()) {
                    candidate.downloadOperation = "read-response"
                    val read = stream.read(buffer); if (read < 0) break
                    count += read
                    if (count > candidate.maxBytes || count > candidate.expectedSize!!) { finish(candidate, "E_RESPONSE_TOO_LARGE"); call.cancel(); return }
                    candidate.downloadOperation = "write-partial"
                    output.write(buffer, 0, read); digest.update(buffer, 0, read)
                    progress(candidate, "download", count, candidate.expectedSize!!)
                  }
                }
                if (candidate.finished.get()) return
                candidate.downloadOperation = "sync-partial"
                output.flush(); output.fd.sync()
              }
              if (count != candidate.expectedSize) { finish(candidate, "E_SIZE"); return }
              val hash = digest.digest().joinToString("") { "%02x".format(it) }
              progress(candidate, "download", count, candidate.expectedSize!!)
              synchronized(lock) {
                if (candidate.finished.get()) return
                candidate.downloadOperation = "validate-destination"
                controlledFile(handle)
                candidate.downloadOperation = "publish-rename-noreplace"
                // Atomic no-overwrite publication on the same private filesystem.
                FoundationFileTransactions.moveNoReplace(partial.absolutePath, destination.absolutePath)
                partial.delete()
                val result = Arguments.createMap().apply { putString("requestId", id); putString("handle", handle); putDouble("size", count.toDouble()); putString("sha256", hash) }
                finish(candidate, value = result)
              }
            } catch (error: Exception) {
              val errno = (error.cause as? android.system.ErrnoException)?.errno
              val atomicDetail = error.message?.takeIf { it.matches(Regex("Atomic no-replace rename [a-z-]+ errno=[0-9]+")) }
              val message = "Native download operation=${candidate.downloadOperation} error=${error.javaClass.simpleName}" + (if (errno == null) "" else " errno=$errno") + (if (atomicDetail == null) "" else " detail=$atomicDetail")
              val safe = IOException(message).apply { stackTrace = error.stackTrace }
              android.util.Log.e(NAME, message, safe)
              finish(candidate, if (call.isCanceled()) "E_CANCELLED" else "E_FILE", errorMessage = message, error = safe)
            }
            finally { partial.delete() }
          }
        }
      })
    } catch (_: Exception) { if (owned != null) { finish(owned, "E_FILE"); owned.call?.cancel() } else promise.reject("E_INVALID_REQUEST", "Invalid native download") }
  }

  @ReactMethod fun addListener(eventName: String) { }
  @ReactMethod fun removeListeners(count: Double) { }
  private fun progress(task: Task, direction: String, transferred: Long, total: Long) {
    synchronized(lock) {
      if (task.finished.get()) return
      val now = android.os.SystemClock.elapsedRealtime()
      if (transferred != total && now - task.lastProgress < 100) return
      task.lastProgress = now
      val event = Arguments.createMap().apply {
        putString("requestId", task.id); putString("moduleId", task.moduleId); putString("sessionId", task.sessionId)
        putString("direction", direction); putDouble("transferredBytes", transferred.toDouble()); putDouble("totalBytes", total.toDouble())
      }
      reactApplicationContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit("FoundationNetworkProgress", event)
    }
  }
  @ReactMethod
  fun upload(input: ReadableMap, promise: Promise) {
    var owned: Task? = null
    try {
      requireLegacyInput(input)
      require(input.getDouble("protocolVersion") == 1.0)
      val id=text(input,"requestId"); text(input,"taskId")
      val moduleId=text(input,"moduleId"); val sessionId=text(input,"sessionId")
      val urlText=input.getString("url") ?: throw IllegalArgumentException()
      require(urlText.length<=4096)
      val url=urlText.toHttpUrlOrNull() ?: throw IllegalArgumentException()
      require(url.username.isEmpty() && url.password.isEmpty() && url.fragment==null && (configuration.transportPolicy.allows(url)))
      val method=input.getString("method") ?: "POST"; require(method in setOf("POST","PUT","PATCH"))
      val source=controlledFile(input.getString("sourceHandle") ?: throw IllegalArgumentException())
      val expected=input.getDouble("expectedSize"); val maximum=input.getDouble("maxBytes"); val responseLimit=input.getDouble("maxResponseBytes")
      require(expected.isFinite() && maximum.isFinite() && expected>=0 && expected%1==0.0 && maximum>=1 && maximum<=512.0*1024*1024 && maximum%1==0.0 && expected<=maximum)
      require(responseLimit.isFinite() && responseLimit>=1 && responseLimit<=MAX_BYTES && responseLimit%1==0.0)
      val expectedHash=input.getString("expectedSha256") ?: ""; require(expectedHash.matches(Regex("[a-f0-9]{64}")))
      val description=input.getMap("body") ?: throw IllegalArgumentException()
      val kind=description.getString("kind"); require(kind=="raw" || kind=="multipart")
      val contentType=description.getString("contentType") ?: "application/octet-stream"
      require(contentType.length<=128 && contentType.matches(Regex("[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+")))
      val boundary="foundation-"+java.util.UUID.randomUUID().toString()
      var prefix=ByteArray(0); var suffix=ByteArray(0)
      if(kind=="multipart") {
        val field=description.getString("fieldName") ?: ""; val filename=description.getString("fileName") ?: ""
        val safe=Regex("[A-Za-z0-9_.-]{1,128}"); require(field.matches(safe) && filename.matches(safe))
        val fields=description.getMap("fields") ?: throw IllegalArgumentException()
        val body=StringBuilder(); val iterator=fields.keySetIterator(); var count=0; var bytes=0
        while(iterator.hasNextKey()) {
          val key=iterator.nextKey(); require(++count<=32 && key.matches(safe) && fields.getType(key)==ReadableType.String)
          val value=fields.getString(key) ?: ""; bytes+=value.toByteArray(Charsets.UTF_8).size; require(bytes<=65536)
          require(!value.contains(boundary))
          body.append("--$boundary\r\nContent-Disposition: form-data; name=\"$key\"\r\n\r\n$value\r\n")
        }
        body.append("--$boundary\r\nContent-Disposition: form-data; name=\"$field\"; filename=\"$filename\"\r\nContent-Type: $contentType\r\n\r\n")
        prefix=body.toString().toByteArray(Charsets.UTF_8); suffix="\r\n--$boundary--\r\n".toByteArray(Charsets.UTF_8)
      }
      val builder=Request.Builder().url(url)
      val headers=input.getMap("headers") ?: throw IllegalArgumentException(); val keys=headers.keySetIterator(); var count=0
      while(keys.hasNextKey()) { val key=keys.nextKey();require(++count<=100 && headers.getType(key)==ReadableType.String);val value=headers.getString(key) ?: "";require(key.length<=256 && value.length<=8192 && key.lowercase(Locale.ROOT) !in setOf("content-length","transfer-encoding","content-type"));builder.header(key,value) }
      val candidate=Task(id,moduleId,sessionId,null,promise,responseLimit.toInt())
      synchronized(lock) {
        if(closed){promise.reject("E_DISPOSED","Native module disposed");return}
        if(tasks.containsKey(id)||retired.contains(id)){promise.reject("E_DUPLICATE","Duplicate request identifier");return}
        if(tasks.size>=MAX_ACTIVE){promise.reject("E_BUSY","Too many active requests");return}
        tasks[id]=candidate
      }
      owned=candidate
      val uploadPrefix=prefix;val uploadSuffix=suffix
      uploads.execute {
        var snapshot:File?=null
        try {
          if(candidate.finished.get()) return@execute
          val dir=File(reactApplicationContext.cacheDir,"foundation-uploads").apply{mkdirs()}
          require(!FoundationCommitAndroidFiles.isSymbolicLink(dir))
          snapshot=File.createTempFile("upload-",".body",dir)
          synchronized(lock){if(candidate.finished.get()) {snapshot.delete();return@execute};candidate.uploadFile=snapshot}
          val digest=MessageDigest.getInstance("SHA-256"); var size=0L
          // NOFOLLOW rejects replacement of the source leaf by a symlink; parent validation is controlledFile.
          FoundationCommitAndroidFiles.openRegularRead(source).use { inputStream ->
            val channel = inputStream.channel
            FileOutputStream(snapshot).use { output ->
              output.write(uploadPrefix); val buffer=ByteBuffer.allocate(65536)
              while(true){if(candidate.finished.get())throw IOException("cancelled");buffer.clear();val read=channel.read(buffer);if(read<0)break;if(read==0)continue;size+=read;require(size<=expected.toLong());digest.update(buffer.array(),0,read);output.write(buffer.array(),0,read)}
              output.write(uploadSuffix);output.fd.sync()
            }
          }
          val hash=digest.digest().joinToString(""){"%02x".format(it)}
          if(size!=expected.toLong()||hash!=expectedHash){finish(candidate,"E_SIZE");return@execute}
          candidate.uploadSize=size;candidate.uploadHash=hash
          val file=snapshot
          val body=object:RequestBody(){
            override fun contentType()=(if(kind=="multipart")"multipart/form-data; boundary=$boundary" else contentType).toMediaTypeOrNull()
            override fun contentLength()=file.length()
            override fun isOneShot()=true
            override fun writeTo(sink:BufferedSink){file.inputStream().use {stream->val buffer=ByteArray(65536);var sent=0L;while(true){if(candidate.finished.get())throw IOException("cancelled");val read=stream.read(buffer);if(read<0)break;sink.write(buffer,0,read);sent+=read;progress(candidate,"upload",sent,contentLength())}}}
          }
          val call=client.newCall(builder.method(method,body).build())
          synchronized(lock){if(candidate.finished.get())return@execute;candidate.call=call}
      call.enqueue(object : Callback {
        override fun onFailure(call: Call, error: IOException) {
          finish(candidate, if (call.isCanceled()) "E_CANCELLED" else if (tlsFailure(error)) "E_TLS" else if (error is SocketTimeoutException || error.message == "timeout") "E_TIMEOUT" else "E_CONNECTION")
        }
        override fun onResponse(call: Call, response: Response) {
          response.use {
            try {
              val responseBody = it.body
              if ((responseBody?.contentLength() ?: 0L) > candidate.maxBytes) {
                finish(candidate, "E_RESPONSE_TOO_LARGE"); call.cancel(); return
              }
              val output = ByteArrayOutputStream()
              responseBody?.byteStream()?.use { stream ->
                val buffer = ByteArray(8192)
                while (!candidate.finished.get()) {
                  val read = stream.read(buffer)
                  if (read < 0) break
                  if (output.size().toLong() + read > candidate.maxBytes) {
                    finish(candidate, "E_RESPONSE_TOO_LARGE"); call.cancel(); return
                  }
                  output.write(buffer, 0, read)
                }
              }
              if (candidate.finished.get()) return
              val decoded = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(output.toByteArray())).toString()
              val result = Arguments.createMap()
              result.putString("requestId", candidate.id)
              result.putInt("status", it.code)
              val resultHeaders = Arguments.createMap()
              for (name in it.headers.names()) resultHeaders.putString(name.lowercase(Locale.ROOT), it.headers.values(name).joinToString(", "))
              result.putMap("headers", resultHeaders)
              result.putString("bodyText", decoded)
              result.putDouble("size", candidate.uploadSize.toDouble())
              result.putString("sha256", candidate.uploadHash)
              finish(candidate, value = result)
            } catch (_: java.nio.charset.CharacterCodingException) { finish(candidate, "E_DECODE") }
            catch (_: Exception) { finish(candidate, if (call.isCanceled()) "E_CANCELLED" else "E_CONNECTION") }
          }
        }
      })
        }catch(_:Exception){finish(candidate,if(candidate.finished.get())"E_CANCELLED" else "E_FILE")}
        finally{if(candidate.finished.get())snapshot?.delete()}
      }
    }catch(_:Exception){if(owned!=null)finish(owned,"E_INVALID_REQUEST") else promise.reject("E_INVALID_REQUEST","Invalid native upload")}
  }

  /** Called only by NativeDebug while the Session gate still pins retirement.
   * Capture references under the task lock; caller invokes after Session unlock. */
  fun captureDebugOwnerCancellation(moduleId:String,sessionId:String):()->Unit = synchronized(lock) {
    FoundationOwnedTaskSnapshot.capture(tasks.values.filter{it.moduleId==moduleId&&it.sessionId==sessionId}){task->
      cancelTask(task)
      // Always target the captured Call object, including a physically late old
      // callback. Never re-query tasks by owner or request ID after gate release.
      task.call?.cancel()
    }
  }
  @ReactMethod
  fun cancel(input: ReadableMap, promise: Promise) {
    try {
      val id = text(input, "requestId")
      val moduleId = text(input, "moduleId")
      val sessionId = text(input, "sessionId")
      val task = synchronized(lock) { tasks[id] }
      if (task != null && (task.moduleId != moduleId || task.sessionId != sessionId)) { promise.reject("E_OWNER", "Task ownership mismatch"); return }
      promise.resolve(task != null && cancelTask(task))
    } catch (_: Exception) { promise.reject("E_INVALID_REQUEST", "Invalid cancellation") }
  }
  @ReactMethod
  fun cancelScope(input: ReadableMap, promise: Promise) {
    try {
      val moduleId = text(input, "moduleId")
      val sessionId = text(input, "sessionId")
      val owned = synchronized(lock) { tasks.values.filter { it.moduleId == moduleId && it.sessionId == sessionId } }
      promise.resolve(owned.count { cancelTask(it) })
    } catch (_: Exception) { promise.reject("E_INVALID_REQUEST", "Invalid scope cancellation") }
  }
  override fun invalidate() {
    val active = synchronized(lock) { closed = true; tasks.values.toList() }
    active.forEach { cancelTask(it) }
    client.dispatcher.executorService.shutdown()
    client.connectionPool.evictAll()
    uploads.shutdownNow()
    super.invalidate()
  }
}
