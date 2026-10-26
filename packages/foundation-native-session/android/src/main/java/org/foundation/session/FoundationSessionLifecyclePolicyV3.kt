package org.foundation.session

import org.json.JSONArray
import org.json.JSONObject

/**
 * A1 authority policy only. No React methods, provider capabilities, migration, physical cleanup or
 * official Session entry point is installed by this class. Callers must hold the native resource ->
 * Boot -> Session locks and provide authenticated fresh state. JSON supplied by JS is never a
 * native ledger.
 */
internal class FoundationSessionLifecyclePolicyV3(
    private val appId: String,
    private val installation: String,
    budget: JSONObject
) {
  class Rejected(val code: String) : IllegalArgumentException(code)

  data class Identity(
      val installation: String,
      val appId: String,
      val environment: String,
      val accountId: String?,
      val generation: Long
  )

  data class Fence(
      val installation: String,
      val bootId: String,
      val realmId: String,
      val environment: String,
      val generation: Long,
      val revision: Long
  )

  data class Public(
      val fence: Fence,
      val accountId: String?,
      val phase: String,
      val cleanupPending: Boolean,
      val expiresAt: Long?
  )

  data class Coverage(val coverageId: String, val startGeneration: Long, val retiredThrough: Long)

  data class Record(val identity: Identity, val status: String)

  /**
   * Native domain adapter constructs this after full payload/resource validation and reference
   * reconciliation under its OS lock. Not a bridge request.
   */
  data class Inventory(val coverage: Coverage, val records: List<Record>, val pins: List<Identity>)

  data class Compaction(
      val coverage: Coverage,
      val retained: List<Record>,
      val removed: List<Identity>
  )

  private val lifecycleLimit: Int
  private val domains = setOf("debug", "image", "storage", "network")
  private val environments = setOf("development", "staging", "production")

  init {
    id(appId)
    id(installation)
    exact(budget, setOf("lifecycleBytes"))
    val n = uint(budget.get("lifecycleBytes"))
    requirePolicy(n in 1..65536, "E_INVALID_REQUEST")
    lifecycleLimit = n.toInt()
  }

  private fun fail(code: String): Nothing = throw Rejected(code)

  private fun requirePolicy(value: Boolean, code: String = "E_INVALID_REQUEST") {
    if (!value) fail(code)
  }

  private fun exact(value: JSONObject, keys: Set<String>) {
    requirePolicy(value.keys().asSequence().toSet() == keys)
  }

  private fun obj(value: Any?): JSONObject = value as? JSONObject ?: fail("E_INVALID_REQUEST")

  private fun arr(value: Any?): JSONArray = value as? JSONArray ?: fail("E_INVALID_REQUEST")

  private fun text(value: Any?): String = value as? String ?: fail("E_INVALID_REQUEST")

  private fun bool(value: Any?): Boolean = value as? Boolean ?: fail("E_INVALID_REQUEST")

  private fun nullable(value: Any?): Boolean = value == null || value === JSONObject.NULL

  private fun id(value: Any?): String {
    val s = text(value)
    requirePolicy(s.matches(Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}")))
    return s
  }

  private fun digest(value: Any?): String {
    val s = text(value)
    requirePolicy(s.matches(Regex("[a-f0-9]{64}")))
    return s
  }

  private fun integer(value: Any?, minimum: Long): Long {
    requirePolicy(value is Number)
    val d = (value as Number).toDouble()
    requirePolicy(
        d.isFinite() && d % 1.0 == 0.0 && d >= minimum.toDouble() && d <= 9007199254740991.0)
    return d.toLong()
  }

  private fun uint(value: Any?) = integer(value, 0)

  private fun environment(value: Any?): String =
      id(value).also { requirePolicy(it in environments) }

  private fun scope(identity: Identity) {
    id(identity.installation)
    id(identity.appId)
    environment(identity.environment)
    if (identity.accountId != null) id(identity.accountId)
    requirePolicy(identity.generation in 0..9007199254740991L)
    requirePolicy(identity.appId == appId && identity.installation == installation, "E_STALE_FENCE")
  }

  fun identity(value: JSONObject): Identity {
    exact(value, setOf("installation", "appId", "environment", "accountId", "generation"))
    return Identity(
            id(value.get("installation")),
            id(value.get("appId")),
            environment(value.get("environment")),
            if (nullable(value.get("accountId"))) null else id(value.get("accountId")),
            uint(value.get("generation")))
        .also { scope(it) }
  }

  fun fence(value: JSONObject): Fence {
    exact(
        value, setOf("installation", "bootId", "realmId", "environment", "generation", "revision"))
    return Fence(
            id(value.get("installation")),
            id(value.get("bootId")),
            id(value.get("realmId")),
            environment(value.get("environment")),
            uint(value.get("generation")),
            uint(value.get("revision")))
        .also { requirePolicy(it.installation == installation, "E_STALE_FENCE") }
  }

  fun publicState(value: JSONObject): Public {
    exact(value, setOf("fence", "accountId", "phase", "cleanupPending", "expiresAt"))
    val p =
        Public(
            fence(obj(value.get("fence"))),
            if (nullable(value.get("accountId"))) null else id(value.get("accountId")),
            text(value.get("phase")),
            bool(value.get("cleanupPending")),
            if (nullable(value.get("expiresAt"))) null else uint(value.get("expiresAt")))
    requirePolicy(p.phase in setOf("anonymous", "authenticated", "transitioning", "blocked"))
    if (p.phase == "authenticated")
        requirePolicy(p.accountId != null && p.expiresAt != null && !p.cleanupPending)
    else requirePolicy(p.accountId == null && p.expiresAt == null)
    if (p.phase == "anonymous") requirePolicy(!p.cleanupPending)
    return p
  }

  private fun identity(p: Public) =
      Identity(installation, appId, p.fence.environment, p.accountId, p.fence.generation)

  private fun fresh(raw: Any?, state: Public) {
    requirePolicy(fence(obj(raw)) == state.fence, "E_STALE_FENCE")
  }

  private fun protocol(value: JSONObject) {
    requirePolicy(uint(value.get("protocolVersion")) == 3L)
  }

  private fun transition(value: JSONObject, state: Public, freshOwner: Boolean = true): JSONObject {
    exact(
        value,
        setOf(
            "kind",
            "ticket",
            "ownerBoot",
            "ownerRealm",
            "cleanupPrevious",
            "acknowledged",
            "intent"))
    requirePolicy(text(value.get("kind")) == "transition")
    id(value.get("ticket"))
    bool(value.get("acknowledged"))
    requirePolicy(
        text(value.get("intent")) in setOf("restore", "switch", "logout", "expire", "revoke"))
    val boot = id(value.get("ownerBoot"))
    val realm = id(value.get("ownerRealm"))
    if (freshOwner)
        requirePolicy(boot == state.fence.bootId && realm == state.fence.realmId, "E_STALE_FENCE")
    val previous = publicState(obj(value.get("cleanupPrevious")))
    requirePolicy(
        previous.fence.environment == state.fence.environment &&
            previous.fence.generation < state.fence.generation,
        "E_CANDIDATE_MISMATCH")
    return value
  }

  fun current(
      request: JSONObject,
      state: JSONObject,
      now: Long,
      lifecycle: JSONObject,
      pending: JSONObject? = null
  ): Identity {
    validateAuthority(lifecycle, state, pending)
    exact(request, setOf("protocolVersion", "identity", "fence"))
    protocol(request)
    val p = publicState(state)
    fresh(request.get("fence"), p)
    val target = identity(obj(request.get("identity")))
    requirePolicy(target == identity(p), "E_STALE_FENCE")
    requirePolicy(
        p.phase in setOf("anonymous", "authenticated") && !p.cleanupPending, "E_CLEANUP_REQUIRED")
    requirePolicy(now >= 0 && now <= 9007199254740991L)
    requirePolicy(p.expiresAt == null || p.expiresAt > now, "E_STALE_FENCE")
    return target
  }

  /** Validates the pre-authorization target; it does not make it active. */
  fun candidateContext(
      request: JSONObject,
      state: JSONObject,
      pending: JSONObject,
      lifecycle: JSONObject
  ): Identity {
    validateAuthority(lifecycle, state, pending)
    exact(request, setOf("protocolVersion", "identity", "currentFence", "transitionTicket"))
    protocol(request)
    val p = publicState(state)
    fresh(request.get("currentFence"), p)
    val t = transition(pending, p)
    requirePolicy(
        p.phase == "transitioning" && !p.cleanupPending && bool(t.get("acknowledged")),
        "E_CLEANUP_REQUIRED")
    requirePolicy(
        id(request.get("transitionTicket")) == id(t.get("ticket")), "E_CANDIDATE_MISMATCH")
    val target = identity(obj(request.get("identity")))
    requirePolicy(
        target.environment == p.fence.environment && target.generation == p.fence.generation,
        "E_CANDIDATE_MISMATCH")
    if (text(t.get("intent")) in setOf("logout", "expire", "revoke"))
        requirePolicy(target.accountId == null, "E_CANDIDATE_MISMATCH")
    return target
  }

  /**
   * Admitting a candidate requires the exact native authorization slot created by prepareCandidate.
   * Credential commitment generation/comparison belongs to that native keyed producer; this A1
   * class does not manufacture it.
   */
  fun candidate(
      request: JSONObject,
      state: JSONObject,
      pending: JSONObject,
      lifecycle: JSONObject
  ): Identity {
    val target = candidateContext(request, state, pending, lifecycle)
    requirePolicy(!nullable(lifecycle.get("candidateAuthorization")), "E_CANDIDATE_MISMATCH")
    val authorization = obj(lifecycle.get("candidateAuthorization"))
    requirePolicy(
        id(authorization.get("ticket")) == id(request.get("transitionTicket")) &&
            identity(obj(authorization.get("identity"))) == target,
        "E_CANDIDATE_MISMATCH")
    return target
  }

  fun pendingCleanup(
      request: JSONObject,
      state: JSONObject,
      pending: JSONObject,
      lifecycle: JSONObject
  ): Identity {
    validateAuthority(lifecycle, state, pending)
    exact(request, setOf("protocolVersion", "previousIdentity", "currentFence", "cleanupTicket"))
    protocol(request)
    val p = publicState(state)
    fresh(request.get("currentFence"), p)
    val t = transition(pending, p)
    requirePolicy(
        p.phase in setOf("transitioning", "blocked") &&
            p.cleanupPending &&
            !bool(t.get("acknowledged")),
        "E_CLEANUP_REQUIRED")
    val target = identity(obj(request.get("previousIdentity")))
    requirePolicy(
        id(request.get("cleanupTicket")) == id(t.get("ticket")) &&
            target == identity(publicState(obj(t.get("cleanupPrevious")))),
        "E_CANDIDATE_MISMATCH")
    return target
  }

  fun coverage(value: JSONObject): Coverage {
    exact(value, setOf("coverageId", "startGeneration", "retiredThrough"))
    val c =
        Coverage(
            id(value.get("coverageId")),
            uint(value.get("startGeneration")),
            integer(value.get("retiredThrough"), -1))
    requirePolicy(c.retiredThrough >= c.startGeneration - 1)
    return c
  }

  private fun enrollment(value: JSONObject, currentGeneration: Long, currentEnvironment: String) {
    requirePolicy(value.keys().asSequence().all { it in domains })
    val coverageIds = mutableSetOf<String>()
    value.keys().forEach { k ->
      val e = obj(value.get(k))
      exact(e, setOf("coverageId", "environment", "startGeneration"))
      requirePolicy(coverageIds.add(id(e.get("coverageId"))))
      requirePolicy(environment(e.get("environment")) == currentEnvironment)
      requirePolicy(uint(e.get("startGeneration")) <= currentGeneration)
    }
  }

  private fun confirmation(value: JSONObject) {
    exact(value, setOf("coverageId", "headRevision", "basis"))
    id(value.get("coverageId"))
    uint(value.get("headRevision"))
    requirePolicy(text(value.get("basis")) in setOf("physical", "covered-empty", "retired-range"))
  }

  fun validateLifecycle(value: JSONObject, state: JSONObject) {
    exact(
        value,
        setOf(
            "formatVersion",
            "producerClosedThrough",
            "enrollment",
            "candidates",
            "candidateAuthorization",
            "cleanupConfirmation",
            "migration"))
    requirePolicy(uint(value.get("formatVersion")) == 3L)
    requirePolicy(
        value.toString().toByteArray(Charsets.UTF_8).size <= lifecycleLimit,
        "E_IDENTITY_METADATA_CAPACITY")
    val p = publicState(state)
    val closed = integer(value.get("producerClosedThrough"), -1)
    requirePolicy(closed < p.fence.generation)
    // A1 deliberately does not enroll an environment switch. Future adapters
    // need an explicit cross-environment lifecycle transaction before that.
    enrollment(obj(value.get("enrollment")), p.fence.generation, p.fence.environment)
    val candidates = arr(value.get("candidates"))
    requirePolicy(candidates.length() <= 4, "E_IDENTITY_METADATA_CAPACITY")
    val tickets = mutableSetOf<String>()
    val generations = mutableSetOf<Long>()
    for (i in 0 until candidates.length()) {
      val c = obj(candidates.get(i))
      exact(c, setOf("ticket", "identity"))
      requirePolicy(tickets.add(id(c.get("ticket"))))
      val target = identity(obj(c.get("identity")))
      requirePolicy(
          target.environment == p.fence.environment &&
              target.generation <= p.fence.generation &&
              generations.add(target.generation))
    }
    if (!nullable(value.get("candidateAuthorization"))) {
      val a = obj(value.get("candidateAuthorization"))
      exact(a, setOf("ticket", "identity", "credentialCommitment", "admitted"))
      val ticket = id(a.get("ticket"))
      val target = identity(obj(a.get("identity")))
      requirePolicy(
          target.generation == p.fence.generation && target.environment == p.fence.environment,
          "E_CANDIDATE_MISMATCH")
      requirePolicy(p.phase == "transitioning" && !p.cleanupPending, "E_CANDIDATE_MISMATCH")
      requirePolicy(
          (0 until candidates.length()).any {
            val pin = obj(candidates.get(it))
            id(pin.get("ticket")) == ticket && identity(obj(pin.get("identity"))) == target
          },
          "E_CANDIDATE_MISMATCH")
      digest(a.get("credentialCommitment"))
      val admitted = obj(a.get("admitted"))
      requirePolicy(admitted.keys().asSequence().all { it in domains })
      val enroll = obj(value.get("enrollment"))
      admitted.keys().forEach { domain ->
        id(admitted.get(domain))
        requirePolicy(
            enroll.has(domain) &&
                id(obj(enroll.get(domain)).get("coverageId")) == admitted.get(domain) &&
                obj(enroll.get(domain)).get("environment") == p.fence.environment,
            "E_CANDIDATE_MISMATCH")
      }
    }
    if (!nullable(value.get("cleanupConfirmation"))) {
      val c = obj(value.get("cleanupConfirmation"))
      exact(c, setOf("ticket", "previous", "domains"))
      id(c.get("ticket"))
      val old = identity(obj(c.get("previous")))
      requirePolicy(old.generation < p.fence.generation && old.environment == p.fence.environment)
      val d = obj(c.get("domains"))
      requirePolicy(d.keys().asSequence().all { it in domains })
      d.keys().forEach { confirmation(obj(d.get(it))) }
    }
    // Asset/migration codecs are a later slice. Reject instead of accepting an
    // unchecked opaque object that might be mistaken for completed enrollment.
    requirePolicy(nullable(value.get("migration")), "E_LIFECYCLE_UNSUPPORTED")
  }

  /**
   * Full authenticated snapshot linkage, separate from the lifecycle codec. Every authorizer calls
   * this; pending is the native ledger object, not a JS supplied proof. Refresh keeps the same
   * active generation.
   */
  fun validateAuthority(value: JSONObject, state: JSONObject, pending: JSONObject?) =
      validateLinkedSnapshot(value, state, pending, true)

  /**
   * Read-only retained codec permits a prior boot/realm pending owner. It must only receive a
   * freshly authenticated native ledger, never a JS snapshot. It grants no producer, candidate,
   * cleanup, compaction or ACK authorization.
   */
  fun validateRetainedSnapshot(value: JSONObject, state: JSONObject, pending: JSONObject?) =
      validateLinkedSnapshot(value, state, pending, false)

  private fun validateLinkedSnapshot(
      value: JSONObject,
      state: JSONObject,
      pending: JSONObject?,
      freshOwner: Boolean
  ) {
    validateLifecycle(value, state)
    val p = publicState(state)
    if (pending == null) {
      requirePolicy(p.phase in setOf("anonymous", "authenticated") && !p.cleanupPending)
      requirePolicy(
          nullable(value.get("candidateAuthorization")) &&
              nullable(value.get("cleanupConfirmation")))
      return
    }
    if (pending.opt("kind") == "refresh") {
      exact(pending, setOf("kind", "ticket", "ownerBoot", "ownerRealm", "deadline"))
      id(pending.get("ticket"))
      uint(pending.get("deadline"))
      val boot = id(pending.get("ownerBoot"))
      val realm = id(pending.get("ownerRealm"))
      if (freshOwner)
          requirePolicy(boot == p.fence.bootId && realm == p.fence.realmId, "E_STALE_FENCE")
      requirePolicy(
          p.phase == "authenticated" &&
              !p.cleanupPending &&
              nullable(value.get("candidateAuthorization")) &&
              nullable(value.get("cleanupConfirmation")))
      return
    }
    val t = transition(pending, p, freshOwner)
    requirePolicy(p.phase in setOf("transitioning", "blocked"))
    requirePolicy(p.cleanupPending != bool(t.get("acknowledged")), "E_CLEANUP_REQUIRED")
    if (!nullable(value.get("candidateAuthorization"))) {
      val a = obj(value.get("candidateAuthorization"))
      requirePolicy(
          bool(t.get("acknowledged")) && id(a.get("ticket")) == id(t.get("ticket")),
          "E_CANDIDATE_MISMATCH")
      if (text(t.get("intent")) in setOf("logout", "expire", "revoke"))
          requirePolicy(identity(obj(a.get("identity"))).accountId == null, "E_CANDIDATE_MISMATCH")
    }
    if (!nullable(value.get("cleanupConfirmation"))) {
      val c = obj(value.get("cleanupConfirmation"))
      requirePolicy(
          id(c.get("ticket")) == id(t.get("ticket")) &&
              identity(obj(c.get("previous"))) ==
                  identity(publicState(obj(t.get("cleanupPrevious")))),
          "E_CLEANUP_REQUIRED")
    }
  }

  /**
   * Checks only native persisted confirmations; it accepts no JS domain array or domain receipts.
   * Actual domain completion writers arrive in A2/A3/A4.
   */
  fun acknowledge(
      request: JSONObject,
      state: JSONObject,
      pending: JSONObject,
      lifecycle: JSONObject
  ): Map<String, JSONObject> {
    exact(
        request,
        setOf(
            "protocolVersion",
            "previousIdentity",
            "currentFence",
            "cleanupTicket",
            "operationId",
            "query"))
    id(request.get("operationId"))
    val base =
        JSONObject(request.toString()).apply {
          remove("operationId")
          remove("query")
        }
    val previous = pendingCleanup(base, state, pending, lifecycle)
    validateLifecycle(lifecycle, state)
    requirePolicy(
        previous.generation <= integer(lifecycle.get("producerClosedThrough"), -1),
        "E_CLEANUP_REQUIRED")
    val q = obj(request.get("query"))
    exact(q, setOf("realmId", "cleanupTicket", "previousIdentity", "status", "mode"))
    requirePolicy(
        id(q.get("realmId")) == publicState(state).fence.realmId &&
            id(q.get("cleanupTicket")) == id(request.get("cleanupTicket")) &&
            identity(obj(q.get("previousIdentity"))) == previous &&
            text(q.get("status")) == "settled" &&
            text(q.get("mode")) in setOf("old-realm-settled", "cold-realm-absent"),
        "E_CLEANUP_REQUIRED")
    requirePolicy(!nullable(lifecycle.get("cleanupConfirmation")), "E_CLEANUP_REQUIRED")
    val c = obj(lifecycle.get("cleanupConfirmation"))
    requirePolicy(
        id(c.get("ticket")) == id(request.get("cleanupTicket")) &&
            identity(obj(c.get("previous"))) == previous,
        "E_CLEANUP_REQUIRED")
    val saved = obj(c.get("domains"))
    val enrolled = obj(lifecycle.get("enrollment"))
    requirePolicy(
        saved.keys().asSequence().toSet() == domains &&
            enrolled.keys().asSequence().toSet() == domains,
        "E_CLEANUP_REQUIRED")
    return domains.associateWith { domain ->
      val proof = obj(saved.get(domain))
      val e = obj(enrolled.get(domain))
      requirePolicy(
          id(proof.get("coverageId")) == id(e.get("coverageId")) &&
              environment(e.get("environment")) == previous.environment,
          "E_CLEANUP_REQUIRED")
      if (text(proof.get("basis")) != "physical")
          requirePolicy(previous.generation >= uint(e.get("startGeneration")), "E_CLEANUP_REQUIRED")
      JSONObject(proof.toString())
    }
  }

  /**
   * Called within begin/fail's same native candidate commit. It closes the actual before generation
   * even if pending.cleanupPrevious is much older.
   */
  fun closeBefore(
      lifecycle: JSONObject,
      beforeState: JSONObject,
      afterState: JSONObject,
      beforePending: JSONObject? = null
  ): JSONObject {
    validateRetainedSnapshot(lifecycle, beforeState, beforePending)
    val before = publicState(beforeState)
    val after = publicState(afterState)
    requirePolicy(
        before.fence.generation < 9007199254740991L &&
            after.fence.generation == before.fence.generation + 1 &&
            after.fence.revision > before.fence.revision &&
            before.fence.copy(
                generation = after.fence.generation, revision = after.fence.revision) ==
                after.fence,
        "E_STALE_FENCE")
    requirePolicy(
        after.phase in setOf("transitioning", "blocked") && after.cleanupPending,
        "E_CLEANUP_REQUIRED")
    val result =
        JSONObject(lifecycle.toString())
            .put("producerClosedThrough", before.fence.generation)
            .put("candidateAuthorization", JSONObject.NULL)
            .put("cleanupConfirmation", JSONObject.NULL)
    validateLifecycle(result, afterState)
    return result
  }

  /**
   * Historical range observation has no account/owner and cannot be passed to acknowledge.
   * Pre-enrollment legacy requires its exact retained mapping.
   */
  fun inspectRetired(
      request: JSONObject,
      lifecycle: JSONObject,
      state: JSONObject,
      pending: JSONObject?,
      coverage: Coverage
  ): JSONObject {
    validateAuthority(lifecycle, state, pending)
    exact(request, setOf("protocolVersion", "domain", "fence", "generation"))
    protocol(request)
    val p = publicState(state)
    fresh(request.get("fence"), p)
    val domain = text(request.get("domain"))
    requirePolicy(domain in domains)
    val enrolled = obj(lifecycle.get("enrollment"))
    requirePolicy(enrolled.has(domain), "E_MIGRATION_REQUIRED")
    val e = obj(enrolled.get(domain))
    requirePolicy(
        id(e.get("coverageId")) == coverage.coverageId &&
            uint(e.get("startGeneration")) == coverage.startGeneration &&
            environment(e.get("environment")) == p.fence.environment,
        "E_RECOVERY_REQUIRED")
    requirePolicy(
        coverage.startGeneration in 0..9007199254740991L &&
            coverage.retiredThrough >= coverage.startGeneration - 1 &&
            coverage.retiredThrough <= integer(lifecycle.get("producerClosedThrough"), -1),
        "E_RECOVERY_REQUIRED")
    val generation = uint(request.get("generation"))
    requirePolicy(
        generation >= coverage.startGeneration && generation <= coverage.retiredThrough,
        "E_HISTORY_PRUNED")
    return JSONObject(request.toString())
        .put("status", "retired-covered")
        .put("coverageId", coverage.coverageId)
        .put("startGeneration", coverage.startGeneration)
        .put("retiredThrough", coverage.retiredThrough)
  }

  /**
   * Coverage cannot invent knowledge before enrollment. Records are summaries of a validated native
   * inventory; no payload/resource I/O is performed here.
   */
  fun compact(
      request: JSONObject,
      lifecycle: JSONObject,
      state: JSONObject,
      pending: JSONObject?,
      inventory: Inventory
  ): Compaction {
    validateAuthority(lifecycle, state, pending)
    val p = publicState(state)
    val c = inventory.coverage
    exact(request, setOf("protocolVersion", "domain", "fence"))
    protocol(request)
    fresh(request.get("fence"), p)
    val domain = text(request.get("domain"))
    requirePolicy(domain in domains)
    val enrolled = obj(lifecycle.get("enrollment"))
    requirePolicy(enrolled.has(domain), "E_MIGRATION_REQUIRED")
    val e = obj(enrolled.get(domain))
    requirePolicy(
        id(e.get("coverageId")) == c.coverageId &&
            uint(e.get("startGeneration")) == c.startGeneration &&
            environment(e.get("environment")) == p.fence.environment,
        "E_RECOVERY_REQUIRED")
    id(c.coverageId)
    requirePolicy(
        c.startGeneration in 0..9007199254740991L &&
            c.retiredThrough >= c.startGeneration - 1 &&
            c.retiredThrough <= 9007199254740991L)
    // Full native heads separately bound live<=256 and legacy<=256. The adapter
    // validates its payload/reference bytes before constructing this inventory;
    // Root accepted the combined inventory and pin cap of 512. This does not
    // replace per-domain actual byte/reference budgets, still a later slice.
    requirePolicy(
        inventory.records.size <= 512 && inventory.pins.size <= 512, "E_IDENTITY_METADATA_CAPACITY")
    val keys = mutableSetOf<Identity>()
    val pins = mutableSetOf<Long>(p.fence.generation)
    fun validTarget(target: Identity) {
      scope(target)
      requirePolicy(
          target.environment == p.fence.environment && target.generation in 0..p.fence.generation)
    }
    fun pin(target: Identity) {
      validTarget(target)
      pins.add(target.generation)
    }
    inventory.pins.forEach { pin(it) }
    inventory.records.forEach { r ->
      validTarget(r.identity)
      requirePolicy(keys.add(r.identity) && r.status in setOf("prepared", "retiring", "completed"))
      if (r.status != "completed") pin(r.identity)
    }
    // Distinct accounts cannot share a generation. Session current and explicit
    // references always win over completed metadata at that generation.
    requirePolicy(
        inventory.records.map { it.identity.generation }.distinct().size == inventory.records.size)
    if (pending != null && pending.opt("kind") == "transition") {
      val t = transition(pending, p)
      pin(identity(publicState(obj(t.get("cleanupPrevious")))))
    }
    val candidates = arr(lifecycle.get("candidates"))
    for (i in 0 until candidates.length()) {
      val target = identity(obj(obj(candidates.get(i)).get("identity")))
      if (target.environment == p.fence.environment) pin(target)
    }
    if (!nullable(lifecycle.get("candidateAuthorization")))
        pin(identity(obj(obj(lifecycle.get("candidateAuthorization")).get("identity"))))
    if (!nullable(lifecycle.get("cleanupConfirmation")))
        pin(identity(obj(obj(lifecycle.get("cleanupConfirmation")).get("previous"))))
    val closed = integer(lifecycle.get("producerClosedThrough"), -1)
    requirePolicy(c.retiredThrough <= closed, "E_RECOVERY_REQUIRED")
    requirePolicy(
        pins.none { it >= c.startGeneration && it <= c.retiredThrough }, "E_RECOVERY_REQUIRED")
    // <E legacy mappings remain exact and retained, but cannot make a claim
    // about E..R. A cross-generation legacy reference must explicitly pin its
    // >=E target in the trusted native inventory, not hide behind its old owner.
    val first = pins.filter { it >= c.startGeneration }.minOrNull()
    val through = if (first == null) closed else minOf(closed, first - 1)
    val next = maxOf(c.retiredThrough, through)
    val removed =
        inventory.records.filter {
          it.identity.generation >= c.startGeneration && it.identity.generation <= next
        }
    requirePolicy(removed.all { it.status == "completed" }, "E_RECOVERY_REQUIRED")
    return Compaction(
        c.copy(retiredThrough = next),
        inventory.records.filterNot { it in removed },
        removed.map { it.identity })
  }
}
