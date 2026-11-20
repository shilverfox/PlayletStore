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

  private fun <T> releaseBootGate(boot: String, launch: JSONObject?, work: () -> T): T {
    if (launch == null) return FoundationBootLedger.withSessionGate(context, boot, work)
    FoundationResourceJsonV3.exact(
        launch, setOf("scopeKey", "releaseId", "launchId", "generation", "bootId"))
    check(launch.getString("bootId") == boot) { "E_STALE_FENCE" }
    return FoundationBootLedger.withReleaseLaunchGate(
        context,
        boot,
        launch.getString("scopeKey"),
        launch.getString("releaseId"),
        launch.getString("launchId"),
        FoundationResourceJsonV3.uint(launch.get("generation")),
        work)
  }

  /** Replaces the outer Boot gate; never re-enters it from an existing resource scope. */
  fun <T> withCurrentReleaseLaunch(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      launch: JSONObject,
      work: (ResourceSessionScopeV3) -> T
  ): T =
      authorized(
          ResourceAuthorizationKindV3.CURRENT, identity, fence, null, work, releaseLaunch = launch)

  private fun <T> authorized(
      kind: ResourceAuthorizationKindV3,
      requestedTarget: ResourceIdentityV3?,
      requestedFence: ResourceFenceV3?,
      requestedTicket: String?,
      work: (ResourceSessionScopeV3) -> T,
      beforeWork: ((ResourceSessionScopeV3, JSONObject) -> Unit)? = null,
      deriveCleanup: Boolean = false,
      nativeBoot: String =
          requestedFence?.bootId ?: FoundationBootLedger.snapshot(context).getString("bootId"),
      releaseLaunch: JSONObject? = null,
  ): T =
      releaseBootGate(nativeBoot, releaseLaunch) {
        store.locked {
          check(FoundationSessionHost.configuration().applicationId == context.packageName) {
            "E_SESSION_UNAVAILABLE"
          }
          val owner = FoundationSessionAttachV3.forBusiness(context, store)
          check(!owner.inspectReadOnly()) { "E_RECOVERY_REQUIRED" }
          val value = store.attachV3Payload(store.attachV3Active())
          FoundationSessionHost.assertAnonymousSource(value)
          val state = value.getJSONObject("state")
          val actualFence = state.getJSONObject("fence")
          val currentFence =
              requestedFence
                  ?: ResourceFenceV3(
                      actualFence.getString("installation"),
                      actualFence.getString("bootId"),
                      actualFence.getString("realmId"),
                      actualFence.getString("environment"),
                      actualFence.getLong("generation"),
                      actualFence.getLong("revision"))
          check(currentFence.bootId == nativeBoot) { "E_STALE_FENCE" }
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
          val ticket =
              if (deriveCleanup) {
                check(
                    kind == ResourceAuthorizationKindV3.CLEANUP &&
                        requestedFence == null &&
                        requestedTicket == null) {
                      "E_RESOURCE_AUTHORITY_KIND"
                    }
                checkNotNull(pending) { "E_CLEANUP_REQUIRED" }.getString("ticket")
              } else requestedTicket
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
              work = { scope ->
                beforeWork?.invoke(scope, value)
                work(scope)
              })
        }
      }

  fun <T> withDebugCleanupIdentity(
      identity: ResourceIdentityV3,
      work: (ResourceSessionScopeV3) -> T
  ): T =
      authorized(
          ResourceAuthorizationKindV3.CLEANUP,
          identity,
          null,
          null,
          work = work,
          deriveCleanup = true)

  /**
   * Same-source native owner check for enqueue/result publication only. Native execute still
   * consumes its separate one-time execution grant.
   */
  /** Initial scanner gate; no remote session/producer is fabricated. */
  /** removed in P3c: read/check-only projection, with the existing native module authorizer. */
  fun <T> withCurrentPortableImage(moduleId: String, work: (ResourceSessionScopeV3) -> T): T =
      withCurrentPortableImageCredentials(moduleId) { scope, _ -> work(scope) }

  /** Native-only credentials. Neither scope, callback result nor RN contains the token. */
  fun <T> withCurrentPortableImageCredentials(
      moduleId: String,
      work: (ResourceSessionScopeV3, String?) -> T
  ): T {
    var bearer: String? = null
    return authorized(
        ResourceAuthorizationKindV3.CURRENT,
        null,
        null,
        null,
        work = { work(it, bearer) },
        beforeWork = { scope, value ->
          scope.requireCurrentProducer("image", moduleId)
          val credential = value.optJSONObject("credentials")
          if (value.getJSONObject("state").getString("phase") == "authenticated" &&
              credential != null &&
              credential.getLong("expiresAt") > System.currentTimeMillis())
              bearer = "Bearer " + credential.getString("accessToken")
        })
  }

  fun <T> withCurrentDebugHost(moduleId: String, work: (ResourceSessionScopeV3) -> T): T =
      authorized(
          ResourceAuthorizationKindV3.CURRENT,
          null,
          null,
          null,
          work = work,
          beforeWork = { scope, _ -> scope.requireCurrentProducer("debug", moduleId) })

  fun <T> withCurrentDebugOwner(
      moduleId: String,
      sessionId: String,
      work: (ResourceSessionScopeV3) -> T
  ): T =
      authorized(
          ResourceAuthorizationKindV3.CURRENT,
          null,
          null,
          null,
          work = work,
          beforeWork = { scope, value ->
            scope.requireCurrentProducer("debug", moduleId)
            val expected = identity(scope.identity)
            val rows = value.getJSONObject("debugHead").getJSONArray("live")
            val matches = mutableListOf<JSONObject>()
            for (i in 0 until rows.length()) {
              val row = rows.getJSONObject(i)
              if (row.getString("status") == "prepared" &&
                  FoundationDebugIdentityRegistry.canonical(row.getJSONObject("identity")) ==
                      FoundationDebugIdentityRegistry.canonical(expected)) {
                val sessions = row.getJSONObject("payload").getJSONArray("sessions")
                for (j in 0 until sessions.length()) {
                  val session = sessions.getJSONObject(j)
                  val owner = session.getJSONObject("owner")
                  if (owner.getString("moduleId") == moduleId &&
                      owner.getString("sessionId") == sessionId)
                      matches.add(session)
                }
              }
            }
            check(matches.size == 1) { "E_DEBUG_OWNER_UNAVAILABLE" }
            val session = matches.single()
            val realm =
                if (session.isNull("executionRealmId")) session.getString("creatorRealmId")
                else session.getString("executionRealmId")
            check(realm == scope.fence.realmId) { "E_STALE_FENCE" }
          })

  fun inspectNetworkHead(installation: String): String? =
      inspectEmbeddedHead(installation, "network")

  fun inspectDebugHead(installation: String): String? = inspectEmbeddedHead(installation, "debug")

  private fun inspectEmbeddedHead(installation: String, domain: String): String? {
    check(domain in setOf("debug", "network")) { "E_INVALID_REQUEST" }
    check(installation.matches(Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}"))) { "E_INVALID_REQUEST" }
    val boot = FoundationBootLedger.snapshot(context).getString("bootId")
    return FoundationBootLedger.withSessionGate(context, boot) {
      store.locked {
        val owner = FoundationSessionAttachV3.forBusiness(context, store)
        check(!owner.inspectReadOnly()) { "E_RECOVERY_REQUIRED" }
        val value = store.attachV3Payload(store.attachV3Active())
        check(
            value.getJSONObject("state").getJSONObject("fence").getString("installation") ==
                installation) {
              "E_STALE_FENCE"
            }
        FoundationDebugIdentityRegistry.canonical(value.getJSONObject(domain + "Head"))
      }
    }
  }

  /**
   * Only native HTTP enqueue/result publication may run in this closure. The resource OS lock is
   * already held. Credentials never enter Scope or JS.
   */
  fun <T> withCurrentNetwork(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      moduleId: String,
      authentication: String,
      work: (ResourceSessionScopeV3, String?) -> T
  ): T {
    check(authentication in setOf("native-session", "none")) { "E_INVALID_REQUEST" }
    check(
        authentication != "native-session" ||
            !FoundationSessionHost.configuration().anonymousOnly) {
          "E_AUTHENTICATION_PROVIDER_REQUIRED"
        }
    var authorization: String? = null
    return authorized(
        ResourceAuthorizationKindV3.CURRENT,
        identity,
        fence,
        null,
        work = { scope -> work(scope, authorization) },
        beforeWork = { scope, value ->
          scope.requireCurrentProducer("network", moduleId)
          check(!store.attachV3NetworkLegacyRetired(value, this.identity(identity))) {
            "E_IDENTITY_RETIRED"
          }
          if (authentication == "native-session") {
            val state = value.getJSONObject("state")
            val credential = value.optJSONObject("credentials")
            check(
                state.getString("phase") == "authenticated" &&
                    identity.accountId != null &&
                    credential != null &&
                    credential.getLong("expiresAt") > System.currentTimeMillis()) {
                  "E_AUTH_REQUIRED"
                }
            authorization = "Bearer " + credential!!.getString("accessToken")
          }
        })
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
