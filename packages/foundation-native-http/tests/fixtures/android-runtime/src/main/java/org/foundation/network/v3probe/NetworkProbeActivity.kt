package org.foundation.network.v3probe

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.widget.TextView
import com.facebook.react.bridge.*
import com.facebook.react.soloader.OpenSourceMergedSoMapping
import com.facebook.soloader.SoLoader
import java.io.File
import java.lang.reflect.Proxy
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.foundation.http.*
import org.foundation.storage.*
import org.foundation.session.FoundationSessionEmbeddedDomainReducerV3
import org.json.JSONArray
import org.json.JSONObject

/**
 * Real RN bridge classes/JNI, actual Android/OkHttp/file locks/SAF; JS runtime and authenticated
 * Session ledger are explicitly replaced by compiled native fixtures.
 */
private class ProbeContext(context: android.content.Context) : BridgeReactContext(context) {
  val progressEvents = java.util.concurrent.atomic.AtomicInteger()
  @Volatile var onProgress: (() -> Unit)? = null

  @Suppress("UNCHECKED_CAST")
  override fun <T : JavaScriptModule> getJSModule(type: Class<T>): T =
      Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { _, method, args ->
        if (method.name == "emit" && args?.getOrNull(0) == "FoundationNetworkProgress") {
          progressEvents.incrementAndGet()
          onProgress?.invoke()
        }
        null
      } as T
}

private class Result {
  private val latch = CountDownLatch(1)
  @Volatile var value: Any? = null
  @Volatile var code: String? = null
  val promise =
      Proxy.newProxyInstance(Promise::class.java.classLoader, arrayOf(Promise::class.java)) {
          _,
          method,
          args ->
        when (method.name) {
          "resolve" -> {
            value = args?.getOrNull(0)
            latch.countDown()
          }
          "reject" -> {
            code = args?.getOrNull(0)?.toString() ?: "E_UNKNOWN"
            latch.countDown()
          }
        }
        null
      } as Promise

  fun await(): Any? {
    check(latch.await(40, TimeUnit.SECONDS)) { "Native promise timed out" }
    check(code == null) { "Native rejected $code" }
    return value
  }

  fun awaitCode(): String? {
    check(latch.await(10, TimeUnit.SECONDS))
    return code
  }
}

private fun fenceJSON(value: ResourceFenceV3) =
    JSONObject()
        .put("installation", value.installation)
        .put("bootId", value.bootId)
        .put("realmId", value.realmId)
        .put("environment", value.environment)
        .put("generation", value.generation)
        .put("revision", value.revision)

private class Authority(private val context: android.content.Context) : NativeHttpSessionServiceV3 {
  val networkCalls = java.util.concurrent.atomic.AtomicInteger()
  @Volatile var denyNetwork = false
  @Volatile var denyNetworkCall = -1
  val installation = "network-probe-" + UUID.randomUUID()
  var identity =
      ResourceIdentityV3(installation, context.packageName, "development", "account-a", 1)
  var fence =
      ResourceFenceV3(installation, "boot-" + UUID.randomUUID(), "realm-a", "development", 1, 1)
  var closed = -1L
  var pins = listOf(identity)
  var head =
      JSONObject()
          .put("formatVersion", 3)
          .put("domain", "network")
          .put("installation", installation)
          .put("appId", context.packageName)
          .put("revision", 0)
          .put("environments", JSONObject())
          .put("live", JSONArray())
          .put("legacy", JSONArray())
          .put("references", JSONObject().put("legacyNegative", JSONObject.NULL))
  var enrollments =
      RESOURCE_DOMAINS_V3.filter { it != "network" }
          .associateWith { ResourceEnrollmentV3("fixture-$it", "development", 1) }
          .toMutableMap()
  var confirmations = 0
  private var serial = 0
  private val mutex = Any()

  private fun <T> run(
      kind: ResourceAuthorizationKindV3,
      target: ResourceIdentityV3,
      actual: ResourceFenceV3,
      ticket: String?,
      work: (ResourceSessionScopeV3) -> T
  ): T =
      synchronized(mutex) {
        check(actual == fence) { "E_STALE_FENCE" }
        check(
            if (kind == ResourceAuthorizationKindV3.CLEANUP) target.generation <= closed
            else target == identity) {
              "E_IDENTITY_RETIRED"
            }
        val publication =
            object : ResourceSessionPublicationV3 {
              override fun readEmbeddedDomainHead(domain: String) =
                  FoundationResourceJsonV3.canonical(head)

              override fun applyEmbeddedDomainCommand(domain: String, commandJSON: String): String {
                check(domain == "network")
                val c =
                    JSONObject()
                        .put("kind", kind.name.lowercase())
                        .put("identity", FoundationResourceJsonV3.json(target))
                        .put("fence", fenceJSON(actual))
                        .put("ticket", ticket ?: JSONObject.NULL)
                        .put("producerClosedThrough", closed)
                        .put(
                            "retainedPins",
                            JSONArray(pins.map { FoundationResourceJsonV3.json(it) }))
                val enrollment = enrollments["network"]
                c.put(
                    "enrollment",
                    enrollment?.let {
                      JSONObject()
                          .put("coverageId", it.coverageId)
                          .put("environment", it.environment)
                          .put("startGeneration", it.startGeneration)
                    } ?: JSONObject.NULL)
                val next =
                    FoundationSessionEmbeddedDomainReducerV3.apply(head, JSONObject(commandJSON), c)
                val file = File(context.filesDir, "head-${installation}-${++serial}.json")
                java.io.FileOutputStream(file).use {
                  it.write(FoundationResourceJsonV3.bytes(next))
                  it.fd.sync()
                }
                head = FoundationResourceJsonV3.parse(file.readBytes()) as JSONObject
                return FoundationResourceJsonV3.canonical(head)
              }

              override fun recordEnrollment(domain: String, durableHeadJSON: String) {
                val slot =
                    JSONObject(durableHeadJSON)
                        .getJSONObject("environments")
                        .getJSONObject("development")
                enrollments[domain] =
                    ResourceEnrollmentV3(
                        slot.getString("coverageId"),
                        "development",
                        slot.getLong("startGeneration"))
              }

              override fun recordAdmission(domain: String, durableHeadJSON: String) {
                check(JSONObject(durableHeadJSON).getJSONArray("live").length() <= 1)
              }

              override fun recordCleanupConfirmation(
                  domain: String,
                  durableHeadJSON: String,
                  basis: String
              ) {
                check(basis in setOf("physical", "covered-empty", "retired-range"))
                confirmations++
              }

              override fun cachedCleanupConfirmation(
                  domain: String
              ): ResourceNativeConfirmationV3? = null
            }
        ResourceSessionScopeV3.runAuthorized(
            kind,
            target,
            actual,
            ticket,
            closed,
            enrollments,
            { check(it == "probe") },
            { error("No Storage mint in network probe") },
            publication = publication,
            retainedPins = pins,
            work = work)
      }

  override fun inspectNetworkHead(installation: String): String? =
      synchronized(mutex) {
        check(installation == this.installation)
        FoundationResourceJsonV3.canonical(head)
      }

  override fun <T> withEnrollment(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      work: (ResourceSessionScopeV3) -> T
  ) = run(ResourceAuthorizationKindV3.ENROLLMENT, identity, fence, null, work)

  override fun <T> withCurrent(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      work: (ResourceSessionScopeV3) -> T
  ) = run(ResourceAuthorizationKindV3.CURRENT, identity, fence, null, work)

  override fun <T> withCandidate(
      identity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      transitionTicket: String,
      work: (ResourceSessionScopeV3) -> T
  ) = run(ResourceAuthorizationKindV3.CANDIDATE, identity, currentFence, transitionTicket, work)

  override fun <T> withCleanup(
      previousIdentity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      cleanupTicket: String,
      work: (ResourceSessionScopeV3) -> T
  ) = run(ResourceAuthorizationKindV3.CLEANUP, previousIdentity, currentFence, cleanupTicket, work)

  override fun <T> withObservation(fence: ResourceFenceV3, work: (ResourceSessionScopeV3) -> T) =
      run(ResourceAuthorizationKindV3.OBSERVATION, identity, fence, null, work)

  override fun <T> withCurrentNetwork(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      moduleId: String,
      authentication: String,
      work: (ResourceSessionScopeV3, String?) -> T
  ): T {
    val call = networkCalls.incrementAndGet()
    check(!denyNetwork && call != denyNetworkCall) { "E_STALE_FENCE" }
    return withCurrent(identity, fence) { scope ->
      scope.requireCurrentProducer("network", moduleId)
      work(
          scope, if (authentication == "native-session") "Bearer isolated-native-fixture" else null)
    }
  }
}

class NetworkProbeActivity : Activity() {
  private lateinit var react: ProbeContext
  private val report = JSONObject().put("passed", false).put("fullSessionIntegration", false)
  private lateinit var display: TextView

  private fun event(name: String) {
    report.put(name, true)
    save()
    val snapshot = report.toString(2)
    runOnUiThread { display.text = snapshot }
  }

  private fun save() {
    File(filesDir, "network-v3-result.json").writeText(report.toString(2))
  }

  override fun onCreate(state: Bundle?) {
    super.onCreate(state)
    display = TextView(this)
    setContentView(display)
    report.put("runId", intent.getStringExtra("runId"))
    SoLoader.init(this, OpenSourceMergedSoMapping)
    react = ProbeContext(this)
    react.onHostResume(this)
    Thread {
      try {
        runProbe()
        report.put("passed", true)
      } catch (error: Throwable) {
        report.put("error", error.stackTraceToString())
        android.util.Log.e("NetworkV3Probe", "failed", error)
      } finally {
        save()
        val snapshot = report.toString(2)
        runOnUiThread { display.text = snapshot }
      }
    }
        .start()
  }

  override fun onActivityResult(request: Int, result: Int, data: Intent?) {
    super.onActivityResult(request, result, data)
    react.onActivityResult(this, request, result, data)
  }

  private fun runProbe() {
    if (File(noBackupFilesDir, "foundation-network-v3/managed.marker").exists()) {
      val cold = FoundationNetworkModule(react)
      try {
        val denial = Result()
        cold.request(Arguments.makeNativeMap(mapOf("protocolVersion" to 1)), denial.promise)
        check(denial.awaitCode() != null)
        event("coldManagedMarkerRefusesLegacy")
      } finally {
        cold.invalidate()
      }
    }
    val source = Authority(this)
    val config =
        HttpHostConfiguration(
            transportPolicy = HttpTransportPolicy { it.host == "127.0.0.1" },
            sessionV3 = source,
            controlAuthorizationPolicy =
                HttpControlAuthorizationPolicy { module, url ->
                  module == "probe" && url.host == "127.0.0.1" && url.encodedPath == "/control"
                })
    val module = FoundationNetworkModule(react, config)
    val owner = FoundationNetworkLifecycleOwnerV3(this, config)
    try {
      owner.enrollCurrent(source.identity, source.fence)
      event("actualKeystoreEnrollment")
      val base = "http://127.0.0.1:" + intent.getIntExtra("port", 0)
      var sequence = 0
      fun input(path: String): MutableMap<String, Any?> =
          mutableMapOf(
              "protocolVersion" to 3,
              "current" to
                  mapOf(
                      "protocolVersion" to 3,
                      "identity" to
                          FoundationResourceJsonV3.json(source.identity).let { jsonMap(it) },
                      "fence" to jsonMap(fenceJSON(source.fence))),
              "authentication" to "native-session",
              "requestId" to "actual-${++sequence}",
              "taskId" to "task-$sequence",
              "moduleId" to "probe",
              "sessionId" to "session-probe",
              "url" to base + path,
              "headers" to emptyMap<String, String>())
      if (intent.getBooleanExtra("progressOnly", false)) {
        val observations = JSONArray()
        fun download(path: String, size: Int): Result {
          val result = Result()
          module.downloadV3(
              Arguments.makeNativeMap(
                  input(path).apply {
                    put("expectedSize", size)
                    put("maxBytes", size)
                  }),
              result.promise)
          return result
        }
        fun completed(name: String, path: String, size: Int): Int {
          val calls = source.networkCalls.get()
          val events = react.progressEvents.get()
          val result = download(path, size).await() as ReadableMap
          check(result.getString("handle")!!.startsWith("net3:"))
          check(result.getDouble("size") == size.toDouble())
          val delta = source.networkCalls.get() - calls
          observations.put(
              JSONObject()
                  .put("case", name)
                  .put("networkCurrentCalls", delta)
                  .put("progressEvents", react.progressEvents.get() - events)
                  .put("bytes", size))
          return delta
        }
        val baseline = completed("small-no-observer", "/progress-small", 64)
        check(baseline >= 2 && react.progressEvents.get() == 0)
        check(completed("3MiB-no-observer", "/progress-large", 3 * 1024 * 1024) == baseline)
        check(react.progressEvents.get() == 0)
        event("unobservedLargeDownloadHasNoPerChunkCurrentChecks")

        // A different RN event does not subscribe to network progress. Every
        // malformed/over-removal disables optional emission without authorizing IO.
        module.addListener("NotFoundationNetworkProgress")
        check(completed("other-event", "/progress-small", 64) == baseline)
        for (invalid in listOf(Double.NaN, Double.POSITIVE_INFINITY, -1.0, 0.5, 100.0)) {
          module.addListener("FoundationNetworkProgress")
          module.removeListeners(invalid)
          check(completed("conservative-removal", "/progress-small", 64) == baseline)
        }
        check(react.progressEvents.get() == 0)
        event("invalidListenerRemovalNeverCreatesObservers")

        module.addListener("FoundationNetworkProgress")
        val startEvents = react.progressEvents.get()
        val subscribedCalls = completed("observed-throttled", "/progress-slow", 512 * 1024)
        val emitted = react.progressEvents.get() - startEvents
        check(emitted >= 2 && subscribedCalls == baseline + emitted)
        event("eachObservedEventUsesFreshCurrent")
        module.removeListeners(1.0)

        module.addListener("FoundationNetworkProgress")
        val removedEvents = react.progressEvents.get()
        react.onProgress = { module.removeListeners(1.0) }
        check(completed("remove-during-stream", "/progress-slow", 512 * 1024) == baseline + 1)
        check(react.progressEvents.get() == removedEvents + 1)
        react.onProgress = null
        event("lastObserverRemovalStopsProgressChecksDuringDownload")

        module.addListener("FoundationNetworkProgress")
        val staleEvents = react.progressEvents.get()
        val staleCalls = source.networkCalls.get()
        react.onProgress = { source.denyNetwork = true }
        val stale = download("/progress-slow", 512 * 1024)
        check(stale.awaitCode() == "E_SESSION_UNAVAILABLE")
        check(react.progressEvents.get() == staleEvents + 1)
        check(source.networkCalls.get() > staleCalls + 2)
        react.onProgress = null
        source.denyNetwork = false
        module.removeListeners(1.0)
        event("subscribedLateCurrentRevocationRejectsNextEmission")

        // Even with no subscribers, the independent final publication gate
        // remains fresh; reject exactly that call after actual HTTP/body IO.
        source.denyNetworkCall = source.networkCalls.get() + baseline
        check(download("/progress-large", 3 * 1024 * 1024).awaitCode() == "E_FILE")
        source.denyNetworkCall = -1
        event("unobservedDownloadStillRejectsStalePublication")

        module.addListener("FoundationNetworkProgress")
        val cancelled = Result()
        val cancelInput =
            input("/progress-slow").apply {
              put("expectedSize", 512 * 1024)
              put("maxBytes", 512 * 1024)
            }
        val cancellation = Result()
        react.onProgress = {
          react.onProgress = null
          module.cancel(
              Arguments.makeNativeMap(
                  mapOf(
                      "requestId" to cancelInput["requestId"],
                      "moduleId" to "probe",
                      "sessionId" to "session-probe")),
              cancellation.promise)
        }
        module.downloadV3(Arguments.makeNativeMap(cancelInput), cancelled.promise)
        check(cancelled.awaitCode() == "E_CANCELLED")
        check(cancellation.await() == true)
        module.removeListeners(1.0)
        event("observedDownloadCancellationPreservesTerminalOutcome")
        report.put("progressObservation", observations)
        return
      }
      val request =
          input("/text").apply {
            put("method", "GET")
            put("maxResponseBytes", 1024)
          }
      val text = Result()
      module.requestV3(Arguments.makeNativeMap(request), text.promise)
      check((text.await() as ReadableMap).getString("bodyText") == "native-response")
      event("actualNativeTextRequest")
      val control =
          input("/control").apply {
            put("method", "GET")
            put("maxResponseBytes", 1024)
            put("authentication", "host-control")
            put("headers", mapOf("Authorization" to "Bearer external-provisioning"))
          }
      val controlled = Result()
      module.requestV3(Arguments.makeNativeMap(control), controlled.promise)
      controlled.await()
      event("actualHostControlExternalCredential")
      val disallowed =
          HashMap(control).apply {
            put("requestId", "control-denied")
            put("url", base + "/other")
          }
      val deniedControl = Result()
      module.requestV3(Arguments.makeNativeMap(disallowed), deniedControl.promise)
      check(deniedControl.awaitCode() == "E_HOST_CONTROL_POLICY")
      event("hostControlNativeOriginPathPolicy")
      val overwrite =
          HashMap(control).apply {
            put("requestId", "session-overwrite-denied")
            put("authentication", "native-session")
          }
      val deniedOverwrite = Result()
      module.requestV3(Arguments.makeNativeMap(overwrite), deniedOverwrite.promise)
      check(deniedOverwrite.awaitCode() != null)
      event("nativeSessionHeaderOverwriteDenied")
      val deniedModule =
          FoundationNetworkModule(
              react,
              HttpHostConfiguration(transportPolicy = config.transportPolicy, sessionV3 = source))
      try {
        val denial = Result()
        deniedModule.requestV3(
            Arguments.makeNativeMap(
                HashMap(control).apply { put("requestId", "default-policy-denied") }),
            denial.promise)
        check(denial.awaitCode() == "E_HOST_CONTROL_POLICY")
      } finally {
        deniedModule.invalidate()
      }
      event("defaultHostControlPolicyDenied")
      val download =
          input("/download").apply {
            put("expectedSize", 12)
            put("maxBytes", 1024)
          }
      val downloaded = Result()
      module.downloadV3(Arguments.makeNativeMap(download), downloaded.promise)
      val blob = downloaded.await() as ReadableMap
      check(blob.getString("handle")!!.startsWith("net3:"))
      event("actualPrivateDownload")
      val checksum =
          MessageDigest.getInstance("SHA-256").digest("local-upload".toByteArray()).joinToString(
              "") {
                "%02x".format(it)
              }
      val upload =
          input("/upload").apply {
            put("method", "POST")
            put("sourceHandle", blob.getString("handle"))
            put("expectedSize", 12)
            put("expectedSha256", checksum)
            put("body", mapOf("kind" to "raw", "contentType" to "application/octet-stream"))
            put("maxBytes", 1024)
            put("maxResponseBytes", 1024)
          }
      val uploaded = Result()
      module.uploadV3(Arguments.makeNativeMap(upload), uploaded.promise)
      check((uploaded.await() as ReadableMap).getInt("status") == 201)
      event("actualControlledUpload")
      var borrowed = ""
      owner.withTransferRead(source.identity, source.fence, "probe", blob.getString("handle")!!) {
          stream,
          info ->
        check(info.size == 12L)
        borrowed = stream.readBytes().toString(Charsets.UTF_8)
      }
      check(borrowed == "local-upload")
      event("actualNativeTransferConsumer")
      val pick =
          input("").apply {
            remove("url")
            remove("headers")
            remove("authentication")
            put("maxBytes", 1024)
            put("mimeTypes", listOf("*/*"))
          }
      val picked = Result()
      module.pickUploadV3(Arguments.makeNativeMap(pick), picked.promise)
      event("pickerAwaitingUser")
      val chosen = picked.await() as ReadableMap
      check(chosen.getDouble("size") == 12.0 && chosen.getString("sha256") == checksum)
      event("actualSystemFileSelection")
      val oldPickerCode =
          module.javaClass
              .getDeclaredField("pickerCode")
              .apply { isAccessible = true }
              .getInt(module)
      val otherModule = FoundationNetworkModule(react, config)
      try {
        val otherPick = Result()
        otherModule.pickUploadV3(
            Arguments.makeNativeMap(
                HashMap(pick).apply {
                  put("requestId", "other-instance-picker")
                  put("taskId", "other-instance-task")
                }),
            otherPick.promise)
        val newPickerCode =
            otherModule.javaClass
                .getDeclaredField("pickerCode")
                .apply { isAccessible = true }
                .getInt(otherModule)
        check(newPickerCode != oldPickerCode)
        val wrongResult = CountDownLatch(1)
        runOnUiThread {
          try {
            react.onActivityResult(
                this,
                oldPickerCode,
                RESULT_OK,
                Intent()
                    .setData(
                        android.provider.DocumentsContract.buildDocumentUri(
                            "org.foundation.network.v3probe.r1.documents", "upload")))
          } finally {
            wrongResult.countDown()
          }
        }
        check(wrongResult.await(5, TimeUnit.SECONDS))
        check(
            otherModule.javaClass
                .getDeclaredField("picker")
                .apply { isAccessible = true }
                .get(otherModule) != null)
        val cancelled = Result()
        otherModule.cancel(
            Arguments.makeNativeMap(
                mapOf(
                    "requestId" to "other-instance-picker",
                    "moduleId" to "probe",
                    "sessionId" to "session-probe")),
            cancelled.promise)
        cancelled.await()
        check(otherPick.awaitCode() != null)
        event("processUniquePickerCodeRejectsOtherInstanceResult")
      } finally {
        otherModule.invalidate()
      }

      val pickedUpload =
          HashMap(upload).apply {
            put("requestId", "actual-picker-upload")
            put("taskId", "task-picker-upload")
            put("sourceHandle", chosen.getString("handle"))
          }
      val sent = Result()
      module.uploadV3(Arguments.makeNativeMap(pickedUpload), sent.promise)
      sent.await()
      event("actualSelectedFileUpload")
      val borrowedOpen = CountDownLatch(1)
      val releaseBorrowed = CountDownLatch(1)
      val borrowedClosed = CountDownLatch(1)
      Thread {
        try {
          owner.withTransferRead(
              source.identity, source.fence, "probe", blob.getString("handle")!!) { _, _ ->
                borrowedOpen.countDown()
                check(releaseBorrowed.await(20, TimeUnit.SECONDS))
              }
        } finally {
          borrowedClosed.countDown()
        }
      }
          .start()
      check(borrowedOpen.await(5, TimeUnit.SECONDS))
      val cancelledPick = Result()
      module.pickUploadV3(
          Arguments.makeNativeMap(
              HashMap(pick).apply {
                put("requestId", "picker-cancelled-by-retirement")
                put("taskId", "picker-cancelled-task")
              }),
          cancelledPick.promise)
      Thread.sleep(300)
      val cancelledCode =
          module.javaClass
              .getDeclaredField("pickerCode")
              .apply { isAccessible = true }
              .getInt(module)
      val slow =
          input("/slow").apply {
            put("method", "GET")
            put("maxResponseBytes", 1024)
          }
      val delayed = Result()
      module.requestV3(Arguments.makeNativeMap(slow), delayed.promise)
      Thread.sleep(200)
      val previous = source.identity
      source.closed = 1
      source.identity = previous.copy(accountId = "account-b", generation = 2)
      source.fence = source.fence.copy(generation = 2, revision = 2)
      source.pins = listOf(source.identity, previous)
      val bridge =
          JSONObject()
              .put("protocolVersion", 3)
              .put("domain", "network")
              .put("previousIdentity", FoundationResourceJsonV3.json(previous))
              .put("currentFence", fenceJSON(source.fence))
              .put("cleanupTicket", "cleanup-fixture")
      val begin = Result()
      module.beginIdentityCleanupV3(Arguments.makeNativeMap(jsonMap(bridge)), begin.promise)
      begin.await()
      check(delayed.awaitCode() != null)
      check(cancelledPick.awaitCode() != null)
      event("actualRetirementCancelsSocket")
      event("actualRetirementCancelsPicker")
      val finish = Result()
      module.completeIdentityCleanupV3(Arguments.makeNativeMap(jsonMap(bridge)), finish.promise)
      var result = finish.await() as ReadableMap
      check(result.getString("status") == "pending")
      event("borrowedDescriptorBlocksConfirmation")
      releaseBorrowed.countDown()
      check(borrowedClosed.await(5, TimeUnit.SECONDS))
      var attempts = 0
      while (result.getString("status") != "completed" && attempts++ < 100) {
        Thread.sleep(25)
        val retry = Result()
        module.completeIdentityCleanupV3(Arguments.makeNativeMap(jsonMap(bridge)), retry.promise)
        result = retry.await() as ReadableMap
      }
      check(result.getString("status") == "completed" && source.confirmations > 0)
      val namespace =
          MessageDigest.getInstance("SHA-256")
              .digest(FoundationResourceJsonV3.bytes(FoundationResourceJsonV3.json(previous)))
              .joinToString("") { "%02x".format(it) }
      check(!File(noBackupFilesDir, "foundation-network-v3/owned/$namespace").exists())
      event("actualPrivateCleanupAndConfirmation")
      val staleUri =
          android.provider.DocumentsContract.buildDocumentUri(
              "org.foundation.network.v3probe.r1.documents", "upload")
      val late = CountDownLatch(1)
      runOnUiThread {
        try {
          react.onActivityResult(this, cancelledCode, RESULT_OK, Intent().setData(staleUri))
        } finally {
          late.countDown()
        }
      }
      check(late.await(5, TimeUnit.SECONDS))
      Thread.sleep(100)
      check(!File(noBackupFilesDir, "foundation-network-v3/owned/$namespace").exists())
      event("latePickerResultCannotRecreateFiles")
      val legacy = FoundationNetworkModule(react)
      try {
        val denied = Result()
        legacy.request(Arguments.makeNativeMap(mapOf("protocolVersion" to 1)), denied.promise)
        check(denied.awaitCode() != null)
      } finally {
        legacy.invalidate()
      }
      event("omittedConfigCannotBypassManagedMode")
      val stale = Result()
      module.requestV3(Arguments.makeNativeMap(request), stale.promise)
      check(stale.awaitCode() != null)
      event("staleDispatchRejected")
      source.pins = listOf(source.identity)
      val compact = Result()
      module.compactIdentityMetadataV3(
          Arguments.makeNativeMap(
              mapOf(
                  "protocolVersion" to 3,
                  "domain" to "network",
                  "fence" to jsonMap(fenceJSON(source.fence)))),
          compact.promise)
      compact.await()
      check(source.head.getJSONArray("live").length() == 0)
      event("actualCompletedMetadataCompaction")
    } finally {
      module.invalidate()
    }
  }

  private fun jsonMap(value: JSONObject): Map<String, Any?> =
      value.keys().asSequence().associateWith { key ->
        when (val item = value.get(key)) {
          JSONObject.NULL -> null
          is JSONObject -> jsonMap(item)
          is JSONArray -> (0 until item.length()).map { item.get(it) }
          else -> item
        }
      }
}
