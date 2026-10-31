package org.foundation.session

import org.foundation.storage.*

import android.content.Context
import java.io.File
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID
import org.json.JSONObject

/**
 * Native-private orchestration. Every entry requires the caller's Boot -> Session OS locks. No
 * Bridge, auth producer, capability or boot hook enables it. Provider owns its separate lock last;
 * its proof never re-enters that lock.
 */
internal class FoundationSessionCandidateEnrollmentPublicationV1
private constructor(
    private val session: NativeSession,
    providerFactory:
        (
            FoundationSessionCandidateKeyProviderV1.NativeProofValidator) -> FoundationSessionCandidateKeyProviderV1,
    private val sidecarFiles: FoundationSessionCandidateEnrollmentSidecarsV1.Files,
    private val stageFilesFactory: (File) -> FoundationSessionCandidateCompositeStageV1.Files,
    private val inventoryFactory: (File) -> FoundationSessionCandidateEnrollmentBudgetV1.Inventory
) {
  /**
   * This is a native integration seam, never a JS asserted proof. Production implementation
   * delegates to actual Store raw decode/floors/asset/CAS.
   */
  internal interface NativeSession {
    val appId: String
    val installation: String
    val root: File

    fun engine(): FoundationNetworkLegacyComposite

    fun seal(aad: ByteArray, plain: ByteArray): ByteArray

    fun open(aad: ByteArray, cipher: ByteArray): ByteArray

    fun preflightTemplate(value: JSONObject): JSONObject

    fun preflightSource(value: JSONObject)

    fun normalizeBeforeFirst()

    fun build(value: JSONObject): FoundationNetworkLegacyComposite.PreparedEnvelope

    fun validateTemplate(
        facts: FoundationNetworkLegacyComposite.PreparedEnvelope,
        value: JSONObject
    )

    fun validatePosition(
        facts: FoundationNetworkLegacyComposite.PreparedEnvelope,
        sourceOnly: Boolean
    )

    fun templateFromComposite(facts: FoundationNetworkLegacyComposite.PreparedEnvelope): JSONObject

    fun validateStableFinal(intent: JSONObject, binding: JSONObject)

    fun authenticationPayload(
        facts: FoundationNetworkLegacyComposite.PreparedEnvelope
    ): JSONObject = templateFromComposite(facts)

    fun validateStableAuthentication(intent: JSONObject) {
      // Native test seams must provide a real stable reader if no C is retained.
      error("E_AUTHENTICATION_PROVIDER_REQUIRED")
    }
  }

  internal class StoreSession(
      private val context: Context,
      private val store: FoundationSessionStore
  ) : NativeSession {

    override val appId = context.applicationContext.packageName
    override val installation
      get() = store.candidateEnrollmentInstallationExisting()

    override val root
      get() = store.candidateEnrollmentRootExisting()

    override fun engine() = store.candidateEnrollmentEngineExisting()

    override fun seal(aad: ByteArray, plain: ByteArray) =
        store.candidateEnrollmentCryptExisting(aad, plain, true)

    override fun open(aad: ByteArray, cipher: ByteArray) =
        store.candidateEnrollmentCryptExisting(aad, cipher, false)

    override fun preflightTemplate(value: JSONObject) =
        store.candidateEnrollmentPreflightTemplate(value)

    override fun preflightSource(value: JSONObject) =
        store.candidateEnrollmentPreflightSource(value)

    override fun normalizeBeforeFirst() {
      store.persistedPayload()
    }

    override fun build(value: JSONObject) = store.sealCandidateEnrollmentPlanExisting(value)

    override fun validateTemplate(
        facts: FoundationNetworkLegacyComposite.PreparedEnvelope,
        value: JSONObject
    ) = store.candidateEnrollmentValidateTemplate(facts, value)

    override fun validatePosition(
        facts: FoundationNetworkLegacyComposite.PreparedEnvelope,
        sourceOnly: Boolean
    ) = store.candidateEnrollmentValidatePosition(facts, sourceOnly)

    override fun templateFromComposite(facts: FoundationNetworkLegacyComposite.PreparedEnvelope) =
        store.candidateEnrollmentTemplateFromComposite(facts)

    override fun validateStableFinal(intent: JSONObject, binding: JSONObject) {
      store.candidateEnrollmentValidateStableFinal(intent, binding)
      validateStableAuthentication(intent)
    }

    override fun authenticationPayload(facts: FoundationNetworkLegacyComposite.PreparedEnvelope) =
        store.candidateEnrollmentAuthenticationPayload(facts)

    override fun validateStableAuthentication(intent: JSONObject) {
      val source = intent.getJSONObject("source")
      val old = source.getJSONObject("fullFloors")
      val before = if (old.isNull("commit")) 0L else old.getJSONObject("commit").getLong("version")
      val actual = store.attachV3Floors().getJSONObject("commit").getLong("version")
      check(actual >= before + 1) { "E_SESSION_UNAVAILABLE" }
      FoundationSessionSource2Authentication.validateStable(
          source.optJSONObject("authentication"),
          store.attachV3Payload(store.attachV3Active()),
          source.getString("sessionCipherHash"),
          actual == before + 1)
    }
  }

  constructor(
      context: Context,
      store: FoundationSessionStore
  ) : this(
      StoreSession(context, store),
      { proof -> FoundationSessionCandidateKeyProviderV1(context, proof) },
      FoundationSessionCandidateEnrollmentSidecarsV1.AndroidFiles,
      { root -> FoundationSessionCandidateCompositeStageV1.AndroidFiles(root) },
      { root -> FoundationSessionCandidateEnrollmentBudgetV1.AndroidInventory(root) })

  companion object {
    internal fun forNativeTesting(
        session: NativeSession,
        providerFactory:
            (
                FoundationSessionCandidateKeyProviderV1.NativeProofValidator) -> FoundationSessionCandidateKeyProviderV1,
        sidecarFiles: FoundationSessionCandidateEnrollmentSidecarsV1.Files,
        stageFilesFactory: (File) -> FoundationSessionCandidateCompositeStageV1.Files,
        inventoryFactory: (File) -> FoundationSessionCandidateEnrollmentBudgetV1.Inventory
    ) =
        FoundationSessionCandidateEnrollmentPublicationV1(
            session, providerFactory, sidecarFiles, stageFilesFactory, inventoryFactory)
  }

  class Blocked : IllegalStateException("E_CANDIDATE_ENROLLMENT_BLOCKED")

  private val intentKind = FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT
  private val bindingKind = FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING
  private val provider =
      providerFactory(
          object : FoundationSessionCandidateKeyProviderV1.NativeProofValidator {
            override fun validate(request: FoundationSessionCandidateKeyProviderV1.ProofRequest) =
                proof(request)
          })
  // Root/installation access is deferred until app-fixed OS discovery. No
  // missing Session material is recreated by these existing-only adapters.
  private val engine
    get() = session.engine()

  private val files by lazy { stageFilesFactory(session.root) }
  private val sidecars: FoundationSessionCandidateEnrollmentSidecarsV1 by lazy {
    FoundationSessionCandidateEnrollmentSidecarsV1(
        session.root,
        session.appId,
        session.installation,
        object : FoundationSessionCandidateEnrollmentSidecarsV1.ExistingInstallationCrypto {
          override fun seal(aad: ByteArray, plain: ByteArray) = session.seal(aad, plain)

          override fun open(aad: ByteArray, cipher: ByteArray) = session.open(aad, cipher)
        },
        FoundationSessionCandidateEnrollmentSidecarsV1.NativeBudget { _, _ ->
          budget().preflight(facts())
          Unit
        },
        sidecarFiles)
  }

  private fun digest(raw: ByteArray) = FoundationRecoverableCommit.hash(raw)

  private fun equal(a: ByteArray, b: ByteArray) = MessageDigest.isEqual(a, b)

  private fun facts(): FoundationNetworkLegacyComposite.PreparedEnvelope =
      stage().pendingRaw()?.let(engine::inspectPreparedEnvelope) ?: error("Enrollment C missing")

  private fun intent() = sidecars.read(intentKind) ?: error("Enrollment P missing")

  private fun binding() = sidecars.read(bindingKind) ?: error("Enrollment R missing")

  private fun target(p: FoundationSessionCandidateEnrollmentSidecarsV1.Record) =
      FoundationSessionCandidateEnrollmentCodecV1.possessionTarget(
          p.body(), p.rawHash, session.appId, session.installation)

  private fun tag(r: FoundationSessionCandidateEnrollmentSidecarsV1.Record): ByteArray =
      r.body().getString("possessionTag").chunked(2).map { it.toInt(16).toByte() }.toByteArray()

  private fun sameJSON(a: Any?, b: Any?) =
      FoundationDebugIdentityRegistry.canonical(a) == FoundationDebugIdentityRegistry.canonical(b)

  private fun sameTarget(a: JSONObject, b: JSONObject) =
      equal(
          FoundationSessionCandidateKeyPossessionV1.canonicalBytes(a),
          FoundationSessionCandidateKeyPossessionV1.canonicalBytes(b))

  private fun relations(
      p: FoundationSessionCandidateEnrollmentSidecarsV1.Record,
      r: FoundationSessionCandidateEnrollmentSidecarsV1.Record? = null,
      f: FoundationNetworkLegacyComposite.PreparedEnvelope? = null
  ) {
    val b = p.body()
    check(
        b.getString("appId") == session.appId &&
            b.getString("installation") == session.installation)
    if (r != null)
        FoundationSessionCandidateEnrollmentCodecV1.verifyBinding(
            b, p.rawHash, r.body(), session.appId, session.installation)
    if (f != null) {
      val plan = f.plan()
      val source = plan.getJSONObject("source")
      check(
          b.getString("compositePrepareCipherHash") == f.cipherHash &&
              b.getString("sessionTransactionId") == f.sessionTransactionId &&
              b.getString("sessionCandidateCipherHash") == f.sessionCandidateCipherHash)
      val s = b.getJSONObject("source")
      check(
          s.getString("sessionCipherHash") == source.getString("sourceSessionCipherHash") &&
              sameJSON(s.getJSONObject("fullFloors"), source.getJSONObject("sourceFloors")))
      FoundationSessionSource2Authentication.validateCandidate(
          s.optJSONObject("authentication"),
          session.authenticationPayload(f),
          s.getString("sessionCipherHash"))
    }
  }

  private fun finalHash(
      p: FoundationSessionCandidateEnrollmentSidecarsV1.Record,
      r: FoundationSessionCandidateEnrollmentSidecarsV1.Record
  ) =
      FoundationSessionCandidateEnrollmentCodecV1.finalBindingHash(
          p.body(), p.rawHash, r.body(), r.rawHash, session.appId, session.installation)

  private fun stage() =
      FoundationSessionCandidateCompositeStageV1(
          files,
          engine::inspectPreparedEnvelope,
          object : FoundationSessionCandidateCompositeStageV1.NativeAdmission {
            override fun stableSource(facts: FoundationNetworkLegacyComposite.PreparedEnvelope) {
              session.validatePosition(facts, true)
            }

            override fun boundPublication(
                facts: FoundationNetworkLegacyComposite.PreparedEnvelope
            ) {
              relations(intent(), binding(), facts)
              session.validatePosition(facts, false)
            }

            override fun preflight(facts: FoundationNetworkLegacyComposite.PreparedEnvelope) {
              budget().preflight(facts)
            }
          })

  private fun budget(): FoundationSessionCandidateEnrollmentBudgetV1 =
      FoundationSessionCandidateEnrollmentBudgetV1(
          inventoryFactory(session.root),
          FoundationSessionCandidateEnrollmentBudgetV1.NativeAuxiliaryVerifier { f ->
            val p = sidecars.read(intentKind)
            val r = sidecars.read(bindingKind)
            check(r == null || p != null)
            if (p != null) relations(p, r, f)
            val rows =
                mutableListOf<FoundationSessionCandidateEnrollmentBudgetV1.VerifiedAuxiliary>()
            fun add(
                record: FoundationSessionCandidateEnrollmentSidecarsV1.Record?,
                formal: FoundationSessionCandidateEnrollmentBudgetV1.AuxiliaryRole,
                temp: FoundationSessionCandidateEnrollmentBudgetV1.AuxiliaryRole
            ) {
              if (record != null)
                  rows.add(
                      FoundationSessionCandidateEnrollmentBudgetV1.VerifiedAuxiliary(
                          if (record.durableTemp) temp else formal,
                          record.raw().size.toLong(),
                          record.rawHash))
            }
            add(
                p,
                FoundationSessionCandidateEnrollmentBudgetV1.AuxiliaryRole.INTENT,
                FoundationSessionCandidateEnrollmentBudgetV1.AuxiliaryRole.INTENT_TEMP)
            add(
                r,
                FoundationSessionCandidateEnrollmentBudgetV1.AuxiliaryRole.BINDING,
                FoundationSessionCandidateEnrollmentBudgetV1.AuxiliaryRole.BINDING_TEMP)
            val inner = sidecarFiles.read(File(session.root, "commit.prepare"), 2 * 1024 * 1024)
            if (inner != null) {
              engine.inspectEnrollmentPosition(f.rawBytes())
              rows.add(
                  FoundationSessionCandidateEnrollmentBudgetV1.VerifiedAuxiliary(
                      FoundationSessionCandidateEnrollmentBudgetV1.AuxiliaryRole.INNER,
                      inner.size.toLong(),
                      digest(inner)))
            }
            rows
          })

  private fun proof(
      q: FoundationSessionCandidateKeyProviderV1.ProofRequest
  ): FoundationSessionCandidateKeyProviderV1.ProofDecision {
    check(q.scope.appId == session.appId && q.scope.installation == session.installation)
    val p = intent()
    val r = sidecars.read(bindingKind)
    check(q.planCipherHash == p.rawHash)
    relations(p, r)
    // A complete temp is PRESENT for first-window evidence, never a substitute
    // for the formal record whose durability gates OS authorization.
    check(!p.durableTemp)
    if (q.stage !in
        setOf(
            FoundationSessionCandidateKeyProviderV1.Stage.INTENT,
            FoundationSessionCandidateKeyProviderV1.Stage.FIRST_BINDING))
        check(r != null && !r.durableTemp)
    q.enrollmentTarget()?.let { check(sameTarget(it, target(p))) }
    if (q.bindingCipherHash != null) check(r?.rawHash == q.bindingCipherHash)
    q.expectedTag32()?.let { check(r != null && equal(it, tag(r))) }
    if (q.finalBindingHash != null) check(r != null && q.finalBindingHash == finalHash(p, r))
    val initial =
        q.stage in
            setOf(
                FoundationSessionCandidateKeyProviderV1.Stage.INTENT,
                FoundationSessionCandidateKeyProviderV1.Stage.FIRST_BINDING,
                FoundationSessionCandidateKeyProviderV1.Stage.BOUND)
    if (initial) {
      check(q.observed.boundHash == null && q.observed.finalHash == null)
      val f = facts()
      relations(p, r, f)
      session.validatePosition(f, true)
      if (q.stage == FoundationSessionCandidateKeyProviderV1.Stage.FIRST_BINDING)
          return if (r == null)
              FoundationSessionCandidateKeyProviderV1.ProofDecision.NoBindingRecord
          else
              FoundationSessionCandidateKeyProviderV1.ProofDecision.ExistingBindingRecord(
                  r.rawHash, target(p), tag(r))
    } else {
      check(r != null && q.observed.boundHash == r.rawHash)
      when (q.stage) {
        FoundationSessionCandidateKeyProviderV1.Stage.PUBLICATION -> {
          check(q.observed.finalHash == null)
          val f = facts()
          relations(p, r, f)
          session.validatePosition(f, false)
        }
        FoundationSessionCandidateKeyProviderV1.Stage.FINAL -> {
          val f = facts()
          relations(p, r, f)
          engine.inspectRetainedCompletion(f.rawBytes()) {
            check(sameJSON(it, f.plan()))
            relations(intent(), binding(), f)
            session.validatePosition(f, false)
          }
        }
        FoundationSessionCandidateKeyProviderV1.Stage.FINAL_RECOVERY -> {
          check(q.observed.finalHash == finalHash(p, r))
          check(
              files.read(FoundationSessionCandidateCompositeStageV1.Slot.STAGED) == null &&
                  files.read(FoundationSessionCandidateCompositeStageV1.Slot.TEMP) == null)
          session.validateStableFinal(p.body(), r.body())
        }
        FoundationSessionCandidateKeyProviderV1.Stage.VERIFY_BOUND -> {
          val raw = stage().pendingRaw()
          if (raw != null) {
            val f = engine.inspectPreparedEnvelope(raw)
            relations(p, r, f)
            session.validatePosition(f, false)
          } else {
            check(q.observed.finalHash == finalHash(p, r))
            session.validateStableFinal(p.body(), r.body())
          }
        }
        else -> error("No native business credential proof in enrollment slice")
      }
    }
    return FoundationSessionCandidateKeyProviderV1.ProofDecision.Validated
  }

  /**
   * Read-only source/OS mapping check for early Boot/legacy barriers. R temp is first-window
   * existing TAG evidence only; no key or latch is created.
   */
  fun hasIntentReadOnly(): Boolean = sidecars.read(intentKind) != null

  fun retainedTemplateReadOnly(): JSONObject? =
      stage().pendingRaw()?.let {
        session.templateFromComposite(engine.inspectPreparedEnvelope(it))
      }

  fun assertSourceAuthenticationReadOnly() {
    val p = sidecars.read(intentKind) ?: return
    val raw = stage().pendingRaw()
    if (raw != null) {
      val facts = engine.inspectPreparedEnvelope(raw)
      val source = p.body().getJSONObject("source")
      FoundationSessionSource2Authentication.validateCandidate(
          source.optJSONObject("authentication"),
          session.authenticationPayload(facts),
          source.getString("sessionCipherHash"))
    } else session.validateStableAuthentication(p.body())
  }

  fun observeExisting() {
    assertSourceAuthenticationReadOnly()
    val os = provider.discover()
    val p = sidecars.read(intentKind)
    val r = sidecars.read(bindingKind)
    val raw = stage().pendingRaw()
    if (os.intentHash != null) check(p != null && !p.durableTemp && p.rawHash == os.intentHash)
    check(r == null || p != null)
    if (os.boundHash == null) {
      check(
          os.finalHash == null &&
              raw != null &&
              files.read(FoundationSessionCandidateCompositeStageV1.Slot.ACTIVE) == null)
      val f = engine.inspectPreparedEnvelope(raw)
      session.validatePosition(f, true)
      budget().preflight(f)
      if (p != null) relations(p, r, f)
      if (r != null) {
        check(p != null && os.intentHash == p.rawHash && os.candidateScopeHash != null)
        val expected = tag(r)
        val observed = provider.initialPossession(target(p))
        try {
          check(equal(expected, observed))
        } finally {
          expected.fill(0)
          observed.fill(0)
        }
      }
    } else {
      check(p != null && r != null && !p.durableTemp && !r.durableTemp && r.rawHash == os.boundHash)
      relations(p, r)
      if (os.finalHash != null)
          check(
              files.read(FoundationSessionCandidateCompositeStageV1.Slot.STAGED) == null &&
                  files.read(FoundationSessionCandidateCompositeStageV1.Slot.TEMP) == null)
      else check(raw != null)
      val expected = tag(r)
      try {
        provider.verifyBoundPossession(target(p), expected)
      } finally {
        expected.fill(0)
      }
    }
  }

  /**
   * Restores existing work only. No C/P/material means caller must keep v2, never invoke this as
   * automatic first enrollment.
   */
  fun resumeExisting() {
    observeExisting()
    var os = provider.discover()
    if (sidecars.read(intentKind) == null) {
      check(os.intentHash == null)
      prepareFirst(session.templateFromComposite(facts()))
    }
    os = provider.discover()
    if (os.boundHash == null) bindFirst()
    publishOrResume()
  }

  /**
   * Pure template validation precedes discovery/recovery/write. Fresh first source normalization is
   * allowed only before P/OS INTENT exists.
   */
  fun prepareFirst(
      value: JSONObject,
      authentication: FoundationSessionSource2Authentication.Binding? = null
  ) {
    val template = session.preflightTemplate(value)
    val observed = provider.discover()
    session.preflightSource(template)
    val existing = sidecars.read(intentKind)
    val raw = stage().pendingRaw()
    if (existing != null) {
      check(observed.finalHash == null)
      val f = raw?.let(engine::inspectPreparedEnvelope) ?: error("P without C")
      relations(existing, sidecars.read(bindingKind), f)
      session.validatePosition(f, true)
      session.validateTemplate(f, template)
      sidecars.persist(intentKind, existing.body())
      return
    }
    if (authentication == null)
        check(FoundationSessionSource2Authentication.mode(template) == "anonymous") {
          "E_AUTHENTICATION_PROVIDER_REQUIRED"
        }
    check(
        observed.candidateScopeHash == null &&
            observed.intentHash == null &&
            observed.boundHash == null &&
            observed.finalHash == null &&
            sidecars.read(bindingKind) == null)
    val f =
        if (raw != null) {
          val old = engine.inspectPreparedEnvelope(raw)
          session.validatePosition(old, true)
          session.validateTemplate(old, template)
          old
        } else {
          session.normalizeBeforeFirst()
          session.build(template)
        }
    val source = f.plan().getJSONObject("source")
    val authPayload = session.authenticationPayload(f)
    val authBinding =
        authentication
            ?: FoundationSessionSource2Authentication.anonymousForCandidate(
                authPayload, source.getString("sourceSessionCipherHash"))
    val marker = authBinding.forCandidate(authPayload, source.getString("sourceSessionCipherHash"))
    // An unmarked historical auth C never gains P by inference. New auth C with
    // no P must revalidate the exact surviving Source2 through the real provider.
    stage().stage(f.rawBytes())
    val challenge = ByteArray(32).also { SecureRandom().nextBytes(it) }
    val p =
        JSONObject()
            .put("formatVersion", 1)
            .put("purpose", intentKind.purpose)
            .put("algorithm", "HMAC-SHA256")
            .put("candidateCanonicalVersion", 1)
            .put("appId", session.appId)
            .put("installation", session.installation)
            .put("keyId", UUID.randomUUID().toString())
            .put("enrollmentTransactionId", UUID.randomUUID().toString())
            .put("challenge", challenge.joinToString("") { "%02x".format(it) })
            .put(
                "source",
                JSONObject()
                    .put("sessionSchema", 2)
                    .put("sessionCipherHash", source.get("sourceSessionCipherHash"))
                    .put("fullFloors", source.get("sourceFloors"))
                    .put("authentication", marker))
            .put("compositePrepareCipherHash", f.cipherHash)
            .put("sessionTransactionId", f.sessionTransactionId)
            .put("sessionCandidateCipherHash", f.sessionCandidateCipherHash)
    sidecars.persist(intentKind, p)
  }

  fun bindFirst() {
    provider.discover()
    val p = intent()
    val f = facts()
    relations(p, sidecars.read(bindingKind), f)
    session.validatePosition(f, true)
    sidecars.persist(intentKind, p.body())
    provider.ensureIntent(session.installation, p.rawHash)
    val t = target(p)
    val proofTag = provider.initialPossession(t)
    try {
      val old = sidecars.read(bindingKind)
      val body =
          if (old != null) {
            relations(p, old, f)
            check(equal(proofTag, tag(old)))
            old.body()
          } else
              JSONObject(t.toString())
                  .put("possessionTag", proofTag.joinToString("") { "%02x".format(it) })
      val r = sidecars.persist(bindingKind, body)
      provider.ensureBound(t, proofTag, r.rawHash)
    } finally {
      proofTag.fill(0)
    }
  }

  fun publishOrResume() {
    val observed = provider.discover()
    val p = intent()
    val r = binding()
    relations(p, r)
    val t = target(p)
    val expected = tag(r)
    val final = finalHash(p, r)
    try {
      if (observed.finalHash == null) {
        check(observed.boundHash == r.rawHash)
        provider.withBoundCompositePublication(t, expected, r.rawHash) { scope ->
          val f = facts()
          relations(p, r, f)
          scope.checkpoint()
          stage().promote(f.rawBytes())
          scope.checkpoint()
          engine.recoverRetained(
              f.rawBytes(),
              {
                check(sameJSON(it, f.plan()))
                scope.checkpoint()
              },
              { plan, size ->
                check(sameJSON(plan, f.plan()) && size == f.rawBytes().size)
                budget().preflight(f)
                scope.checkpoint()
              })
          scope.checkpoint()
        }
        // Separate lock acquisition and fresh exact retained proof. Never call
        // ensureFinal from the provider publication callback (non-reentrant).
        provider.ensureFinal(t, expected, r.rawHash, final)
      } else check(observed.finalHash == final)
      provider.withFinalRecovery(t, expected, r.rawHash, final) { scope ->
        scope.checkpoint()
        check(
            files.read(FoundationSessionCandidateCompositeStageV1.Slot.STAGED) == null &&
                files.read(FoundationSessionCandidateCompositeStageV1.Slot.TEMP) == null)
        val raw = files.read(FoundationSessionCandidateCompositeStageV1.Slot.ACTIVE)
        if (raw != null) {
          val f = engine.inspectPreparedEnvelope(raw)
          relations(p, r, f)
          engine.releaseRetainedAfterFinal(raw) {
            check(sameJSON(it, f.plan()))
            scope.checkpoint()
          }
        } else
            check(sidecarFiles.read(File(session.root, "commit.prepare"), 2 * 1024 * 1024) == null)
        // Even absent slots may be the result of unlink followed by unknown
        // directory fsync. FINAL+stable proof precedes both durable barriers.
        scope.checkpoint()
        files.capturePublicationParents().syncBoth()
        scope.checkpoint()
      }
    } finally {
      expected.fill(0)
    }
  }
}
