package org.foundation.storage.v3probe

import android.app.Activity
import android.os.Bundle
import android.widget.TextView
import java.io.File
import java.util.UUID
import org.foundation.storage.*
import org.json.JSONArray
import org.json.JSONObject

/** Compiled fixture authority only. Keystore, AES, WAL, flock and filesystem are actual Android. */
private class Authority(val app: String) :
    ResourceSessionAuthorityV3, ResourceSessionPublicationV3 {
  lateinit var identity: ResourceIdentityV3
  lateinit var fence: ResourceFenceV3
  var pins = listOf<ResourceIdentityV3>()
  var closed = -1L
  var confirmations = 0
  val enrollments = mutableMapOf<String, ResourceEnrollmentV3>()

  private fun <T> run(
      kind: ResourceAuthorizationKindV3,
      target: ResourceIdentityV3,
      actual: ResourceFenceV3,
      ticket: String?,
      work: (ResourceSessionScopeV3) -> T
  ): T {
    check(actual == fence)
    check(
        if (kind == ResourceAuthorizationKindV3.CLEANUP) target.generation <= closed
        else target == identity)
    return ResourceSessionScopeV3.runAuthorized(
        kind,
        target,
        actual,
        ticket,
        closed,
        enrollments,
        { check(it == "probe") },
        { "a".repeat(64) },
        publication = this,
        retainedPins = pins,
        work = work)
  }

  override fun <T> withObservation(fence: ResourceFenceV3, work: (ResourceSessionScopeV3) -> T): T =
      run(ResourceAuthorizationKindV3.OBSERVATION, identity, fence, null, work)

  override fun <T> withEnrollment(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      work: (ResourceSessionScopeV3) -> T
  ): T = run(ResourceAuthorizationKindV3.ENROLLMENT, identity, fence, null, work)

  override fun <T> withCurrent(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      work: (ResourceSessionScopeV3) -> T
  ): T = run(ResourceAuthorizationKindV3.CURRENT, identity, fence, null, work)

  override fun <T> withCandidate(
      identity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      transitionTicket: String,
      work: (ResourceSessionScopeV3) -> T
  ): T = run(ResourceAuthorizationKindV3.CANDIDATE, identity, currentFence, transitionTicket, work)

  override fun <T> withCleanup(
      previousIdentity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      cleanupTicket: String,
      work: (ResourceSessionScopeV3) -> T
  ): T =
      run(ResourceAuthorizationKindV3.CLEANUP, previousIdentity, currentFence, cleanupTicket, work)

  override fun recordEnrollment(domain: String, durableHeadJSON: String) {
    check(domain == "storage")
    val coverage =
        JSONObject(durableHeadJSON)
            .getJSONObject("environments")
            .getJSONObject(identity.environment)
    enrollments[domain] =
        ResourceEnrollmentV3(
            coverage.getString("coverageId"),
            identity.environment,
            coverage.getLong("startGeneration"))
  }

  override fun recordAdmission(domain: String, durableHeadJSON: String) {
    check(domain == "storage")
  }

  override fun recordCleanupConfirmation(domain: String, durableHeadJSON: String, basis: String) {
    check(domain == "storage" && basis == "physical")
    confirmations++
  }

  override fun cachedCleanupConfirmation(domain: String): ResourceNativeConfirmationV3? = null
}

class StorageProbeActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val label =
        TextView(this).also {
          it.text = "Running actual Storage V3 probe"
          setContentView(it)
        }
    val runId = intent.getStringExtra("runId") ?: UUID.randomUUID().toString()
    File(filesDir, "storage-v3-result.json")
        .writeText(JSONObject().put("runId", runId).put("status", "running").toString())
    Thread {
      val report =
          try {
            probe().put("passed", true)
          } catch (error: Throwable) {
            JSONObject()
                .put("passed", false)
                .put("error", error.toString())
                .put("stack", error.stackTraceToString())
          }
      report.put("runId", runId)
      File(filesDir, "storage-v3-result.json").writeText(report.toString(2))
      runOnUiThread { label.text = report.toString(2) }
    }
        .start()
  }

  private fun probe(): JSONObject {
    fun hash(value: JSONObject) =
        java.security.MessageDigest.getInstance("SHA-256")
            .digest(FoundationResourceJsonV3.bytes(value))
            .joinToString("") { "%02x".format(it) }
    val a = Authority(packageName)
    val owner = FoundationStorageLifecycleOwnerV3(this, a)
    val installation = "android-storage-v3-probe"
    val existing = owner.inspectHead(installation)?.let(::JSONObject)
    var generation = 10L
    if (existing != null) {
      for (kind in listOf("live", "legacy")) {
        val rows = existing.getJSONArray(kind)
        for (i in 0 until rows.length()) generation =
            maxOf(
                generation,
                rows.getJSONObject(i).getJSONObject("identity").getLong("generation") + 1)
      }
      generation =
          maxOf(
              generation,
              existing
                  .getJSONObject("environments")
                  .getJSONObject("production")
                  .getLong("retiredThrough") + 1)
    }
    a.identity =
        ResourceIdentityV3(installation, packageName, "production", "probe-account", generation)
    a.fence =
        ResourceFenceV3(installation, "boot-$generation", "realm", "production", generation, 1)
    a.closed = generation - 1
    val old = a.identity.copy(generation = generation - 1)
    a.pins = listOf(old, a.identity)
    val sourceScope =
        JSONObject()
            .put("appId", packageName)
            .put("environment", "production")
            .put("accountId", "probe-account")
            .put("moduleId", "probe")
    val sourceAccount = JSONObject(sourceScope.toString()).also { it.remove("moduleId") }
    val oldFile = File(filesDir, "foundation/pointers/storage/${hash(sourceScope)}.json")
    val oldAccount =
        File(filesDir, "foundation/pointers/storage-accounts/${hash(sourceAccount)}.json")
    if (existing == null) {
      val rawIdentity = FoundationResourceJsonV3.json(old).also { it.remove("appId") }
      val target = hash(rawIdentity)
      val state =
          JSONObject()
              .put("formatVersion", 2)
              .put("account", sourceAccount)
              .put("epoch", "legacy-epoch")
              .put("scopes", JSONObject().put(hash(sourceScope), sourceScope))
              .put("pendingCleanup", JSONObject.NULL)
              .put("cleanupReceipts", JSONObject())
              .put(
                  "identityTargets",
                  JSONObject()
                      .put(
                          target,
                          JSONObject()
                              .put("identity", rawIdentity)
                              .put("transactionId", target)
                              .put("expectedEpoch", "legacy-epoch")))
      oldAccount.parentFile!!.mkdirs()
      oldAccount.writeText(state.toString())
      oldFile.parentFile!!.mkdirs()
      oldFile.writeText(
          JSONObject()
              .put("formatVersion", 1)
              .put("scope", sourceScope)
              .put("epoch", "legacy-epoch")
              .put("revision", 7)
              .put(
                  "current",
                  JSONObject()
                      .put("schemaVersion", 1)
                      .put("data", JSONObject().put("actualOldValue", "preserve-until-cleanup"))
                      .put("digest", "a".repeat(64)))
              .put("backup", JSONObject.NULL)
              .toString())
    }
    owner.enrollCurrent(a.identity, a.fence)
    for (domain in listOf("debug", "image", "network")) a.enrollments[domain] =
        ResourceEnrollmentV3(domain, "production", generation)
    if (existing == null) {
      check(oldFile.readText().contains("actualOldValue"))
      check(
          File(filesDir, "foundation-storage-v3/legacy/manifest.enc").readBytes().let {
            !String(it).contains("actualOldValue")
          })
      check(
          owner.beginCleanup(old, a.fence, "legacy-cleanup").getString("status") == "pending" &&
              a.confirmations == 0 &&
              oldFile.exists())
      check(
          owner.completeCleanup(old, a.fence, "legacy-cleanup").getString("status") ==
              "completed" && a.confirmations == 1 && !oldFile.exists())
      check(oldAccount.exists()) // Still protected by the actual retained native pin.
      a.pins = listOf(a.identity)
      owner.compact(a.fence)
      check(!oldAccount.exists())
    }
    val lease = owner.openStorageLease(a.identity, a.fence, "probe").getString("leaseId")
    check(owner.readStorage(a.identity, a.fence, lease).getLong("revision") == 0L)
    for (i in 0L until 140) check(
        owner
            .writeStorage(a.identity, a.fence, lease, "write-$generation-$i", i, "{\"counter\":$i}")
            .getLong("revision") == i + 1)
    check(
        owner
            .inspectStorageWrite(a.identity, a.fence, lease, "write-$generation-0")
            .getString("status") == "unknown")
    check(owner.readStorage(a.identity, a.fence, lease).getLong("revision") == 140L)
    var denied = false
    try {
      FoundationStorageLegacyBarrierV3.withTransaction(this) {
        FoundationStorageLegacyBarrierV3.checkAccess("pointers/storage/old")
      }
    } catch (_: Exception) {
      denied = true
    }
    check(denied)
    val previous = a.identity
    a.identity = previous.copy(accountId = null, generation = generation + 1)
    a.fence = a.fence.copy(generation = generation + 1, revision = 2)
    a.closed = generation
    a.pins = listOf(previous, a.identity)
    check(owner.beginCleanup(previous, a.fence, "v3-cleanup").getString("status") == "pending")
    check(owner.completeCleanup(previous, a.fence, "v3-cleanup").getString("status") == "completed")
    a.pins = listOf(a.identity)
    owner.compact(a.fence)
    return JSONObject()
        .put("generation", generation)
        .put("legacyFirstInstall", existing == null)
        .put("actualEncryptedManifest", true)
        .put("nativeLease", true)
        .put("writes", 140)
        .put("receiptPrunedUnknown", true)
        .put("physicalCleanup", true)
        .put("genericBarrier", true)
        .put("fullSessionIntegration", false)
  }
}
