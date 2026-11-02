package org.foundation.http

import android.content.Context
import java.io.File
import java.io.RandomAccessFile
import java.nio.file.Files
import java.security.MessageDigest
import org.foundation.session.FoundationSessionEmbeddedDomainReducerV3
import org.foundation.storage.*
import org.json.JSONArray
import org.json.JSONObject

/**
 * Actual Network owner/files/locks on JVM; Session publication and Android fsync are explicit
 * models.
 */
private class CleanupSession(private val context: Context) : NativeHttpSessionServiceV3 {
  val identity =
    ResourceIdentityV3("installation-a", context.packageName, "development", "old-a", 1)
  val fence = ResourceFenceV3("installation-a", "boot-b", "realm-b", "development", 2, 5)
  var protectedHead = newHead("retiring")
  var reads = 0
  var scopes = 0
  var publications = 0
  var commands = 0
  var confirmationCalls = 0
  var confirmation: String? = null
  var beforeRead: (Int) -> Unit = {}
  var beforePublication: () -> Unit = {}
  var afterPublication: () -> Unit = {}
  var wrongCallback: String? = null
  var secondClosed = 1L
  var enrollment = ResourceEnrollmentV3("coverage-a", "development", 0)

  fun newHead(status: String?, legacy: Boolean = false): JSONObject {
    val own =
      JSONObject()
        .put("identity", FoundationResourceJsonV3.json(identity))
        .put("status", status ?: "retiring")
        .put("payload", JSONObject())
    if (legacy) own.put("sourceVersion", 2).put("sourceDigest", "a".repeat(64))
    val other =
      JSONObject()
        .put(
          "identity",
          FoundationResourceJsonV3.json(identity.copy(accountId = "other", generation = 0)),
        )
        .put("status", "completed")
        .put("payload", JSONObject().put("kept", "unchanged"))
    return JSONObject()
      .put("formatVersion", 3)
      .put("domain", "network")
      .put("appId", context.packageName)
      .put("installation", identity.installation)
      .put("revision", 7)
      .put(
        "environments",
        JSONObject()
          .put(
            "development",
            JSONObject()
              .put("coverageId", "coverage-a")
              .put("startGeneration", 0)
              .put("retiredThrough", -1),
          ),
      )
      .put("references", JSONObject().put("legacyNegative", JSONObject.NULL))
      .put("live", JSONArray().put(other).also { if (status != null && !legacy) it.put(own) })
      .put("legacy", JSONArray().also { if (status != null && legacy) it.put(own) })
  }

  fun expectedFinish(head: JSONObject): JSONObject {
    val ctx =
      JSONObject()
        .put("kind", "cleanup")
        .put("identity", FoundationResourceJsonV3.json(identity))
        .put(
          "fence",
          JSONObject()
            .put("installation", fence.installation)
            .put("bootId", fence.bootId)
            .put("realmId", fence.realmId)
            .put("environment", fence.environment)
            .put("generation", fence.generation)
            .put("revision", fence.revision),
        )
        .put("ticket", "cleanup-a")
        .put("producerClosedThrough", 1)
        .put(
          "enrollment",
          JSONObject()
            .put("coverageId", "coverage-a")
            .put("environment", "development")
            .put("startGeneration", 0),
        )
        .put("retainedPins", JSONArray().put(FoundationResourceJsonV3.json(identity)))
    return FoundationSessionEmbeddedDomainReducerV3.apply(
      JSONObject(head.toString()),
      JSONObject().put("kind", "finish"),
      ctx,
    )
  }

  private val publication =
    object : ResourceSessionPublicationV3 {
      override fun readEmbeddedDomainHead(domain: String): String {
        check(domain == "network")
        beforeRead(++reads)
        return canonical(protectedHead)
      }

      override fun applyEmbeddedDomainCommand(domain: String, commandJSON: String): String {
        commands++
        error("Cleanup finish must not publish a separate embedded command")
      }

      override fun recordEnrollment(domain: String, durableHeadJSON: String) =
        error("not enrollment")

      override fun recordAdmission(domain: String, durableHeadJSON: String) = error("not admission")

      override fun cachedCleanupConfirmation(domain: String): ResourceNativeConfirmationV3? = null

      override fun recordCleanupConfirmation(
        domain: String,
        durableHeadJSON: String,
        basis: String,
      ) {
        check(domain == "network")
        confirmationCalls++
        beforePublication()
        val candidate = JSONObject(durableHeadJSON)
        check(canonical(expectedFinish(protectedHead)) == canonical(candidate)) {
          "Not equivalent to actual EmbeddedReducer.finish"
        }
        check(
          basis == (if (target(protectedHead) == null) "covered-empty" else "physical") ||
            basis == "retired-range"
        )
        val proof =
          JSONObject()
            .put("basis", basis)
            .put("coverageId", "coverage-a")
            .put("headRevision", candidate.get("revision"))
            .toString()
        if (confirmation != proof) {
          publications++
          confirmation = proof
        }
        protectedHead = JSONObject(durableHeadJSON)
        afterPublication()
      }
    }

  override fun <T> withCleanup(
    previousIdentity: ResourceIdentityV3,
    currentFence: ResourceFenceV3,
    cleanupTicket: String,
    work: (ResourceSessionScopeV3) -> T,
  ): T {
    check(previousIdentity == identity && currentFence == fence && cleanupTicket == "cleanup-a")
    val scopeNumber = ++scopes
    val corrupt = scopeNumber == 2
    return ResourceSessionScopeV3.runAuthorized(
      ResourceAuthorizationKindV3.CLEANUP,
      if (corrupt && wrongCallback == "identity") identity.copy(accountId = "wrong") else identity,
      if (corrupt && wrongCallback == "fence") fence.copy(realmId = "wrong") else fence,
      if (corrupt && wrongCallback == "ticket") "wrong-ticket" else cleanupTicket,
      if (scopeNumber % 2 == 0) secondClosed else 1,
      mapOf("network" to enrollment),
      {},
      { error("not lease") },
      publication = publication,
      retainedPins =
        listOf(
          if (corrupt && wrongCallback == "identity") identity.copy(accountId = "wrong")
          else identity
        ),
      work = work,
    )
  }

  override fun inspectNetworkHead(installation: String): String = canonical(protectedHead)

  override fun <T> withCurrentNetwork(
    identity: ResourceIdentityV3,
    fence: ResourceFenceV3,
    moduleId: String,
    authentication: String,
    work: (ResourceSessionScopeV3, String?) -> T,
  ): T = error("not current")

  override fun <T> withObservation(fence: ResourceFenceV3, work: (ResourceSessionScopeV3) -> T): T =
    error("not observation")

  override fun <T> withEnrollment(
    identity: ResourceIdentityV3,
    fence: ResourceFenceV3,
    work: (ResourceSessionScopeV3) -> T,
  ): T = error("not enrollment")

  override fun <T> withCurrent(
    identity: ResourceIdentityV3,
    fence: ResourceFenceV3,
    work: (ResourceSessionScopeV3) -> T,
  ): T = error("not current")

  override fun <T> withCandidate(
    identity: ResourceIdentityV3,
    currentFence: ResourceFenceV3,
    transitionTicket: String,
    work: (ResourceSessionScopeV3) -> T,
  ): T = error("not candidate")

  fun target(head: JSONObject): JSONObject? =
    listOf("live", "legacy")
      .flatMap { n ->
        head.getJSONArray(n).let { a -> (0 until a.length()).map { a.getJSONObject(it) } }
      }
      .singleOrNull {
        canonical(it.getJSONObject("identity")) ==
          canonical(FoundationResourceJsonV3.json(identity))
      }
}

private fun canonical(v: Any) = FoundationResourceJsonV3.canonical(v)

private fun expect(code: String, block: () -> Unit) {
  var failure: Throwable? = null
  try {
    block()
  } catch (e: Throwable) {
    failure = e
  }
  check(
    failure != null && (failure!!.message == code || failure!!.message?.contains(code) == true)
  ) {
    "expected $code; got $failure"
  }
}

fun main(args: Array<String>) {
  val base = File(args[0]).apply { mkdirs() }
  var passed = 0
  fun scenario(
    name: String,
    run: (Context, CleanupSession, NativeNetworkOwnerV3, File, File) -> Unit,
  ) {
    val context = Context(File(base, name).apply { mkdirs() })
    val session = CleanupSession(context)
    val owner =
      NativeNetworkOwnerV3::class
        .java
        .getDeclaredConstructor(Context::class.java)
        .apply { isAccessible = true }
        .newInstance(context)
    NativeNetworkOwnerV3::class
      .java
      .getDeclaredMethod("configure", NativeHttpSessionServiceV3::class.java)
      .apply { isAccessible = true }
      .invoke(owner, session)
    val root = File(context.noBackupFilesDir, "foundation-network-v3").apply { mkdirs() }
    val key =
      MessageDigest.getInstance("SHA-256")
        .digest(canonical(FoundationResourceJsonV3.json(session.identity)).toByteArray())
        .joinToString("") { "%02x".format(it) }
    try {
      run(context, session, owner, root, File(root, "owned/$key"))
      passed++
      println("PASS " + name)
    } finally {
      android.system.Os.beforeFsync = {}
    }
  }
  fun complete(s: CleanupSession, o: NativeNetworkOwnerV3) =
    o.cleanup(s.identity, s.fence, "cleanup-a", false)
  for (legacy in listOf(false, true)) for (status in
    listOf<String?>(null, "retiring", "completed")) scenario("differential-$legacy-$status") {
    _,
    s,
    o,
    _,
    owned ->
    s.protectedHead = s.newHead(status, legacy)
    val before = canonical(s.protectedHead)
    val expected = canonical(s.expectedFinish(s.protectedHead))
    if (status != null) {
      File(owned, "module-${"a".repeat(64)}").mkdirs()
      File(owned, "module-${"a".repeat(64)}/transfer-00000000-0000-0000-0000-000000000001.bin")
        .writeText("synthetic")
    }
    s.beforePublication = { check(!owned.exists()) }
    val reply = complete(s, o)
    check(canonical(s.protectedHead) == expected)
    check(reply.getString("status") == "completed")
    check(reply.getString("basis") == if (status == null) "covered-empty" else "physical")
    check(s.publications == 1 && s.commands == 0 && s.reads == 4)
    check(status != "retiring" || before != canonical(s.protectedHead))
    complete(s, o)
    check(s.publications == 1 && s.commands == 0)
  }
  for (field in listOf("identity", "fence", "ticket")) scenario("wrong-native-$field") {
    _,
    s,
    o,
    _,
    _ ->
    s.wrongCallback = field
    expect("E_NETWORK_V3_AUTHORITY") { complete(s, o) }
    check(s.publications == 0)
  }
  scenario("second-fresh-closed-rejected") { _, s, o, _, _ ->
    s.secondClosed = 0
    expect("E_NETWORK_V3_PRODUCER_OPEN") { complete(s, o) }
    check(s.publications == 0)
  }
  for (status in listOf("prepared", "unknown")) scenario("reject-$status") { _, s, o, _, _ ->
    s.protectedHead = s.newHead(status)
    var rejected = false
    try {
      s.expectedFinish(s.protectedHead)
    } catch (_: Throwable) {
      rejected = true
    }
    check(rejected)
    expect("E_NETWORK_V3_CLEANUP_NOT_BEGUN") { complete(s, o) }
    check(s.publications == 0)
  }
  scenario("duplicate-target-rejected") { _, s, o, _, _ ->
    s.protectedHead
      .getJSONArray("legacy")
      .put(
        JSONObject(s.target(s.protectedHead)!!.toString())
          .put("sourceVersion", 2)
          .put("sourceDigest", "a".repeat(64))
      )
    var specRejected = false
    try {
      s.expectedFinish(s.protectedHead)
    } catch (_: Throwable) {
      specRejected = true
    }
    check(specRejected)
    expect("E_NETWORK_V3_HEAD") { complete(s, o) }
    check(s.confirmationCalls == 0 && s.publications == 0)
  }
  scenario("capacity") { _, s, o, _, _ ->
    s.protectedHead.put("revision", 9007199254740991L)
    var rejected = false
    try {
      s.expectedFinish(s.protectedHead)
    } catch (_: Throwable) {
      rejected = true
    }
    check(rejected)
    expect("E_IDENTITY_METADATA_CAPACITY") { complete(s, o) }
    check(s.publications == 0)
  }
  scenario("unchanged-max-revision") { _, s, o, _, _ ->
    s.protectedHead = s.newHead("completed").put("revision", 9007199254740991L)
    check(complete(s, o).getLong("headRevision") == 9007199254740991L)
    check(s.publications == 1)
  }
  scenario("fresh-cas-revision") { _, s, o, _, _ ->
    s.beforeRead = { n -> if (n == 3) s.protectedHead.put("revision", 8) }
    expect("E_NETWORK_V3_HEAD_CAS") { complete(s, o) }
    check(s.publications == 0 && s.reads == 3)
  }
  scenario("fresh-cas-full-head") { _, s, o, _, _ ->
    s.beforeRead = { n ->
      if (n == 3) s.protectedHead.getJSONObject("references").put("changed", true)
    }
    expect("E_NETWORK_V3_HEAD_CAS") { complete(s, o) }
    check(s.publications == 0)
  }
  scenario("coverage-rejected") { _, s, o, _, _ ->
    s.enrollment = ResourceEnrollmentV3("other", "development", 0)
    expect("E_NETWORK_V3_COVERAGE") { complete(s, o) }
    check(s.publications == 0)
  }
  scenario("covered-empty-lost-owner") { _, s, o, _, owned ->
    s.protectedHead = s.newHead(null)
    owned.mkdirs()
    expect("E_NETWORK_V3_LOST_OWNER") { complete(s, o) }
    check(s.publications == 0)
  }
  scenario("physical-invalid-file") { _, s, o, _, owned ->
    owned.mkdirs()
    File(owned, "foreign.bin").writeText("preserve")
    expect("E_NETWORK_V3_INVENTORY") { complete(s, o) }
    check(s.publications == 0 && File(owned, "foreign.bin").exists())
  }
  scenario("physical-symlink") { _, s, o, _, owned ->
    owned.mkdirs()
    val target = File(owned.parentFile, "not-owned").apply { writeText("preserve") }
    Files.createSymbolicLink(File(owned, "link").toPath(), target.toPath())
    expect("E_NETWORK_V3_INVENTORY") { complete(s, o) }
    check(s.publications == 0 && target.readText() == "preserve")
  }
  scenario("physical-fsync-failure") { _, s, o, _, owned ->
    owned.mkdirs()
    android.system.Os.beforeFsync = { path ->
      if (path == owned.path) error("physical-fsync-failed")
    }
    expect("physical-fsync-failed") { complete(s, o) }
    check(s.publications == 0)
    android.system.Os.beforeFsync = {}
    check(complete(s, o).getString("status") == "completed" && s.publications == 1)
  }
  scenario("flight-not-drained") { _, s, o, root, _ ->
    val key =
      MessageDigest.getInstance("SHA-256")
        .digest(canonical(FoundationResourceJsonV3.json(s.identity)).toByteArray())
        .joinToString("") { "%02x".format(it) }
    RandomAccessFile(File(root, "flight-$key.lock"), "rw").use { f ->
      f.channel.lock().use {
        check(complete(s, o).getString("status") == "pending")
        check(s.publications == 0)
      }
    }
    check(complete(s, o).getString("status") == "completed" && s.publications == 1)
  }
  scenario("postcommit-readback-fails-then-reenter") { _, s, o, _, _ ->
    s.beforeRead = { n -> if (n == 4) error("readback-unavailable") }
    expect("readback-unavailable") { complete(s, o) }
    check(s.publications == 1 && s.target(s.protectedHead)!!.getString("status") == "completed")
    s.beforeRead = {}
    check(complete(s, o).getString("status") == "completed")
    check(s.publications == 1 && s.commands == 0)
  }
  scenario("postcommit-readback-mismatch") { _, s, o, _, _ ->
    s.beforeRead = { n -> if (n == 4) s.protectedHead.put("revision", 9) }
    expect("E_NETWORK_V3_READBACK") { complete(s, o) }
    check(s.publications == 1 && s.commands == 0)
  }
  scenario("confirmation-throws-after-commit") { _, s, o, _, _ ->
    s.afterPublication = { error("unknown-after-commit") }
    expect("unknown-after-commit") { complete(s, o) }
    check(s.publications == 1 && s.commands == 0)
  }
  scenario("precommit-confirmation-failure") { _, s, o, _, _ ->
    s.beforePublication = { error("confirmation-unavailable") }
    expect("confirmation-unavailable") { complete(s, o) }
    check(s.publications == 0 && s.commands == 0)
  }
  scenario("retired-range-unchanged-path") { _, s, o, _, _ ->
    s.protectedHead = s.newHead(null)
    s.protectedHead
      .getJSONObject("environments")
      .getJSONObject("development")
      .put("retiredThrough", 1)
    val reply = complete(s, o)
    check(
      reply.getString("basis") == "retired-range" &&
        s.reads == 1 &&
        s.scopes == 1 &&
        s.publications == 1 &&
        s.commands == 0
    )
  }
  println(
    "PASS scenarios=" +
      passed +
      " actual Network owner + actual pure EmbeddedReducer.finish; modeled Session publication/Android fsync, no OS/WAL claim"
  )
}
