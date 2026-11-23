package org.foundation.session.lite.debug

import android.content.Context
import android.content.pm.ApplicationInfo
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.foundation.files.FoundationDebugModuleStoreV3
import org.foundation.session.FoundationDebugIdentityRegistry
import org.foundation.session.FoundationSessionDebugFilesV3
import org.foundation.session.lite.*
import org.json.JSONArray
import org.json.JSONObject

/**
 * Physical ModuleStorage is shared; only ephemeral ownership replaces the embedded Session ledger.
 */
class LiteDebugDomain(private val context: Context, private val internalHost: Boolean) :
    LiteCleanupDomain {
  override val name = "debug"
  private val files = FoundationDebugModuleStoreV3(context)
  private val monitor = Object()

  private class Work(val ticket: IdentityTicket, val cancel: () -> Unit) {
    @Volatile var cancelled = false
  }

  private val active = linkedSetOf<Work>()

  private data class Session(
      val identity: LiteIdentity,
      val realm: LiteRealm,
      val value: JSONObject
  )

  private val sessions = linkedMapOf<String, Session>()
  private var cleanupIdentity: LiteIdentity? = null
  private var handoff: Pair<LiteIdentity, JSONObject>? = null
  private val calls = ConcurrentHashMap<String, okhttp3.Call>()
  private val client =
      OkHttpClient.Builder()
          .followRedirects(false)
          .followSslRedirects(false)
          .cookieJar(okhttp3.CookieJar.NO_COOKIES)
          .callTimeout(30, java.util.concurrent.TimeUnit.SECONDS)
          .build()

  private fun <T> tracked(
      port: LiteIdentityPort,
      ticket: IdentityTicket,
      cancel: () -> Unit = {},
      work: (() -> Unit) -> T
  ): T {
    val task = Work(ticket, cancel)
    val lease =
        port.enter(ticket) {
          task.cancelled = true
          cancel()
        }
    synchronized(monitor) { active.add(task) }
    fun live() {
      check(!task.cancelled) { "E_CANCELLED" }
      port.assertCurrent(ticket)
    }
    return try {
      live()
      work(::live).also { live() }
    } finally {
      lease.close()
      synchronized(monitor) {
        active.remove(task)
        monitor.notifyAll()
      }
    }
  }

  private fun drain(port: LiteIdentityPort): Boolean {
    val ticket = port.capture()
    val selected =
        synchronized(monitor) {
          active
              .filter {
                it.ticket.identity == ticket.identity && sameRealm(it.ticket.realm, ticket.realm)
              }
              .also { it.forEach { task -> task.cancelled = true } }
        }
    selected.forEach { it.cancel() }
    val end = System.nanoTime() + 30_000_000_000L
    synchronized(monitor) {
      while (selected.any { it in active }) {
        check(System.nanoTime() < end) { "E_DEBUG_DRAIN_TIMEOUT" }
        monitor.wait(20)
      }
    }
    port.assertCurrent(ticket)
    return true
  }

  private fun checked() {
    check(internalHost && context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
      "E_NOT_INTERNAL"
    }
  }

  private fun sameRealm(a: LiteRealm, b: LiteRealm) =
      a.processNonce == b.processNonce && a.id == b.id

  private fun selected(ticket: IdentityTicket): List<JSONObject> =
      synchronized(monitor) {
        sessions.values
            .filter { it.identity == ticket.identity && sameRealm(it.realm, ticket.realm) }
            .map { it.value }
      }

  private fun session(ticket: IdentityTicket, namespace: String): JSONObject =
      synchronized(monitor) {
        val value = sessions[namespace] ?: error("E_DEBUG_OWNER")
        check(value.identity == ticket.identity && sameRealm(value.realm, ticket.realm)) {
          "E_DEBUG_CALLER_REALM"
        }
        value.value
      }

  private fun namespace(request: JSONObject) = FoundationDebugIdentityRegistry.namespace(request)

  private fun owner(value: JSONObject) {
    check(
        value.keys().asSequence().toSet() == setOf("moduleId", "sessionId") &&
            value.getString("moduleId") == "debug-host" &&
            value.getString("sessionId").matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,255}"))) {
          "E_DEBUG_OWNER"
        }
  }

  fun command(port: LiteIdentityPort, operation: String, request: JSONObject): Any? {
    checked()
    val ticket = port.capture()
    if (operation == "drain") return drain(port)
    return port.withCurrent(ticket) {
      synchronized(monitor) {
        when (operation) {
          "prepare" -> true
          "register" -> {
            val ns = namespace(request)
            owner(request.getJSONObject("owner"))
            val old = sessions[ns]
            check(
                old == null ||
                    (old.identity == ticket.identity &&
                        sameRealm(old.realm, ticket.realm) &&
                        old.value.getJSONObject("owner").toString() ==
                            request.getJSONObject("owner").toString())) {
                  "E_DEBUG_OWNER"
                }
            check(old != null || sessions.size < 64) { "E_DEBUG_CAPACITY" }
            if (old == null)
                sessions[ns] =
                    Session(
                        ticket.identity,
                        ticket.realm,
                        JSONObject()
                            .put("namespace", ns)
                            .put("debugSessionId", request.getString("debugSessionId"))
                            .put("moduleId", request.getString("moduleId"))
                            .put("owner", request.getJSONObject("owner"))
                            .put("stages", JSONArray())
                            .put("repairs", JSONArray())
                            .put("executed", false))
            true
          }
          "stage" -> {
            val s = session(ticket, request.getString("namespace"))
            val stage = request.getString("stage")
            check(stage.matches(Regex("staging/modules-debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*"))) {
              "E_DEBUG_MODULE_PATH"
            }
            check(
                sessions.values.none {
                  it.value !== s &&
                      (0 until it.value.getJSONArray("stages").length()).any { i ->
                        it.value.getJSONArray("stages").getString(i) == stage
                      }
                }) {
                  "E_DEBUG_OWNER"
                }
            val stages = s.getJSONArray("stages")
            if ((0 until stages.length()).none { stages.getString(it) == stage }) {
              check(stages.length() < 32)
              stages.put(stage)
            }
            true
          }
          "repair" -> {
            val s = session(ticket, request.getString("namespace"))
            val r = JSONObject()
            for (k in listOf("stage", "target", "journal", "quarantine")) r.put(k, request.get(k))
            FoundationDebugIdentityRegistry.repair(r, s)
            check(s.getJSONArray("repairs").length() < 64)
            s.getJSONArray("repairs").put(r)
            true
          }
          "executing" -> {
            val s = session(ticket, namespace(request))
            check(!s.getBoolean("executed")) { "E_RESTART_REQUIRED" }
            s.put("executed", true)
            true
          }
          "handoff-register" -> {
            owner(request.getJSONObject("owner"))
            session(ticket, namespace(request))
            check(
                request.getString("link").startsWith("foundation-debug://session?url=") &&
                    request.getString("link").length <= 16384 &&
                    request.getLong("expiresAt") > System.currentTimeMillis()) {
                  "E_DEBUG_HANDOFF"
                }
            val hash =
                MessageDigest.getInstance("SHA-256")
                    .digest(request.getString("link").toByteArray())
                    .joinToString("") { "%02x".format(it) }
            check(
                request.getString("digest") == "sha256:$hash" ||
                    request.getString("digest") == hash) {
                  "E_DEBUG_HANDOFF"
                }
            handoff = ticket.identity to JSONObject(request.toString()).also { it.remove("ticket") }
            true
          }
          "handoff-clear" -> {
            val old = handoff
            check(
                old != null &&
                    old.first == ticket.identity &&
                    old.second.getString("digest") == request.getString("digest") &&
                    old.second.getJSONObject("owner").toString() ==
                        request.getJSONObject("owner").toString())
            handoff = null
            true
          }
          "handoff-consume" -> {
            owner(request.getJSONObject("owner"))
            val old = handoff
            handoff = null
            if (old != null &&
                old.first == ticket.identity &&
                old.second.getLong("expiresAt") > System.currentTimeMillis())
                JSONObject(old.second.toString()).also { it.remove("owner") }
            else null
          }
          else -> error("E_INVALID_REQUEST")
        }
      }
    }
  }

  fun file(port: LiteIdentityPort, request: JSONObject): Any? {
    checked()
    val ticket = port.capture()
    val op = request.getString("operation")
    val fields =
        when (op) {
          "moveDirectory" -> setOf("source", "target")
          "writeTextAtomic" -> setOf("path", "text")
          "listChildren",
          "mkdir",
          "readText",
          "removeTree",
          "inspectFile",
          "fileUrl" -> setOf("path")
          else -> error("E_INVALID_REQUEST")
        }
    check(
        request.keys().asSequence().toSet() ==
            fields + setOf("ticket", "operation", "moduleLockToken")) {
          "E_INVALID_REQUEST"
        }
    for (k in listOf("path", "source", "target")) if (request.has(k))
        FoundationSessionDebugFilesV3.portable(request.getString(k))
    val token =
        if (request.isNull("moduleLockToken")) null else request.getString("moduleLockToken")
    return tracked(port, ticket) { live ->
      port.withCurrent(ticket) {
        files.withModuleAccess(token) { held ->
          live()
          held()
          val owned = selected(ticket)
          FoundationSessionDebugFilesV3.authorize(owned, request)
          val result =
              files.fileOperation(op, request) {
                held()
                live()
              }
          live()
          held()
          if (op == "listChildren")
              FoundationSessionDebugFilesV3.filterChildren(
                  owned, request.getString("path"), result as JSONArray)
          else result
        }
      }
    }
  }

  /**
   * Opens exact registered installed bytes; caller still verifies their signed installed manifest.
   */
  fun <T> execute(port: LiteIdentityPort, request: JSONObject, evaluate: (ByteArray) -> T): T {
    checked()
    val ticket = port.capture()
    val ns = namespace(request)
    val s = session(ticket, ns)
    check(s.getBoolean("executed")) { "E_DEBUG_OWNER" }
    val artifact = request.getString("artifactId")
    check(artifact.matches(Regex("sha256:[a-f0-9]{64}")))
    val relative = request.getString("relativePath")
    FoundationSessionDebugFilesV3.portable(relative)
    return tracked(port, ticket) { live ->
      port.withCurrent(ticket) {
        files.withModuleAccess(null) { held ->
          val path = "installed/$ns/${artifact.substring(7)}/$relative"
          FoundationSessionDebugFilesV3.authorize(
              selected(ticket), JSONObject().put("operation", "fileUrl").put("path", path))
          val bytes = files.readScriptBytes(path)
          held()
          live()
          evaluate(bytes).also {
            live()
            held()
          }
        }
      }
    }
  }

  private fun allowed(url: String): okhttp3.HttpUrl {
    val parsed = url.toHttpUrl()
    check(parsed.username.isEmpty() && parsed.password.isEmpty() && parsed.fragment == null) {
      "E_DEBUG_ORIGIN"
    }
    val policy =
        context.assets.open("native-devtools.json").use {
          JSONObject(it.readBytes().toString(Charsets.UTF_8))
        }
    val origin =
        parsed
            .newBuilder()
            .encodedPath("/")
            .query(null)
            .fragment(null)
            .build()
            .toString()
            .removeSuffix("/")
    check(
        (parsed.isHttps ||
            (policy.getBoolean("allowLoopbackHttp") &&
                parsed.scheme == "http" &&
                parsed.host in setOf("localhost", "127.0.0.1", "10.0.2.2", "::1"))) &&
            listOf("trustedSessionOrigins", "trustedArtifactOrigins").any { k ->
              val a = policy.getJSONArray(k)
              (0 until a.length()).any { a.getString(it) == origin }
            }) {
          "E_DEBUG_ORIGIN"
        }
    return parsed
  }

  fun cancel(id: String) {
    calls[id]?.cancel()
  }

  fun request(port: LiteIdentityPort, request: JSONObject, download: Boolean): Any? {
    checked()
    val ticket = port.capture()
    val id = request.getString("requestId")
    check(id.matches(Regex("[A-Za-z0-9_-]{1,128}")))
    val builder = Request.Builder().url(allowed(request.getString("url")))
    if (!download) {
      check(request.getString("method") == "GET")
      val headers = request.getJSONObject("headers")
      for (k in headers.keys()) {
        check(k.lowercase() !in setOf("authorization", "cookie", "host"))
        builder.header(k, headers.getString(k))
      }
    }
    val call = client.newCall(builder.build())
    check(calls.putIfAbsent(id, call) == null)
    return try {
      tracked(port, ticket, { call.cancel() }) { live ->
        live()
        call.execute().use { response ->
          check(response.isSuccessful) { "E_DEBUG_HTTP" }
          val bytes =
              response.body?.byteStream()?.use { input ->
                val out = java.io.ByteArrayOutputStream()
                val chunk = ByteArray(8192)
                while (true) {
                  val n = input.read(chunk)
                  if (n < 0) break
                  check(out.size() + n <= if (download) 67108864 else 1048576)
                  live()
                  out.write(chunk, 0, n)
                }
                out.toByteArray()
              } ?: ByteArray(0)
          live()
          if (!download)
              JSONObject()
                  .put("status", response.code)
                  .put("headers", JSONObject(response.headers.toMap()))
                  .put("bodyText", bytes.toString(Charsets.UTF_8))
          else {
            val s = session(ticket, namespace(request))
            val stage = request.getString("stage")
            check(
                (0 until s.getJSONArray("stages").length()).any {
                  s.getJSONArray("stages").getString(it) == stage
                }) {
                  "E_DEBUG_OWNER"
                }
            check(bytes.size.toLong() == request.getLong("expectedSize")) {
              "E_DEBUG_TRANSFER_SIZE"
            }
            val hash =
                MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {
                  "%02x".format(it)
                }
            files.withModuleAccess(request.getString("moduleLockToken")) { held ->
              files.copyIntoStage(
                  stage,
                  request.getString("relativePath"),
                  bytes.inputStream(),
                  bytes.size.toLong(),
                  hash,
                  held) { commit ->
                    live()
                    commit()
                    live()
                    true
                  }
            }
          }
        }
      }
    } finally {
      calls.remove(id, call)
    }
  }

  override fun cleanup(targetIdentity: LiteIdentity) {
    if (!internalHost || context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE == 0) {
      return
    }
    check(calls.isEmpty()) { "E_DEBUG_DRAIN_REQUIRED" }
    synchronized(monitor) {
      val active = cleanupIdentity
      if (active != null &&
          active.installation == targetIdentity.installation &&
          targetIdentity.generation < active.generation)
          return
    }
    files.withModuleAccess(null) {
      val keep =
          synchronized(monitor) {
            sessions.values.filter { it.identity == targetIdentity }.map { it.value }
          }
      fun purge(path: String) {
        if (keep.any { FoundationSessionDebugFilesV3.owns(it, path) }) return
        if (keep.any { FoundationSessionDebugFilesV3.owns(it, path, true) }) {
          val children =
              files.fileOperation("listChildren", JSONObject().put("path", path)) as JSONArray
          for (i in 0 until children.length()) purge(
              "$path/" + children.getJSONObject(i).getString("name"))
        } else files.fileOperation("removeTree", JSONObject().put("path", path))
      }
      // First boot has no live registry and clears all old roots; repeated cleanup keeps
      // exact target-generation roots, including their registered stages and repair journals.
      for (path in listOf("installed/debug", "pointers/debug")) purge(path)
      for (root in listOf("staging", "journals", "quarantine")) {
        val children =
            files.fileOperation("listChildren", JSONObject().put("path", root)) as JSONArray
        for (i in 0 until children.length()) {
          val name = children.getJSONObject(i).getString("name")
          if (name.startsWith(if (root == "staging") "modules-debug-v2-" else "debug-v2-"))
              purge("$root/$name")
        }
      }
      synchronized(monitor) {
        sessions.entries.removeAll { it.value.identity != targetIdentity }
        if (handoff?.first != targetIdentity) handoff = null
        cleanupIdentity = targetIdentity
      }
    }
  }
}
