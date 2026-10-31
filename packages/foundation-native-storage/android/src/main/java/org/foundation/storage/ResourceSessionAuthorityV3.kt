package org.foundation.storage

import java.util.Collections

/** Native-only cross-domain authority. No credentials or arbitrary signing key cross this API. */
data class ResourceIdentityV3(
    val installation: String,
    val appId: String,
    val environment: String,
    val accountId: String?,
    val generation: Long,
) {
  init {
    resourceIdV3(installation)
    resourceIdV3(appId)
    require(environment in RESOURCE_ENVIRONMENTS_V3)
    accountId?.let(::resourceIdV3)
    resourceUIntV3(generation)
  }
}

data class ResourceFenceV3(
    val installation: String,
    val bootId: String,
    val realmId: String,
    val environment: String,
    val generation: Long,
    val revision: Long,
) {
  init {
    resourceIdV3(installation)
    resourceIdV3(bootId)
    resourceIdV3(realmId)
    require(environment in RESOURCE_ENVIRONMENTS_V3)
    resourceUIntV3(generation)
    resourceUIntV3(revision)
  }
}

data class ResourceEnrollmentV3(
    val coverageId: String,
    val environment: String,
    val startGeneration: Long
) {
  init {
    resourceIdV3(coverageId)
    require(environment in RESOURCE_ENVIRONMENTS_V3)
    resourceUIntV3(startGeneration)
  }
}

data class StorageLeaseBindingV3(
    val identity: ResourceIdentityV3,
    val moduleId: String,
    val accountEpoch: String,
    val bootId: String,
    val realmId: String,
) {
  val formatVersion: Int
    get() = 1

  val purpose: String
    get() = "storage-lease-v3"

  init {
    resourceModuleV3(moduleId)
    resourceIdV3(accountEpoch)
    resourceIdV3(bootId)
    resourceIdV3(realmId)
  }
}

data class ResourceNativeConfirmationV3(
    val coverageId: String,
    val headRevision: Long,
    val basis: String
) {
  init {
    resourceIdV3(coverageId)
    resourceUIntV3(headRevision)
    require(basis in setOf("physical", "covered-empty", "retired-range"))
  }
}

/** Implemented by Session's typed WAL writer; never by a JS callback. */
interface ResourceSessionPublicationV3 {
  fun readEmbeddedDomainHead(domain: String): String = error("E_RESOURCE_EMBEDDED_UNAVAILABLE")

  fun applyEmbeddedDomainCommand(domain: String, commandJSON: String): String =
      error("E_RESOURCE_EMBEDDED_UNAVAILABLE")

  fun recordEnrollment(domain: String, durableHeadJSON: String)

  fun recordAdmission(domain: String, durableHeadJSON: String)

  fun recordCleanupConfirmation(domain: String, durableHeadJSON: String, basis: String)

  fun cachedCleanupConfirmation(domain: String): ResourceNativeConfirmationV3?
}

/**
 * Each implementation owns its real resource OS lock and calls the authority inside it, then
 * publishes the durable/read-back head within that callback.
 */
interface ResourceDomainOwnerV3 {
  val domain: String

  fun inspectHead(installation: String): String?

  fun enrollCurrent(identity: ResourceIdentityV3, fence: ResourceFenceV3)

  fun admitCandidate(
      identity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      transitionTicket: String
  )

  fun closeAndConfirm(
      previousIdentity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      cleanupTicket: String
  )
}

enum class ResourceAuthorizationKindV3 {
  ENROLLMENT,
  CURRENT,
  CANDIDATE,
  CLEANUP,
  OBSERVATION
}

/**
 * Implemented by NativeSession, configured by a compiled host before first use. A resource OS lock
 * is already held; implementations then acquire Boot -> Session. The callback is synchronous,
 * exactly once, and cannot escape the locked transaction. ENROLLMENT is a separate native lifecycle
 * operation; it does not grant a producer.
 */
interface ResourceSessionAuthorityV3 {
  fun <T> withObservation(fence: ResourceFenceV3, work: (ResourceSessionScopeV3) -> T): T

  fun <T> withEnrollment(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      work: (ResourceSessionScopeV3) -> T
  ): T

  fun <T> withCurrent(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      work: (ResourceSessionScopeV3) -> T
  ): T

  fun <T> withCandidate(
      identity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      transitionTicket: String,
      work: (ResourceSessionScopeV3) -> T
  ): T

  fun <T> withCleanup(
      previousIdentity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      cleanupTicket: String,
      work: (ResourceSessionScopeV3) -> T
  ): T
}

/**
 * A dynamically scoped observation of an already validated native Session. Session must validate
 * its real ledger, pending ticket, domain heads and native module manifest before constructing this
 * scope. A caller boolean is insufficient.
 */
class ResourceSessionScopeV3
private constructor(
    val kind: ResourceAuthorizationKindV3,
    val identity: ResourceIdentityV3,
    val fence: ResourceFenceV3,
    val ticket: String?,
    val producerClosedThrough: Long,
    enrollments: Map<String, ResourceEnrollmentV3>,
    private val authorizeModule: (String) -> Unit,
    private val leaseMinter: (StorageLeaseBindingV3) -> String,
    private val enrollmentRecorder: (String, String) -> Unit,
    private val publication: ResourceSessionPublicationV3?,
    retainedPins: List<ResourceIdentityV3>?,
) {
  private val thread = Thread.currentThread()
  private var active = true
  private var recordedEnrollment = false
  private var recordedAdmission = false
  private var recordedCleanup = false
  private val enrollmentSnapshot = Collections.unmodifiableMap(HashMap(enrollments))
  private val pinSnapshot = retainedPins?.let { Collections.unmodifiableList(ArrayList(it)) }
  val retainedPins: List<ResourceIdentityV3>
    get() {
      assertActive()
      return checkNotNull(pinSnapshot) { "E_RESOURCE_PINS_UNAVAILABLE" }
    }

  init {
    require(
        identity.installation == fence.installation && identity.environment == fence.environment)
    require(producerClosedThrough in -1..RESOURCE_MAX_V3)
    if (pinSnapshot != null)
        require(
            pinSnapshot.size <= 512 &&
                pinSnapshot.distinct().size == pinSnapshot.size &&
                identity in pinSnapshot &&
                pinSnapshot.all {
                  it.installation == identity.installation && it.appId == identity.appId
                }) {
              "E_RESOURCE_PINS"
            }
    require(enrollments.keys.all { it in RESOURCE_DOMAINS_V3 })
    require(enrollments.values.all { it.environment == identity.environment })
    if (kind == ResourceAuthorizationKindV3.CLEANUP) require(identity.generation < fence.generation)
    else require(identity.generation == fence.generation)
    if (kind in setOf(ResourceAuthorizationKindV3.CANDIDATE, ResourceAuthorizationKindV3.CLEANUP))
        resourceIdV3(requireNotNull(ticket))
    else require(ticket == null)
  }

  fun assertActive() {
    check(active && Thread.currentThread() === thread) { "E_RESOURCE_AUTHORITY_EXPIRED" }
  }

  fun enrollment(domain: String): ResourceEnrollmentV3? {
    assertActive()
    require(domain in RESOURCE_DOMAINS_V3)
    return enrollmentSnapshot[domain]
  }

  fun requireCurrentProducer(domain: String, moduleId: String) {
    assertActive()
    require(kind == ResourceAuthorizationKindV3.CURRENT) { "E_RESOURCE_NOT_CURRENT" }
    require(enrollmentSnapshot.keys == RESOURCE_DOMAINS_V3) { "E_LIFECYCLE_NOT_READY" }
    val coverage = requireNotNull(enrollment(domain)) { "E_DOMAIN_NOT_ENROLLED" }
    require(
        identity.generation >= coverage.startGeneration &&
            identity.generation > producerClosedThrough) {
          "E_RESOURCE_RETIRED"
        }
    resourceModuleV3(moduleId)
    authorizeModule(moduleId)
    assertActive()
  }

  /**
   * Native producer calls only after its sealed head is durable and read back. NativeSession
   * independently validates the complete head and writes its own typed enrollment WAL while the
   * resource -> Boot -> Session locks are held.
   */
  fun recordEnrollment(domain: String, durableHead: String) {
    assertActive()
    check(kind == ResourceAuthorizationKindV3.ENROLLMENT && !recordedEnrollment) {
      "E_RESOURCE_ENROLLMENT_CALLBACK"
    }
    require(domain in RESOURCE_DOMAINS_V3)
    val parsed = FoundationResourceJsonV3.parse(FoundationResourceJsonV3.utf8(durableHead))
    require(
        parsed is org.json.JSONObject &&
            parsed.get("domain") == domain &&
            parsed.get("appId") == identity.appId &&
            parsed.get("installation") == identity.installation) {
          "E_RESOURCE_ENROLLMENT_HEAD"
        }
    recordedEnrollment = true
    if (publication != null) publication.recordEnrollment(domain, durableHead)
    else enrollmentRecorder(domain, durableHead)
    assertActive()
  }

  private fun publicationHead(domain: String, durableHead: String) {
    assertActive()
    require(domain in RESOURCE_DOMAINS_V3)
    val head = FoundationResourceJsonV3.parse(FoundationResourceJsonV3.utf8(durableHead))
    require(
        head is org.json.JSONObject &&
            head.get("domain") == domain &&
            head.get("appId") == identity.appId &&
            head.get("installation") == identity.installation) {
          "E_RESOURCE_PUBLICATION_HEAD"
        }
  }

  fun recordAdmission(domain: String, durableHead: String) {
    publicationHead(domain, durableHead)
    check(kind == ResourceAuthorizationKindV3.CANDIDATE && !recordedAdmission) {
      "E_RESOURCE_ADMISSION_CALLBACK"
    }
    recordedAdmission = true
    checkNotNull(publication) { "E_RESOURCE_PUBLICATION_UNAVAILABLE" }
        .recordAdmission(domain, durableHead)
    assertActive()
  }

  fun recordCleanupConfirmation(domain: String, durableHead: String, basis: String) {
    publicationHead(domain, durableHead)
    check(kind == ResourceAuthorizationKindV3.CLEANUP && !recordedCleanup) {
      "E_RESOURCE_CLEANUP_CALLBACK"
    }
    require(basis in setOf("physical", "covered-empty", "retired-range"))
    recordedCleanup = true
    checkNotNull(publication) { "E_RESOURCE_PUBLICATION_UNAVAILABLE" }
        .recordCleanupConfirmation(domain, durableHead, basis)
    assertActive()
  }

  fun cachedCleanupConfirmation(domain: String): ResourceNativeConfirmationV3? {
    assertActive()
    check(kind == ResourceAuthorizationKindV3.CLEANUP)
    require(domain in RESOURCE_DOMAINS_V3)
    return checkNotNull(publication) { "E_RESOURCE_PUBLICATION_UNAVAILABLE" }
        .cachedCleanupConfirmation(domain)
        .also { assertActive() }
  }

  /**
   * Native-only fixed commands. Session's typed reducer validates command kind against this exact
   * scope and persists through its own protected WAL.
   */
  fun readEmbeddedDomainHead(domain: String): String {
    assertActive()
    require(domain in setOf("debug", "network"))
    val result =
        checkNotNull(publication) { "E_RESOURCE_PUBLICATION_UNAVAILABLE" }
            .readEmbeddedDomainHead(domain)
    publicationHead(domain, result)
    return result
  }

  fun applyEmbeddedDomainCommand(domain: String, commandJSON: String): String {
    assertActive()
    require(domain in setOf("debug", "network"))
    val command = FoundationResourceJsonV3.parse(FoundationResourceJsonV3.utf8(commandJSON))
    require(command is org.json.JSONObject && command.get("kind") is String) {
      "E_RESOURCE_EMBEDDED_COMMAND"
    }
    val result =
        checkNotNull(publication) { "E_RESOURCE_PUBLICATION_UNAVAILABLE" }
            .applyEmbeddedDomainCommand(domain, commandJSON)
    publicationHead(domain, result)
    return result
  }

  fun mintStorageLease(moduleId: String, accountEpoch: String): String {
    requireCurrentProducer("storage", moduleId)
    val binding =
        StorageLeaseBindingV3(identity, moduleId, accountEpoch, fence.bootId, fence.realmId)
    return leaseMinter(binding).also {
      resourceIdV3(it)
      assertActive()
    }
  }

  companion object {
    /**
     * Session calls this INSIDE its existing locks, after real authorization. Resource owners
     * independently check the captured request and callback lifetime.
     */
    @JvmStatic
    fun <T> runAuthorized(
        kind: ResourceAuthorizationKindV3,
        identity: ResourceIdentityV3,
        fence: ResourceFenceV3,
        ticket: String?,
        producerClosedThrough: Long,
        enrollments: Map<String, ResourceEnrollmentV3>,
        authorizeModule: (String) -> Unit,
        leaseMinter: (StorageLeaseBindingV3) -> String,
        enrollmentRecorder: (String, String) -> Unit = { _, _ ->
          error("E_RESOURCE_ENROLLMENT_UNAVAILABLE")
        },
        publication: ResourceSessionPublicationV3? = null,
        retainedPins: List<ResourceIdentityV3>? = null,
        work: (ResourceSessionScopeV3) -> T,
    ): T {
      val scope =
          ResourceSessionScopeV3(
              kind,
              identity,
              fence,
              ticket,
              producerClosedThrough,
              enrollments,
              authorizeModule,
              leaseMinter,
              enrollmentRecorder,
              publication,
              retainedPins)
      try {
        return work(scope)
      } finally {
        scope.active = false
      }
    }
  }
}

const val RESOURCE_MAX_V3: Long = 9007199254740991L
val RESOURCE_ENVIRONMENTS_V3: Set<String> =
    Collections.unmodifiableSet(setOf("development", "staging", "production"))
val RESOURCE_DOMAINS_V3: Set<String> =
    Collections.unmodifiableSet(setOf("debug", "image", "storage", "network"))

fun resourceUIntV3(value: Long) {
  require(value in 0..RESOURCE_MAX_V3) { "E_RESOURCE_NUMBER" }
}

fun resourceIdV3(value: String) {
  require(value.matches(Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}"))) { "E_RESOURCE_ID" }
}

fun resourceModuleV3(value: String) {
  require(value.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,255}"))) { "E_RESOURCE_MODULE" }
}
