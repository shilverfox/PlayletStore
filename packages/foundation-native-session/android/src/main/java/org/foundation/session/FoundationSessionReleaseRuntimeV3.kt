package org.foundation.session

import android.content.Context
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import org.foundation.files.FoundationDebugModuleStoreV3
import org.foundation.http.FoundationNetworkLifecycleOwnerV3
import org.foundation.storage.*
import org.json.JSONArray
import org.json.JSONObject

/** Native composition only. Public code cache has no user-data ownership domain. */
object FoundationSessionReleaseHostV3 {
  internal class Configuration(
      val context: Context,
      val authority: FoundationSessionResourceAuthorityV3,
      val network: FoundationNetworkLifecycleOwnerV3,
      val policy: FoundationInstalledModulePolicyV3,
      val evaluate:
          ((com.facebook.react.bridge.ReactApplicationContext, ByteArray, String) -> Boolean)?
  )

  @Volatile private var configured: Configuration? = null

  @Synchronized
  fun configure(
      context: Context,
      authority: FoundationSessionResourceAuthorityV3,
      network: FoundationNetworkLifecycleOwnerV3,
      policy: FoundationInstalledModulePolicyV3,
      evaluate:
          ((com.facebook.react.bridge.ReactApplicationContext, ByteArray, String) -> Boolean)? =
          null
  ) {
    check(
        configured == null ||
            configured!!.let {
              it.context.packageName == context.packageName &&
                  it.authority === authority &&
                  it.network === network &&
                  it.policy === policy
            }) {
          "E_RELEASE_HOST_CONFIGURED"
        }
    if (configured == null)
        configured = Configuration(context.applicationContext, authority, network, policy, evaluate)
  }

  internal fun required() = configured ?: error("E_RELEASE_HOST_UNAVAILABLE")
}

internal data class ReleaseCurrentV3(val identity: ResourceIdentityV3, val fence: ResourceFenceV3) {
  companion object {
    fun parse(raw: JSONObject): ReleaseCurrentV3 {
      FoundationResourceJsonV3.exact(raw, setOf("protocolVersion", "identity", "fence"))
      check(FoundationResourceJsonV3.uint(raw.get("protocolVersion")) == 3L) { "E_INVALID_REQUEST" }
      val i = raw.getJSONObject("identity")
      val f = raw.getJSONObject("fence")
      FoundationResourceJsonV3.exact(
          i, setOf("installation", "appId", "environment", "accountId", "generation"))
      FoundationResourceJsonV3.exact(
          f, setOf("installation", "bootId", "realmId", "environment", "generation", "revision"))
      val target =
          ResourceIdentityV3(
              i.getString("installation"),
              i.getString("appId"),
              i.getString("environment"),
              if (i.isNull("accountId")) null else i.getString("accountId"),
              FoundationResourceJsonV3.uint(i.get("generation")))
      val fence =
          ResourceFenceV3(
              f.getString("installation"),
              f.getString("bootId"),
              f.getString("realmId"),
              f.getString("environment"),
              FoundationResourceJsonV3.uint(f.get("generation")),
              FoundationResourceJsonV3.uint(f.get("revision")))
      check(
          target.installation == fence.installation &&
              target.environment == fence.environment &&
              target.generation == fence.generation) {
            "E_STALE_FENCE"
          }
      return ReleaseCurrentV3(target, fence)
    }
  }
}

/** One actual bridge owns the tokens. Cancellation is negative, including after retirement. */
internal class FoundationSessionReleaseRuntimeV3(
    private val checkCaller: (ResourceFenceV3) -> Unit
) {
  internal class Runtime(val token: String, val session: String, val current: ReleaseCurrentV3) {
    var closed = false
    var references = 0
    var drainFailure: Exception? = null
    var boundLaunch: String? = null
    val cancellations = linkedMapOf<Any, () -> Unit>()
    val waiters = mutableListOf<(Exception?) -> Unit>()
  }

  private val monitor = Any()
  private val runtimes = linkedMapOf<String, Runtime>()
  private var invalidated = false

  private data class ExecutionArtifact(val artifact: String, val paths: MutableMap<String, Long>)

  private var executionLaunch: String? = null
  private var executionLaunchClosed = false
  private var executionOrdinal = 0L
  private var retiredThrough = 0L
  private val executionModules = mutableMapOf<String, ExecutionArtifact>()

  fun open(current: ReleaseCurrentV3): JSONObject {
    val host = FoundationSessionReleaseHostV3.required()
    checkCaller(current.fence)
    host.policy.releaseConfiguration(current.identity.environment)
    host.authority.withCurrent(current.identity, current.fence) {
      it.requireCurrentProducer("network", "host-release")
    }
    synchronized(monitor) {
      if (runtimes.size >= 64)
          runtimes.entries.removeAll {
            it.value.closed && it.value.references == 0 && it.value.drainFailure == null
          }
      check(!invalidated && runtimes.size < 64) { "E_RELEASE_RUNTIME_CAPACITY" }
      val runtime = Runtime("rel3:" + UUID.randomUUID(), UUID.randomUUID().toString(), current)
      runtimes[runtime.token] = runtime
      return JSONObject()
          .put("protocolVersion", 3)
          .put("runtimeToken", runtime.token)
          .put("sessionId", runtime.session)
    }
  }

  internal inner class Work
  internal constructor(private val runtime: Runtime, private val flight: AutoCloseable) :
      org.foundation.http.NativeReleaseWorkV3 {
    private val finished = AtomicBoolean(false)
    private val cancellationKeys = mutableSetOf<Any>()
    override val sessionId
      get() = runtime.session

    override fun recordDrainFailure(error: Exception) {
      synchronized(monitor) { runtime.drainFailure = error }
    }

    override fun checkpoint() {
      synchronized(monitor) {
        check(!invalidated && !runtime.closed && runtime.drainFailure == null && !finished.get()) {
          "E_RELEASE_RUNTIME_CLOSED"
        }
      }
      checkCaller(runtime.current.fence)
    }

    override fun cancelWith(key: Any, cancel: () -> Unit) {
      val revoked =
          synchronized(monitor) {
            if (runtime.closed || invalidated) true
            else {
              runtime.cancellations[key] = cancel
              cancellationKeys.add(key)
              false
            }
          }
      if (revoked) cancel()
    }

    override fun retainTransfer(handle: String, revoke: () -> Unit) {
      val closed =
          synchronized(monitor) {
            if (runtime.closed || invalidated) true
            else {
              check(runtime.cancellations.size < 8192) { "E_RELEASE_RUNTIME_CAPACITY" }
              runtime.cancellations["transfer:$handle"] = revoke
              false
            }
          }
      if (closed) revoke()
    }

    fun <T> withLivePublication(commit: () -> T): T =
        synchronized(monitor) {
          checkpoint()
          commit()
        }

    /**
     * Called only inside the exact native Boot launch + Current gate. Shared by all tokens of this
     * bridge.
     */
    fun consumeExecution(
        launch: String,
        module: String,
        artifact: String,
        path: String,
        inventorySize: Int
    ) {
      synchronized(monitor) {
        checkpoint()
        check(inventorySize in 1..4096) { "E_RELEASE_INVENTORY" }
        val existing = executionModules[module]
        check(existing == null || existing.artifact == artifact) { "E_RELEASE_COMPOSITION_CHANGED" }
        check(existing == null || path !in existing.paths && existing.paths.size < inventorySize) {
          "E_RELEASE_EXECUTION_CONSUMED"
        }
        if (executionLaunch != launch) {
          retiredThrough = executionOrdinal
          executionLaunch = launch
          executionLaunchClosed = false
        }
        check(!executionLaunchClosed) { "E_RELEASE_LAUNCH_CLOSED" }
        runtime.boundLaunch = launch
        val row =
            existing
                ?: ExecutionArtifact(artifact, mutableMapOf()).also {
                  executionModules[module] = it
                }
        check(executionOrdinal < Long.MAX_VALUE) { "E_RELEASE_EXECUTION_CAPACITY" }
        val ordinal = ++executionOrdinal
        check(ordinal > retiredThrough) { "E_RELEASE_EXECUTION_RETIRED" }
        row.paths[path] = ordinal
      }
    }

    override fun close() {
      if (!finished.compareAndSet(false, true)) return
      try {
        flight.close()
      } catch (error: Exception) {
        synchronized(monitor) { runtime.drainFailure = error }
        throw error
      } finally {
        val callbacks =
            synchronized(monitor) {
              check(runtime.references > 0)
              cancellationKeys.forEach { runtime.cancellations.remove(it) }
              cancellationKeys.clear()
              runtime.references--
              if (runtime.references == 0 && runtime.closed)
                  runtime.waiters.toList().also {
                    runtime.waiters.clear()
                    runtime.cancellations.clear()
                  }
              else emptyList()
            }
        callbacks.forEach { it(runtime.drainFailure) }
      }
    }
  }

  fun enter(token: String, current: ReleaseCurrentV3): Work {
    checkCaller(current.fence)
    val runtime =
        synchronized(monitor) {
          val r = runtimes[token] ?: error("E_RELEASE_RUNTIME_UNKNOWN")
          check(
              !invalidated &&
                  !r.closed &&
                  r.drainFailure == null &&
                  r.current.identity == current.identity &&
                  r.current.fence.bootId == current.fence.bootId &&
                  r.current.fence.realmId == current.fence.realmId) {
                "E_RELEASE_RUNTIME_CLOSED"
              }
          r.references++
          r
        }
    var flight: AutoCloseable? = null
    try {
      val host = FoundationSessionReleaseHostV3.required()
      flight = host.network.beginNativeWork(current.identity, current.fence, "host-release")
      return Work(runtime, flight).also { it.checkpoint() }
    } catch (e: Exception) {
      try {
        flight?.close()
      } catch (closeError: Exception) {
        synchronized(monitor) { runtime.drainFailure = closeError }
      }
      val callbacks =
          synchronized(monitor) {
            runtime.references--
            if (runtime.references == 0 && runtime.closed)
                runtime.waiters.toList().also { runtime.waiters.clear() }
            else emptyList()
          }
      callbacks.forEach { it(runtime.drainFailure) }
      throw e
    }
  }

  fun tokenForSession(sessionId: String, current: ReleaseCurrentV3): String =
      synchronized(monitor) {
        val r =
            runtimes.values.singleOrNull { it.session == sessionId }
                ?: error("E_RELEASE_RUNTIME_UNKNOWN")
        check(
            !r.closed &&
                !invalidated &&
                r.current.identity == current.identity &&
                r.current.fence.bootId == current.fence.bootId &&
                r.current.fence.realmId == current.fence.realmId) {
              "E_RELEASE_RUNTIME_CLOSED"
            }
        r.token
      }

  fun checkToken(token: String) {
    synchronized(monitor) { check(runtimes.containsKey(token)) { "E_RELEASE_RUNTIME_UNKNOWN" } }
  }

  fun close(token: String, completed: (Exception?) -> Unit) {
    val (cancel, done) =
        synchronized(monitor) {
          val r = runtimes[token] ?: error("E_RELEASE_RUNTIME_UNKNOWN")
          r.closed = true
          if (r.boundLaunch != null && r.boundLaunch == executionLaunch) {
            executionLaunchClosed = true
            retiredThrough = executionOrdinal
          }
          val immediate = r.references == 0
          if (!immediate) r.waiters.add(completed)
          r.cancellations.values.toList() to immediate
        }
    cancel.forEach { runCatching { it() } }
    if (done) completed(synchronized(monitor) { runtimes[token]?.drainFailure })
  }

  fun invalidate() {
    val tokens =
        synchronized(monitor) {
          invalidated = true
          runtimes.keys.toList()
        }
    tokens.forEach { close(it) { _ -> } }
  }

  fun <T> fresh(current: ReleaseCurrentV3, work: () -> T): T {
    checkCaller(current.fence)
    val host = FoundationSessionReleaseHostV3.required()
    return host.authority.withCurrent(current.identity, current.fence) { scope ->
      scope.requireCurrentProducer("network", "host-release")
      work()
    }
  }
}
