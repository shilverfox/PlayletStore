package org.foundation.session

import android.content.Context
import org.foundation.boot.FoundationBootLedger
import org.foundation.storage.*
import org.json.JSONObject

/**
 * Actual native resource admission. A domain owns its OS lock before this service acquires Boot ->
 * Session -> candidate provider. No JS configuration.
 */
class FoundationSessionResourceAuthorityV3(context: Context) : ResourceSessionAuthorityV3 {
  private val context = context.applicationContext
  private val store = FoundationSessionStore(this.context)

  private fun identity(value: ResourceIdentityV3) =
      JSONObject()
          .put("installation", value.installation)
          .put("appId", value.appId)
          .put("environment", value.environment)
          .put("accountId", value.accountId ?: JSONObject.NULL)
          .put("generation", value.generation)

  private fun fence(value: ResourceFenceV3) =
      JSONObject()
          .put("installation", value.installation)
          .put("bootId", value.bootId)
          .put("realmId", value.realmId)
          .put("environment", value.environment)
          .put("generation", value.generation)
          .put("revision", value.revision)

  private fun <T> authorized(
      kind: ResourceAuthorizationKindV3,
      requestedTarget: ResourceIdentityV3?,
      currentFence: ResourceFenceV3,
      ticket: String?,
      work: (ResourceSessionScopeV3) -> T,
  ): T =
      FoundationBootLedger.withSessionGate(context, currentFence.bootId) {
        store.locked {
          check(FoundationSessionHost.configuration().applicationId == context.packageName) {
            "E_SESSION_UNAVAILABLE"
          }
          val owner = FoundationSessionAttachV3.forBusiness(context, store)
          check(!owner.inspectReadOnly()) { "E_RECOVERY_REQUIRED" }
          val value = store.attachV3Payload(store.attachV3Active())
          val state = value.getJSONObject("state")
          val actualFence = state.getJSONObject("fence")
          val target =
              requestedTarget
                  ?: ResourceIdentityV3(
                      actualFence.getString("installation"),
                      context.packageName,
                      actualFence.getString("environment"),
                      if (state.isNull("accountId")) null else state.getString("accountId"),
                      actualFence.getLong("generation"))
          check(
              target.appId == context.packageName &&
                  target.installation == actualFence.getString("installation")) {
                "E_STALE_FENCE"
              }
          // The full codec and FINAL proof authenticated the complete migration
          // and immutable legacy asset. A1 consumes only its lifecycle projection.
          val lifecycle =
              JSONObject(value.getJSONObject("lifecycle").toString())
                  .put("migration", JSONObject.NULL)
          val policy =
              FoundationSessionLifecyclePolicyV3(
                  context.packageName,
                  target.installation,
                  JSONObject().put("lifecycleBytes", 65536))
          val pending = value.optJSONObject("pending")
          val targetJson = identity(target)
          val fenceJson = fence(currentFence)
          when (kind) {
            ResourceAuthorizationKindV3.OBSERVATION -> {
              policy.validateRetainedSnapshot(lifecycle, state, pending)
              check(
                  FoundationDebugIdentityRegistry.canonical(actualFence) ==
                      FoundationDebugIdentityRegistry.canonical(fenceJson)) {
                    "E_STALE_FENCE"
                  }
            }
            ResourceAuthorizationKindV3.ENROLLMENT -> {
              policy.validateRetainedSnapshot(lifecycle, state, pending)
              check(
                  FoundationDebugIdentityRegistry.canonical(actualFence) ==
                      FoundationDebugIdentityRegistry.canonical(fenceJson)) {
                    "E_STALE_FENCE"
                  }
              val expected =
                  JSONObject()
                      .put("installation", actualFence.getString("installation"))
                      .put("appId", context.packageName)
                      .put("environment", actualFence.getString("environment"))
                      .put("accountId", state.get("accountId"))
                      .put("generation", actualFence.getLong("generation"))
              check(
                  FoundationDebugIdentityRegistry.canonical(expected) ==
                      FoundationDebugIdentityRegistry.canonical(targetJson)) {
                    "E_STALE_FENCE"
                  }
            }
            ResourceAuthorizationKindV3.CURRENT ->
                policy.current(
                    JSONObject()
                        .put("protocolVersion", 3)
                        .put("identity", targetJson)
                        .put("fence", fenceJson),
                    state,
                    System.currentTimeMillis(),
                    lifecycle,
                    pending)
            ResourceAuthorizationKindV3.CANDIDATE ->
                policy.candidate(
                    JSONObject()
                        .put("protocolVersion", 3)
                        .put("identity", targetJson)
                        .put("currentFence", fenceJson)
                        .put("transitionTicket", ticket),
                    state,
                    checkNotNull(pending) { "E_CANDIDATE_MISMATCH" },
                    lifecycle)
            ResourceAuthorizationKindV3.CLEANUP ->
                policy.pendingCleanup(
                    JSONObject()
                        .put("protocolVersion", 3)
                        .put("previousIdentity", targetJson)
                        .put("currentFence", fenceJson)
                        .put("cleanupTicket", ticket),
                    state,
                    checkNotNull(pending) { "E_CANDIDATE_MISMATCH" },
                    lifecycle)
          }
          val rows = lifecycle.getJSONObject("enrollment")
          val enrollments =
              rows.keys().asSequence().associateWith { domain ->
                val row = rows.getJSONObject(domain)
                ResourceEnrollmentV3(
                    row.getString("coverageId"),
                    row.getString("environment"),
                    row.getLong("startGeneration"))
              }
          if (kind == ResourceAuthorizationKindV3.CURRENT ||
              kind == ResourceAuthorizationKindV3.CANDIDATE)
              check(enrollments.keys == RESOURCE_DOMAINS_V3) { "E_LIFECYCLE_NOT_READY" }
          ResourceSessionScopeV3.runAuthorized(
              kind,
              target,
              currentFence,
              ticket,
              lifecycle.getLong("producerClosedThrough"),
              enrollments,
              authorizeModule = { module ->
                val authorizer =
                    FoundationSessionHost.configuration().moduleAuthorizer
                        ?: error("E_MODULE_AUTHORITY_UNAVAILABLE")
                authorizer.authorizeInstalledModule(module)
              },
              leaseMinter = { binding ->
                check(
                    kind == ResourceAuthorizationKindV3.CURRENT &&
                        binding.identity == target &&
                        binding.bootId == currentFence.bootId &&
                        binding.realmId == currentFence.realmId) {
                      "E_STALE_FENCE"
                    }
                owner.storageLease(binding, fenceJson)
              },
              publication =
                  object : ResourceSessionPublicationV3 {
                    override fun readEmbeddedDomainHead(domain: String): String {
                      check(domain in setOf("debug", "network")) { "E_INVALID_REQUEST" }
                      check(!owner.inspectReadOnly()) { "E_RECOVERY_REQUIRED" }
                      val actual = store.attachV3Payload(store.attachV3Active())
                      check(
                          FoundationDebugIdentityRegistry.canonical(
                              actual.getJSONObject("state").getJSONObject("fence")) ==
                              FoundationDebugIdentityRegistry.canonical(fenceJson)) {
                            "E_STALE_FENCE"
                          }
                      return FoundationDebugIdentityRegistry.canonical(
                          actual.getJSONObject(domain + "Head"))
                    }

                    override fun applyEmbeddedDomainCommand(
                        domain: String,
                        commandJSON: String
                    ): String {
                      check(domain in setOf("debug", "network")) { "E_INVALID_REQUEST" }
                      val command =
                          store
                              .candidateEnrollmentEngineExisting()
                              .strictPrivateJSON(commandJSON.toByteArray(Charsets.UTF_8), 1048576)
                      return owner
                          .commitEmbeddedDomain(
                              domain, command, kind.name.lowercase(), targetJson, fenceJson, ticket)
                          .toString()
                    }

                    override fun recordEnrollment(domain: String, durableHeadJSON: String) {
                      check(kind == ResourceAuthorizationKindV3.ENROLLMENT) {
                        "E_RESOURCE_AUTHORITY_KIND"
                      }
                      val head =
                          store
                              .candidateEnrollmentEngineExisting()
                              .strictPrivateJSON(
                                  durableHeadJSON.toByteArray(Charsets.UTF_8), 1048576)
                      owner.commitEnrollment(domain, head)
                    }

                    override fun recordAdmission(domain: String, durableHeadJSON: String) {
                      check(kind == ResourceAuthorizationKindV3.CANDIDATE) {
                        "E_RESOURCE_AUTHORITY_KIND"
                      }
                      val head =
                          store
                              .candidateEnrollmentEngineExisting()
                              .strictPrivateJSON(
                                  durableHeadJSON.toByteArray(Charsets.UTF_8), 1048576)
                      owner.commitDomainFact(
                          "native-admission",
                          domain,
                          head,
                          targetJson,
                          fenceJson,
                          checkNotNull(ticket))
                    }

                    override fun recordCleanupConfirmation(
                        domain: String,
                        durableHeadJSON: String,
                        basis: String
                    ) {
                      check(kind == ResourceAuthorizationKindV3.CLEANUP) {
                        "E_RESOURCE_AUTHORITY_KIND"
                      }
                      val head =
                          store
                              .candidateEnrollmentEngineExisting()
                              .strictPrivateJSON(
                                  durableHeadJSON.toByteArray(Charsets.UTF_8), 1048576)
                      owner.commitDomainFact(
                          "native-cleanup-confirmation",
                          domain,
                          head,
                          targetJson,
                          fenceJson,
                          checkNotNull(ticket),
                          basis)
                    }

                    override fun cachedCleanupConfirmation(
                        domain: String
                    ): ResourceNativeConfirmationV3? {
                      check(
                          kind == ResourceAuthorizationKindV3.CLEANUP &&
                              domain in RESOURCE_DOMAINS_V3) {
                            "E_RESOURCE_AUTHORITY_KIND"
                          }
                      check(!owner.inspectReadOnly()) { "E_RECOVERY_REQUIRED" }
                      val current = store.attachV3Payload(store.attachV3Active())
                      val currentLife = current.getJSONObject("lifecycle")
                      policy.pendingCleanup(
                          JSONObject()
                              .put("protocolVersion", 3)
                              .put("previousIdentity", targetJson)
                              .put("currentFence", fenceJson)
                              .put("cleanupTicket", ticket),
                          current.getJSONObject("state"),
                          checkNotNull(current.optJSONObject("pending")),
                          JSONObject(currentLife.toString()).put("migration", JSONObject.NULL))
                      val confirmation =
                          currentLife.optJSONObject("cleanupConfirmation") ?: return null
                      check(
                          confirmation.getString("ticket") == ticket &&
                              FoundationDebugIdentityRegistry.canonical(
                                  confirmation.getJSONObject("previous")) ==
                                  FoundationDebugIdentityRegistry.canonical(targetJson)) {
                            "E_CANDIDATE_MISMATCH"
                          }
                      val saved =
                          confirmation.getJSONObject("domains").optJSONObject(domain) ?: return null
                      return ResourceNativeConfirmationV3(
                          saved.getString("coverageId"),
                          saved.getLong("headRevision"),
                          saved.getString("basis"))
                    }
                  },
              retainedPins = foundationSessionRetainedPinsV3(value, target, context.packageName),
              work = work)
        }
      }

  override fun <T> withObservation(fence: ResourceFenceV3, work: (ResourceSessionScopeV3) -> T): T =
      authorized(ResourceAuthorizationKindV3.OBSERVATION, null, fence, null, work)

  override fun <T> withEnrollment(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      work: (ResourceSessionScopeV3) -> T
  ): T = authorized(ResourceAuthorizationKindV3.ENROLLMENT, identity, fence, null, work)

  override fun <T> withCurrent(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      work: (ResourceSessionScopeV3) -> T
  ): T = authorized(ResourceAuthorizationKindV3.CURRENT, identity, fence, null, work)

  override fun <T> withCandidate(
      identity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      transitionTicket: String,
      work: (ResourceSessionScopeV3) -> T
  ): T =
      authorized(
          ResourceAuthorizationKindV3.CANDIDATE, identity, currentFence, transitionTicket, work)

  override fun <T> withCleanup(
      previousIdentity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      cleanupTicket: String,
      work: (ResourceSessionScopeV3) -> T
  ): T =
      authorized(
          ResourceAuthorizationKindV3.CLEANUP, previousIdentity, currentFence, cleanupTicket, work)
}
