package org.foundation.image

import android.content.Context
import java.security.MessageDigest
import java.util.UUID
import org.foundation.storage.*
import org.json.JSONArray
import org.json.JSONObject

/**
 * Actual owner-side operations run under the Image monitor and Image OS lock before entering Boot
 * -> Session through the native-only authority port.
 */
internal class FoundationImageDomainV3(
    private val context: Context,
    private val installation: InstallationProvider,
    private val authority: ResourceSessionAuthorityV3,
    private val monitor: Any,
    private val resources: PhysicalResources,
) {
  interface PhysicalResources {
    /** Must fence/cancel real requests and invalidate real token/view owners. */
    fun retire(identity: ResourceIdentityV3)

    /** Includes decoder/network workers and the main-thread view-clearing barrier. */
    fun isSettled(identity: ResourceIdentityV3): Boolean

    fun restartRequired(identity: ResourceIdentityV3): Boolean

    /** Deletes only native mapped namespace/temps and fsyncs the parent. */
    fun remove(payload: JSONObject)

    /** Verified exact old mapping, or null for a demonstrably untouched old domain. */
    fun <T> withLegacySnapshot(work: (JSONObject?) -> T): T

    fun metadataPruned(identity: ResourceIdentityV3)
  }

  data class Lease(
      val identity: ResourceIdentityV3,
      val fence: ResourceFenceV3,
      val moduleId: String,
      val coverageId: String,
      val namespace: String
  )

  private val store = FoundationImageIdentityLedger(context, installation, true)
  private val currentScope = ThreadLocal<ResourceSessionScopeV3?>()
  private val actualInstallation
    get() = verifiedInstallationV3(context, installation)

  private fun identity(id: ResourceIdentityV3) =
      JSONObject()
          .put("installation", id.installation)
          .put("appId", id.appId)
          .put("environment", id.environment)
          .put("accountId", id.accountId ?: JSONObject.NULL)
          .put("generation", id.generation)

  private fun id(json: JSONObject): ResourceIdentityV3 {
    FoundationImageDomainHeadV3.identity(json, actualInstallation, context.packageName)
    return ResourceIdentityV3(
        json.getString("installation"),
        json.getString("appId"),
        json.getString("environment"),
        if (json.isNull("accountId")) null else json.getString("accountId"),
        FoundationImageDomainHeadV3.uint(json.get("generation")))
  }

  private fun exactIdentity(a: JSONObject, b: ResourceIdentityV3) = id(a) == b

  private fun digest(value: String) =
      MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") {
        "%02x".format(it)
      }

  /**
   * Reserve actual serialized room for the bounded in-flight temp set and terminal retirement
   * before any producer may dispatch or create a file.
   */
  private fun reserve(head: JSONObject, producer: ResourceIdentityV3? = null) {
    val future = FoundationResourceJsonV3.copy(head)
    future.put("revision", RESOURCE_MAX_V3)
    for (kind in listOf("live", "legacy")) for (i in 0 until future.getJSONArray(kind).length()) {
      val row = future.getJSONArray(kind).getJSONObject(i)
      if (row.getString("status") != "completed") row.put("status", "completed")
      if (producer != null &&
          kind == "live" &&
          exactIdentity(row.getJSONObject("identity"), producer)) {
        val payload = row.getJSONObject("payload")
        val paths =
            (0 until payload.getJSONArray("temporaryFiles").length())
                .map { payload.getJSONArray("temporaryFiles").getString(it) }
                .toMutableSet()
        var counter = 0
        while (paths.size < 4) {
          paths.add(
              payload.getString("namespace") +
                  "/.incoming-00000000-0000-0000-0000-" +
                  counter.toString().padStart(12, '0'))
          counter++
        }
        payload.put("temporaryFiles", JSONArray(paths.toList()))
      }
    }
    // This is a byte-budget projection only, not an authorization or persisted head.
    FoundationResourceJsonV3.bytes(future, 1048576 - 29)
  }

  private fun save(head: JSONObject) {
    reserve(head)
    head.put("revision", FoundationImageDomainHeadV3.uint(head.get("revision")) + 1)
    store.writeHeadV3(head)
  }

  private fun head() = store.readHeadV3() ?: error("E_IMAGE_V3_NOT_ENROLLED")

  private fun <T> authorize(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      kind: ResourceAuthorizationKindV3,
      ticket: String? = null,
      work: (ResourceSessionScopeV3) -> T
  ): T {
    val thread = Thread.currentThread()
    var active = true
    var calls = 0
    val callback: (ResourceSessionScopeV3) -> T = { observation ->
      check(active && Thread.currentThread() === thread && calls == 0) {
        "E_IMAGE_V3_AUTHORITY_CALLBACK"
      }
      calls++
      scope(observation, kind, identity, fence, ticket)
      work(observation)
    }
    try {
      val result =
          when (kind) {
            ResourceAuthorizationKindV3.ENROLLMENT ->
                authority.withEnrollment(identity, fence, callback)
            ResourceAuthorizationKindV3.CURRENT -> authority.withCurrent(identity, fence, callback)
            ResourceAuthorizationKindV3.CANDIDATE ->
                authority.withCandidate(identity, fence, requireNotNull(ticket), callback)
            ResourceAuthorizationKindV3.CLEANUP ->
                authority.withCleanup(identity, fence, requireNotNull(ticket), callback)
            ResourceAuthorizationKindV3.OBSERVATION -> error("E_IMAGE_V3_AUTHORITY")
          }
      check(calls == 1) { "E_IMAGE_V3_AUTHORITY_CALLBACK" }
      return result
    } finally {
      active = false
    }
  }

  private fun scope(
      scope: ResourceSessionScopeV3,
      kind: ResourceAuthorizationKindV3,
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      ticket: String? = null
  ) {
    scope.assertActive()
    require(
        scope.kind == kind &&
            scope.identity == identity &&
            scope.fence == fence &&
            scope.ticket == ticket) {
          "E_IMAGE_V3_AUTHORITY"
        }
  }

  private fun coverage(
      head: JSONObject,
      identity: ResourceIdentityV3,
      scope: ResourceSessionScopeV3
  ): JSONObject {
    val slot =
        head.getJSONObject("environments").optJSONObject(identity.environment)
            ?: error("E_IMAGE_V3_NOT_ENROLLED")
    val enrolled = scope.enrollment("image") ?: error("E_IMAGE_V3_NOT_ENROLLED")
    require(
        slot.getString("coverageId") == enrolled.coverageId &&
            FoundationImageDomainHeadV3.uint(slot.get("startGeneration")) ==
                enrolled.startGeneration) {
          "E_IMAGE_V3_COVERAGE"
        }
    return slot
  }

  fun <T> withLease(lease: Lease, work: () -> T): T =
      withCurrent(lease.identity, lease.fence, lease.moduleId) { current ->
        require(current.namespace == lease.namespace && current.coverageId == lease.coverageId) {
          "E_IMAGE_V3_LEASE"
        }
        work()
      }

  fun currentRequest(input: JSONObject): Pair<ResourceIdentityV3, ResourceFenceV3> {
    FoundationResourceJsonV3.exact(input, setOf("protocolVersion", "identity", "fence"))
    require(FoundationResourceJsonV3.uint(input.get("protocolVersion")) == 3L) {
      "E_IMAGE_V3_REQUEST"
    }
    val identity = FoundationResourceJsonV3.identity(input.getJSONObject("identity"))
    val fence = FoundationResourceJsonV3.fence(input.getJSONObject("fence"))
    require(identity.installation == actualInstallation && identity.appId == context.packageName) {
      "E_IMAGE_V3_IDENTITY"
    }
    return identity to fence
  }

  fun pinTemporary(lease: Lease, name: String, add: Boolean) =
      withLease(lease) {
        require(name.matches(Regex("\\.incoming-[a-fA-F0-9-]{36}"))) { "E_IMAGE_V3_PATH" }
        val head = head()
        val row =
            (0 until head.getJSONArray("live").length())
                .map { head.getJSONArray("live").getJSONObject(it) }
                .single { exactIdentity(it.getJSONObject("identity"), lease.identity) }
        val payload = row.getJSONObject("payload")
        val value = lease.namespace + "/" + name
        val paths =
            (0 until payload.getJSONArray("temporaryFiles").length())
                .map { payload.getJSONArray("temporaryFiles").getString(it) }
                .toMutableList()
        if (add) {
          require(paths.size < 256 && value !in paths) { "E_IMAGE_V3_CAPACITY" }
          paths.add(value)
        } else paths.remove(value)
        payload.put("temporaryFiles", JSONArray(paths))
        save(head)
      }

  private fun <T> observe(fence: ResourceFenceV3, work: (ResourceSessionScopeV3) -> T): T {
    val thread = Thread.currentThread()
    var active = true
    var count = 0
    try {
      val result =
          authority.withObservation(fence) { observation ->
            check(active && Thread.currentThread() === thread && count++ == 0) {
              "E_IMAGE_V3_AUTHORITY_CALLBACK"
            }
            observation.assertActive()
            require(
                observation.kind == ResourceAuthorizationKindV3.OBSERVATION &&
                    observation.fence == fence &&
                    observation.identity.installation == actualInstallation &&
                    observation.identity.appId == context.packageName) {
                  "E_IMAGE_V3_AUTHORITY"
                }
            work(observation)
          }
      check(count == 1) { "E_IMAGE_V3_AUTHORITY_CALLBACK" }
      return result
    } finally {
      active = false
    }
  }

  fun inspectRetired(fence: ResourceFenceV3, generation: Long): JSONObject =
      synchronized(monitor) {
        store.exclusive {
          observe(fence) { observation ->
            resourceUIntV3(generation)
            val head = head()
            val slot = coverage(head, observation.identity, observation)
            val start = FoundationImageDomainHeadV3.uint(slot.get("startGeneration"))
            val retired = FoundationImageDomainHeadV3.uint(slot.get("retiredThrough"), -1)
            require(
                generation >= start &&
                    generation <= retired &&
                    generation <= observation.producerClosedThrough) {
                  "E_IMAGE_V3_NOT_RETIRED"
                }
            JSONObject()
                .put("status", "retired-covered")
                .put("coverageId", slot.get("coverageId"))
                .put("startGeneration", start)
                .put("retiredThrough", retired)
          }
        }
      }

  fun compact(fence: ResourceFenceV3): JSONObject =
      synchronized(monitor) {
        store.exclusive {
          observe(fence) { observation ->
            val head = head()
            val slot = coverage(head, observation.identity, observation)
            val pins = observation.retainedPins.toSet()
            val selected =
                head.getJSONObject("references").optJSONObject("selection")?.let { id(it) }
            val environment = observation.identity.environment
            val start = FoundationImageDomainHeadV3.uint(slot.get("startGeneration"))
            val previous = FoundationImageDomainHeadV3.uint(slot.get("retiredThrough"), -1)
            require(observation.producerClosedThrough >= previous) { "E_IMAGE_V3_CLOSED_ROLLBACK" }
            var next = observation.producerClosedThrough
            val rows =
                listOf("live", "legacy").flatMap { kind ->
                  (0 until head.getJSONArray(kind).length()).map {
                    head.getJSONArray(kind).getJSONObject(it)
                  }
                }
            for (pin in pins + listOfNotNull(selected)) if (pin.environment == environment &&
                pin.generation >= start &&
                pin.generation <= next)
                next = Math.min(next, pin.generation - 1)
            for (row in rows) {
              val identity = id(row.getJSONObject("identity"))
              if (identity.environment == environment &&
                  identity.generation >= start &&
                  identity.generation <= next &&
                  (row.getString("status") != "completed" || !resources.isSettled(identity)))
                  next = Math.min(next, identity.generation - 1)
            }
            next = Math.max(previous, next)
            var removed = false
            val pruned = mutableListOf<ResourceIdentityV3>()
            for (kind in listOf("live", "legacy")) {
              val old = head.getJSONArray(kind)
              val retained = JSONArray()
              for (i in 0 until old.length()) {
                val row = old.getJSONObject(i)
                val identity = id(row.getJSONObject("identity"))
                val covered =
                    identity.environment == environment &&
                        (identity.generation in start..next ||
                            kind == "legacy" && identity.generation < start)
                if (covered &&
                    row.getString("status") == "completed" &&
                    identity !in pins &&
                    identity != selected &&
                    resources.isSettled(identity)) {
                  removed = true
                  pruned.add(identity)
                } else retained.put(row)
              }
              head.put(kind, retained)
            }
            if (next > previous || removed) {
              slot.put("retiredThrough", next)
              save(head)
            }
            pruned.forEach { resources.metadataPruned(it) }
            JSONObject()
                .put(
                    "status",
                    if (next < observation.producerClosedThrough) "deferred" else "completed")
                .put("coverageId", slot.get("coverageId"))
                .put("retiredThrough", next)
                .put("headRevision", head.get("revision"))
                .put("liveRecords", head.getJSONArray("live").length())
                .put("legacyRecords", head.getJSONArray("legacy").length())
          }
        }
      }

  fun inspectHead(installation: String): JSONObject? {
    require(installation == actualInstallation) { "E_IMAGE_V3_IDENTITY" }
    return inspectHead()
  }

  fun inspectHead(): JSONObject? = synchronized(monitor) { store.exclusive { store.readHeadV3() } }

  fun enroll(identity: ResourceIdentityV3, fence: ResourceFenceV3): JSONObject =
      synchronized(monitor) {
        store.exclusive {
          fun enrollLocked(legacy: JSONObject?): JSONObject =
              authorize(identity, fence, ResourceAuthorizationKindV3.ENROLLMENT) { auth ->
                scope(auth, ResourceAuthorizationKindV3.ENROLLMENT, identity, fence)
                val head =
                    store.readHeadV3()
                        ?: JSONObject()
                            .put("formatVersion", 3)
                            .put("domain", "image")
                            .put("installation", actualInstallation)
                            .put("appId", context.packageName)
                            .put("revision", 0)
                            .put("environments", JSONObject())
                            .put("live", JSONArray())
                            .put("legacy", legacy?.getJSONArray("legacy") ?: JSONArray())
                            .put(
                                "references",
                                JSONObject()
                                    .put(
                                        "selection",
                                        legacy?.getJSONObject("references")?.opt("selection")
                                            ?: JSONObject.NULL))
                val slots = head.getJSONObject("environments")
                if (!slots.has(identity.environment)) {
                  val nativeEnrollment = auth.enrollment("image")
                  // Old records establish ownership only. Native current enrollment,
                  // never historical rows, establishes this environment's coverage start.
                  require(
                      nativeEnrollment == null ||
                          nativeEnrollment.startGeneration == identity.generation) {
                        "E_IMAGE_V3_COVERAGE"
                      }
                  slots.put(
                      identity.environment,
                      JSONObject()
                          .put(
                              "coverageId",
                              nativeEnrollment?.coverageId ?: UUID.randomUUID().toString())
                          .put("startGeneration", identity.generation)
                          .put("retiredThrough", identity.generation - 1))
                  save(head)
                }
                val durable = store.readHeadV3() ?: error("E_IMAGE_V3_HEAD_MISSING")
                auth.recordEnrollment("image", FoundationResourceJsonV3.canonical(durable))
                durable
              }
          // All source Image locks precede Boot -> Session, and remain held until
          // the durable destination head and Session enrollment are published.
          if (store.readHeadV3() == null) resources.withLegacySnapshot { enrollLocked(it) }
          else enrollLocked(null)
        }
      }

  fun admitCurrent(identity: ResourceIdentityV3, fence: ResourceFenceV3): JSONObject =
      synchronized(monitor) {
        store.exclusive {
          authorize(identity, fence, ResourceAuthorizationKindV3.CURRENT) { auth ->
            require(RESOURCE_DOMAINS_V3.all { auth.enrollment(it) != null }) {
              "E_LIFECYCLE_NOT_READY"
            }
            val head = head()
            val slot = coverage(head, identity, auth)
            require(
                identity.generation >=
                    FoundationImageDomainHeadV3.uint(slot.get("startGeneration")) &&
                    identity.generation >
                        FoundationImageDomainHeadV3.uint(slot.get("retiredThrough"), -1) &&
                    identity.generation > auth.producerClosedThrough) {
                  "E_IMAGE_V3_RETIRED"
                }
            JSONObject()
                .put("coverageId", slot.get("coverageId"))
                .put("headRevision", head.get("revision"))
          }
        }
      }

  fun admitCandidate(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      ticket: String
  ): JSONObject =
      synchronized(monitor) {
        store.exclusive {
          authorize(identity, fence, ResourceAuthorizationKindV3.CANDIDATE, ticket) { auth ->
            scope(auth, ResourceAuthorizationKindV3.CANDIDATE, identity, fence, ticket)
            val head = head()
            val slot = coverage(head, identity, auth)
            require(
                identity.generation >=
                    FoundationImageDomainHeadV3.uint(slot.get("startGeneration")) &&
                    identity.generation >
                        FoundationImageDomainHeadV3.uint(slot.get("retiredThrough"), -1) &&
                    identity.generation > auth.producerClosedThrough) {
                  "E_IMAGE_V3_RETIRED"
                }
            // No namespace, row, request, selection or view is created by admission.
            val durable = store.readHeadV3() ?: error("E_IMAGE_V3_HEAD_MISSING")
            auth.recordAdmission("image", FoundationResourceJsonV3.canonical(durable))
            JSONObject()
                .put("coverageId", slot.getString("coverageId"))
                .put("headRevision", head.get("revision"))
          }
        }
      }

  fun <T> withCurrent(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      module: String,
      validate: (Lease) -> Unit = {},
      work: (Lease) -> T
  ): T =
      synchronized(monitor) {
        store.exclusive {
          fun authorized(auth: ResourceSessionScopeV3): T {
            scope(auth, ResourceAuthorizationKindV3.CURRENT, identity, fence)
            auth.requireCurrentProducer("image", module)
            val head = head()
            val slot = coverage(head, identity, auth)
            require(
                identity.generation >
                    FoundationImageDomainHeadV3.uint(slot.get("retiredThrough"), -1)) {
                  "E_IMAGE_V3_RETIRED"
                }
            require(
                FoundationImageDomainHeadV3.uint(head.get("revision")) <= RESOURCE_MAX_V3 - 16) {
                  "E_IMAGE_V3_CAPACITY"
                }
            val rows = head.getJSONArray("live")
            var row =
                (0 until rows.length())
                    .map { rows.getJSONObject(it) }
                    .find { exactIdentity(it.getJSONObject("identity"), identity) }
            val old = head.getJSONArray("legacy")
            val legacyRow =
                (0 until old.length())
                    .map { old.getJSONObject(it) }
                    .find { exactIdentity(it.getJSONObject("identity"), identity) }
            require((row ?: legacyRow)?.getString("status")?.let { it == "prepared" } != false) {
              "E_IMAGE_V3_RETIRED"
            }
            val previousSelection = head.getJSONObject("references").optJSONObject("selection")
            require(previousSelection == null || exactIdentity(previousSelection, identity)) {
              "E_IMAGE_V3_MIGRATION_REQUIRED"
            }
            val previewNamespace =
                (row ?: legacyRow)?.getJSONObject("payload")?.getString("namespace")
                    ?: ("image-v3/" +
                        identity.environment +
                        "/" +
                        digest(FoundationResourceJsonV3.canonical(identity(identity))))
            val preview =
                Lease(identity, fence, module, slot.getString("coverageId"), previewNamespace)
            validate(
                preview) // All request validation precedes owner registration and protected floor
            // writes.
            if (row == null) {
              require(rows.length() < 256) { "E_IMAGE_V3_CAPACITY" }
              val legacy = head.getJSONArray("legacy")
              val priorIndex =
                  (0 until legacy.length()).find {
                    exactIdentity(legacy.getJSONObject(it).getJSONObject("identity"), identity)
                  }
              if (priorIndex != null) {
                val prior = legacy.getJSONObject(priorIndex)
                require(prior.getString("status") == "prepared") { "E_IMAGE_V3_RETIRED" }
                row =
                    JSONObject()
                        .put("identity", identity(identity))
                        .put("status", "prepared")
                        .put("payload", prior.getJSONObject("payload"))
                legacy.remove(
                    priorIndex) // Resolve an authenticated exact v2 mapping, never fabricate an
                // empty owner.
              } else
                  row =
                      JSONObject()
                          .put("identity", identity(identity))
                          .put("status", "prepared")
                          .put(
                              "payload",
                              JSONObject()
                                  .put(
                                      "namespace",
                                      "image-v3/" +
                                          identity.environment +
                                          "/" +
                                          digest(
                                              FoundationResourceJsonV3.canonical(
                                                  identity(identity))))
                                  .put("temporaryFiles", JSONArray()))
              rows.put(row)
              reserve(head, identity)
              save(head) // Real resource registration durable before work can touch files or
              // transport.
            }
            require(row.getString("status") == "prepared") { "E_IMAGE_V3_RETIRED" }
            val selected = head.getJSONObject("references").optJSONObject("selection")
            require(selected == null || exactIdentity(selected, identity)) {
              "E_IMAGE_V3_MIGRATION_REQUIRED"
            }
            if (selected == null) {
              head.getJSONObject("references").put("selection", identity(identity))
              reserve(head, identity)
              save(head)
            }
            reserve(head, identity)
            return work(
                Lease(
                    identity,
                    fence,
                    module,
                    slot.getString("coverageId"),
                    row.getJSONObject("payload").getString("namespace")))
          }
          val existing = currentScope.get()
          if (existing != null) return@exclusive authorized(existing)
          authorize(identity, fence, ResourceAuthorizationKindV3.CURRENT) { auth ->
            require(currentScope.get() == null) { "E_IMAGE_V3_AUTHORITY" }
            currentScope.set(auth)
            try {
              authorized(auth)
            } finally {
              currentScope.remove()
            }
          }
        }
      }

  /**
   * Two-phase: persist retirement and cancel under locks; caller later invokes complete after
   * actual native network/decoder and UI barriers have settled.
   */
  fun beginCleanup(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      ticket: String
  ): JSONObject =
      synchronized(monitor) {
        store.exclusive {
          authorize(identity, fence, ResourceAuthorizationKindV3.CLEANUP, ticket) { auth ->
            scope(auth, ResourceAuthorizationKindV3.CLEANUP, identity, fence, ticket)
            val head = head()
            val slot = coverage(head, identity, auth)
            if (identity.generation >=
                FoundationImageDomainHeadV3.uint(slot.get("startGeneration")) &&
                identity.generation <=
                    FoundationImageDomainHeadV3.uint(slot.get("retiredThrough"), -1)) {
              auth.recordCleanupConfirmation(
                  "image", FoundationResourceJsonV3.canonical(head), "retired-range")
              return@authorize JSONObject()
                  .put("status", "completed")
                  .put("basis", "retired-range")
                  .put("coverageId", slot.get("coverageId"))
                  .put("headRevision", head.get("revision"))
            }
            var changed = false
            for (kind in listOf("live", "legacy")) for (i in
                0 until head.getJSONArray(kind).length()) {
              val row = head.getJSONArray(kind).getJSONObject(i)
              if (exactIdentity(row.getJSONObject("identity"), identity) &&
                  row.getString("status") == "prepared") {
                row.put("status", "retiring")
                changed = true
              }
            }
            if (head.getJSONObject("references").optJSONObject("selection")?.let {
              exactIdentity(it, identity)
            } == true) {
              head.getJSONObject("references").put("selection", JSONObject.NULL)
              changed = true
            }
            if (changed) save(head)
            val targetRows =
                listOf("live", "legacy")
                    .flatMap { kind ->
                      (0 until head.getJSONArray(kind).length()).map {
                        head.getJSONArray(kind).getJSONObject(it)
                      }
                    }
                    .filter { exactIdentity(it.getJSONObject("identity"), identity) }
            if (changed ||
                targetRows.any { it.getString("status") != "completed" } ||
                !resources.isSettled(identity))
                resources.retire(identity)
            JSONObject()
                .put("status", "pending")
                .put("basis", JSONObject.NULL)
                .put("coverageId", slot.get("coverageId"))
                .put("headRevision", head.get("revision"))
          }
        }
      }

  fun completeCleanup(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      ticket: String
  ): JSONObject =
      synchronized(monitor) {
        store.exclusive {
          authorize(identity, fence, ResourceAuthorizationKindV3.CLEANUP, ticket) { auth ->
            scope(auth, ResourceAuthorizationKindV3.CLEANUP, identity, fence, ticket)
            val head = head()
            val slot = coverage(head, identity, auth)
            val start = FoundationImageDomainHeadV3.uint(slot.get("startGeneration"))
            val retired = FoundationImageDomainHeadV3.uint(slot.get("retiredThrough"), -1)
            if (identity.generation >= start && identity.generation <= retired) {
              auth.recordCleanupConfirmation(
                  "image", FoundationResourceJsonV3.canonical(head), "retired-range")
              return@authorize JSONObject()
                  .put("status", "completed")
                  .put("basis", "retired-range")
                  .put("coverageId", slot.get("coverageId"))
                  .put("headRevision", head.get("revision"))
            }
            require(identity.generation <= auth.producerClosedThrough) {
              "E_IMAGE_V3_PRODUCER_NOT_CLOSED"
            }
            val cached = auth.cachedCleanupConfirmation("image")
            if (cached != null)
                require(cached.coverageId == slot.getString("coverageId")) {
                  "E_IMAGE_V3_CONFIRMATION"
                }
            if (cached != null &&
                cached.headRevision == FoundationImageDomainHeadV3.uint(head.get("revision"))) {
              return@authorize JSONObject()
                  .put("status", "completed")
                  .put("basis", cached.basis)
                  .put("coverageId", cached.coverageId)
                  .put("headRevision", cached.headRevision)
            }
            if (resources.restartRequired(identity))
                return@authorize JSONObject()
                    .put("status", "restart-required")
                    .put("basis", JSONObject.NULL)
                    .put("coverageId", slot.get("coverageId"))
                    .put("headRevision", head.get("revision"))
            if (!resources.isSettled(identity))
                return@authorize JSONObject()
                    .put("status", "pending")
                    .put("basis", JSONObject.NULL)
                    .put("coverageId", slot.get("coverageId"))
                    .put("headRevision", head.get("revision"))
            var physical = false
            var changed = false
            for (kind in listOf("live", "legacy")) for (i in
                0 until head.getJSONArray(kind).length()) {
              val row = head.getJSONArray(kind).getJSONObject(i)
              if (!exactIdentity(row.getJSONObject("identity"), identity)) continue
              require(row.getString("status") != "prepared") { "E_IMAGE_V3_CLEANUP_NOT_BEGUN" }
              if (row.getString("status") != "completed") {
                resources.remove(row.getJSONObject("payload"))
                row.getJSONObject("payload").put("temporaryFiles", JSONArray())
                row.put("status", "completed")
                changed = true
              }
              physical = true
            }
            if (!physical &&
                identity.generation < FoundationImageDomainHeadV3.uint(slot.get("startGeneration")))
                error("E_IMAGE_V3_MIGRATION_REQUIRED")
            if (changed) save(head)
            val durable = store.readHeadV3() ?: error("E_IMAGE_V3_HEAD_MISSING")
            auth.recordCleanupConfirmation(
                "image",
                FoundationResourceJsonV3.canonical(durable),
                if (physical) "physical" else "covered-empty")
            JSONObject()
                .put("status", "completed")
                .put("basis", if (physical) "physical" else "covered-empty")
                .put("coverageId", slot.getString("coverageId"))
                .put("headRevision", head.get("revision"))
          }
        }
      }
}
