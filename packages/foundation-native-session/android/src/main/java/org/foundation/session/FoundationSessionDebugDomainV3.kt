package org.foundation.session

import android.content.Context
import java.util.UUID
import org.foundation.storage.*
import org.json.JSONArray
import org.json.JSONObject

/**
 * One native Debug owner shared by Session lifecycle and actual scanner/loader. Metadata remains in
 * Session's encrypted WAL; the host supplies its existing module OS lock and concrete physical
 * task/filesystem operations.
 */
class FoundationSessionDebugDomainV3(
    context: Context,
    private val authority: FoundationSessionResourceAuthorityV3,
    private val runtime: PhysicalRuntime,
    // removed in P3c: ephemeral portable tasks retire before the existing V3 confirmation.
    private val portableCleanup: ((ResourceIdentityV3, ResourceFenceV3) -> Unit)? = null,
) : ResourceDomainOwnerV3 {
  interface PhysicalRuntime {
    fun <T> withModuleLock(work: () -> T): T

    /** Strict native inventory: no unregistered namespace/stage/repair is ignored. */
    fun validateInventory(registry: JSONObject)

    /** Capture exact native objects only; invoke the returned cancellation outside Session. */
    fun captureCancellation(record: JSONObject): () -> Unit

    /** Remove mapped files and fsync; verify every requested mapped path is absent. */
    fun cleanupAndVerify(registry: JSONObject, record: JSONObject)

    fun <T> withModuleAccess(token: String?, work: (assertHeld: () -> Unit) -> T): T

    fun fileOperation(operation: String, input: JSONObject): Any?

    fun <T> withTransferRead(
        identity: ResourceIdentityV3,
        fence: ResourceFenceV3,
        moduleId: String,
        handle: String,
        work: (java.io.InputStream, Long, String) -> T
    ): T

    fun <T> copyIntoStage(
        stage: String,
        relativePath: String,
        input: java.io.InputStream,
        size: Long,
        sha256: String,
        assertHeld: () -> Unit,
        publish: (commit: () -> Unit) -> T
    ): T
  }

  private val context = context.applicationContext
  override val domain = "debug"
  private val monitor = Any()
  private val tasks =
      java.util.concurrent.ConcurrentHashMap.newKeySet<FoundationSessionDebugTaskV3>()

  fun admitHostTask(
      moduleId: String,
      sessionId: String,
      cancelAndDrain: () -> Unit
  ): FoundationSessionDebugTaskV3 {
    check(FoundationSessionHost.configuration().internalHost) { "E_NOT_INTERNAL" }
    check(
        sessionId.isNotEmpty() &&
            sessionId.length <= 256 &&
            sessionId.none { it.code < 32 || it.code == 127 }) {
          "E_INVALID_REQUEST"
        }
    return authority.withCurrentDebugHost(moduleId) { scope ->
      check(tasks.size < 128) { "E_DEBUG_CAPACITY" }
      val capturedIdentity = scope.identity
      val capturedFence = scope.fence
      FoundationSessionDebugTaskV3(
              capturedIdentity,
              capturedFence,
              moduleId,
              sessionId,
              authorize = { work ->
                authority.withCurrent(capturedIdentity, capturedFence) { fresh ->
                  fresh.requireCurrentProducer(domain, moduleId)
                  work()
                }
              },
              physicalCancelAndDrain = cancelAndDrain,
              released = { tasks.remove(it) })
          .also { tasks.add(it) }
    }
  }

  private fun ownCancellation(identity: ResourceIdentityV3): () -> Unit {
    val captured = tasks.filter { it.identity == identity }.toList()
    return { for (task in captured) task.cancel() }
  }

  private fun copy(v: JSONObject) = JSONObject(v.toString())

  private fun same(a: Any?, b: Any?) =
      FoundationDebugIdentityRegistry.canonical(a) == FoundationDebugIdentityRegistry.canonical(b)

  private fun identity(v: JSONObject) = run {
    FoundationDebugIdentityRegistry.identity(v)
    ResourceIdentityV3(
        v.getString("installation"),
        v.getString("appId"),
        v.getString("environment"),
        if (v.isNull("accountId")) null else v.getString("accountId"),
        v.getLong("generation"))
  }

  private fun identity(v: ResourceIdentityV3) =
      JSONObject()
          .put("installation", v.installation)
          .put("appId", v.appId)
          .put("environment", v.environment)
          .put("accountId", v.accountId ?: JSONObject.NULL)
          .put("generation", v.generation)

  private fun fence(v: JSONObject) = run {
    org.foundation.http.FoundationNetworkFenceGuard.fence(FoundationDebugIdentityRegistry.map(v))
    ResourceFenceV3(
        v.getString("installation"),
        v.getString("bootId"),
        v.getString("realmId"),
        v.getString("environment"),
        v.getLong("generation"),
        v.getLong("revision"))
  }

  private fun rows(head: JSONObject) =
      listOf("live", "legacy").flatMap { k ->
        val a = head.getJSONArray(k)
        (0 until a.length()).map { a.getJSONObject(it) }
      }

  private fun row(head: JSONObject, id: ResourceIdentityV3) =
      rows(head).singleOrNull { same(it.getJSONObject("identity"), identity(id)) }

  private fun registry(head: JSONObject): JSONObject =
      JSONObject()
          .put("schemaVersion", 2)
          .put("handoffEscrow", head.getJSONObject("references").get("handoffEscrow"))
          .put(
              "records",
              JSONArray(
                  rows(head).map { r ->
                    JSONObject()
                        .put("identity", copy(r.getJSONObject("identity")))
                        .put("status", r.get("status"))
                        .put(
                            "sessions",
                            JSONArray(
                                r.getJSONObject("payload").getJSONArray("sessions").toString()))
                  }))

  private fun record(row: JSONObject) =
      JSONObject()
          .put("identity", copy(row.getJSONObject("identity")))
          .put("status", row.get("status"))
          .put(
              "sessions",
              JSONArray(row.getJSONObject("payload").getJSONArray("sessions").toString()))

  private fun head(scope: ResourceSessionScopeV3) = JSONObject(scope.readEmbeddedDomainHead(domain))

  private fun command(scope: ResourceSessionScopeV3, kind: String) =
      JSONObject(
          scope.applyEmbeddedDomainCommand(domain, JSONObject().put("kind", kind).toString()))

  private fun finishedCleanupHead(scope: ResourceSessionScopeV3, source: JSONObject): JSONObject {
    scope.assertActive()
    check(scope.kind == ResourceAuthorizationKindV3.CLEANUP) { "E_RESOURCE_AUTHORITY_KIND" }
    val enrollment = checkNotNull(scope.enrollment(domain)) { "E_DOMAIN_NOT_ENROLLED" }
    val f = scope.fence
    val context =
        JSONObject()
            .put("kind", "cleanup")
            .put("identity", identity(scope.identity))
            .put(
                "fence",
                JSONObject()
                    .put("installation", f.installation)
                    .put("bootId", f.bootId)
                    .put("realmId", f.realmId)
                    .put("environment", f.environment)
                    .put("generation", f.generation)
                    .put("revision", f.revision))
            .put("ticket", checkNotNull(scope.ticket))
            .put("producerClosedThrough", scope.producerClosedThrough)
            .put(
                "enrollment",
                JSONObject()
                    .put("coverageId", enrollment.coverageId)
                    .put("environment", enrollment.environment)
                    .put("startGeneration", enrollment.startGeneration))
            .put("retainedPins", JSONArray(scope.retainedPins.map { identity(it) }))
            .put("admittedAt", System.currentTimeMillis())
    val cleared =
        FoundationSessionEmbeddedDomainReducerV3.apply(
            source,
            JSONObject()
                .put("kind", "debug-clear-retired")
                .put("expectedRevision", source.getLong("revision")),
            context)
    val finished =
        FoundationSessionEmbeddedDomainReducerV3.apply(
            cleared, JSONObject().put("kind", "finish"), context)
    // Both original reducers must succeed with their original capacity checks first.
    // In particular a two-change source at MAX-1 still fails; this does not grant
    // extra revision capacity. Only the existing cleanup fact publishes this delta.
    return finished.put("revision", source.getLong("revision") + 1)
  }

  override fun inspectHead(installation: String): String? = authority.inspectDebugHead(installation)

  override fun enrollCurrent(identity: ResourceIdentityV3, fence: ResourceFenceV3) =
      synchronized(monitor) {
        runtime.withModuleLock {
          authority.withEnrollment(identity, fence) { scope ->
            val before = head(scope)
            runtime.validateInventory(registry(before))
            val coverage =
                before
                    .getJSONObject("environments")
                    .optJSONObject(identity.environment)
                    ?.getString("coverageId") ?: "debug-" + UUID.randomUUID().toString()
            val after =
                scope.applyEmbeddedDomainCommand(
                    domain,
                    JSONObject().put("kind", "enroll").put("coverageId", coverage).toString())
            scope.recordEnrollment(domain, after)
          }
        }
      }

  override fun admitCandidate(
      identity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      transitionTicket: String
  ) =
      synchronized(monitor) {
        // Admission attests existing native coverage only. No file/task/producer is created.
        authority.withCandidate(identity, currentFence, transitionTicket) { scope ->
          val after = scope.applyEmbeddedDomainCommand(domain, "{\"kind\":\"admit\"}")
          scope.recordAdmission(domain, after)
        }
      }

  override fun closeAndConfirm(
      previousIdentity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      cleanupTicket: String
  ) =
      synchronized(monitor) {
        portableCleanup?.invoke(previousIdentity, currentFence)
        val cancellation =
            authority.withCleanup(previousIdentity, currentFence, cleanupTicket) { scope ->
              if (scope.cachedCleanupConfirmation(domain) != null) return@withCleanup null
              val retired = command(scope, "retire")
              val r = row(retired, previousIdentity)
              val native = ownCancellation(previousIdentity)
              val physical =
                  if (r == null || r.getString("status") == "completed") ({})
                  else runtime.captureCancellation(record(r))
              ({
                native()
                physical()
              })
            }
        // Do not wait for a module lock while holding Session: cancelling the actual
        // downloader must be possible even when that downloader owns the module lock.
        if (cancellation == null) return@synchronized
        cancellation()
        runtime.withModuleLock {
          authority.withCleanup(previousIdentity, currentFence, cleanupTicket) { scope ->
            if (scope.cachedCleanupConfirmation(domain) != null) return@withCleanup
            var current = head(scope)
            val r = row(current, previousIdentity)
            val basis =
                if (r != null && r.getString("status") != "completed") {
                  check(r.getString("status") == "retiring") { "E_CLEANUP_REQUIRED" }
                  val data = record(r)
                  check(
                      FoundationDebugIdentityRegistry.sessions(data).none {
                        !it.isNull("executionRealmId") &&
                            it.getString("executionRealmId") == scope.fence.realmId
                      }) {
                        "E_RESTART_REQUIRED"
                      }
                  val expected = FoundationDebugIdentityRegistry.canonical(current)
                  val all = registry(current)
                  runtime.validateInventory(all)
                  runtime.cleanupAndVerify(all, data)
                  // Re-read under the same protected scope after physical verification.
                  // Do not publish a delta computed from a stale pre-cleanup snapshot.
                  val fresh = head(scope)
                  check(FoundationDebugIdentityRegistry.canonical(fresh) == expected) {
                    "E_CANDIDATE_MISMATCH"
                  }
                  current = finishedCleanupHead(scope, fresh)
                  "physical"
                } else {
                  val coverage =
                      current
                          .getJSONObject("environments")
                          .optJSONObject(previousIdentity.environment)
                          ?: error("E_DOMAIN_NOT_ENROLLED")
                  if (previousIdentity.generation <= coverage.getLong("retiredThrough"))
                      "retired-range"
                  else {
                    check(previousIdentity.generation >= coverage.getLong("startGeneration")) {
                      "E_DOMAIN_NOT_ENROLLED"
                    }
                    if (r == null) "covered-empty" else "physical"
                  }
                }
            scope.recordCleanupConfirmation(domain, current.toString(), basis)
            // A successful callback alone is not proof of the actual durable head.
            // Failure here leaves the committed fact intact and is reported as failure.
            check(same(head(scope), current)) { "E_CANDIDATE_MISMATCH" }
          }
        }
      }

  fun operate(method: String, raw: JSONObject): JSONObject =
      synchronized(monitor) {
        val request = FoundationDebugIdentityRegistry.request(method, copy(raw))
        val target = identity(request.getJSONObject("identity"))
        if (method in
            setOf("register", "stage", "repair", "executing", "handoff", "consume", "clear"))
            check(FoundationSessionHost.configuration().internalHost) { "E_NOT_INTERNAL" }
        if (method in setOf("begin", "complete")) {
          val snapshot =
              JSONObject(inspectHead(target.installation) ?: error("E_DEBUG_IDENTITY_UNAVAILABLE"))
          val old = row(snapshot, target)
          if (old?.getString("status") == "completed")
              return@synchronized receipt(request, "completed")
          if (method == "begin") {
            val cancel =
                authority.withDebugCleanupIdentity(target) { scope ->
                  val retired = command(scope, "retire")
                  val r = row(retired, target)
                  val native = ownCancellation(target)
                  val physical =
                      if (r == null || r.getString("status") == "completed") ({})
                      else runtime.captureCancellation(record(r))
                  ({
                    native()
                    physical()
                  })
                }
            cancel()
            return@synchronized receipt(request, "pending")
          }
          val binding =
              authority.withDebugCleanupIdentity(target) { scope ->
                Pair(scope.fence, checkNotNull(scope.ticket) { "E_CLEANUP_REQUIRED" })
              }
          try {
            closeAndConfirm(target, binding.first, binding.second)
          } catch (error: IllegalStateException) {
            if (error.message == "E_RESTART_REQUIRED")
                return@synchronized receipt(request, "restart-required")
            throw error
          }
          return@synchronized receipt(request, "completed")
        }
        authority.withCurrent(target, fence(request.getJSONObject("fence"))) { scope ->
          val before = head(scope)
          if (method == "prepare") {
            val enrolled = scope.enrollment(domain) ?: error("E_DOMAIN_NOT_ENROLLED")
            check(
                target.generation >= enrolled.startGeneration &&
                    target.generation > scope.producerClosedThrough) {
                  "E_RESOURCE_RETIRED"
                }
            val r = row(before, target)
            check(r == null || r.getString("status") == "prepared") { "E_RESOURCE_RETIRED" }
            return@withCurrent receipt(request, "prepared")
          }
          if (method == "consume" && before.getJSONObject("references").isNull("handoffEscrow")) {
            scope.requireCurrentProducer(
                domain, request.getJSONObject("owner").getString("moduleId"))
            return@withCurrent receipt(request, "empty").put("handoff", JSONObject.NULL)
          }
          val existing = row(before, target)
          val owned =
              if (request.has("owner")) request.getJSONObject("owner")
              else {
                check(existing != null) { "E_DEBUG_OWNER" }
                FoundationDebugIdentityRegistry.sessions(record(existing))
                    .singleOrNull {
                      it.getString("debugSessionId") == request.getString("debugSessionId") &&
                          it.getString("namespace") == request.getString("namespace") &&
                          it.getString("moduleId") == request.getString("moduleId")
                    }
                    ?.getJSONObject("owner") ?: error("E_DEBUG_OWNER")
              }
          scope.requireCurrentProducer(domain, owned.getString("moduleId"))
          val kind =
              mapOf(
                  "register" to "debug-session",
                  "stage" to "debug-stage",
                  "repair" to "debug-repair",
                  "executing" to "debug-executing",
                  "handoff" to "debug-handoff",
                  "consume" to "debug-consume-handoff",
                  "clear" to "debug-clear-handoff")[method] ?: error("E_INVALID_REQUEST")
          val mutation = JSONObject().put("kind", kind)
          for (k in request.keys()) if (k !in setOf("protocolVersion", "identity", "fence"))
              mutation.put(k, request.get(k))
          val escrow =
              before.getJSONObject("references").optJSONObject("handoffEscrow")?.let(::copy)
          val after = JSONObject(scope.applyEmbeddedDomainCommand(domain, mutation.toString()))
          val result =
              receipt(
                  request,
                  when (method) {
                    "executing" -> "executing"
                    "clear" -> "cleared"
                    "consume" -> "empty"
                    else -> "registered"
                  })
          if (method == "consume") {
            val registered =
                row(after, target)?.let { r ->
                  FoundationDebugIdentityRegistry.sessions(record(r)).any {
                    it.getString("debugSessionId") == escrow?.optString("debugSessionId") &&
                        same(it.getJSONObject("owner"), owned) &&
                        it.getString("creatorRealmId") == scope.fence.realmId
                  }
                } ?: false
            if (escrow != null &&
                registered &&
                !escrow.isNull("eligibleIdentity") &&
                same(escrow.getJSONObject("eligibleIdentity"), identity(target)) &&
                escrow.getLong("expiresAt") > System.currentTimeMillis()) {
              val handoff = JSONObject()
              for (k in
                  listOf(
                      "debugSessionId",
                      "moduleId",
                      "namespace",
                      "link",
                      "digest",
                      "expiresAt")) handoff.put(k, escrow.get(k))
              result.put("status", "consumed").put("handoff", handoff)
            } else result.put("handoff", JSONObject.NULL)
          }
          result
        }
      }

  private fun receipt(request: JSONObject, status: String): JSONObject {
    val r =
        JSONObject()
            .put("protocolVersion", 2)
            .put("identity", copy(request.getJSONObject("identity")))
            .put("status", status)
    for (k in
        listOf(
            "debugSessionId", "namespace", "stage", "journal", "target", "quarantine")) if (request
        .has(k))
        r.put(k, request.get(k))
    return r
  }

  fun cleanupPlan(raw: JSONObject): JSONObject {
    val request = FoundationDebugIdentityRegistry.request("complete", copy(raw))
    val target = identity(request.getJSONObject("identity"))
    val current =
        JSONObject(inspectHead(target.installation) ?: error("E_DEBUG_IDENTITY_UNAVAILABLE"))
    val r = row(current, target)
    if (r?.getString("status") == "completed")
        return JSONObject().put("record", record(r)).put("registry", registry(current))
    return authority.withDebugCleanupIdentity(target) { scope ->
      val latest = head(scope)
      val actual = row(latest, target) ?: error("E_DEBUG_OWNER")
      check(actual.getString("status") != "prepared") { "E_CLEANUP_REQUIRED" }
      JSONObject().put("record", record(actual)).put("registry", registry(latest))
    }
  }

  fun <T> withCleanupPlan(raw: JSONObject, work: (JSONObject) -> T): T {
    val request = FoundationDebugIdentityRegistry.request("complete", copy(raw))
    val target = identity(request.getJSONObject("identity"))
    return authority.withDebugCleanupIdentity(target) { scope ->
      val r = row(head(scope), target) ?: error("E_DEBUG_OWNER")
      check(r.getString("status") != "prepared") { "E_CLEANUP_REQUIRED" }
      work(record(r))
    }
  }

  fun lifecycle(operation: String, raw: JSONObject): JSONObject =
      synchronized(monitor) {
        val request = copy(raw)
        check(FoundationResourceJsonV3.uint(request.get("protocolVersion")) == 3L) {
          "E_INVALID_REQUEST"
        }
        fun exact(vararg keys: String) = FoundationResourceJsonV3.exact(request, keys.toSet())
        fun coverage(
            scope: ResourceSessionScopeV3,
            h: JSONObject,
            environment: String = scope.identity.environment
        ): JSONObject {
          val slot =
              h.getJSONObject("environments").optJSONObject(environment)
                  ?: error("E_DOMAIN_NOT_ENROLLED")
          val enrolled = scope.enrollment(domain) ?: error("E_DOMAIN_NOT_ENROLLED")
          check(
              enrolled.coverageId == slot.getString("coverageId") &&
                  enrolled.environment == environment &&
                  enrolled.startGeneration == slot.getLong("startGeneration")) {
                "E_DOMAIN_NOT_ENROLLED"
              }
          return slot
        }
        fun reply(h: JSONObject, slot: JSONObject, status: String, basis: String? = null) =
            JSONObject()
                .put("status", status)
                .put("coverageId", slot.get("coverageId"))
                .put("headRevision", h.get("revision"))
                .put("basis", basis ?: JSONObject.NULL)
        val result =
            when (operation) {
              "capabilities" -> {
                exact("protocolVersion")
                JSONObject()
                    .put("protocolVersion", 3)
                    .put("domain", domain)
                    .put("coverageRetirement", 1)
                    .put("recoverableCommit", 1)
                    .put("nativeProducerGate", true)
              }
              "admit" -> {
                exact("protocolVersion", "domain", "target", "candidate")
                check(
                    request.getString("domain") == domain &&
                        request.getString("target") == "candidate") {
                      "E_INVALID_REQUEST"
                    }
                val candidate = request.getJSONObject("candidate")
                FoundationResourceJsonV3.exact(
                    candidate,
                    setOf("protocolVersion", "identity", "currentFence", "transitionTicket"))
                check(FoundationResourceJsonV3.uint(candidate.get("protocolVersion")) == 3L)
                val id = identity(candidate.getJSONObject("identity"))
                val f = fence(candidate.getJSONObject("currentFence"))
                val ticket = FoundationResourceJsonV3.string(candidate.get("transitionTicket"))
                authority.withCandidate(id, f, ticket) { scope ->
                  val h = command(scope, "admit")
                  scope.recordAdmission(domain, h.toString())
                  JSONObject()
                      .put("status", "admitted")
                      .put("coverageId", coverage(scope, h).get("coverageId"))
                      .put("headRevision", h.get("revision"))
                }
              }
              "begin",
              "complete" -> {
                exact(
                    "protocolVersion",
                    "domain",
                    "previousIdentity",
                    "currentFence",
                    "cleanupTicket")
                check(request.getString("domain") == domain)
                val id = identity(request.getJSONObject("previousIdentity"))
                val f = fence(request.getJSONObject("currentFence"))
                val ticket = FoundationResourceJsonV3.string(request.get("cleanupTicket"))
                var restart = false
                if (operation == "begin") {
                  val cancel =
                      authority.withCleanup(id, f, ticket) { scope ->
                        val h = command(scope, "retire")
                        val r = row(h, id)
                        val native = ownCancellation(id)
                        val physical =
                            if (r == null || r.getString("status") == "completed") ({})
                            else runtime.captureCancellation(record(r))
                        ({
                          native()
                          physical()
                        })
                      }
                  cancel()
                } else
                    try {
                      closeAndConfirm(id, f, ticket)
                    } catch (error: IllegalStateException) {
                      if (error.message == "E_RESTART_REQUIRED") restart = true else throw error
                    }
                authority.withCleanup(id, f, ticket) { scope ->
                  val h = head(scope)
                  val slot = coverage(scope, h, id.environment)
                  val proof = scope.cachedCleanupConfirmation(domain)
                  if (proof != null)
                      reply(h, slot, "completed", proof.basis)
                          .put("headRevision", proof.headRevision)
                  else reply(h, slot, if (restart) "restart-required" else "pending")
                }
              }
              "inspect",
              "compact" -> {
                if (operation == "inspect")
                    exact("protocolVersion", "domain", "fence", "generation")
                else exact("protocolVersion", "domain", "fence")
                check(request.getString("domain") == domain)
                val f = fence(request.getJSONObject("fence"))
                authority.withObservation(f) { scope ->
                  var h = head(scope)
                  val slot = coverage(scope, h)
                  val start = slot.getLong("startGeneration")
                  val old = slot.getLong("retiredThrough")
                  if (operation == "inspect") {
                    val generation = FoundationResourceJsonV3.uint(request.get("generation"))
                    check(
                        generation >= start &&
                            generation <= old &&
                            generation <= scope.producerClosedThrough) {
                          "E_DEBUG_NOT_RETIRED"
                        }
                    JSONObject()
                        .put("status", "retired-covered")
                        .put("coverageId", slot.get("coverageId"))
                        .put("startGeneration", start)
                        .put("retiredThrough", old)
                  } else {
                    val pins = scope.retainedPins + tasks.map { it.identity }
                    var through = scope.producerClosedThrough
                    for (pin in pins) if (pin.environment == scope.identity.environment &&
                        pin.generation >= start &&
                        pin.generation <= through)
                        through = pin.generation - 1
                    for (r in rows(h)) {
                      val id = identity(r.getJSONObject("identity"))
                      if (id.environment == scope.identity.environment &&
                          id.generation >= start &&
                          id.generation <= through &&
                          r.getString("status") != "completed")
                          through = id.generation - 1
                    }
                    through = maxOf(old, through)
                    h =
                        JSONObject(
                            scope.applyEmbeddedDomainCommand(
                                domain,
                                JSONObject()
                                    .put("kind", "compact")
                                    .put("retiredThrough", through)
                                    .toString()))
                    JSONObject()
                        .put(
                            "status",
                            if (through < scope.producerClosedThrough) "deferred" else "completed")
                        .put("coverageId", slot.get("coverageId"))
                        .put("retiredThrough", through)
                        .put("headRevision", h.get("revision"))
                        .put("liveRecords", h.getJSONArray("live").length())
                        .put("legacyRecords", h.getJSONArray("legacy").length())
                  }
                }
              }
              else -> error("E_INVALID_REQUEST")
            }
        for (k in request.keys()) if (!result.has(k)) result.put(k, request.get(k))
        result
      }

  private fun currentSessions(scope: ResourceSessionScopeV3): List<JSONObject> =
      FoundationSessionDebugFilesV3.sessions(
          head(scope), identity(scope.identity), scope.fence.realmId)

  fun moduleFile(raw: JSONObject, assertCaller: () -> Unit): Any? {
    check(FoundationSessionHost.configuration().internalHost) { "E_NOT_INTERNAL" }
    val request = FoundationSessionDebugFilesV3.request(copy(raw))
    val target = identity(request.getJSONObject("identity"))
    val f = fence(request.getJSONObject("fence"))
    val token =
        if (request.isNull("moduleLockToken")) null else request.getString("moduleLockToken")
    val operation = request.getString("operation")
    return runtime.withModuleAccess(token) { assertHeld ->
      fun allowed(scope: ResourceSessionScopeV3): List<JSONObject> {
        assertCaller()
        assertHeld()
        val sessions = currentSessions(scope)
        for (module in FoundationSessionDebugFilesV3.authorize(sessions, request)) scope
            .requireCurrentProducer(domain, module)
        return sessions
      }
      if (operation in setOf("readText", "inspectFile", "listChildren", "fileUrl")) {
        authority.withCurrent(target, f) { allowed(it) }
        val result = runtime.fileOperation(operation, request)
        authority.withCurrent(target, f) { scope ->
          val sessions = allowed(scope)
          assertHeld()
          if (operation == "listChildren")
              FoundationSessionDebugFilesV3.filterChildren(
                  sessions, request.getString("path"), result as JSONArray)
          else result
        }
      } else
          authority.withCurrent(target, f) { scope ->
            allowed(scope)
            val result = runtime.fileOperation(operation, request)
            assertHeld()
            result
          }
    }
  }

  fun receiveTransfer(raw: JSONObject, assertCaller: () -> Unit): JSONObject {
    check(FoundationSessionHost.configuration().internalHost) { "E_NOT_INTERNAL" }
    val request = copy(raw)
    check(
        request.keys().asSequence().toSet() ==
            setOf(
                "protocolVersion",
                "identity",
                "fence",
                "debugSessionId",
                "moduleId",
                "namespace",
                "stage",
                "relativePath",
                "transferHandle",
                "moduleLockToken") &&
            request.get("protocolVersion") is Number &&
            request.getDouble("protocolVersion") == 3.0) {
          "E_INVALID_REQUEST"
        }
    FoundationDebugIdentityRegistry.namespace(request)
    val stage = request.getString("stage")
    check(
        stage.matches(Regex("staging/modules-debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*")) &&
            stage.length <= 256) {
          "E_INVALID_REQUEST"
        }
    val relative = request.getString("relativePath")
    FoundationSessionDebugFilesV3.portable(relative)
    val handle = request.getString("transferHandle")
    check(handle.matches(Regex("net3:[0-9a-f-]{36}"))) { "E_INVALID_REQUEST" }
    val lock = request.getString("moduleLockToken")
    check(lock.matches(Regex("[0-9a-fA-F-]{36}"))) { "E_INVALID_REQUEST" }
    val target = identity(request.getJSONObject("identity"))
    val f = fence(request.getJSONObject("fence"))
    fun owned(scope: ResourceSessionScopeV3): JSONObject {
      assertCaller()
      val session =
          currentSessions(scope).singleOrNull {
            it.getString("debugSessionId") == request.getString("debugSessionId") &&
                it.getString("moduleId") == request.getString("moduleId") &&
                it.getString("namespace") == request.getString("namespace")
          } ?: error("E_DEBUG_OWNER")
      val stages = session.getJSONArray("stages")
      check((0 until stages.length()).any { stages.getString(it) == stage }) { "E_DEBUG_OWNER" }
      scope.requireCurrentProducer(domain, session.getJSONObject("owner").getString("moduleId"))
      return copy(session)
    }
    val initial = authority.withCurrent(target, f) { owned(it) }
    return runtime.withTransferRead(
        target, f, initial.getJSONObject("owner").getString("moduleId"), handle) {
            source,
            size,
            hash ->
          // Network has released its resource/Session locks before this callback.
          // The descriptor/flight stay pinned until AFTER the module lease returns.
          runtime.withModuleAccess(lock) { assertHeld ->
            authority.withCurrent(target, f) { scope ->
              assertHeld()
              check(same(initial, owned(scope))) { "E_DEBUG_OWNER" }
            }
            runtime.copyIntoStage(stage, relative, source, size, hash, assertHeld) { commit ->
              authority.withCurrent(target, f) { scope ->
                assertHeld()
                check(same(initial, owned(scope))) { "E_DEBUG_OWNER" }
                commit()
                assertHeld()
                JSONObject()
                    .put("protocolVersion", 3)
                    .put("path", "$stage/$relative")
                    .put("size", size)
                    .put("sha256", hash)
              }
            }
          }
        }
  }

  private val executedScripts = mutableSetOf<String>()

  /**
   * Native-only synchronous execute boundary. prepare returns immutable verified bytes' evaluator;
   * it cannot run JS until the module lock and fresh Session gate have both been released.
   */
  fun <T> executeScript(
      raw: JSONObject,
      assertCaller: () -> Unit,
      prepare: (String, () -> Unit) -> (() -> T)
  ): T {
    check(FoundationSessionHost.configuration().internalHost) { "E_NOT_INTERNAL" }
    val request = copy(raw)
    check(
        request.keys().asSequence().toSet() ==
            setOf(
                "protocolVersion",
                "identity",
                "fence",
                "debugSessionId",
                "moduleId",
                "namespace",
                "artifactId",
                "relativePath") &&
            FoundationResourceJsonV3.uint(request.get("protocolVersion")) == 3L) {
          "E_INVALID_REQUEST"
        }
    FoundationDebugIdentityRegistry.namespace(request)
    val artifact = request.getString("artifactId")
    check(artifact.matches(Regex("sha256:[a-f0-9]{64}"))) { "E_INVALID_REQUEST" }
    val relative = request.getString("relativePath")
    FoundationSessionDebugFilesV3.portable(relative)
    check(relative.endsWith(".js") || relative.endsWith(".bundle")) { "E_DEBUG_SCRIPT_FORMAT" }
    val target = identity(request.getJSONObject("identity"))
    val f = fence(request.getJSONObject("fence"))
    fun owned(scope: ResourceSessionScopeV3, actualHead: JSONObject = head(scope)): JSONObject {
      assertCaller()
      val session =
          FoundationSessionDebugFilesV3.sessions(
                  actualHead, identity(scope.identity), scope.fence.realmId)
              .singleOrNull {
                it.getString("namespace") == request.getString("namespace") &&
                    it.getString("moduleId") == request.getString("moduleId") &&
                    it.getString("debugSessionId") == request.getString("debugSessionId")
              } ?: error("E_DEBUG_OWNER")
      scope.requireCurrentProducer(domain, session.getJSONObject("owner").getString("moduleId"))
      return copy(session)
    }
    val initial = authority.withCurrent(target, f) { owned(it) }
    val evaluate =
        runtime.withModuleAccess(null) { held ->
          authority.withCurrent(target, f) { scope ->
            held()
            check(same(initial, owned(scope))) { "E_DEBUG_OWNER" }
          }
          prepare(
                  "installed/${request.getString("namespace")}/${artifact.substring(7)}/$relative",
                  held)
              .also { held() }
        }
    authority.withCurrent(target, f) { scope ->
      val actualHead = head(scope)
      val actualSession = owned(scope, actualHead)
      check(same(initial, actualSession)) { "E_DEBUG_OWNER" }
      val prefix = "${scope.fence.bootId}\u0000${scope.fence.realmId}\u0000"
      val key = prefix + request.getString("namespace") + "\u0000" + artifact + "\u0000" + relative
      synchronized(executedScripts) {
        executedScripts.removeAll { !it.startsWith(prefix) }
        check(!executedScripts.contains(key)) { "E_DEBUG_SCRIPT_CONSUMED" }
        check(executedScripts.size < 4096) { "E_DEBUG_CAPACITY" }
        val command = JSONObject().put("kind", "debug-executing")
        for (k in listOf("debugSessionId", "moduleId", "namespace")) command.put(k, request.get(k))
        if (!actualSession.isNull("executionRealmId") &&
            actualSession.getString("executionRealmId") == scope.fence.realmId) {
          // The head was freshly read inside this same Current OS-lock scope.
          // Re-run the original pure command validation, including other sessions'
          // realm occupancy and the head's current coverage/retirement floor. Only
          // an exactly unchanged result may avoid entering the committer.
          val enrollment = checkNotNull(scope.enrollment(domain)) { "E_DOMAIN_NOT_ENROLLED" }
          val context =
              JSONObject()
                  .put("kind", "current")
                  .put("identity", identity(scope.identity))
                  .put("fence", request.getJSONObject("fence"))
                  .put("ticket", JSONObject.NULL)
                  .put("producerClosedThrough", scope.producerClosedThrough)
                  .put(
                      "enrollment",
                      JSONObject()
                          .put("coverageId", enrollment.coverageId)
                          .put("environment", enrollment.environment)
                          .put("startGeneration", enrollment.startGeneration))
                  .put("retainedPins", JSONArray(scope.retainedPins.map { identity(it) }))
                  .put("admittedAt", System.currentTimeMillis())
          check(
              same(
                  actualHead,
                  FoundationSessionEmbeddedDomainReducerV3.apply(actualHead, command, context))) {
                "E_DEBUG_OWNER"
              }
        } else scope.applyEmbeddedDomainCommand(domain, command.toString())
        executedScripts.add(key)
      }
    }
    // This native method is called on the actual JS thread. A concurrent account
    // transition now sees executionRealm and must settle a new realm before cleanup.
    assertCaller()
    return evaluate()
  }

  /** Both enqueue and actual main-thread execution call this native gate. */
  fun <T> withCurrentOwner(moduleId: String, sessionId: String, work: () -> T): T {
    check(FoundationSessionHost.configuration().internalHost) { "E_NOT_INTERNAL" }
    return authority.withCurrentDebugOwner(moduleId, sessionId) { work() }
  }
}
