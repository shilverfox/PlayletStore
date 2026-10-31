package org.foundation.storage

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.UUID

/**
 * Frozen native host dependency, never configured by JS. This domain owns the same process/OS lock
 * for every operation; authorization occurs inside it.
 */
class FoundationStorageLifecycleOwnerV3(
    context: Context,
    private val authority: ResourceSessionAuthorityV3
) : ResourceDomainOwnerV3 {
  private val context = context.applicationContext
  override val domain = "storage"

  private fun codec(installation: String) =
      FoundationStorageDomainHeadV3(context.packageName, installation)

  private fun slot(base: File, installation: String): FoundationStorageProtectedSlotV3 {
    val codec = codec(installation)
    return FoundationStorageProtectedSlotV3(
        context,
        base,
        installation,
        "head",
        "head.enc",
        { codec.decode(it).getLong("revision") },
        { codec.decode(it) })
  }

  private fun read(base: File, installation: String, recover: Boolean): JSONObject? {
    val slot = slot(base, installation)
    if (recover) slot.recover()
    val head = slot.readOnly()?.let { codec(installation).decode(it) }
    val manifest = FoundationStorageLegacyManifestV3(context, base, installation).read(recover)
    if (head != null) FoundationStorageLegacyPlanV3.verifyHead(head, manifest)
    return head
  }

  private fun save(base: File, installation: String, head: JSONObject): JSONObject {
    slot(base, installation).write(codec(installation).encode(codec(installation).next(head)))
    return checkNotNull(read(base, installation, false)) { "E_STORAGE_READBACK" }
  }

  private fun checkScope(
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
            scope.ticket == ticket &&
            identity.appId == context.packageName) {
          "E_STORAGE_AUTHORITY"
        }
  }

  private fun coverage(head: JSONObject, scope: ResourceSessionScopeV3): JSONObject {
    val coverage =
        head.getJSONObject("environments").optJSONObject(scope.identity.environment)
            ?: error("E_DOMAIN_NOT_ENROLLED")
    val actual = scope.enrollment(domain) ?: error("E_DOMAIN_NOT_ENROLLED")
    require(
        coverage.get("coverageId") == actual.coverageId &&
            coverage.getLong("startGeneration") == actual.startGeneration) {
          "E_STORAGE_COVERAGE"
        }
    return coverage
  }

  private fun row(head: JSONObject, identity: ResourceIdentityV3): JSONObject =
      checkNotNull(codec(identity.installation).row(head, identity)) { "E_STORAGE_LEASE" }
          .also {
            require(it.getString("status") == "prepared") { "E_STORAGE_RETIRED" }
          }

  override fun inspectHead(installation: String): String? {
    resourceIdV3(installation)
    return FoundationStorageManagedLockV3.locked(context) { base ->
      read(base, installation, false)?.let(FoundationResourceJsonV3::canonical)
    }
  }

  override fun enrollCurrent(identity: ResourceIdentityV3, fence: ResourceFenceV3) {
    FoundationStorageManagedLockV3.locked(context) { base ->
      authority.withEnrollment(identity, fence) { scope ->
        checkScope(scope, ResourceAuthorizationKindV3.ENROLLMENT, identity, fence)
        var head = read(base, identity.installation, true)
        if (head == null) {
          require(scope.enrollment(domain) == null) { "E_STORAGE_LOST_HEAD" }
          head =
              FoundationStorageLegacyManifestV3(context, base, identity.installation).createHead(
                  scope) {
                    slot(base, identity.installation).ensureEnrollmentKey()
                  }
          head = save(base, identity.installation, head)
        }
        val environments = head.getJSONObject("environments")
        val existing = environments.optJSONObject(identity.environment)
        if (existing == null) {
          require(scope.enrollment(domain) == null) { "E_STORAGE_LOST_COVERAGE" }
          environments.put(
              identity.environment,
              JSONObject()
                  .put("coverageId", UUID.randomUUID().toString())
                  .put("startGeneration", identity.generation)
                  .put("retiredThrough", identity.generation - 1))
          head = save(base, identity.installation, head)
        } else
            scope.enrollment(domain)?.let {
              require(
                  it.coverageId == existing.getString("coverageId") &&
                      it.startGeneration == existing.getLong("startGeneration")) {
                    "E_STORAGE_COVERAGE"
                  }
            }
        FoundationStorageLegacyManifestV3(context, base, identity.installation).collect(scope, head)
        scope.recordEnrollment(domain, FoundationResourceJsonV3.canonical(head))
      }
    }
  }

  override fun admitCandidate(
      identity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      transitionTicket: String
  ) {
    FoundationStorageManagedLockV3.locked(context) { base ->
      authority.withCandidate(identity, currentFence, transitionTicket) { scope ->
        checkScope(
            scope, ResourceAuthorizationKindV3.CANDIDATE, identity, currentFence, transitionTicket)
        val head = read(base, identity.installation, true) ?: error("E_STORAGE_LOST_HEAD")
        val coverage = coverage(head, scope)
        require(
            identity.generation >= coverage.getLong("startGeneration") &&
                identity.generation > coverage.getLong("retiredThrough") &&
                identity.generation > scope.producerClosedThrough) {
              "E_STORAGE_RETIRED"
            }
        require(
            codec(identity.installation).row(head, identity)?.getString("status") != "completed") {
              "E_STORAGE_RETIRED"
            }
        scope.recordAdmission(domain, FoundationResourceJsonV3.canonical(head))
      }
    }
  }

  private fun <T> current(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      work: (File, ResourceSessionScopeV3, JSONObject) -> T
  ): T =
      FoundationStorageManagedLockV3.locked(context) { base ->
        authority.withCurrent(identity, fence) { scope ->
          checkScope(scope, ResourceAuthorizationKindV3.CURRENT, identity, fence)
          val head = read(base, identity.installation, true) ?: error("E_STORAGE_LOST_HEAD")
          val legacy = head.getJSONArray("legacy")
          require(
              (0 until legacy.length()).none {
                FoundationResourceJsonV3.identity(
                    legacy.getJSONObject(it).getJSONObject("identity")) == identity
              }) {
                "E_STORAGE_LEGACY_CLEANUP_REQUIRED"
              }
          require(identity.generation > coverage(head, scope).getLong("retiredThrough")) {
            "E_STORAGE_RETIRED"
          }
          work(base, scope, head)
        }
      }

  private fun lease(scope: ResourceSessionScopeV3, module: String, epoch: String): String {
    val mac = scope.mintStorageLease(module, epoch)
    require(mac.matches(Regex("[a-f0-9]{64}"))) { "E_STORAGE_LEASE" }
    return "s3." +
        FoundationStorageDomainHeadV3.hash(FoundationResourceJsonV3.utf8(module)) +
        "." +
        mac
  }

  fun openStorageLease(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      moduleId: String
  ): JSONObject {
    resourceModuleV3(moduleId)
    return current(identity, fence) { base, scope, original ->
      scope.requireCurrentProducer(domain, moduleId)
      var head = original
      if (head.getJSONArray("live").length() >= 224 && compactCompleted(head, scope))
          head = save(base, identity.installation, head)
      var row = codec(identity.installation).row(head, identity)
      if (row == null) {
        row =
            JSONObject()
                .put("identity", FoundationResourceJsonV3.json(identity))
                .put("status", "prepared")
                .put(
                    "payload",
                    JSONObject()
                        .put("accountEpoch", UUID.randomUUID().toString())
                        .put("scopes", JSONArray())
                        .put("writes", JSONArray()))
        head.getJSONArray("live").put(row)
      }
      require(row.getString("status") == "prepared") { "E_STORAGE_RETIRED" }
      val payload = row.getJSONObject("payload")
      val scopes = payload.getJSONArray("scopes")
      if ((0 until scopes.length()).none {
        scopes.getJSONObject(it).getString("moduleId") == moduleId
      }) {
        scopes.put(
            JSONObject()
                .put("moduleId", moduleId)
                .put(
                    "path",
                    FoundationStorageDomainHeadV3.scopePath(
                        identity, payload.getString("accountEpoch"), moduleId)))
        head = save(base, identity.installation, head)
      }
      val epoch = row(head, identity).getJSONObject("payload").getString("accountEpoch")
      JSONObject()
          .put("leaseId", lease(scope, moduleId, epoch))
          .put("accountEpoch", epoch)
          .put("moduleId", moduleId)
          .put("coverageId", coverage(head, scope).getString("coverageId"))
          .put("headRevision", head.getLong("revision"))
    }
  }

  private fun <T> withLease(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      leaseId: String,
      work: (File, ResourceSessionScopeV3, JSONObject, String, FoundationStorageScopeV3) -> T
  ): T =
      current(identity, fence) { base, scope, head ->
        require(leaseId.matches(Regex("s3\\.[a-f0-9]{64}\\.[a-f0-9]{64}"))) { "E_STORAGE_LEASE" }
        val payload = row(head, identity).getJSONObject("payload")
        val scopes = payload.getJSONArray("scopes")
        val module =
            (0 until scopes.length())
                .map { scopes.getJSONObject(it).getString("moduleId") }
                .singleOrNull {
                  FoundationStorageDomainHeadV3.hash(FoundationResourceJsonV3.utf8(it)) ==
                      leaseId.substring(3, 67)
                } ?: error("E_STORAGE_LEASE")
        val expected = lease(scope, module, payload.getString("accountEpoch"))
        require(
            MessageDigest.isEqual(
                FoundationResourceJsonV3.utf8(expected), FoundationResourceJsonV3.utf8(leaseId))) {
              "E_STORAGE_LEASE"
            }
        val data =
            FoundationStorageScopeV3(
                context, base, scope, module, payload.getString("accountEpoch"))
        data.read() // Recover the actual scope WAL before releasing stale pins.
        val writes = payload.getJSONArray("writes")
        val retained = JSONArray()
        for (i in 0 until writes.length()) if (writes.getJSONObject(i).getString("moduleId") !=
            module)
            retained.put(writes.getJSONObject(i))
        val recovered =
            if (retained.length() == writes.length()) head
            else {
              payload.put("writes", retained)
              save(base, identity.installation, head)
            }
        // No active worker remains behind this flock. Removing a completed
        // pin does not classify a missing UUID: inspect still returns unknown.
        work(base, scope, recovered, module, data)
      }

  fun readStorage(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      leaseId: String
  ): JSONObject = withLease(identity, fence, leaseId) { _, _, _, _, data -> data.read() }

  fun inspectStorageWrite(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      leaseId: String,
      operationId: String
  ): JSONObject =
      withLease(identity, fence, leaseId) { _, _, _, _, data -> data.inspect(operationId) }

  fun writeStorage(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      leaseId: String,
      operationId: String,
      expectedRevision: Long,
      value: String
  ): JSONObject {
    resourceIdV3(operationId)
    resourceUIntV3(expectedRevision)
    // Strict UTF8/JSON and business byte preflight precede any resource IO.
    FoundationResourceJsonV3.parse(FoundationResourceJsonV3.utf8(value))
    return withLease(identity, fence, leaseId) { base, _, original, module, data ->
      var head = original
      data.write(
          operationId,
          expectedRevision,
          value,
          beforePublish = {
            val payload = row(head, identity).getJSONObject("payload")
            val epoch = payload.getString("accountEpoch")
            payload
                .getJSONArray("writes")
                .put(
                    JSONObject()
                        .put("id", operationId)
                        .put("moduleId", module)
                        .put(
                            "temp",
                            FoundationStorageDomainHeadV3.pendingPath(identity, epoch, module))
                        .put(
                            "target",
                            FoundationStorageDomainHeadV3.scopePath(identity, epoch, module))
                        .put("backup", JSONObject.NULL))
            head = save(base, identity.installation, head)
          },
          afterPublish = {
            val payload = row(head, identity).getJSONObject("payload")
            val writes = payload.getJSONArray("writes")
            val remaining = JSONArray()
            for (i in 0 until writes.length()) if (writes.getJSONObject(i).getString("id") !=
                operationId)
                remaining.put(writes.getJSONObject(i))
            if (remaining.length() != writes.length()) {
              payload.put("writes", remaining)
              head = save(base, identity.installation, head)
            }
          })
    }
  }

  override fun closeAndConfirm(
      previousIdentity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      cleanupTicket: String
  ) {
    completeCleanup(previousIdentity, currentFence, cleanupTicket)
  }

  fun beginCleanup(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      ticket: String
  ): JSONObject = cleanup(identity, fence, ticket, false)

  fun completeCleanup(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      ticket: String
  ): JSONObject = cleanup(identity, fence, ticket, true)

  private fun cleanup(
      previousIdentity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      cleanupTicket: String,
      finish: Boolean
  ): JSONObject =
      FoundationStorageManagedLockV3.locked(context) { base ->
        authority.withCleanup(previousIdentity, currentFence, cleanupTicket) { scope ->
          checkScope(
              scope,
              ResourceAuthorizationKindV3.CLEANUP,
              previousIdentity,
              currentFence,
              cleanupTicket)
          scope.cachedCleanupConfirmation(domain)?.let {
            return@withCleanup JSONObject()
                .put("status", "completed")
                .put("coverageId", it.coverageId)
                .put("headRevision", it.headRevision)
                .put("basis", it.basis)
          }
          require(scope.producerClosedThrough >= previousIdentity.generation) {
            "E_STORAGE_PRODUCER_OPEN"
          }
          var head = read(base, previousIdentity.installation, true) ?: error("E_STORAGE_LOST_HEAD")
          val coverage = coverage(head, scope)
          val row = codec(previousIdentity.installation).row(head, previousIdentity)
          var basis = "covered-empty"
          if (row == null) {
            require(previousIdentity.generation >= coverage.getLong("startGeneration")) {
              "E_HISTORY_PRUNED"
            }
            if (previousIdentity.generation <= coverage.getLong("retiredThrough"))
                basis = "retired-range"
          } else {
            basis = "physical"
            if (row.getString("status") != "completed") {
              if (row.getString("status") != "retiring") {
                row.put("status", "retiring")
                head = save(base, previousIdentity.installation, head)
              }
              if (!finish)
                  return@withCleanup JSONObject()
                      .put("status", "pending")
                      .put("basis", JSONObject.NULL)
                      .put("coverageId", coverage.getString("coverageId"))
                      .put("headRevision", head.getLong("revision"))
              val actual =
                  checkNotNull(codec(previousIdentity.installation).row(head, previousIdentity))
              val payload = actual.getJSONObject("payload")
              val scopes = payload.getJSONArray("scopes")
              if (actual.has("sourceVersion")) {
                FoundationStorageLegacyManifestV3(context, base, previousIdentity.installation)
                    .erase(scope, actual)
              } else
                  for (i in 0 until scopes.length()) FoundationStorageScopeV3(
                          context,
                          base,
                          scope,
                          scopes.getJSONObject(i).getString("moduleId"),
                          payload.getString("accountEpoch"))
                      .erase()
              payload.put("scopes", JSONArray()).put("writes", JSONArray())
              actual.put("status", "completed")
              head = save(base, previousIdentity.installation, head)
            }
          }
          scope.recordCleanupConfirmation(domain, FoundationResourceJsonV3.canonical(head), basis)
          JSONObject()
              .put("status", "completed")
              .put("basis", basis)
              .put("coverageId", coverage.getString("coverageId"))
              .put("headRevision", head.getLong("revision"))
        }
      }

  fun admitCurrent(identity: ResourceIdentityV3, fence: ResourceFenceV3): JSONObject =
      current(identity, fence) { _, scope, head ->
        require(identity.generation > scope.producerClosedThrough) { "E_STORAGE_RETIRED" }
        require(
            codec(identity.installation).row(head, identity)?.getString("status") != "completed") {
              "E_STORAGE_RETIRED"
            }
        JSONObject()
            .put("status", "admitted")
            .put("coverageId", coverage(head, scope).getString("coverageId"))
            .put("headRevision", head.getLong("revision"))
      }

  fun admitCandidateReply(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      ticket: String
  ): JSONObject {
    // One transaction returns the exact head used for the durable Session
    // admission. A second unlocked inspect is never substituted as evidence.
    return FoundationStorageManagedLockV3.locked(context) { base ->
      authority.withCandidate(identity, fence, ticket) { scope ->
        checkScope(scope, ResourceAuthorizationKindV3.CANDIDATE, identity, fence, ticket)
        val head = read(base, identity.installation, true) ?: error("E_STORAGE_LOST_HEAD")
        val coverage = coverage(head, scope)
        require(
            identity.generation >= coverage.getLong("startGeneration") &&
                identity.generation > coverage.getLong("retiredThrough") &&
                identity.generation > scope.producerClosedThrough) {
              "E_STORAGE_RETIRED"
            }
        require(
            codec(identity.installation).row(head, identity)?.getString("status") != "completed") {
              "E_STORAGE_RETIRED"
            }
        scope.recordAdmission(domain, FoundationResourceJsonV3.canonical(head))
        JSONObject()
            .put("status", "admitted")
            .put("coverageId", coverage.getString("coverageId"))
            .put("headRevision", head.getLong("revision"))
      }
    }
  }

  fun inspectRetired(fence: ResourceFenceV3, generation: Long): JSONObject {
    resourceUIntV3(generation)
    return observe(fence) { _, scope, head ->
      val coverage = coverage(head, scope)
      require(
          generation >= coverage.getLong("startGeneration") &&
              generation <= coverage.getLong("retiredThrough")) {
            "E_STORAGE_NOT_RETIRED"
          }
      JSONObject()
          .put("status", "retired-covered")
          .put("coverageId", coverage.getString("coverageId"))
          .put("startGeneration", coverage.getLong("startGeneration"))
          .put("retiredThrough", coverage.getLong("retiredThrough"))
    }
  }

  private fun <T> observe(
      fence: ResourceFenceV3,
      work: (File, ResourceSessionScopeV3, JSONObject) -> T
  ): T =
      FoundationStorageManagedLockV3.locked(context) { base ->
        authority.withObservation(fence) { scope ->
          checkScope(scope, ResourceAuthorizationKindV3.OBSERVATION, scope.identity, fence)
          val head = read(base, fence.installation, false) ?: error("E_STORAGE_LOST_HEAD")
          work(base, scope, head)
        }
      }

  private fun compactCompleted(head: JSONObject, scope: ResourceSessionScopeV3): Boolean {
    val coverage = coverage(head, scope)
    val pins = scope.retainedPins.toSet()
    var through = maxOf(coverage.getLong("retiredThrough"), scope.producerClosedThrough)
    for (kind in listOf("live", "legacy")) {
      val rows = head.getJSONArray(kind)
      for (i in 0 until rows.length()) {
        val row = rows.getJSONObject(i)
        val identity = FoundationResourceJsonV3.identity(row.getJSONObject("identity"))
        if (identity.environment == scope.identity.environment &&
            (row.getString("status") != "completed" || identity in pins))
            through = minOf(through, identity.generation - 1)
      }
    }
    through = maxOf(coverage.getLong("retiredThrough"), through)
    var changed = through != coverage.getLong("retiredThrough")
    coverage.put("retiredThrough", through)
    for (kind in listOf("live", "legacy")) {
      val rows = head.getJSONArray(kind)
      val retained = JSONArray()
      for (i in 0 until rows.length()) {
        val row = rows.getJSONObject(i)
        val identity = FoundationResourceJsonV3.identity(row.getJSONObject("identity"))
        if (identity.environment == scope.identity.environment &&
            row.getString("status") == "completed" &&
            identity !in pins &&
            identity.generation <= through)
            changed = true
        else retained.put(row)
      }
      head.put(kind, retained)
    }
    return changed
  }

  fun compact(fence: ResourceFenceV3): JSONObject =
      observe(fence) { base, scope, original ->
        var head = original
        val coverage = coverage(head, scope)
        val changed = compactCompleted(head, scope)
        if (changed) head = save(base, fence.installation, head)
        FoundationStorageLegacyManifestV3(context, base, fence.installation).collect(scope, head)
        JSONObject()
            .put("status", "completed")
            .put("coverageId", coverage.getString("coverageId"))
            .put("retiredThrough", coverage.getLong("retiredThrough"))
            .put("liveRecords", head.getJSONArray("live").length())
            .put("legacyRecords", head.getJSONArray("legacy").length())
            .put("headRevision", head.getLong("revision"))
      }
}
