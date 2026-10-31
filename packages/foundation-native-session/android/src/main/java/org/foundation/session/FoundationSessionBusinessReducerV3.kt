package org.foundation.session

import java.security.MessageDigest
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/**
 * Business transitions over authenticated V3 payloads. The owner must hold the actual Boot/Session
 * locks and commit the returned payload through ordinary WAL. This reducer never invents resource
 * confirmations or accepts a JS cleanup ACK.
 */
internal class FoundationSessionBusinessReducerV3(
    private val app: String,
    private val installation: String,
    private val allocateTicket: () -> String = { UUID.randomUUID().toString() },
) {
  companion object {
    private val digestPattern = Regex("[a-f0-9]{64}")
    private val idPattern = Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}")
    private val credentialCommitmentPattern = Regex("[0-9a-f]{64}")
  }

  data class Result(val payload: JSONObject, val reply: JSONObject, val changed: Boolean)

  private val policy =
      FoundationSessionLifecyclePolicyV3(
          app, installation, JSONObject().put("lifecycleBytes", 65536))

  private fun uint(value: Any, minimum: Long = 0): Long {
    requireNative(value is Number)
    val number =
        try {
          java.math.BigDecimal(value.toString())
        } catch (_: Exception) {
          reject("E_INVALID_REQUEST")
        }
    requireNative(
        number.stripTrailingZeros().scale() <= 0 &&
            number >= java.math.BigDecimal.valueOf(minimum) &&
            number <= java.math.BigDecimal.valueOf(9007199254740991L))
    return number.longValueExact()
  }

  private fun copy(value: JSONObject) = JSONObject(value.toString())

  private fun reject(code: String): Nothing =
      throw FoundationSessionLifecyclePolicyV3.Rejected(code)

  private fun requireNative(value: Boolean, code: String = "E_INVALID_REQUEST") {
    if (!value) reject(code)
  }

  private fun objectKeys(value: JSONObject) = value.keys().asSequence().toSet()

  private fun hash(value: JSONObject) =
      MessageDigest.getInstance("SHA-256")
          .digest(FoundationDebugIdentityRegistry.canonical(value).toByteArray(Charsets.UTF_8))
          .joinToString("") { "%02x".format(it) }

  private fun same(a: JSONObject, b: JSONObject) =
      FoundationDebugIdentityRegistry.canonical(a) == FoundationDebugIdentityRegistry.canonical(b)

  /** Produces only bounded, native-validated enrollment facts, not a JS proof. */
  fun enrollmentFact(source: JSONObject, domain: String, head: JSONObject): JSONObject =
      enrollmentFactAt(source, domain, head, System.currentTimeMillis())

  /** Embedded replay uses only the admitted time already sealed in its typed WAL fact. */
  internal fun enrollmentFactAt(
      source: JSONObject,
      domain: String,
      head: JSONObject,
      admittedAt: Long
  ): JSONObject {
    FoundationSessionPayloadCodecV3.validate(source, app, installation)
    requireNative(domain in setOf("debug", "image", "storage", "network"))
    uint(admittedAt, 1)
    val state = source.getJSONObject("state")
    val fence = state.getJSONObject("fence")
    val life = copy(source.getJSONObject("lifecycle"))
    life.put(
        "producerClosedThrough",
        maxOf(life.getLong("producerClosedThrough"), fence.getLong("generation") - 1))
    val coverage = head.getJSONObject("environments").getJSONObject(fence.getString("environment"))
    val enrollment =
        JSONObject()
            .put("coverageId", coverage.getString("coverageId"))
            .put("environment", fence.getString("environment"))
            .put("startGeneration", coverage.getLong("startGeneration"))
    requireNative(enrollment.getLong("startGeneration") <= fence.getLong("generation"))
    life.getJSONObject("enrollment").put(domain, enrollment)
    FoundationSessionPayloadCodecV3.validateDomainHead(head, domain, app, installation, life, state)
    return JSONObject()
        .put("protocolVersion", 3)
        .put("kind", "native-enrollment")
        .put("domain", domain)
        .put("fence", copy(fence))
        .put("enrollment", enrollment)
        .put("headDigest", hash(head))
        .put("headRevision", head.getLong("revision"))
        .put("admittedAt", admittedAt)
        .also {
          if (domain in setOf("debug", "network")) it.put("head", copy(head))
        }
  }

  /**
   * Used only for a protected witness produced by enrollmentFact under the actual resource -> Boot
   * -> Session callback after durable head readback.
   */
  fun applyEnrollmentFact(source: JSONObject, fact: JSONObject): Result {
    FoundationSessionPayloadCodecV3.validate(source, app, installation)
    val expectedKeys =
        setOf(
            "protocolVersion",
            "kind",
            "domain",
            "fence",
            "enrollment",
            "headDigest",
            "headRevision",
            "admittedAt") +
            if (fact.optString("domain") in setOf("debug", "network")) setOf("head") else emptySet()
    requireNative(objectKeys(fact) == expectedKeys)
    requireNative(
        uint(fact.get("protocolVersion")) == 3L && fact.getString("kind") == "native-enrollment")
    val domain = fact.getString("domain")
    requireNative(domain in setOf("debug", "image", "storage", "network"))
    requireNative(fact.getString("headDigest").matches(digestPattern))
    uint(fact.get("headRevision"))
    uint(fact.get("admittedAt"), 1)
    val state = source.getJSONObject("state")
    val beforeFence = state.getJSONObject("fence")
    requireNative(same(beforeFence, fact.getJSONObject("fence")), "E_STALE_FENCE")
    val life = copy(source.getJSONObject("lifecycle"))
    val projection = copy(life).put("migration", JSONObject.NULL)
    val identity =
        JSONObject()
            .put("installation", installation)
            .put("appId", app)
            .put("environment", beforeFence.getString("environment"))
            .put("accountId", state.get("accountId"))
            .put("generation", beforeFence.getLong("generation"))
    policy.validateRetainedSnapshot(projection, state, source.optJSONObject("pending"))
    val enrollment = fact.getJSONObject("enrollment")
    requireNative(objectKeys(enrollment) == setOf("coverageId", "environment", "startGeneration"))
    requireNative(enrollment.getString("coverageId").matches(idPattern))
    requireNative(enrollment.getString("environment") == beforeFence.getString("environment"))
    requireNative(uint(enrollment.get("startGeneration")) <= beforeFence.getLong("generation"))
    val existing = life.getJSONObject("enrollment").optJSONObject(domain)
    if (existing != null) {
      requireNative(same(existing, enrollment), "E_CANDIDATE_MISMATCH")
      return Result(copy(source), JSONObject(), false)
    }
    life.getJSONObject("enrollment").put(domain, copy(enrollment))
    life.put(
        "producerClosedThrough",
        maxOf(life.getLong("producerClosedThrough"), beforeFence.getLong("generation") - 1))
    val value = copy(source).put("lifecycle", life)
    if (domain in setOf("debug", "network")) {
      val name = domain + "Head"
      val beforeHead = source.getJSONObject(name)
      val supplied = fact.getJSONObject("head")
      val expectedHead = copy(beforeHead)
      val environments = expectedHead.getJSONObject("environments")
      val environment = beforeFence.getString("environment")
      if (!environments.has(environment)) {
        environments.put(
            environment,
            JSONObject()
                .put("coverageId", enrollment.getString("coverageId"))
                .put("startGeneration", uint(enrollment.get("startGeneration")))
                .put("retiredThrough", uint(enrollment.get("startGeneration")) - 1))
        requireNative(
            expectedHead.getLong("revision") < 9007199254740991L, "E_IDENTITY_METADATA_CAPACITY")
        expectedHead.put("revision", expectedHead.getLong("revision") + 1)
      }
      requireNative(
          same(expectedHead, supplied) && hash(supplied) == fact.getString("headDigest"),
          "E_CANDIDATE_MISMATCH")
      value.put(name, copy(supplied))
    }
    if (life.getJSONObject("enrollment").keys().asSequence().toSet() ==
        setOf("debug", "image", "storage", "network"))
        life.put("migration", JSONObject.NULL)
    FoundationSessionPersistenceV3(app, installation).recomputeTargetDigests(value)
    FoundationSessionPayloadCodecV3.validate(value, app, installation)
    return Result(value, JSONObject(), true)
  }

  private fun linkedDomain(
      source: JSONObject,
      kind: String,
      target: JSONObject,
      currentFence: JSONObject,
      ticket: String
  ) {
    val state = source.getJSONObject("state")
    val lifecycle = copy(source.getJSONObject("lifecycle")).put("migration", JSONObject.NULL)
    val pending = source.optJSONObject("pending") ?: reject("E_CANDIDATE_MISMATCH")
    if (kind == "native-admission")
        policy.candidate(
            JSONObject()
                .put("protocolVersion", 3)
                .put("identity", target)
                .put("currentFence", currentFence)
                .put("transitionTicket", ticket),
            state,
            pending,
            lifecycle)
    else
        policy.pendingCleanup(
            JSONObject()
                .put("protocolVersion", 3)
                .put("previousIdentity", target)
                .put("currentFence", currentFence)
                .put("cleanupTicket", ticket),
            state,
            pending,
            lifecycle)
  }

  fun domainFact(
      source: JSONObject,
      kind: String,
      domain: String,
      head: JSONObject,
      target: JSONObject,
      currentFence: JSONObject,
      ticket: String,
      basis: String? = null
  ): JSONObject {
    FoundationSessionPayloadCodecV3.validate(source, app, installation)
    requireNative(kind in setOf("native-admission", "native-cleanup-confirmation"))
    requireNative(domain in setOf("debug", "image", "storage", "network"))
    linkedDomain(source, kind, target, currentFence, ticket)
    val life = source.getJSONObject("lifecycle")
    val state = source.getJSONObject("state")
    FoundationSessionPayloadCodecV3.validateDomainHead(head, domain, app, installation, life, state)
    val slot =
        head.getJSONObject("environments").getJSONObject(currentFence.getString("environment"))
    val enrolled = life.getJSONObject("enrollment").getJSONObject(domain)
    requireNative(slot.getString("coverageId") == enrolled.getString("coverageId"))
    val rows =
        listOf("live", "legacy")
            .flatMap { name ->
              val items = head.getJSONArray(name)
              (0 until items.length()).map { items.getJSONObject(it) }
            }
            .filter { same(it.getJSONObject("identity"), target) }
    val proof =
        JSONObject()
            .put("coverageId", slot.getString("coverageId"))
            .put("headRevision", head.getLong("revision"))
    if (kind == "native-admission") {
      requireNative(rows.isEmpty(), "E_CANDIDATE_MISMATCH")
    } else {
      requireNative(basis in setOf("physical", "covered-empty", "retired-range"))
      requireNative(
          target.getLong("generation") <= life.getLong("producerClosedThrough"),
          "E_CLEANUP_REQUIRED")
      if (domain == "image")
          requireNative(
              !sameNullableIdentity(head.getJSONObject("references").opt("selection"), target),
              "E_CLEANUP_REQUIRED")
      if (basis == "physical")
          requireNative(
              rows.size == 1 && rows.single().getString("status") == "completed",
              "E_CLEANUP_REQUIRED")
      else {
        requireNative(
            rows.isEmpty() && target.getLong("generation") >= slot.getLong("startGeneration"),
            "E_CLEANUP_REQUIRED")
        if (basis == "retired-range")
            requireNative(
                target.getLong("generation") <= slot.getLong("retiredThrough"),
                "E_CLEANUP_REQUIRED")
      }
      proof.put("basis", basis)
    }
    return JSONObject()
        .put("protocolVersion", 3)
        .put("kind", kind)
        .put("domain", domain)
        .put("fence", copy(currentFence))
        .put("identity", copy(target))
        .put("ticket", ticket)
        .put("proof", proof)
        .put("headDigest", hash(head))
        .also {
          if (domain in setOf("debug", "network")) it.put("head", copy(head))
        }
  }

  private fun sameNullableIdentity(value: Any?, identity: JSONObject) =
      value is JSONObject && same(value, identity)

  fun applyDomainFact(source: JSONObject, fact: JSONObject): Result {
    FoundationSessionPayloadCodecV3.validate(source, app, installation)
    val domain = fact.getString("domain")
    requireNative(domain in setOf("debug", "image", "storage", "network"))
    requireNative(
        objectKeys(fact) ==
            setOf(
                "protocolVersion",
                "kind",
                "domain",
                "fence",
                "identity",
                "ticket",
                "proof",
                "headDigest") +
                if (domain in setOf("debug", "network")) setOf("head") else emptySet())
    requireNative(uint(fact.get("protocolVersion")) == 3L)
    val kind = fact.getString("kind")
    requireNative(kind in setOf("native-admission", "native-cleanup-confirmation"))
    requireNative(fact.getString("headDigest").matches(digestPattern))
    val target = fact.getJSONObject("identity")
    val ticket = fact.getString("ticket")
    linkedDomain(source, kind, target, fact.getJSONObject("fence"), ticket)
    val value = copy(source)
    val life = value.getJSONObject("lifecycle")
    val enrolled = life.getJSONObject("enrollment").getJSONObject(domain)
    val proof = fact.getJSONObject("proof")
    requireNative(
        proof.getString("coverageId") == enrolled.getString("coverageId"), "E_CANDIDATE_MISMATCH")
    uint(proof.get("headRevision"))
    if (kind == "native-admission") {
      requireNative(objectKeys(proof) == setOf("coverageId", "headRevision"))
      val admitted = life.getJSONObject("candidateAuthorization").getJSONObject("admitted")
      if (admitted.has(domain)) {
        requireNative(
            admitted.getString(domain) == proof.getString("coverageId"), "E_CANDIDATE_MISMATCH")
        return Result(copy(source), JSONObject(), false)
      }
      admitted.put(domain, proof.getString("coverageId"))
    } else {
      requireNative(objectKeys(proof) == setOf("coverageId", "headRevision", "basis"))
      requireNative(proof.getString("basis") in setOf("physical", "covered-empty", "retired-range"))
      requireNative(
          target.getLong("generation") <= life.getLong("producerClosedThrough"),
          "E_CLEANUP_REQUIRED")
      if (proof.getString("basis") != "physical")
          requireNative(
              target.getLong("generation") >= enrolled.getLong("startGeneration"),
              "E_CLEANUP_REQUIRED")
      val confirmation =
          life.optJSONObject("cleanupConfirmation")
              ?: JSONObject()
                  .put("ticket", ticket)
                  .put("previous", copy(target))
                  .put("domains", JSONObject())
      requireNative(
          confirmation.getString("ticket") == ticket &&
              same(confirmation.getJSONObject("previous"), target),
          "E_CANDIDATE_MISMATCH")
      val domains = confirmation.getJSONObject("domains")
      if (domains.has(domain)) {
        requireNative(same(domains.getJSONObject(domain), proof), "E_CANDIDATE_MISMATCH")
        return Result(copy(source), JSONObject(), false)
      }
      domains.put(domain, copy(proof))
      life.put("cleanupConfirmation", confirmation)
    }
    if (domain in setOf("debug", "network")) {
      val head = fact.getJSONObject("head")
      requireNative(hash(head) == fact.getString("headDigest"), "E_CANDIDATE_MISMATCH")
      FoundationSessionPayloadCodecV3.validateDomainHead(
          head, domain, app, installation, life, value.getJSONObject("state"))
      val oldHead = source.getJSONObject(domain + "Head")
      requireNative(
          head.getLong("revision") == oldHead.getLong("revision") ||
              head.getLong("revision") == oldHead.getLong("revision") + 1)
      if (kind == "native-admission") requireNative(same(head, oldHead), "E_CANDIDATE_MISMATCH")
      else {
        // Only the requested identity may be completed. Namespace,
        // coverage and other identities remain unchanged.
        for (key in
            listOf(
                "formatVersion",
                "domain",
                "installation",
                "appId",
                "environments",
                "references")) requireNative(
            FoundationDebugIdentityRegistry.canonical(head.get(key)) ==
                FoundationDebugIdentityRegistry.canonical(oldHead.get(key)))
        for (name in listOf("live", "legacy")) {
          val beforeRows = oldHead.getJSONArray(name)
          val afterRows = head.getJSONArray(name)
          requireNative(beforeRows.length() == afterRows.length())
          for (index in 0 until beforeRows.length()) {
            val a = beforeRows.getJSONObject(index)
            val b = afterRows.getJSONObject(index)
            if (!same(a.getJSONObject("identity"), target)) requireNative(same(a, b))
            else {
              requireNative(
                  same(a.getJSONObject("identity"), b.getJSONObject("identity")) &&
                      b.getString("status") == "completed")
              if (name == "legacy")
                  requireNative(
                      a.get("sourceVersion") == b.get("sourceVersion") &&
                          a.get("sourceDigest") == b.get("sourceDigest"))
            }
          }
        }
      }
      value.put(domain + "Head", copy(head))
    }
    FoundationSessionPersistenceV3(app, installation).recomputeTargetDigests(value)
    FoundationSessionPayloadCodecV3.validate(value, app, installation)
    return Result(value, JSONObject(), true)
  }

  fun negativeTransitionFact(source: JSONObject, fact: JSONObject): Result {
    requireNative(
        objectKeys(fact) == setOf("kind", "request", "admittedAt") &&
            fact.getString("kind") == "native-negative-transition")
    return negativeTransition(source, fact.getJSONObject("request"), uint(fact.get("admittedAt")))
  }

  fun negativeTransition(
      source: JSONObject,
      request: JSONObject,
      admittedAt: Long? = null
  ): Result {
    FoundationSessionPayloadCodecV3.validate(source, app, installation)
    val kind = request.getString("kind")
    requireNative(kind in setOf("begin", "fail"))
    val keys =
        setOf("protocolVersion", "kind", "operationId", "fence") +
            if (kind == "begin") setOf("intent", "nextEnvironment") else setOf("ticket", "reason")
    requireNative(objectKeys(request) == keys)
    requireNative(
        request.get("protocolVersion") is Number && request.getDouble("protocolVersion") == 2.0)
    val operation = request.getString("operationId")
    requireNative(operation.matches(idPattern))
    val requestHash = hash(request)
    val records = source.getJSONArray("receipts")
    for (i in 0 until records.length()) {
      val record = records.getJSONObject(i)
      if (record.getJSONObject("receipt").getString("operationId") == operation) {
        requireNative(record.getString("requestHash") == requestHash, "E_CANDIDATE_MISMATCH")
        val reply = JSONObject().put("receipt", copy(record.getJSONObject("receipt")))
        if (record.has("cleanupPrevious"))
            reply.put("cleanupPrevious", copy(record.getJSONObject("cleanupPrevious")))
        return Result(copy(source), reply, false)
      }
    }
    val lifecycleRecords = source.getJSONArray("lifecycleReceipts")
    for (i in 0 until lifecycleRecords.length()) requireNative(
        lifecycleRecords.getJSONObject(i).getString("operationId") != operation,
        "E_CANDIDATE_MISMATCH")
    val before = source.getJSONObject("state")
    val fence = before.getJSONObject("fence")
    policy.fence(request.getJSONObject("fence"))
    requireNative(same(fence, request.getJSONObject("fence")), "E_STALE_FENCE")
    val value = copy(source)
    val state = value.getJSONObject("state")
    val pending = value.optJSONObject("pending")
    val previous =
        if (pending?.has("cleanupPrevious") == true) copy(pending.getJSONObject("cleanupPrevious"))
        else copy(before)
    val ticket: String
    val intent: String
    if (kind == "begin") {
      intent = request.getString("intent")
      requireNative(intent in setOf("restore", "switch", "logout", "expire", "revoke"))
      requireNative(
          request.getString("nextEnvironment") == fence.getString("environment"),
          "E_LIFECYCLE_UNSUPPORTED")
      ticket = allocateTicket()
      requireNative(ticket.matches(idPattern))
    } else {
      requireNative(pending != null, "E_CANDIDATE_MISMATCH")
      requireNative(
          pending!!.getString("ownerBoot") == fence.getString("bootId") &&
              pending.getString("ownerRealm") == fence.getString("realmId"),
          "E_STALE_FENCE")
      requireNative(
          request.getString("ticket") == pending.getString("ticket"), "E_CANDIDATE_MISMATCH")
      requireNative(
          request.getString("reason") in setOf("authentication", "cleanup", "cancelled", "expired"))
      ticket = pending.getString("ticket")
      intent = "revoke"
    }
    val nextFence = state.getJSONObject("fence")
    requireNative(
        nextFence.getLong("generation") < 9007199254740991L &&
            nextFence.getLong("revision") < 9007199254740991L,
        "E_IDENTITY_METADATA_CAPACITY")
    nextFence
        .put("generation", nextFence.getLong("generation") + 1)
        .put("revision", nextFence.getLong("revision") + 1)
    state
        .put("accountId", JSONObject.NULL)
        .put("expiresAt", JSONObject.NULL)
        .put("phase", if (kind == "begin") "transitioning" else "blocked")
        .put("cleanupPending", true)
    value.put("credentials", JSONObject.NULL)
    value.put(
        "pending",
        JSONObject()
            .put("kind", "transition")
            .put("ticket", ticket)
            .put("ownerBoot", fence.getString("bootId"))
            .put("ownerRealm", fence.getString("realmId"))
            .put("cleanupPrevious", previous)
            .put("acknowledged", false)
            .put("intent", intent))
    // The complete payload codec authenticates the migration shape. A1 policy
    // rejects opaque migrations, so project only for its pure close operation
    // and restore the exact original migration witness, never replace it.
    val originalLife = source.getJSONObject("lifecycle")
    val policyLife = copy(originalLife).put("migration", JSONObject.NULL)
    val closed =
        policy
            .closeBefore(policyLife, before, state, source.optJSONObject("pending"))
            .put("migration", originalLife.get("migration"))
    value.put("lifecycle", closed)
    val receipt =
        JSONObject()
            .put("operationId", operation)
            .put("status", "committed")
            .put("code", "OK")
            .put("state", copy(state))
            .put("ticket", ticket)
    trimReceipts(value)
    value
        .getJSONArray("receipts")
        .put(
            JSONObject()
                .put("requestHash", requestHash)
                .put("receipt", receipt)
                .put("cleanupPrevious", previous))
    if (admittedAt != null) FoundationSessionDebugTransitionV3.apply(value, kind, admittedAt)
    FoundationSessionPersistenceV3(app, installation).recomputeTargetDigests(value)
    FoundationSessionPayloadCodecV3.validate(value, app, installation)
    return Result(
        value, JSONObject().put("receipt", copy(receipt)).put("cleanupPrevious", previous), true)
  }

  /**
   * Read-only lookup. Missing/pruned UUID means unknown, never safe retry. Only already durable
   * public reply fields can leave the native ledger.
   */
  fun inspectSessionOperation(source: JSONObject, operation: String): JSONObject? {
    FoundationSessionPayloadCodecV3.validate(source, app, installation)
    requireNative(operation.matches(idPattern))
    val rows = source.getJSONArray("receipts")
    for (i in 0 until rows.length()) {
      val row = rows.getJSONObject(i)
      if (row.getJSONObject("receipt").getString("operationId") == operation)
          return JSONObject().put("receipt", copy(row.getJSONObject("receipt"))).also { reply ->
            row.optJSONObject("cleanupPrevious")?.let { reply.put("cleanupPrevious", copy(it)) }
          }
    }
    return null
  }

  fun retainedLegacyReply(source: JSONObject, request: JSONObject): JSONObject? {
    val operation = request.getString("operationId")
    val commitment = hash(request)
    val rows = source.getJSONArray("receipts")
    for (index in 0 until rows.length()) {
      val row = rows.getJSONObject(index)
      if (row.getJSONObject("receipt").getString("operationId") == operation) {
        requireNative(row.getString("requestHash") == commitment, "E_CANDIDATE_MISMATCH")
        return JSONObject().put("receipt", copy(row.getJSONObject("receipt"))).also { reply ->
          row.optJSONObject("cleanupPrevious")?.let { reply.put("cleanupPrevious", copy(it)) }
        }
      }
    }
    val other = source.getJSONArray("lifecycleReceipts")
    for (index in 0 until other.length()) requireNative(
        other.getJSONObject(index).getString("operationId") != operation, "E_CANDIDATE_MISMATCH")
    return null
  }

  fun retainedReply(source: JSONObject, request: JSONObject): JSONObject? {
    val operation = request.getString("operationId")
    val commitment = hash(request)
    val rows = source.getJSONArray("lifecycleReceipts")
    for (index in 0 until rows.length()) {
      val row = rows.getJSONObject(index)
      if (row.getString("operationId") == operation) {
        requireNative(row.getString("requestCommitment") == commitment, "E_CANDIDATE_MISMATCH")
        return copy(row.getJSONObject("result"))
      }
    }
    val old = source.getJSONArray("receipts")
    for (index in 0 until old.length()) requireNative(
        old.getJSONObject(index).getJSONObject("receipt").getString("operationId") != operation,
        "E_CANDIDATE_MISMATCH")
    return null
  }

  /**
   * GC is a retained-window guarantee. Missing UUIDs remain unknown. Pin all live
   * transition/candidate/confirmation tickets; never evict pending facts.
   */
  private fun trimReceipts(value: JSONObject, reserve: Int = 1) {
    val pins = mutableSetOf<String>()
    value.optJSONObject("pending")?.optString("ticket")?.let(pins::add)
    val life = value.getJSONObject("lifecycle")
    life.optJSONObject("candidateAuthorization")?.getString("ticket")?.let(pins::add)
    life.optJSONObject("cleanupConfirmation")?.getString("ticket")?.let(pins::add)
    val candidates = life.getJSONArray("candidates")
    for (index in 0 until candidates.length()) pins.add(
        candidates.getJSONObject(index).getString("ticket"))
    val old = value.getJSONArray("receipts")
    val current = value.getJSONArray("lifecycleReceipts")
    fun pinned(row: JSONObject, lifecycle: Boolean): Boolean {
      val result = if (lifecycle) row.getJSONObject("result") else row.getJSONObject("receipt")
      return listOf("ticket", "transitionTicket", "cleanupTicket").any {
        result.optString(it) in pins
      }
    }
    fun receiptBytes() =
        JSONObject()
            .put("receipts", old)
            .put("lifecycleReceipts", current)
            .toString()
            .toByteArray(Charsets.UTF_8)
            .size
    while (old.length() + current.length() + reserve > 224 || receiptBytes() > 163840) {
      val a = (0 until old.length()).firstOrNull { !pinned(old.getJSONObject(it), false) }
      if (a != null) {
        old.remove(a)
        continue
      }
      val b = (0 until current.length()).firstOrNull { !pinned(current.getJSONObject(it), true) }
      requireNative(b != null, "E_IDENTITY_METADATA_CAPACITY")
      current.remove(b!!)
    }
  }

  private fun appendLifecycle(value: JSONObject, request: JSONObject, result: JSONObject) {
    trimReceipts(value)
    value
        .getJSONArray("lifecycleReceipts")
        .put(
            JSONObject()
                .put("operationId", request.getString("operationId"))
                .put("requestCommitment", hash(request))
                .put("result", copy(result)))
  }

  fun ensureLifecycle(source: JSONObject, request: JSONObject): Result {
    FoundationSessionPayloadCodecV3.validate(source, app, installation)
    requireNative(
        objectKeys(request) == setOf("protocolVersion", "operationId", "fence") &&
            uint(request.get("protocolVersion")) == 3L)
    retainedReply(source, request)?.let {
      return Result(copy(source), it, false)
    }
    val state = source.getJSONObject("state")
    requireNative(
        same(state.getJSONObject("fence"), request.getJSONObject("fence")), "E_STALE_FENCE")
    val life = source.getJSONObject("lifecycle")
    val domains = setOf("debug", "image", "storage", "network")
    val enrollment = life.getJSONObject("enrollment")
    val missing = domains - enrollment.keys().asSequence().toSet()
    val reply = copy(request).put("state", copy(state))
    if (missing.isEmpty() && life.isNull("migration"))
        reply.put("status", "ready").put("enrollment", copy(enrollment))
    else
        reply
            .put("status", "blocked")
            .put("reason", "migration-required")
            .put("domains", JSONArray((if (missing.isEmpty()) domains else missing).toList()))
    val next = copy(source)
    appendLifecycle(next, request, reply)
    FoundationSessionPayloadCodecV3.validate(next, app, installation)
    return Result(next, reply, true)
  }

  fun acknowledgeCleanup(source: JSONObject, request: JSONObject): Result {
    FoundationSessionPayloadCodecV3.validate(source, app, installation)
    retainedReply(source, request)?.let {
      return Result(copy(source), it, false)
    }
    val state = source.getJSONObject("state")
    val life = copy(source.getJSONObject("lifecycle")).put("migration", JSONObject.NULL)
    val pending = source.getJSONObject("pending")
    val confirmations = JSONObject(policy.acknowledge(request, state, pending, life))
    val value = copy(source)
    val nextState = value.getJSONObject("state")
    val nextFence = nextState.getJSONObject("fence")
    requireNative(nextFence.getLong("revision") < 9007199254740991L, "E_IDENTITY_METADATA_CAPACITY")
    nextFence.put("revision", nextFence.getLong("revision") + 1)
    nextState.put("cleanupPending", false).put("phase", "transitioning")
    value.getJSONObject("pending").put("acknowledged", true)
    val reply = copy(request)
    reply.remove("query")
    reply
        .put("status", "acknowledged")
        .put("state", copy(nextState))
        .put("confirmations", confirmations)
    appendLifecycle(value, request, reply)
    FoundationSessionPayloadCodecV3.validate(value, app, installation)
    return Result(value, reply, true)
  }

  /**
   * Called only with a FINAL-key commitment minted after native provider verification of the exact
   * immutable candidate and pending/fence recheck.
   */
  fun prepareCandidate(source: JSONObject, fact: JSONObject): Result {
    requireNative(
        objectKeys(fact) == setOf("kind", "request", "credentialCommitment", "verifiedAt") &&
            fact.getString("kind") == "native-prepare-candidate")
    val request = fact.getJSONObject("request")
    requireNative(
        objectKeys(request) ==
            setOf(
                "protocolVersion",
                "identity",
                "currentFence",
                "transitionTicket",
                "operationId",
                "credentials"))
    FoundationSessionPayloadCodecV3.validate(source, app, installation)
    retainedReply(source, request)?.let {
      return Result(copy(source), it, false)
    }
    requireNative(fact.getString("credentialCommitment").matches(credentialCommitmentPattern))
    val target = request.getJSONObject("identity")
    val credentials = request.optJSONObject("credentials")
    FoundationSessionCandidateCommitmentV3.canonicalBytes(
            JSONObject()
                .put("identity", target)
                .put("transitionTicket", request.getString("transitionTicket"))
                .put("credentials", request.get("credentials")))
        .fill(0)
    if (credentials != null)
        requireNative(
            uint(credentials.get("expiresAt"), 1) > uint(fact.get("verifiedAt"), 1),
            "E_CANDIDATE_MISMATCH")
    val context = copy(request)
    context.remove("operationId")
    context.remove("credentials")
    val state = source.getJSONObject("state")
    val pending = source.getJSONObject("pending")
    val projected = copy(source.getJSONObject("lifecycle")).put("migration", JSONObject.NULL)
    policy.candidateContext(context, state, pending, projected)
    requireNative(
        projected.getJSONObject("enrollment").keys().asSequence().toSet() ==
            setOf("debug", "image", "storage", "network"),
        "E_LIFECYCLE_NOT_READY")
    val value = copy(source)
    val life = value.getJSONObject("lifecycle")
    val previous = life.optJSONObject("candidateAuthorization")
    if (previous != null)
        requireNative(
            previous.getString("ticket") == request.getString("transitionTicket") &&
                same(previous.getJSONObject("identity"), target) &&
                previous.getString("credentialCommitment") ==
                    fact.getString("credentialCommitment"),
            "E_CANDIDATE_MISMATCH")
    else {
      val candidates = life.getJSONArray("candidates")
      requireNative(candidates.length() < 4, "E_IDENTITY_METADATA_CAPACITY")
      candidates.put(
          JSONObject()
              .put("ticket", request.getString("transitionTicket"))
              .put("identity", copy(target)))
      life.put(
          "candidateAuthorization",
          JSONObject()
              .put("ticket", request.getString("transitionTicket"))
              .put("identity", copy(target))
              .put("credentialCommitment", fact.getString("credentialCommitment"))
              .put("admitted", JSONObject()))
    }
    val reply =
        copy(context).put("operationId", request.getString("operationId")).put("status", "prepared")
    appendLifecycle(value, request, reply)
    FoundationSessionPayloadCodecV3.validate(value, app, installation)
    return Result(value, reply, true)
  }

  fun commitCandidate(source: JSONObject, fact: JSONObject): Result {
    requireNative(
        objectKeys(fact) == setOf("kind", "request", "credentialCommitment", "verifiedAt") &&
            fact.getString("kind") == "native-commit-candidate")
    val request = fact.getJSONObject("request")
    requireNative(
        objectKeys(request) ==
            setOf(
                "protocolVersion",
                "kind",
                "operationId",
                "fence",
                "ticket",
                "accountId",
                "credentials") &&
            uint(request.get("protocolVersion")) == 2L &&
            request.getString("kind") == "commit")
    FoundationSessionPayloadCodecV3.validate(source, app, installation)
    val records = source.getJSONArray("receipts")
    val operation = request.getString("operationId")
    val requestHash = hash(request)
    for (index in 0 until records.length()) {
      val row = records.getJSONObject(index)
      if (row.getJSONObject("receipt").getString("operationId") == operation) {
        requireNative(row.getString("requestHash") == requestHash, "E_CANDIDATE_MISMATCH")
        return Result(
            copy(source), JSONObject().put("receipt", copy(row.getJSONObject("receipt"))), false)
      }
    }
    val lifecycleRecords = source.getJSONArray("lifecycleReceipts")
    for (index in 0 until lifecycleRecords.length()) requireNative(
        lifecycleRecords.getJSONObject(index).getString("operationId") != operation,
        "E_CANDIDATE_MISMATCH")
    val state = source.getJSONObject("state")
    val f = state.getJSONObject("fence")
    requireNative(same(f, request.getJSONObject("fence")), "E_STALE_FENCE")
    val target =
        JSONObject()
            .put("installation", installation)
            .put("appId", app)
            .put("environment", f.getString("environment"))
            .put("generation", f.getLong("generation"))
            .put("accountId", request.get("accountId"))
    val context =
        JSONObject()
            .put("protocolVersion", 3)
            .put("identity", target)
            .put("currentFence", copy(f))
            .put("transitionTicket", request.getString("ticket"))
    val life = copy(source.getJSONObject("lifecycle")).put("migration", JSONObject.NULL)
    policy.candidate(context, state, source.getJSONObject("pending"), life)
    val auth = life.getJSONObject("candidateAuthorization")
    requireNative(
        auth.getString("credentialCommitment") == fact.getString("credentialCommitment") &&
            auth.getJSONObject("admitted").keys().asSequence().toSet() ==
                setOf("debug", "image", "storage", "network"),
        "E_CANDIDATE_MISMATCH")
    FoundationSessionCandidateCommitmentV3.canonicalBytes(
            JSONObject()
                .put("identity", target)
                .put("transitionTicket", request.getString("ticket"))
                .put("credentials", request.get("credentials")))
        .fill(0)
    val credentials = request.optJSONObject("credentials")
    if (credentials != null)
        requireNative(
            uint(credentials.get("expiresAt"), 1) > uint(fact.get("verifiedAt"), 1),
            "E_CANDIDATE_MISMATCH")
    val value = copy(source)
    val next = value.getJSONObject("state")
    val nf = next.getJSONObject("fence")
    requireNative(nf.getLong("revision") < 9007199254740991L, "E_IDENTITY_METADATA_CAPACITY")
    nf.put("revision", nf.getLong("revision") + 1)
    next
        .put("accountId", target.get("accountId"))
        .put("expiresAt", credentials?.get("expiresAt") ?: JSONObject.NULL)
        .put("phase", if (credentials == null) "anonymous" else "authenticated")
        .put("cleanupPending", false)
    value
        .put("credentials", credentials?.let(::copy) ?: JSONObject.NULL)
        .put("pending", JSONObject.NULL)
    val actualLife = value.getJSONObject("lifecycle")
    actualLife
        .put("candidateAuthorization", JSONObject.NULL)
        .put("cleanupConfirmation", JSONObject.NULL)
    val candidates = actualLife.getJSONArray("candidates")
    for (index in candidates.length() - 1 downTo 0) if (candidates
        .getJSONObject(index)
        .getString("ticket") == request.getString("ticket"))
        candidates.remove(index)
    val receipt =
        JSONObject()
            .put("operationId", operation)
            .put("status", "committed")
            .put("code", "OK")
            .put("state", copy(next))
            .put("ticket", JSONObject.NULL)
    trimReceipts(value)
    value
        .getJSONArray("receipts")
        .put(JSONObject().put("requestHash", requestHash).put("receipt", receipt))
    FoundationSessionDebugTransitionV3.apply(value, "commit", uint(fact.get("verifiedAt")))
    FoundationSessionPersistenceV3(app, installation).recomputeTargetDigests(value)
    FoundationSessionPayloadCodecV3.validate(value, app, installation)
    return Result(value, JSONObject().put("receipt", copy(receipt)), true)
  }

  fun refresh(source: JSONObject, fact: JSONObject): Result {
    requireNative(
        objectKeys(fact) == setOf("kind", "request", "ticket", "verifiedAt", "monotonicAt") &&
            fact.getString("kind") == "native-refresh")
    val request = fact.getJSONObject("request")
    val kind = request.getString("kind")
    requireNative(kind in setOf("beginRefresh", "commitRefresh"))
    requireNative(
        objectKeys(request) ==
            setOf("protocolVersion", "kind", "operationId", "fence") +
                if (kind == "commitRefresh") setOf("ticket", "credentials") else emptySet())
    requireNative(uint(request.get("protocolVersion")) == 2L)
    FoundationSessionPayloadCodecV3.validate(source, app, installation)
    val operation = request.getString("operationId")
    val requestHash = hash(request)
    val records = source.getJSONArray("receipts")
    for (index in 0 until records.length()) {
      val row = records.getJSONObject(index)
      if (row.getJSONObject("receipt").getString("operationId") == operation) {
        requireNative(row.getString("requestHash") == requestHash, "E_CANDIDATE_MISMATCH")
        return Result(
            copy(source), JSONObject().put("receipt", copy(row.getJSONObject("receipt"))), false)
      }
    }
    val lifecycleRecords = source.getJSONArray("lifecycleReceipts")
    for (index in 0 until lifecycleRecords.length()) requireNative(
        lifecycleRecords.getJSONObject(index).getString("operationId") != operation,
        "E_CANDIDATE_MISMATCH")
    val state = source.getJSONObject("state")
    val fence = state.getJSONObject("fence")
    requireNative(same(fence, request.getJSONObject("fence")), "E_STALE_FENCE")
    val verifiedAt = uint(fact.get("verifiedAt"), 1)
    val monotonicAt = uint(fact.get("monotonicAt"))
    requireNative(
        state.getString("phase") == "authenticated" &&
            !state.getBoolean("cleanupPending") &&
            state.getLong("expiresAt") > verifiedAt,
        "E_STALE_FENCE")
    val value = copy(source)
    val next = value.getJSONObject("state")
    val f = next.getJSONObject("fence")
    requireNative(f.getLong("revision") < 9007199254740991L, "E_IDENTITY_METADATA_CAPACITY")
    f.put("revision", f.getLong("revision") + 1)
    val ticket = fact.getString("ticket")
    requireNative(ticket.matches(idPattern))
    if (kind == "beginRefresh") {
      requireNative(source.isNull("pending"), "E_CANDIDATE_MISMATCH")
      requireNative(monotonicAt <= 9007199254740991L - 60000, "E_IDENTITY_METADATA_CAPACITY")
      value.put(
          "pending",
          JSONObject()
              .put("kind", "refresh")
              .put("ticket", ticket)
              .put("ownerBoot", fence.getString("bootId"))
              .put("ownerRealm", fence.getString("realmId"))
              .put("deadline", monotonicAt + 60000))
    } else {
      val pending = source.getJSONObject("pending")
      requireNative(
          pending.getString("kind") == "refresh" &&
              pending.getString("ticket") == ticket &&
              request.getString("ticket") == ticket &&
              pending.getString("ownerBoot") == fence.getString("bootId") &&
              pending.getString("ownerRealm") == fence.getString("realmId") &&
              pending.getLong("deadline") > monotonicAt,
          "E_STALE_FENCE")
      val credentials = request.getJSONObject("credentials")
      val target =
          JSONObject()
              .put("installation", installation)
              .put("appId", app)
              .put("environment", fence.getString("environment"))
              .put("accountId", state.get("accountId"))
              .put("generation", fence.getLong("generation"))
      FoundationSessionCandidateCommitmentV3.canonicalBytes(
              JSONObject()
                  .put("identity", target)
                  .put("transitionTicket", ticket)
                  .put("credentials", credentials))
          .fill(0)
      requireNative(uint(credentials.get("expiresAt"), 1) > verifiedAt, "E_STALE_FENCE")
      value.put("credentials", copy(credentials)).put("pending", JSONObject.NULL)
      next.put("expiresAt", credentials.getLong("expiresAt"))
    }
    val receipt =
        JSONObject()
            .put("operationId", operation)
            .put("status", "committed")
            .put("code", "OK")
            .put("state", copy(next))
            .put("ticket", if (kind == "beginRefresh") ticket else JSONObject.NULL)
    trimReceipts(value)
    value
        .getJSONArray("receipts")
        .put(JSONObject().put("requestHash", requestHash).put("receipt", receipt))
    FoundationSessionPayloadCodecV3.validate(value, app, installation)
    return Result(value, JSONObject().put("receipt", copy(receipt)), true)
  }

  fun embeddedDomainContext(
      source: JSONObject,
      domain: String,
      kind: String,
      target: JSONObject,
      fence: JSONObject,
      ticket: String?,
      admittedAt: Long
  ): JSONObject {
    requireNative(domain in setOf("debug", "network"))
    FoundationSessionPayloadCodecV3.validate(source, app, installation)
    val state = source.getJSONObject("state")
    val life = copy(source.getJSONObject("lifecycle")).put("migration", JSONObject.NULL)
    val pending = source.optJSONObject("pending")
    when (kind) {
      "current" ->
          policy.current(
              JSONObject().put("protocolVersion", 3).put("identity", target).put("fence", fence),
              state,
              admittedAt,
              life,
              pending)
      "candidate" ->
          policy.candidate(
              JSONObject()
                  .put("protocolVersion", 3)
                  .put("identity", target)
                  .put("currentFence", fence)
                  .put("transitionTicket", ticket),
              state,
              checkNotNull(pending),
              life)
      "cleanup" ->
          policy.pendingCleanup(
              JSONObject()
                  .put("protocolVersion", 3)
                  .put("previousIdentity", target)
                  .put("currentFence", fence)
                  .put("cleanupTicket", ticket),
              state,
              checkNotNull(pending),
              life)
      "enrollment",
      "observation" -> {
        policy.validateRetainedSnapshot(life, state, pending)
        val expected =
            JSONObject()
                .put("installation", installation)
                .put("appId", app)
                .put("environment", fence.getString("environment"))
                .put("accountId", state.get("accountId"))
                .put("generation", fence.getLong("generation"))
        requireNative(
            same(state.getJSONObject("fence"), fence) && same(expected, target), "E_STALE_FENCE")
      }
      else -> reject("E_RESOURCE_AUTHORITY_KIND")
    }
    val native =
        org.foundation.storage.ResourceIdentityV3(
            target.getString("installation"),
            target.getString("appId"),
            target.getString("environment"),
            if (target.isNull("accountId")) null else target.getString("accountId"),
            target.getLong("generation"))
    val pins =
        JSONArray(
            foundationSessionRetainedPinsV3(source, native, app).map { pin ->
              JSONObject()
                  .put("installation", pin.installation)
                  .put("appId", pin.appId)
                  .put("environment", pin.environment)
                  .put("accountId", pin.accountId ?: JSONObject.NULL)
                  .put("generation", pin.generation)
            })
    return JSONObject()
        .put("kind", kind)
        .put("identity", copy(target))
        .put("fence", copy(fence))
        .put("ticket", ticket ?: JSONObject.NULL)
        .put("producerClosedThrough", life.getLong("producerClosedThrough"))
        .put(
            "enrollment", life.getJSONObject("enrollment").optJSONObject(domain) ?: JSONObject.NULL)
        .put("retainedPins", pins)
        .put("admittedAt", admittedAt)
  }

  fun embeddedDomainFact(source: JSONObject, fact: JSONObject): Result {
    requireNative(
        objectKeys(fact) == setOf("kind", "domain", "command", "context", "admittedAt") &&
            fact.getString("kind") in
                setOf("native-embedded-domain-command", "native-embedded-domain-enrollment"))
    val domain = fact.getString("domain")
    val context = fact.getJSONObject("context")
    val expected =
        embeddedDomainContext(
            source,
            domain,
            context.getString("kind"),
            context.getJSONObject("identity"),
            context.getJSONObject("fence"),
            if (context.isNull("ticket")) null else context.getString("ticket"),
            uint(fact.get("admittedAt"), 1))
    requireNative(
        objectKeys(context) == setOf("kind", "identity", "fence", "ticket"), "E_INVALID_REQUEST")
    for (key in listOf("kind", "identity", "fence", "ticket")) requireNative(
        FoundationDebugIdentityRegistry.canonical(expected.get(key)) ==
            FoundationDebugIdentityRegistry.canonical(context.get(key)),
        "E_CANDIDATE_MISMATCH")
    val oldHead = source.getJSONObject(domain + "Head")
    val nextHead =
        FoundationSessionEmbeddedDomainReducerV3.apply(
            copy(oldHead), copy(fact.getJSONObject("command")), copy(expected))
    if (fact.getString("kind") == "native-embedded-domain-enrollment") {
      requireNative(
          fact.getJSONObject("command").getString("kind") == "enroll" &&
              context.getString("kind") == "enrollment")
      if (source.getJSONObject("lifecycle").getJSONObject("enrollment").has(domain))
          requireNative(same(oldHead, nextHead), "E_CANDIDATE_MISMATCH")
      // This embedded head and its native enrollment share the SAME Session WAL.
      // Do not validate new coverage against the old producer-closed floor.
      val enrollment = enrollmentFactAt(source, domain, nextHead, uint(fact.get("admittedAt"), 1))
      val applied = applyEnrollmentFact(source, enrollment)
      return Result(applied.payload, copy(nextHead), applied.changed)
    }
    FoundationSessionPayloadCodecV3.validateDomainHead(
        nextHead,
        domain,
        app,
        installation,
        source.getJSONObject("lifecycle"),
        source.getJSONObject("state"))
    if (same(oldHead, nextHead)) return Result(copy(source), copy(oldHead), false)
    requireNative(
        oldHead.getLong("revision") < 9007199254740991L &&
            nextHead.getLong("revision") == oldHead.getLong("revision") + 1,
        "E_CANDIDATE_MISMATCH")
    val value = copy(source).put(domain + "Head", copy(nextHead))
    FoundationSessionPersistenceV3(app, installation).recomputeTargetDigests(value)
    FoundationSessionPayloadCodecV3.validate(value, app, installation)
    return Result(value, copy(nextHead), true)
  }
}
