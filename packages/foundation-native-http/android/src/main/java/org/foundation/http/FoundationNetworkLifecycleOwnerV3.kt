package org.foundation.http

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.FilterInputStream
import java.io.InputStream
import java.lang.ref.WeakReference
import java.nio.channels.FileLock
import java.nio.channels.OverlappingFileLockException
import java.security.KeyStore
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.KeyGenerator
import org.foundation.storage.*
import org.json.JSONArray
import org.json.JSONObject

/** Existing transport modules register their actual task/worker cancellation port. */
internal interface NativeNetworkRuntimeV3 {
  fun retire(identity: ResourceIdentityV3)

  fun enterManaged()
}

internal data class NetworkCurrentV3(val identity: ResourceIdentityV3, val fence: ResourceFenceV3)

internal class NetworkFlightV3(private val release: () -> Unit) : AutoCloseable {
  private val released = AtomicBoolean(false)

  override fun close() {
    if (released.compareAndSet(false, true)) release()
  }
}

/** An opaque native transfer capability. No filesystem path is exported to JS. */
data class NativeNetworkTransferV3(val handle: String, val size: Long, val sha256: String)

class NativeNetworkTransferInfoV3
@JvmOverloads
constructor(
    val size: Long,
    val sha256: String,
    private val live: () -> Unit = { error("E_NETWORK_TRANSFER_UNAVAILABLE") },
    private val publication: ((() -> Any?) -> Any?) = { error("E_NETWORK_TRANSFER_UNAVAILABLE") }
) {
  /** Same-thread native borrow liveness; no resource or Session lock is acquired. */
  fun checkpoint() = live()

  @Suppress("UNCHECKED_CAST") fun <T> withLivePublication(work: () -> T): T = publication(work) as T
}

internal class NativeTransferRetirementV3(
    val revoke: () -> Unit,
    val settlement: java.util.concurrent.CompletableFuture<Unit>
)

/**
 * Native-only verified producer for importing bytes from another owned capability. Implementations
 * must validate their own actual source owner, never accept a JS path.
 */
interface NativeNetworkTransferSourceV3 {
  val identity: ResourceIdentityV3
  val moduleId: String
  val size: Long
  val sha256: String

  fun <T> withVerifiedInput(work: (InputStream) -> T): T
}

/**
 * Session coordinator facade. All state facts are written by the typed Session embedded-domain
 * commands; this owner stores no parallel domain head.
 */
class FoundationNetworkLifecycleOwnerV3(context: Context, configuration: HttpHostConfiguration) :
    ResourceDomainOwnerV3 {
  private val engine = NativeNetworkOwnerV3.forContext(context, configuration.sessionV3)
  override val domain: String
    get() = "network"

  override fun inspectHead(installation: String): String? = engine.inspectHead(installation)

  override fun enrollCurrent(identity: ResourceIdentityV3, fence: ResourceFenceV3) {
    engine.enroll(identity, fence)
  }

  override fun admitCandidate(
      identity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      transitionTicket: String
  ) {
    engine.admitCandidate(identity, currentFence, transitionTicket)
  }

  override fun closeAndConfirm(
      previousIdentity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      cleanupTicket: String
  ) {
    val begun = engine.cleanup(previousIdentity, currentFence, cleanupTicket, true)
    if (begun.getString("status") != "completed")
        engine.cleanup(previousIdentity, currentFence, cleanupTicket, false)
  }

  /**
   * Actual Network-domain OS flight for synchronous native file/evaluation work. Caller closes only
   * after its physical operation has returned.
   */
  fun beginNativeWork(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      moduleId: String
  ): AutoCloseable = engine.beginWork(NetworkCurrentV3(identity, fence), moduleId)

  fun importTransfer(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      moduleId: String,
      source: NativeNetworkTransferSourceV3
  ): NativeNetworkTransferV3 =
      engine.importTransfer(NetworkCurrentV3(identity, fence), moduleId, source)

  /**
   * Work runs AFTER Session/resource locks are released. Its real FD and flight pin remain owned
   * until finally; retirement revokes further stream reads.
   */
  fun <T> withTransferRead(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      moduleId: String,
      handle: String,
      work: (InputStream, NativeNetworkTransferInfoV3) -> T
  ): T = engine.withTransferRead(NetworkCurrentV3(identity, fence), moduleId, handle, work)
}

internal class NativeNetworkOwnerV3 private constructor(private val context: Context) {
  companion object {
    private val owners = mutableMapOf<String, NativeNetworkOwnerV3>()

    @Synchronized
    fun forContext(
        context: Context,
        service: NativeHttpSessionServiceV3? = null
    ): NativeNetworkOwnerV3 {
      val owner =
          owners.getOrPut(context.packageName) { NativeNetworkOwnerV3(context.applicationContext) }
      if (service != null) owner.configure(service)
      return owner
    }
  }

  val monitor = Any()
  private var service: NativeHttpSessionServiceV3? = null
  private val depth = ThreadLocal.withInitial { 0 }
  private val runtimes = mutableListOf<WeakReference<NativeNetworkRuntimeV3>>()
  private val root = File(context.noBackupFilesDir, "foundation-network-v3")
  private val modeAlias = "foundation.network.managed-v3.${context.packageName}"

  private data class Shared(
      val input: FileInputStream,
      val lock: FileLock,
      var references: Int,
      val identity: ResourceIdentityV3?
  )

  private val shared = mutableMapOf<String, Shared>()

  private data class NativeScope(
      val scope: ResourceSessionScopeV3,
      val module: String,
      val authentication: String,
      val authorization: String?
  )

  private val currentScope = ThreadLocal<NativeScope?>()

  private class Grant(
      val current: NetworkCurrentV3,
      val module: String,
      val session: String,
      val file: File,
      val size: Long,
      val hash: String,
      var borrowed: Int = 0,
      var retirementDurable: Boolean = false,
      var retirementFailure: Exception? = null,
      val settlement: java.util.concurrent.CompletableFuture<Unit> =
          java.util.concurrent.CompletableFuture()
  ) {
    private val revokedFlag = AtomicBoolean(false)
    var revoked: Boolean
      get() = revokedFlag.get()
      set(value) {
        synchronized(this) { revokedFlag.set(value) }
      }
  }

  private val handles = mutableMapOf<String, Grant>()
  private val revoked = java.util.concurrent.ConcurrentHashMap.newKeySet<ResourceIdentityV3>()
  private val reservations = mutableMapOf<String, Pair<ResourceIdentityV3, Long>>()

  private fun require(ok: Boolean, code: String = "E_NETWORK_V3_STATE") {
    if (!ok) throw NetworkFenceException(code)
  }

  private fun hash(value: String) =
      MessageDigest.getInstance("SHA-256")
          .digest(FoundationResourceJsonV3.utf8(value))
          .joinToString("") { "%02x".format(it) }

  private fun key(identity: ResourceIdentityV3) =
      hash(FoundationResourceJsonV3.canonical(FoundationResourceJsonV3.json(identity)))

  private fun modes() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  fun managed(): Boolean =
      synchronized(monitor) {
        if (service != null) true
        else
            try {
              FoundationCommitAndroidFiles.isSymbolicLink(root) ||
                  File(root, "managed.marker").exists() ||
                  modes().containsAlias(modeAlias)
            } catch (_: Exception) {
              true
            }
      }

  private fun markManaged() {
    val keys = modes()
    if (!keys.containsAlias(modeAlias))
        KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore")
            .apply {
              init(
                  KeyGenParameterSpec.Builder(
                          modeAlias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
                      .setKeySize(256)
                      .setDigests(KeyProperties.DIGEST_SHA256)
                      .build())
            }
            .generateKey()
    val marker = File(root, "managed.marker")
    if (!marker.exists()) {
      FileOutputStream(marker).use {
        it.write(1)
        it.fd.sync()
      }
      sync(root)
    }
    require(
        !FoundationCommitAndroidFiles.isSymbolicLink(marker) &&
            marker.isFile &&
            marker.readBytes().contentEquals(byteArrayOf(1)))
  }

  private fun configure(value: NativeHttpSessionServiceV3) =
      synchronized(monitor) {
        require(service == null || service === value, "E_NETWORK_V3_CONFIGURATION")
        service = value
        liveRuntimes().forEach { it.enterManaged() }
      }

  fun registerRuntime(runtime: NativeNetworkRuntimeV3) =
      synchronized(monitor) {
        runtimes.add(WeakReference(runtime))
        if (managed()) runtime.enterManaged()
      }

  private fun liveRuntimes(): List<NativeNetworkRuntimeV3> {
    runtimes.removeAll { it.get() == null }
    return runtimes.mapNotNull { it.get() }
  }

  private fun mkdir(file: File) {
    require(!FoundationCommitAndroidFiles.isSymbolicLink(file), "E_NETWORK_V3_PATH")
    if (!file.exists()) {
      require(file.mkdir(), "E_NETWORK_V3_IO")
      Os.chmod(file.path, 0x1c0)
      file.parentFile?.let(::sync)
    }
    require(
        file.isDirectory && !FoundationCommitAndroidFiles.isSymbolicLink(file), "E_NETWORK_V3_PATH")
  }

  private fun sync(directory: File) {
    val fd = Os.open(directory.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
    try {
      require(OsConstants.S_ISDIR(Os.fstat(fd).st_mode), "E_NETWORK_V3_PATH")
      Os.fsync(fd)
    } finally {
      Os.close(fd)
    }
  }

  private fun open(file: File, create: Boolean): java.io.FileDescriptor? {
    require(!FoundationCommitAndroidFiles.isSymbolicLink(file), "E_NETWORK_V3_PATH")
    val flags =
        OsConstants.O_RDWR or
            OsConstants.O_NOFOLLOW or
            OsConstants.O_NONBLOCK or
            if (create) OsConstants.O_CREAT else 0
    val fd =
        try {
          Os.open(file.path, flags, 0x180)
        } catch (error: android.system.ErrnoException) {
          if (!create && error.errno == OsConstants.ENOENT) return null
          throw error
        }
    try {
      val st = Os.fstat(fd)
      require(
          OsConstants.S_ISREG(st.st_mode) &&
              st.st_nlink == 1L &&
              st.st_uid == Os.getuid() &&
              (st.st_mode and 0x3f) == 0,
          "E_NETWORK_V3_PATH")
      return fd
    } catch (error: Exception) {
      Os.close(fd)
      throw error
    }
  }

  // Android's stream(fd) constructors do not own an Os.open descriptor.
  private fun ownedInput(fd: java.io.FileDescriptor): FileInputStream =
      object : FileInputStream(fd) {
        private val done = AtomicBoolean(false)

        override fun close() {
          if (done.compareAndSet(false, true))
              try {
                super.close()
              } finally {
                Os.close(fd)
              }
        }
      }

  private fun ownedOutput(fd: java.io.FileDescriptor): FileOutputStream =
      object : FileOutputStream(fd) {
        private val done = AtomicBoolean(false)

        override fun close() {
          if (done.compareAndSet(false, true))
              try {
                super.close()
              } finally {
                Os.close(fd)
              }
        }
      }

  private fun <T> locked(work: () -> T): T =
      synchronized(monitor) {
        if ((depth.get() ?: 0) > 0) return@synchronized work()
        require(!FoundationCommitAndroidFiles.isSymbolicLink(root), "E_NETWORK_V3_PATH")
        if (!root.exists()) {
          require(root.mkdirs(), "E_NETWORK_V3_IO")
          Os.chmod(root.path, 0x1c0)
        }
        require(root.isDirectory, "E_NETWORK_V3_PATH")
        ownedOutput(checkNotNull(open(File(root, "owner.lock"), true))).use { stream ->
          val deadline = android.os.SystemClock.elapsedRealtime() + 5000
          var held: FileLock? = null
          while (held == null) {
            held =
                try {
                  stream.channel.tryLock()
                } catch (_: OverlappingFileLockException) {
                  null
                }
            if (held == null) {
              require(
                  android.os.SystemClock.elapsedRealtime() < deadline, "E_NETWORK_V3_LOCK_TIMEOUT")
              Thread.sleep(10)
            }
          }
          held.use {
            depth.set(1)
            try {
              work()
            } finally {
              depth.set(0)
            }
          }
        }
      }

  private fun flightFile(name: String): File {
    require(name == "legacy" || name.matches(Regex("[a-f0-9]{64}")))
    return File(root, "flight-$name.lock")
  }

  /**
   * The descriptor is opened after registration, inside its Scope. Locking is deferred until Scope
   * exit; no Session lock waits on a flight holder.
   */
  private fun retain(
      name: String,
      identity: ResourceIdentityV3?,
      opened: FileInputStream?
  ): NetworkFlightV3 {
    val existing = shared[name]
    if (existing != null) {
      opened?.close()
      existing.references++
    } else {
      val input = checkNotNull(opened)
      try {
        val lock = input.channel.tryLock(0, Long.MAX_VALUE, true)
        require(lock != null, "E_NETWORK_V3_DRAIN_PENDING")
        shared[name] = Shared(input, checkNotNull(lock), 1, identity)
      } catch (error: Exception) {
        input.close()
        throw error
      }
    }
    return NetworkFlightV3 {
      synchronized(monitor) {
        val value = checkNotNull(shared[name])
        require(value.references > 0)
        if (--value.references == 0) {
          shared.remove(name)
          try {
            value.lock.release()
          } finally {
            value.input.close()
          }
        }
      }
    }
  }

  private fun <T> exclusiveFlight(name: String, work: () -> T): T? {
    if (shared[name]?.references?.let { it > 0 } == true) return null
    val file = flightFile(name)
    val fd = open(file, false) ?: return work()
    return ownedOutput(fd).use { output ->
      val held =
          try {
            output.channel.tryLock()
          } catch (_: OverlappingFileLockException) {
            null
          }
      if (held == null) null else held.use { work() }
    }
  }

  fun legacyFlight(): NetworkFlightV3 = locked {
    require(!managed(), "E_NETWORK_V3_REQUIRED")
    val input =
        if (shared.containsKey("legacy")) null
        else ownedInput(checkNotNull(open(flightFile("legacy"), true)))
    retain("legacy", null, input)
  }

  fun <T> legacyTransaction(work: () -> T): T = locked {
    require(!managed(), "E_NETWORK_V3_REQUIRED")
    work()
  }

  private fun provider() = service ?: throw NetworkFenceException("E_SESSION_UNAVAILABLE")

  private fun validate(
      scope: ResourceSessionScopeV3,
      kind: ResourceAuthorizationKindV3,
      current: NetworkCurrentV3,
      ticket: String? = null
  ) {
    scope.assertActive()
    require(
        scope.kind == kind &&
            scope.identity == current.identity &&
            scope.fence == current.fence &&
            scope.ticket == ticket,
        "E_NETWORK_V3_AUTHORITY")
    require(current.identity.appId == context.packageName, "E_NETWORK_V3_IDENTITY")
  }

  private fun <T> invoke(
      kind: ResourceAuthorizationKindV3,
      current: NetworkCurrentV3,
      ticket: String? = null,
      work: (ResourceSessionScopeV3) -> T
  ): T {
    val thread = Thread.currentThread()
    var active = true
    var calls = 0
    val callback: (ResourceSessionScopeV3) -> T = { scope ->
      require(
          active && Thread.currentThread() === thread && calls++ == 0,
          "E_NETWORK_V3_AUTHORITY_CALLBACK")
      validate(scope, kind, current, ticket)
      work(scope)
    }
    try {
      val result =
          when (kind) {
            ResourceAuthorizationKindV3.ENROLLMENT ->
                provider().withEnrollment(current.identity, current.fence, callback)
            ResourceAuthorizationKindV3.CURRENT ->
                provider().withCurrent(current.identity, current.fence, callback)
            ResourceAuthorizationKindV3.CANDIDATE ->
                provider()
                    .withCandidate(current.identity, current.fence, checkNotNull(ticket), callback)
            ResourceAuthorizationKindV3.CLEANUP ->
                provider()
                    .withCleanup(current.identity, current.fence, checkNotNull(ticket), callback)
            ResourceAuthorizationKindV3.OBSERVATION ->
                error("observation derives its actual identity")
          }
      require(calls == 1, "E_NETWORK_V3_AUTHORITY_CALLBACK")
      return result
    } finally {
      active = false
    }
  }

  private fun head(scope: ResourceSessionScopeV3): JSONObject {
    val value =
        FoundationResourceJsonV3.parse(
            FoundationResourceJsonV3.utf8(scope.readEmbeddedDomainHead("network"))) as JSONObject
    require(
        value.get("domain") == "network" &&
            value.get("installation") == scope.identity.installation &&
            value.get("appId") == context.packageName,
        "E_NETWORK_V3_HEAD")
    return value
  }

  private fun command(
      scope: ResourceSessionScopeV3,
      kind: String,
      extra: Pair<String, Any>? = null
  ): JSONObject {
    val command = JSONObject().put("kind", kind)
    extra?.let { command.put(it.first, it.second) }
    val result =
        scope.applyEmbeddedDomainCommand("network", FoundationResourceJsonV3.canonical(command))
    val readback = scope.readEmbeddedDomainHead("network")
    require(
        FoundationResourceJsonV3.canonical(
            FoundationResourceJsonV3.parse(FoundationResourceJsonV3.utf8(result))) ==
            FoundationResourceJsonV3.canonical(
                FoundationResourceJsonV3.parse(FoundationResourceJsonV3.utf8(readback))),
        "E_NETWORK_V3_READBACK")
    return head(scope)
  }

  private fun slot(head: JSONObject, scope: ResourceSessionScopeV3): JSONObject {
    val slot =
        head.getJSONObject("environments").optJSONObject(scope.identity.environment)
            ?: throw NetworkFenceException("E_NETWORK_V3_NOT_ENROLLED")
    val enrollment =
        scope.enrollment("network") ?: throw NetworkFenceException("E_NETWORK_V3_NOT_ENROLLED")
    require(
        slot.get("coverageId") == enrollment.coverageId &&
            FoundationResourceJsonV3.uint(slot.get("startGeneration")) ==
                enrollment.startGeneration,
        "E_NETWORK_V3_COVERAGE")
    return slot
  }

  private fun row(head: JSONObject, identity: ResourceIdentityV3): JSONObject? =
      listOf("live", "legacy")
          .flatMap { kind ->
            val rows = head.getJSONArray(kind)
            (0 until rows.length()).map { rows.getJSONObject(it) }
          }
          .singleOrNull {
            FoundationResourceJsonV3.identity(it.getJSONObject("identity")) == identity
          }

  fun inspectHead(installation: String): String? = locked {
    provider().inspectNetworkHead(installation)
  }

  fun enroll(identity: ResourceIdentityV3, fence: ResourceFenceV3): JSONObject = locked {
    val current = NetworkCurrentV3(identity, fence)
    invoke(ResourceAuthorizationKindV3.ENROLLMENT, current) { _ ->
      markManaged()
      liveRuntimes().forEach { it.enterManaged() }
    }
    require(exclusiveFlight("legacy") { true } == true, "E_NETWORK_V3_DRAIN_PENDING")
    invoke(ResourceAuthorizationKindV3.ENROLLMENT, current) { scope ->
      val old = head(scope).getJSONObject("environments").optJSONObject(identity.environment)
      val next =
          command(
              scope,
              "enroll",
              "coverageId" to (old?.getString("coverageId") ?: UUID.randomUUID().toString()))
      scope.recordEnrollment("network", FoundationResourceJsonV3.canonical(next))
      next
    }
  }

  fun admitCandidate(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      ticket: String
  ): JSONObject = locked {
    invoke(ResourceAuthorizationKindV3.CANDIDATE, NetworkCurrentV3(identity, fence), ticket) { scope
      ->
      val next = command(scope, "admit")
      val coverage = slot(next, scope)
      scope.recordAdmission("network", FoundationResourceJsonV3.canonical(next))
      JSONObject()
          .put("coverageId", coverage.get("coverageId"))
          .put("headRevision", next.get("revision"))
    }
  }

  fun admitCurrent(current: NetworkCurrentV3): JSONObject = locked {
    invoke(ResourceAuthorizationKindV3.CURRENT, current) { scope ->
      require(RESOURCE_DOMAINS_V3.all { scope.enrollment(it) != null }, "E_LIFECYCLE_NOT_READY")
      val head = head(scope)
      val coverage = slot(head, scope)
      require(
          current.identity.generation > scope.producerClosedThrough &&
              current.identity.generation >=
                  FoundationResourceJsonV3.uint(coverage.get("startGeneration")) &&
              current.identity.generation >
                  FoundationResourceJsonV3.uint(coverage.get("retiredThrough"), -1),
          "E_IDENTITY_RETIRED")
      JSONObject()
          .put("coverageId", coverage.get("coverageId"))
          .put("headRevision", head.get("revision"))
    }
  }

  fun <T> withNetwork(
      current: NetworkCurrentV3,
      module: String,
      authentication: String,
      work: (String?) -> T
  ): T = locked {
    require(authentication in setOf("native-session", "none", "host-control"), "E_INVALID_REQUEST")
    val nested = currentScope.get()
    if (nested != null) {
      validate(nested.scope, ResourceAuthorizationKindV3.CURRENT, current)
      require(
          nested.module == module && nested.authentication == authentication,
          "E_NETWORK_V3_AUTHORITY")
      return@locked work(nested.authorization)
    }
    val thread = Thread.currentThread()
    var active = true
    var calls = 0
    try {
      val result =
          provider().withCurrentNetwork(
              current.identity,
              current.fence,
              module,
              if (authentication == "host-control") "none" else authentication) {
                  scope,
                  authorization ->
                require(
                    active && Thread.currentThread() === thread && calls++ == 0,
                    "E_NETWORK_V3_AUTHORITY_CALLBACK")
                validate(scope, ResourceAuthorizationKindV3.CURRENT, current)
                scope.requireCurrentProducer("network", module)
                var head = head(scope)
                slot(head, scope)
                val row = row(head, current.identity)
                if (row == null) head = command(scope, "register")
                else require(row.getString("status") == "prepared", "E_IDENTITY_RETIRED")
                require(
                    row(head, current.identity)?.getString("status") == "prepared",
                    "E_NETWORK_V3_HEAD")
                currentScope.set(NativeScope(scope, module, authentication, authorization))
                try {
                  work(authorization)
                } finally {
                  currentScope.remove()
                }
              }
      require(calls == 1, "E_NETWORK_V3_AUTHORITY_CALLBACK")
      result
    } finally {
      active = false
    }
  }

  fun beginWork(current: NetworkCurrentV3, module: String): NetworkFlightV3 = locked {
    val name = key(current.identity)
    var input: FileInputStream? = null
    try {
      withNetwork(current, module, "none") {
        if (!shared.containsKey(name))
            input = ownedInput(checkNotNull(open(flightFile(name), true)))
      }
      retain(name, current.identity, input).also { input = null }
    } finally {
      input?.close()
    }
  }

  private fun ownedDirectory(identity: ResourceIdentityV3, create: Boolean): File {
    val owned = File(root, "owned")
    if (create) mkdir(owned)
    else require(!FoundationCommitAndroidFiles.isSymbolicLink(owned), "E_NETWORK_V3_PATH")
    return File(owned, key(identity)).also {
      if (create) mkdir(it)
      else require(!FoundationCommitAndroidFiles.isSymbolicLink(it), "E_NETWORK_V3_PATH")
    }
  }

  private fun realmDirectory(current: NetworkCurrentV3, module: String): File {
    var directory = ownedDirectory(current.identity, true)
    directory = File(directory, "module-${hash(module)}").also(::mkdir)
    return File(directory, "realm-${hash(current.fence.bootId + "\n" + current.fence.realmId)}")
        .also(::mkdir)
  }

  private fun inventory(base: File): Long {
    if (!base.exists()) return 0
    var count = 0
    var bytes = 0L
    base
        .walkTopDown()
        .onEnter { directory ->
          require(
              ++count <= 4096 && !FoundationCommitAndroidFiles.isSymbolicLink(directory),
              "E_NETWORK_V3_INVENTORY")
          true
        }
        .forEach { file ->
          require(!FoundationCommitAndroidFiles.isSymbolicLink(file), "E_NETWORK_V3_PATH")
          if (!file.isDirectory) {
            require(
                ++count <= 4096 && file.isFile && file.length() in 0..537001984L,
                "E_NETWORK_V3_INVENTORY")
            bytes = Math.addExact(bytes, file.length())
            require(bytes <= 2147483648L, "E_NETWORK_V3_CAPACITY")
          }
        }
    return bytes
  }

  private fun deleteOwned(identity: ResourceIdentityV3) {
    val base = ownedDirectory(identity, false)
    if (!base.exists()) return
    require(base.isDirectory, "E_NETWORK_V3_PATH")
    var count = 0
    val entries =
        base
            .walkTopDown()
            .onEnter { directory ->
              require(
                  ++count <= 4096 && !FoundationCommitAndroidFiles.isSymbolicLink(directory),
                  "E_NETWORK_V3_INVENTORY")
              if (directory != base)
                  require(
                      directory.name.matches(Regex("(?:module|realm)-[a-f0-9]{64}")),
                      "E_NETWORK_V3_INVENTORY")
              true
            }
            .toList()
    entries
        .filter { !it.isDirectory }
        .forEach { file ->
          require(
              ++count <= 4096 &&
                  !FoundationCommitAndroidFiles.isSymbolicLink(file) &&
                  file.isFile &&
                  file.name.matches(
                      Regex(
                          "(?:transfer-[a-fA-F0-9-]{36}\\.bin|download-[a-fA-F0-9-]{36}\\.partial|upload-[a-fA-F0-9-]{36}\\.body)")),
              "E_NETWORK_V3_INVENTORY")
          require(file.delete(), "E_NETWORK_V3_IO")
        }
    entries
        .filter { it.isDirectory }
        .asReversed()
        .forEach { directory ->
          sync(directory)
          require(directory.delete(), "E_NETWORK_V3_IO")
        }
    sync(checkNotNull(base.parentFile))
  }

  fun cleanup(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      ticket: String,
      begin: Boolean
  ): JSONObject = locked {
    val current = NetworkCurrentV3(identity, fence)
    val first =
        invoke(ResourceAuthorizationKindV3.CLEANUP, current, ticket) { scope ->
          var head = head(scope)
          val coverage = slot(head, scope)
          val start = FoundationResourceJsonV3.uint(coverage.get("startGeneration"))
          val through = FoundationResourceJsonV3.uint(coverage.get("retiredThrough"), -1)
          if (identity.generation in start..through) {
            scope.recordCleanupConfirmation(
                "network", FoundationResourceJsonV3.canonical(head), "retired-range")
            return@invoke reply(head, coverage, "completed", "retired-range")
          }
          require(identity.generation <= scope.producerClosedThrough, "E_NETWORK_V3_PRODUCER_OPEN")
          if (begin) {
            head = command(scope, "retire")
            revoked.add(identity)
            handles.values.filter { it.current.identity == identity }.forEach { it.revoked = true }
            handles.entries.removeAll { it.value.current.identity == identity }
            liveRuntimes().forEach { it.retire(identity) }
          }
          reply(head, coverage, "pending")
        }
    if (first.getString("status") == "completed" || begin) return@locked first
    // No Session lock is held during this nonblocking cross-process flight probe.
    exclusiveFlight(key(identity)) {
      invoke(ResourceAuthorizationKindV3.CLEANUP, current, ticket) { scope ->
        val head = head(scope)
        val coverage = slot(head, scope)
        val target = cleanupTarget(head, identity)
        val start = FoundationResourceJsonV3.uint(coverage.get("startGeneration"))
        require(identity.generation <= scope.producerClosedThrough, "E_NETWORK_V3_PRODUCER_OPEN")
        require(target != null || identity.generation >= start, "E_NETWORK_V3_MIGRATION_REQUIRED")
        require(
            target == null || target.getString("status") in setOf("retiring", "completed"),
            "E_NETWORK_V3_CLEANUP_NOT_BEGUN")
        require(
            handles.values.none { it.current.identity == identity } &&
                shared[key(identity)] == null,
            "E_NETWORK_V3_DRAIN_PENDING")
        val expectedHead = FoundationResourceJsonV3.canonical(head)
        if (target == null)
            require(!ownedDirectory(identity, false).exists(), "E_NETWORK_V3_LOST_OWNER")
        else deleteOwned(identity)
        val flight = flightFile(key(identity))
        if (flight.exists()) {
          require(
              !FoundationCommitAndroidFiles.isSymbolicLink(flight) && flight.delete(),
              "E_NETWORK_V3_IO")
          sync(root)
        }
        // The physical cleanup above does not authorize a stale head replacement.
        // Observe the protected head again before deriving the fixed finish delta.
        require(
            FoundationResourceJsonV3.canonical(head(scope)) == expectedHead,
            "E_NETWORK_V3_HEAD_CAS")
        val finished = finishedCleanupHead(head, identity)
        val expected = FoundationResourceJsonV3.canonical(finished)
        val basis = if (target == null) "covered-empty" else "physical"
        // Session's existing typed confirmation publishes this completed head and
        // its proof in one WAL. No separate finish publication precedes it.
        scope.recordCleanupConfirmation("network", expected, basis)
        // A failure from here may follow a successful commit; never fall back to
        // another publication or return an unverified completed result.
        val readback = head(scope)
        require(FoundationResourceJsonV3.canonical(readback) == expected, "E_NETWORK_V3_READBACK")
        reply(readback, slot(readback, scope), "completed", basis)
      }
    } ?: first
  }

  /** Equivalent to the fixed Network embedded-domain finish command only. */
  private fun finishedCleanupHead(head: JSONObject, identity: ResourceIdentityV3): JSONObject {
    val result = JSONObject(head.toString())
    val target = cleanupTarget(result, identity)
    if (target != null && target.getString("status") == "retiring") {
      val revision = FoundationResourceJsonV3.uint(result.get("revision"))
      require(revision < 9007199254740991L, "E_IDENTITY_METADATA_CAPACITY")
      target.put("status", "completed")
      result.put("revision", revision + 1)
    }
    return result
  }

  private fun cleanupTarget(head: JSONObject, identity: ResourceIdentityV3): JSONObject? {
    val matches =
        listOf("live", "legacy")
            .flatMap { kind ->
              val rows = head.getJSONArray(kind)
              (0 until rows.length()).map { rows.getJSONObject(it) }
            }
            .filter {
              FoundationResourceJsonV3.identity(it.getJSONObject("identity")) == identity
            }
    require(matches.size <= 1, "E_NETWORK_V3_HEAD")
    return matches.singleOrNull()
  }

  private fun reply(head: JSONObject, slot: JSONObject, status: String, basis: String? = null) =
      JSONObject()
          .put("coverageId", slot.get("coverageId"))
          .put("headRevision", head.get("revision"))
          .put("status", status)
          .put("basis", basis ?: JSONObject.NULL)

  private fun <T> observe(fence: ResourceFenceV3, work: (ResourceSessionScopeV3) -> T): T {
    val thread = Thread.currentThread()
    var active = true
    var calls = 0
    try {
      val result =
          provider().withObservation(fence) { scope ->
            require(
                active && Thread.currentThread() === thread && calls++ == 0,
                "E_NETWORK_V3_AUTHORITY_CALLBACK")
            scope.assertActive()
            require(
                scope.kind == ResourceAuthorizationKindV3.OBSERVATION &&
                    scope.fence == fence &&
                    scope.identity.appId == context.packageName,
                "E_NETWORK_V3_AUTHORITY")
            work(scope)
          }
      require(calls == 1, "E_NETWORK_V3_AUTHORITY_CALLBACK")
      return result
    } finally {
      active = false
    }
  }

  fun inspectRetired(fence: ResourceFenceV3, generation: Long): JSONObject = locked {
    observe(fence) { scope ->
      val head = head(scope)
      val slot = slot(head, scope)
      val start = FoundationResourceJsonV3.uint(slot.get("startGeneration"))
      val through = FoundationResourceJsonV3.uint(slot.get("retiredThrough"), -1)
      require(
          generation >= start && generation <= through && generation <= scope.producerClosedThrough,
          "E_NETWORK_V3_NOT_RETIRED")
      JSONObject()
          .put("status", "retired-covered")
          .put("coverageId", slot.get("coverageId"))
          .put("startGeneration", start)
          .put("retiredThrough", through)
    }
  }

  fun compact(fence: ResourceFenceV3): JSONObject = locked {
    observe(fence) { scope ->
      var head = head(scope)
      val coverage = slot(head, scope)
      val start = FoundationResourceJsonV3.uint(coverage.get("startGeneration"))
      val previous = FoundationResourceJsonV3.uint(coverage.get("retiredThrough"), -1)
      val pins =
          scope.retainedPins.toSet() +
              shared.values.mapNotNull { it.identity } +
              handles.values.map { it.current.identity }
      var through = scope.producerClosedThrough
      require(through >= previous, "E_NETWORK_V3_CLOSED_ROLLBACK")
      for (pin in pins) if (pin.environment == scope.identity.environment &&
          pin.generation >= start &&
          pin.generation <= through)
          through = pin.generation - 1
      for (kind in listOf("live", "legacy")) for (i in 0 until head.getJSONArray(kind).length()) {
        val row = head.getJSONArray(kind).getJSONObject(i)
        val identity = FoundationResourceJsonV3.identity(row.getJSONObject("identity"))
        if (identity.environment == scope.identity.environment &&
            identity.generation >= start &&
            identity.generation <= through &&
            row.getString("status") != "completed")
            through = identity.generation - 1
      }
      through = maxOf(previous, through)
      // Typed reducer independently checks native retained pins and completed rows.
      head = command(scope, "compact", "retiredThrough" to through)
      revoked.removeAll {
        it.environment == scope.identity.environment && it.generation <= through && it !in pins
      }
      JSONObject()
          .put("status", if (through < scope.producerClosedThrough) "deferred" else "completed")
          .put("coverageId", coverage.get("coverageId"))
          .put("retiredThrough", through)
          .put("headRevision", head.get("revision"))
          .put("liveRecords", head.getJSONArray("live").length())
          .put("legacyRecords", head.getJSONArray("legacy").length())
    }
  }

  data class TransferJob(
      val current: NetworkCurrentV3,
      val module: String,
      val session: String,
      val id: String,
      val directory: File,
      val destination: File,
      val partial: File,
      val flight: NetworkFlightV3,
      var published: Boolean = false
  )

  fun newDownload(
      current: NetworkCurrentV3,
      module: String,
      session: String,
      expected: Long,
      upload: Boolean = false
  ): TransferJob = locked {
    require(expected in 0..536870912L, "E_INVALID_REQUEST")
    val reservedSize = expected + if (upload) 131072L else 0L
    val flight = beginWork(current, module)
    val id = UUID.randomUUID().toString()
    try {
      val ownerBytes = inventory(ownedDirectory(current.identity, false))
      val reserved = reservations.values.filter { it.first == current.identity }.sumOf { it.second }
      require(
          ownerBytes + reserved + reservedSize <= 1074790400L &&
              inventory(File(root, "owned")) +
                  reservations.values.sumOf { it.second } +
                  reservedSize <= 2147483648L,
          "E_NETWORK_V3_CAPACITY")
      require(handles.size + reservations.size < 256, "E_NETWORK_V3_CAPACITY")
      var directory: File? = null
      withNetwork(current, module, "none") { directory = realmDirectory(current, module) }
      val dir = checkNotNull(directory)
      reservations[id] = current.identity to reservedSize
      val ownedFlight = NetworkFlightV3 {
        synchronized(monitor) {
          reservations.remove(id)
          flight.close()
        }
      }
      TransferJob(
          current,
          module,
          session,
          id,
          dir,
          File(dir, "transfer-$id.bin"),
          File(dir, "download-$id.partial"),
          ownedFlight)
    } catch (error: Exception) {
      flight.close()
      throw error
    }
  }

  fun publishDownload(job: TransferJob, size: Long, sha256: String): NativeNetworkTransferV3 =
      locked {
        require(
            currentScope.get()?.scope?.identity == job.current.identity, "E_NETWORK_V3_AUTHORITY")
        require(
            size >= 0 &&
                sha256.matches(Regex("[a-f0-9]{64}")) &&
                !FoundationCommitAndroidFiles.isSymbolicLink(job.destination) &&
                job.destination.isFile &&
                job.destination.length() == size,
            "E_NETWORK_V3_FILE")
        require(handles.size < 256, "E_NETWORK_V3_CAPACITY")
        val handle = "net3:" + UUID.randomUUID().toString()
        handles[handle] = Grant(job.current, job.module, job.session, job.destination, size, sha256)
        job.published = true
        sync(job.directory)
        NativeNetworkTransferV3(handle, size, sha256)
      }

  fun discard(job: TransferJob) = locked {
    for (file in
        listOf(job.partial, File(job.directory, "upload-${job.id}.body")) +
            if (!job.published) listOf(job.destination) else emptyList()) {
      require(!FoundationCommitAndroidFiles.isSymbolicLink(file), "E_NETWORK_V3_PATH")
      if (file.exists()) require(file.isFile && file.delete(), "E_NETWORK_V3_IO")
    }
    if (job.directory.exists()) sync(job.directory)
  }

  fun openTransfer(
      current: NetworkCurrentV3,
      module: String,
      handle: String,
      session: String? = null
  ): Pair<InputStream, NativeNetworkTransferInfoV3> = locked {
    var input: FileInputStream? = null
    var grant: Grant? = null
    val flight = beginWork(current, module)
    try {
      withNetwork(current, module, "none") {
        val value = handles[handle] ?: throw NetworkFenceException("E_NETWORK_V3_HANDLE")
        require(
            !value.revoked &&
                value.current.identity == current.identity &&
                value.module == module &&
                value.current.fence.bootId == current.fence.bootId &&
                value.current.fence.realmId == current.fence.realmId &&
                (session == null || value.session == session),
            "E_NETWORK_V3_HANDLE")
        require(!FoundationCommitAndroidFiles.isSymbolicLink(value.file), "E_NETWORK_V3_PATH")
        input = FoundationCommitAndroidFiles.openRegularRead(value.file)
        require(input!!.channel.size() == value.size, "E_NETWORK_V3_FILE")
        grant = value
      }
      val owned = checkNotNull(grant)
      val stream = checkNotNull(input)
      input = null
      owned.borrowed++
      val closed = AtomicBoolean(false)
      val borrowThread = Thread.currentThread()
      val wrapped =
          object : FilterInputStream(stream) {
            private fun allowed() {
              if (closed.get() || owned.revoked) throw java.io.IOException("E_IDENTITY_RETIRED")
            }

            override fun read(): Int {
              allowed()
              return super.read()
            }

            override fun read(bytes: ByteArray, offset: Int, length: Int): Int {
              allowed()
              return `in`.read(bytes, offset, length)
            }

            override fun close() {
              if (closed.compareAndSet(false, true)) {
                var failure: Exception? = null
                try {
                  super.close()
                } catch (error: Exception) {
                  failure = error
                }
                try {
                  flight.close()
                } catch (error: Exception) {
                  if (failure == null) failure = error
                }
                synchronized(monitor) {
                  check(owned.borrowed > 0)
                  owned.borrowed--
                  if (failure != null) owned.retirementFailure = failure
                  completeTransferRetirement(owned)
                }
                if (failure != null) throw failure
              }
            }
          }
      val checkBorrow = {
        require(
            Thread.currentThread() === borrowThread && !closed.get() && !owned.revoked,
            "E_NETWORK_TRANSFER_REVOKED")
      }
      wrapped to
          NativeNetworkTransferInfoV3(owned.size, owned.hash, checkBorrow) { commit ->
            synchronized(owned) {
              checkBorrow()
              commit()
            }
          }
    } catch (error: Exception) {
      input?.close()
      flight.close()
      throw error
    }
  }

  fun <T> withTransferRead(
      current: NetworkCurrentV3,
      module: String,
      handle: String,
      work: (InputStream, NativeNetworkTransferInfoV3) -> T
  ): T {
    val (input, info) = openTransfer(current, module, handle)
    // Explicitly outside both resource and Session locks.
    return input.use { work(it, info) }
  }

  private fun completeTransferRetirement(grant: Grant) {
    grant.retirementFailure?.let {
      grant.settlement.completeExceptionally(it)
      return
    }
    if (grant.revoked && grant.retirementDurable && grant.borrowed == 0)
        grant.settlement.complete(Unit)
  }

  fun captureTransferRetirement(
      current: NetworkCurrentV3,
      module: String,
      handle: String
  ): NativeTransferRetirementV3 = locked {
    val grant = handles[handle] ?: throw NetworkFenceException("E_NETWORK_V3_HANDLE")
    require(
        grant.current.identity == current.identity &&
            grant.module == module &&
            grant.current.fence.bootId == current.fence.bootId &&
            grant.current.fence.realmId == current.fence.realmId,
        "E_NETWORK_V3_HANDLE")
    NativeTransferRetirementV3({ revokeCapturedTransfer(grant, handle) }, grant.settlement)
  }

  private fun revokeCapturedTransfer(grant: Grant, handle: String) = locked {
    grant.revoked = true
    try {
      val fd = open(grant.file, false)
      if (fd != null)
          try {
            val stat = Os.fstat(fd)
            val named = Os.lstat(grant.file.path)
            require(stat.st_dev == named.st_dev && stat.st_ino == named.st_ino, "E_NETWORK_V3_PATH")
            require(grant.file.delete(), "E_NETWORK_V3_IO")
          } finally {
            Os.close(fd)
          }
      sync(if (grant.file.parentFile!!.isDirectory) grant.file.parentFile!! else root)
      grant.retirementDurable = true
      if (handles[handle] === grant) handles.remove(handle)
    } catch (error: Exception) {
      grant.retirementFailure = error
      throw error
    } finally {
      completeTransferRetirement(grant)
    }
  }

  fun releaseTransfer(current: NetworkCurrentV3, module: String, session: String, handle: String) =
      locked {
        withNetwork(current, module, "none") {
          val grant = handles[handle] ?: return@withNetwork
          require(
              grant.current.identity == current.identity &&
                  grant.module == module &&
                  grant.current.fence.bootId == current.fence.bootId &&
                  grant.current.fence.realmId == current.fence.realmId,
              "E_NETWORK_V3_HANDLE")
          grant.revoked = true
          handles.remove(handle)
          // A borrowed descriptor remains pinned; unlink is safe but confirmation
          // still waits for its actual close through the shared OS flight lease.
          require(!FoundationCommitAndroidFiles.isSymbolicLink(grant.file), "E_NETWORK_V3_PATH")
          if (grant.file.exists()) require(grant.file.delete(), "E_NETWORK_V3_IO")
          sync(checkNotNull(grant.file.parentFile))
        }
      }

  fun importTransfer(
      current: NetworkCurrentV3,
      module: String,
      source: NativeNetworkTransferSourceV3
  ): NativeNetworkTransferV3 {
    require(
        source.identity == current.identity &&
            source.moduleId == module &&
            source.size in 0..536870912L &&
            source.sha256.matches(Regex("[a-f0-9]{64}")),
        "E_NETWORK_V3_SOURCE")
    val job = newDownload(current, module, "native-import", source.size)
    try {
      var count = 0L
      val digest = MessageDigest.getInstance("SHA-256")
      source.withVerifiedInput { input ->
        FileOutputStream(job.partial).use { output ->
          val bytes = ByteArray(65536)
          while (true) {
            require(current.identity !in revoked, "E_IDENTITY_RETIRED")
            val size = input.read(bytes)
            if (size < 0) break
            count = Math.addExact(count, size.toLong())
            require(count <= source.size, "E_SIZE")
            output.write(bytes, 0, size)
            digest.update(bytes, 0, size)
          }
          output.fd.sync()
        }
      }
      val actual = digest.digest().joinToString("") { "%02x".format(it) }
      require(count == source.size && actual == source.sha256, "E_SIZE")
      return withNetwork(current, module, "none") {
        require(job.partial.renameTo(job.destination), "E_NETWORK_V3_IO")
        sync(job.directory)
        publishDownload(job, count, actual)
      }
    } finally {
      try {
        discard(job)
      } finally {
        job.flight.close()
      }
    }
  }

  fun current(input: JSONObject): NetworkCurrentV3 {
    FoundationResourceJsonV3.exact(input, setOf("protocolVersion", "identity", "fence"))
    require(FoundationResourceJsonV3.uint(input.get("protocolVersion")) == 3L, "E_INVALID_REQUEST")
    return NetworkCurrentV3(
        FoundationResourceJsonV3.identity(input.getJSONObject("identity")),
        FoundationResourceJsonV3.fence(input.getJSONObject("fence")))
  }

  fun lifecycle(operation: String, request: JSONObject): JSONObject {
    require(
        FoundationResourceJsonV3.uint(request.get("protocolVersion")) == 3L, "E_INVALID_REQUEST")
    val result =
        when (operation) {
          "capabilities" -> {
            FoundationResourceJsonV3.exact(request, setOf("protocolVersion"))
            provider()
            JSONObject()
                .put("protocolVersion", 3)
                .put("domain", "network")
                .put("coverageRetirement", 1)
                .put("recoverableCommit", 1)
                .put("nativeProducerGate", true)
          }
          "admit" -> {
            require(request.get("domain") == "network", "E_INVALID_REQUEST")
            val result =
                if (request.get("target") == "current") {
                  FoundationResourceJsonV3.exact(
                      request, setOf("protocolVersion", "domain", "target", "current"))
                  admitCurrent(current(request.getJSONObject("current")))
                } else {
                  FoundationResourceJsonV3.exact(
                      request, setOf("protocolVersion", "domain", "target", "candidate"))
                  require(request.get("target") == "candidate", "E_INVALID_REQUEST")
                  val value = request.getJSONObject("candidate")
                  FoundationResourceJsonV3.exact(
                      value,
                      setOf("protocolVersion", "identity", "currentFence", "transitionTicket"))
                  require(
                      FoundationResourceJsonV3.uint(value.get("protocolVersion")) == 3L,
                      "E_INVALID_REQUEST")
                  admitCandidate(
                      FoundationResourceJsonV3.identity(value.getJSONObject("identity")),
                      FoundationResourceJsonV3.fence(value.getJSONObject("currentFence")),
                      FoundationResourceJsonV3.string(value.get("transitionTicket")))
                }
            result.put("status", "admitted")
          }
          "begin",
          "complete" -> {
            FoundationResourceJsonV3.exact(
                request,
                setOf(
                    "protocolVersion",
                    "domain",
                    "previousIdentity",
                    "currentFence",
                    "cleanupTicket"))
            require(request.get("domain") == "network", "E_INVALID_REQUEST")
            cleanup(
                FoundationResourceJsonV3.identity(request.getJSONObject("previousIdentity")),
                FoundationResourceJsonV3.fence(request.getJSONObject("currentFence")),
                FoundationResourceJsonV3.string(request.get("cleanupTicket")),
                operation == "begin")
          }
          "inspect" -> {
            FoundationResourceJsonV3.exact(
                request, setOf("protocolVersion", "domain", "fence", "generation"))
            require(request.get("domain") == "network", "E_INVALID_REQUEST")
            inspectRetired(
                FoundationResourceJsonV3.fence(request.getJSONObject("fence")),
                FoundationResourceJsonV3.uint(request.get("generation")))
          }
          "compact" -> {
            FoundationResourceJsonV3.exact(request, setOf("protocolVersion", "domain", "fence"))
            require(request.get("domain") == "network", "E_INVALID_REQUEST")
            compact(FoundationResourceJsonV3.fence(request.getJSONObject("fence")))
          }
          else -> throw NetworkFenceException("E_INVALID_REQUEST")
        }
    for (key in request.keys()) if (!result.has(key)) result.put(key, request.get(key))
    return result
  }
}
