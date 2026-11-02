package org.foundation.observability

import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.UUID

/** Only identifiers are retained. A host must provide its immutable build association. */
data class DiagnosticContext(
    val appId: String,
    val hostVersion: String,
    val runtimeId: String,
    val releaseId: String,
    val buildId: String,
) {
  init {
    require(listOf(appId, hostVersion, runtimeId, releaseId, buildId).all(::identifier))
  }

  fun json() =
      JSONObject()
          .put("appId", appId)
          .put("hostVersion", hostVersion)
          .put("runtimeId", runtimeId)
          .put("releaseId", releaseId)
          .put("buildId", buildId)

  companion object {
    internal fun parse(v: JSONObject): DiagnosticContext {
      require(keys(v) == setOf("appId", "hostVersion", "runtimeId", "releaseId", "buildId"))
      return DiagnosticContext(
          v.getString("appId"),
          v.getString("hostVersion"),
          v.getString("runtimeId"),
          v.getString("releaseId"),
          v.getString("buildId"))
    }
  }
}

internal fun identifier(s: String) =
    s.length in 1..200 && Regex("[A-Za-z0-9][A-Za-z0-9_.:@/\\-]*").matches(s)

internal fun keys(v: JSONObject) = v.keys().asSequence().toSet()

internal fun bytes(s: String) = s.toByteArray(Charsets.UTF_8).size

internal fun array(v: JSONArray) = (0 until v.length()).map { v.getJSONObject(it) }

internal val architectures = setOf("arm", "arm64", "x86", "x86_64")
internal val classPattern = Regex("[A-Za-z_$][A-Za-z0-9_.$]*")

internal fun managedFrames(stack: Array<StackTraceElement>): JSONArray {
  val out = JSONArray()
  for (f in stack.take(32)) {
    if (f.className.length !in 1..200 ||
        !classPattern.matches(f.className) ||
        f.methodName.length !in 1..200 ||
        !(Regex("[A-Za-z_$][A-Za-z0-9_$]*").matches(f.methodName) ||
            f.methodName in setOf("<init>", "<clinit>")) ||
        f.lineNumber !in -2..100000000)
        continue
    val value =
        JSONObject()
            .put("className", f.className)
            .put("methodName", f.methodName)
            .put("line", f.lineNumber)
    val file = f.fileName
    if (file != null && file.length in 1..200 && Regex("[A-Za-z0-9_][A-Za-z0-9_.-]*").matches(file))
        value.put("fileName", file)
    out.put(value)
  }
  return out
}

internal fun diagnostic(
    context: DiagnosticContext,
    kind: String,
    source: String,
    at: Long,
    reportId: String = UUID.randomUUID().toString()
): JSONObject =
    JSONObject()
        .put("kind", kind)
        .put("platform", "android")
        .put("moduleId", "host")
        .put("buildId", context.buildId)
        .put("reportId", reportId)
        .put("source", source)
        .put("capturedAt", at)
        .put("frames", JSONArray())

internal interface DiagnosticPersistence {
  fun read(): String?

  fun write(value: String)
}

internal data class ProcessAssociation(
    val context: DiagnosticContext,
    val pid: Int,
    val startedAt: Long,
    val arch: String,
    val endedAt: Long = 9007199254740991L,
    val nativeImages: List<NativeDiagnosticImage> = emptyList()
) {
  fun json() =
      JSONObject()
          .put("context", context.json())
          .put("pid", pid)
          .put("startedAt", startedAt)
          .put("arch", arch)
          .put("endedAt", endedAt)
          .put(
              "nativeImages",
              JSONArray(
                  nativeImages.map {
                    JSONObject()
                        .put("assetId", it.assetId)
                        .put("nativeBuildId", it.nativeBuildId.lowercase())
                  }))
}

/** All changes are durable before being exposed; a failed write never acknowledges data. */
internal class DiagnosticsQueue(private val persistence: DiagnosticPersistence) {
  companion object {
    const val MAX_STATE = 524288 // old + atomic replacement <= 1 MiB
    const val MAX_REPORT = 15360 // leave room for transport's entry/context envelope
    private const val MAX_TIME = 9007199254740991L
  }

  private var state = persistence.read()?.let(::decode) ?: empty()
  private var closed = false

  @Synchronized
  fun closeWrites() {
    closed = true
  }

  private fun empty() =
      JSONObject()
          .put("schemaVersion", 1)
          .put("epoch", 0)
          .put("clearedThrough", 0)
          .put("history", JSONArray())
          .put("reports", JSONArray())
          .put("seen", JSONArray())
          .put("rejectedCount", 0)
          .put("droppedCount", 0)

  private fun decode(text: String): JSONObject {
    require(bytes(text) <= MAX_STATE)
    val s = JSONObject(text)
    require(
        keys(s) ==
            setOf(
                "schemaVersion",
                "epoch",
                "clearedThrough",
                "history",
                "reports",
                "seen",
                "rejectedCount",
                "droppedCount"))
    require(s.getInt("schemaVersion") == 1)
    for (field in listOf("epoch", "clearedThrough", "rejectedCount", "droppedCount")) require(
        s.getLong(field) in 0..MAX_TIME)
    require(s.getJSONArray("history").length() <= 8)
    for (h in array(s.getJSONArray("history"))) association(h)
    require(s.getJSONArray("reports").length() <= 32)
    for (r in array(s.getJSONArray("reports"))) validateReport(r)
    val seen = s.getJSONArray("seen")
    require(seen.length() <= 128)
    for (i in 0 until seen.length()) require(identifier(seen.getString(i)))
    return s
  }

  private fun association(h: JSONObject): ProcessAssociation {
    require(keys(h) == setOf("context", "pid", "startedAt", "arch", "endedAt", "nativeImages"))
    val images =
        array(h.getJSONArray("nativeImages")).map {
          require(keys(it) == setOf("assetId", "nativeBuildId"))
          NativeDiagnosticImage(it.getString("assetId"), it.getString("nativeBuildId"))
        }
    require(
        images.size <= 64 &&
            images.map { it.nativeBuildId.lowercase() }.toSet().size == images.size)
    val v =
        ProcessAssociation(
            DiagnosticContext.parse(h.getJSONObject("context")),
            h.getInt("pid"),
            h.getLong("startedAt"),
            h.getString("arch"),
            h.getLong("endedAt"),
            images)
    require(
        v.pid > 0 &&
            v.startedAt in 1..MAX_TIME &&
            v.endedAt in v.startedAt..MAX_TIME &&
            v.arch in architectures)
    return v
  }

  private fun validateReport(r: JSONObject) {
    require(keys(r) == setOf("context", "diagnostic") && bytes(r.toString()) <= MAX_REPORT)
    val context = DiagnosticContext.parse(r.getJSONObject("context"))
    val d = r.getJSONObject("diagnostic")
    val required =
        setOf(
            "kind", "platform", "moduleId", "buildId", "reportId", "source", "frames", "capturedAt")
    require(
        keys(d).containsAll(required) &&
            (keys(d) - required).all {
              it in setOf("managedFrames", "framesUnavailable", "durationMs", "exceptionType")
            })
    require(d.getString("kind") in setOf("native-crash", "app-hang", "anr"))
    require(d.getString("platform") == "android" && d.getString("moduleId") == "host")
    require(d.getString("buildId") == context.buildId && identifier(d.getString("reportId")))
    require(
        d.getString("source") in
            setOf("android-exit-info", "android-java-exception", "android-ui-watchdog"))
    require(d.getLong("capturedAt") in 0..MAX_TIME)
    val frames = d.getJSONArray("frames")
    require(frames.length() <= 32)
    for (f in array(frames)) {
      require(keys(f) == setOf("assetId", "arch", "nativeBuildId", "relativeAddress"))
      require(
          f.getString("assetId").length in 1..200 &&
              Regex("[A-Za-z0-9_][A-Za-z0-9_.+\\-]*").matches(f.getString("assetId")))
      require(f.getString("arch") in architectures)
      require(Regex("(?:[a-f0-9]{2}){4,64}").matches(f.getString("nativeBuildId")))
      require(Regex("[a-f0-9]{1,16}").matches(f.getString("relativeAddress")))
    }
    if (d.has("managedFrames")) {
      val fs = d.getJSONArray("managedFrames")
      require(fs.length() <= 32)
      for (f in array(fs)) {
        require(
            keys(f).containsAll(setOf("className", "methodName", "line")) &&
                (keys(f) - setOf("className", "methodName", "line")).all { it == "fileName" })
        require(
            f.getString("className").length in 1..200 &&
                classPattern.matches(f.getString("className")))
        val method = f.getString("methodName")
        require(
            method.length in 1..200 &&
                (Regex("[A-Za-z_$][A-Za-z0-9_$]*").matches(method) ||
                    method in setOf("<init>", "<clinit>")))
        require(f.getInt("line") in -2..100000000)
        if (f.has("fileName"))
            require(
                f.getString("fileName").length in 1..200 &&
                    Regex("[A-Za-z0-9_][A-Za-z0-9_.-]*").matches(f.getString("fileName")))
      }
    }
    if (d.has("framesUnavailable"))
        require(
            d.getString("framesUnavailable") in
                setOf("os-no-stack", "managed-only", "unsupported-os"))
    if (frames.length() == 0) require(d.has("framesUnavailable"))
    if (d.has("exceptionType"))
        require(
            d.getString("exceptionType").length in 1..200 &&
                classPattern.matches(d.getString("exceptionType")))
    if (d.has("durationMs")) require(d.getLong("durationMs") in 0..86400000)
  }

  private fun commit(next: JSONObject) {
    check(!closed)
    val encoded = next.toString()
    require(bytes(encoded) <= MAX_STATE)
    persistence.write(encoded)
    state = next
  }

  private fun fit(next: JSONObject) {
    while (bytes(next.toString()) > MAX_STATE && next.getJSONArray("reports").length() > 0) {
      next.getJSONArray("reports").remove(0)
      next.put("droppedCount", (next.getLong("droppedCount") + 1).coerceAtMost(MAX_TIME))
    }
    require(bytes(next.toString()) <= MAX_STATE)
  }

  private fun copy() = JSONObject(state.toString())

  @Synchronized fun epoch() = state.getLong("epoch")

  @Synchronized
  fun begin(a: ProcessAssociation) {
    association(a.json())
    val previous = array(state.getJSONArray("history")).map(::association)
    val sameProcess = previous.find { it.pid == a.pid && it.startedAt == a.startedAt }
    if (sameProcess != null) {
      require(
          sameProcess.context == a.context &&
              sameProcess.arch == a.arch &&
              sameProcess.nativeImages == a.nativeImages) {
            "diagnostics-context-fixed-until-process-restart"
          }
      return
    }
    val next = copy()
    val histories = previous.map {
      // One main process: a subsequent process startup bounds every earlier association.
      require(it.startedAt <= a.startedAt) { "diagnostics-clock-before-recorded-start" }
      it.copy(endedAt = minOf(it.endedAt, a.startedAt)).json()
    }
    next.put("history", JSONArray((histories + a.json()).takeLast(8)))
    fit(next)
    commit(next)
  }

  @Synchronized
  fun associate(pid: Int, at: Long): ProcessAssociation? {
    if (at <= state.getLong("clearedThrough")) return null
    return array(state.getJSONArray("history"))
        .map(::association)
        .filter { it.pid == pid && it.startedAt <= at && at < it.endedAt }
        .maxByOrNull { it.startedAt }
  }

  @Synchronized
  fun reject(expectedEpoch: Long) {
    if (closed || expectedEpoch != epoch()) return
    val next = copy()
    next.put("rejectedCount", (next.getLong("rejectedCount") + 1).coerceAtMost(MAX_TIME))
    commit(next)
  }

  @Synchronized
  fun append(context: DiagnosticContext, input: JSONObject, expectedEpoch: Long): Boolean {
    if (closed ||
        expectedEpoch != epoch() ||
        input.getLong("capturedAt") <= state.getLong("clearedThrough"))
        return false
    val d = JSONObject(input.toString())
    var report = JSONObject().put("context", context.json()).put("diagnostic", d)
    // Keep the transport envelope below its 16 KiB cap, even with maximal identifiers.
    while (bytes(report.toString()) > MAX_REPORT) {
      val fs =
          d.optJSONArray("managedFrames")?.takeIf { it.length() > 0 }
              ?: d.getJSONArray("frames").takeIf { it.length() > 0 }
              ?: return false
      fs.remove(fs.length() - 1)
      if (d.getJSONArray("frames").length() == 0 && !d.has("framesUnavailable"))
          d.put("framesUnavailable", "os-no-stack")
    }
    validateReport(report)
    val id = d.getString("reportId")
    val seen = state.getJSONArray("seen")
    if ((0 until seen.length()).any { seen.getString(it) == id }) return false
    val next = copy()
    val reports = array(next.getJSONArray("reports")) + report
    next.put("reports", JSONArray(reports.takeLast(32)))
    if (reports.size > 32)
        next.put("droppedCount", (next.getLong("droppedCount") + 1).coerceAtMost(MAX_TIME))
    next.put(
        "seen", JSONArray(((0 until seen.length()).map { seen.getString(it) } + id).takeLast(128)))
    fit(next)
    commit(next)
    return true
  }

  @Synchronized
  fun pending(limit: Int): String {
    require(limit in 1..32)
    return JSONObject()
        .put("protocolVersion", 1)
        .put("reports", JSONArray(array(state.getJSONArray("reports")).take(limit)))
        .toString()
  }

  @Synchronized
  fun acknowledge(id: String): Boolean {
    require(identifier(id))
    val previous = array(state.getJSONArray("reports"))
    val remaining = previous.filterNot {
      it.getJSONObject("diagnostic").getString("reportId") == id
    }
    if (remaining.size == previous.size) return false
    val next = copy().put("reports", JSONArray(remaining))
    commit(next)
    return true
  }

  @Synchronized
  fun clear(now: Long): Int {
    require(now in 0..MAX_TIME)
    val count = state.getJSONArray("reports").length()
    val next =
        copy()
            .put("reports", JSONArray())
            .put("seen", JSONArray())
            .put("clearedThrough", maxOf(now, state.getLong("clearedThrough")))
            .put("epoch", Math.addExact(epoch(), 1))
            .put("rejectedCount", 0)
            .put("droppedCount", 0)
            .put("history", JSONArray(array(state.getJSONArray("history")).takeLast(1)))
    commit(next)
    return count
  }

  @Synchronized fun count() = state.getJSONArray("reports").length()

  @Synchronized fun rejectedCount() = state.getLong("rejectedCount")

  @Synchronized fun droppedCount() = state.getLong("droppedCount")
}

internal fun exitReportId(pid: Int, time: Long, reason: Int, context: DiagnosticContext): String {
  val raw = "$pid:$time:$reason:${context.json()}".toByteArray(Charsets.UTF_8)
  return MessageDigest.getInstance("SHA-256").digest(raw).joinToString("") { "%02x".format(it) }
}

/** This exact JSON is shared by the RN bridge and the host JVM contract regression. */
internal fun diagnosticsStatus(
    api: Int,
    enabled: Boolean,
    javaInstalled: Boolean,
    unavailable: String,
    rejected: Long
): String {
  val sources = JSONArray()
  sources.put(
      JSONObject()
          .put("source", "android-java-exception")
          .put("available", enabled && javaInstalled)
          .put(
              "reason",
              if (!enabled) unavailable
              else if (!javaInstalled) "original-handler-unavailable" else "managed-only"))
  sources.put(
      JSONObject()
          .put("source", "android-ui-watchdog")
          .put("available", enabled)
          .put("reason", if (enabled) "heartbeat-not-os-anr" else unavailable))
  sources.put(
      JSONObject()
          .put("source", "android-exit-info")
          .put("available", enabled && api >= 30)
          .put(
              "reason",
              if (!enabled) unavailable
              else if (api < 30) "unsupported-os"
              else if (api < 31) "native-trace-requires-api31" else "os-delayed-best-effort"))
  return JSONObject()
      .put("protocolVersion", 1)
      .put("platform", "android")
      .put("enabled", enabled)
      .put("sources", sources)
      .put(
          "association",
          JSONObject().put("rejectedReason", "not-associated").put("rejectedCount", rejected))
      .toString()
}

/** Optional trusted build inventory for images whose OS map name is only base.apk. */
data class NativeDiagnosticImage(val assetId: String, val nativeBuildId: String) {
  init {
    require(assetId.length in 1..200 && Regex("[A-Za-z0-9_][A-Za-z0-9_.+\\-]*").matches(assetId))
    require(Regex("(?:[a-fA-F0-9]{2}){4,64}").matches(nativeBuildId))
  }
}
