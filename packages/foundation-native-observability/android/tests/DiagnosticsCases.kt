package org.foundation.observability

import com.google.protobuf.CodedOutputStream
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

private class Memory : DiagnosticPersistence {
    var value: String? = null
    var fail = false
    override fun read() = value
    override fun write(value: String) { check(!fail); this.value = value }
}
private fun rejected(block: () -> Unit) { var failed = false; try { block() } catch (_: Exception) { failed = true }; check(failed) }
private val old = DiagnosticContext("fixture.app", "1", "android:old", "release.old", "build.old")
private val fresh = DiagnosticContext("fixture.app", "2", "android:new", "release.new", "build.new")
private fun report(context: DiagnosticContext = old, at: Long = 200, id: String = "report.1") =
    diagnostic(context, "native-crash", "android-java-exception", at, id)
        .put("framesUnavailable", "managed-only")
private fun encode(block: (CodedOutputStream) -> Unit): ByteArray {
    val out = ByteArrayOutputStream(); val writer = CodedOutputStream.newInstance(out)
    block(writer); writer.flush(); return out.toByteArray()
}
private fun tombstone(pid: Int = 41, uid: Int = 10001, arch: Int = 1, duplicate: Boolean = false,
    buildId: String = "0123456789abcdef", pc: Long = -1,
    imagePath: String = "/data/private/customer!lib/arm64/libfixture.so"): ByteArray {
    val frame = encode { w ->
        w.writeUInt64(1, pc); w.writeUInt64(2, 123456) // absolute address excluded
        w.writeString(4, "private function with message")
        w.writeString(6, imagePath)
        w.writeString(8, buildId)
    }
    val thread = encode { w ->
        w.writeInt32(1, 42); w.writeString(2, "private-thread-name")
        w.writeByteArray(4, frame)
    }
    val entry = encode { w -> w.writeUInt32(1, 42); w.writeByteArray(2, thread) }
    return encode { w ->
        w.writeByteArray(16, entry) // fields intentionally out of order
        w.writeEnum(1, arch); w.writeUInt32(5, pid); w.writeUInt32(6, 42); w.writeUInt32(7, uid)
        w.writeString(14, "secret abort text")
        if (duplicate) w.writeByteArray(16, entry)
    }
}

fun main() {
    val cases = JSONArray()
    fun run(name: String, work: () -> Unit) { work(); cases.put(name) }
    run("original-build-and-pid-reuse") {
        val queue = DiagnosticsQueue(Memory())
        queue.begin(ProcessAssociation(old, 41, 100, "arm64", nativeImages =
            listOf(NativeDiagnosticImage("libold.so", "0123456789abcdef"))))
        queue.begin(ProcessAssociation(fresh, 41, 300, "arm64"))
        check(queue.associate(41, 200)?.context == old)
        check(queue.associate(41, 200)?.nativeImages?.single()?.assetId == "libold.so")
        check(queue.associate(41, 400)?.nativeImages?.isEmpty() == true)
        check(queue.associate(41, 400)?.context == fresh)
        check(queue.associate(41, 99) == null && queue.associate(42, 200) == null)
    }
    var pending = ""
    run("durable-restart-ack-and-dedup") {
        val disk = Memory(); val queue = DiagnosticsQueue(disk)
        check(queue.append(old, report(), queue.epoch()))
        pending = queue.pending(32)
        val restored = DiagnosticsQueue(disk)
        check(restored.acknowledge("report.1"))
        check(!DiagnosticsQueue(disk).append(old, report(), restored.epoch()))
        check(!restored.acknowledge("report.1"))
    }
    run("clear-epoch-watermark-and-history-privacy") {
        val disk = Memory(); val q = DiagnosticsQueue(disk)
        q.begin(ProcessAssociation(old, 41, 100, "arm64"))
        q.begin(ProcessAssociation(fresh, 43, 250, "arm64"))
        val epoch = q.epoch(); q.append(old, report(), epoch)
        check(q.clear(300) == 1)
        check(!q.append(old, report(at = 400), epoch))
        check(!q.append(old, report(at = 200), q.epoch()))
        check(q.associate(41, 200) == null && q.associate(41, 400) == null)
        check(!disk.value!!.contains("release.old"))
        check(q.append(fresh, report(fresh, 400, "after.clear"), q.epoch()))
    }
    run("failed-persistence-never-acks") {
        val disk = Memory(); val q = DiagnosticsQueue(disk)
        q.append(old, report(), q.epoch()); disk.fail = true
        rejected { q.acknowledge("report.1") }
        check(q.count() == 1)
        rejected { q.clear(500) }; check(q.epoch() == 0L)
    }
    run("bounded-capacity-and-frame-trimming") {
        val disk = Memory(); val q = DiagnosticsQueue(disk)
        val managed = JSONArray()
        for (i in 0 until 32) managed.put(JSONObject().put("className", "C".repeat(200))
            .put("methodName", "m".repeat(200)).put("fileName", "F".repeat(196) + ".kt").put("line", 1))
        for (i in 0 until 45) q.append(old, report(at = 200L + i, id = "report.$i")
            .put("managedFrames", managed), q.epoch())
        check(q.count() == 32 && q.droppedCount() == 13L)
        check(disk.value!!.toByteArray().size <= DiagnosticsQueue.MAX_STATE)
        for (r in array(JSONObject(q.pending(32)).getJSONArray("reports")))
            check(bytes(r.toString()) <= 15360)
    }
    run("privacy-and-restoration-fail-closed") {
        val q = DiagnosticsQueue(Memory())
        rejected { q.append(old, report().put("message", "credential"), q.epoch()) }
        rejected { DiagnosticContext("bad?token=secret", "1", "r", "x", "b") }
        val frames = managedFrames(arrayOf(StackTraceElement("org.Fixture", "call", "/private/user.kt", 7)))
        check(!frames.toString().contains("private") && frames.length() == 1)
        val disk = Memory(); disk.value = "{}"; rejected { DiagnosticsQueue(disk) }
        disk.value = "x".repeat(DiagnosticsQueue.MAX_STATE + 1); rejected { DiagnosticsQueue(disk) }
    }
    run("original-handler-preserved-even-on-disk-failure") {
        val failure = IllegalArgumentException("must not persist this private message")
        val thread = Thread.currentThread(); var called = 0
        val previous = Thread.UncaughtExceptionHandler { t, e -> check(t === thread && e === failure); called++ }
        PreservingExceptionHandler(previous) { throw IllegalStateException("disk error") }.uncaughtException(thread, failure)
        check(called == 1)
    }
    run("watchdog-bounded-episodes-epoch-and-reset") {
        val watch = HeartbeatWatchdog(500); var posted = 0L; var count = 0
        val post: (Long) -> Unit = { posted = it }
        val receive: (Long, Long) -> Unit = { e, duration -> check(e == 4L && duration >= 500); count++ }
        watch.tick(100, 4, post, receive); watch.tick(599, 4, post, receive); check(count == 0)
        watch.tick(600, 4, post, receive); watch.tick(900, 4, post, receive); check(count == 1)
        watch.heartbeat(posted); watch.tick(1000, 4, post, receive); watch.tick(1500, 4, post, receive); check(count == 2)
        val oldToken = posted; watch.reset(); watch.heartbeat(oldToken)
        watch.tick(1600, 5, post) { _, _ -> error("early") }
        watch.tick(2100, 5, post) { e, _ -> check(e == 5L); count++ }; check(count == 3)
    }
    var native = ""
    run("official-protobuf-unsigned64-and-whitelist") {
        val frames = AndroidTombstone.frames(tombstone(), 41, 10001, "arm64")
        check(frames.length() == 1)
        val f = frames.getJSONObject(0)
        check(f.getString("relativeAddress") == "ffffffffffffffff")
        check(f.getString("assetId") == "libfixture.so")
        check(!frames.toString().contains("private") && !frames.toString().contains("secret"))
        val container = tombstone(imagePath = "/data/app/private/base.apk")
        check(AndroidTombstone.frames(container, 41, 10001, "arm64").length() == 0)
        val inventory = listOf(NativeDiagnosticImage("libfixture.so", "0123456789abcdef"))
        check(AndroidTombstone.frames(container, 41, 10001, "arm64", inventory)
            .getJSONObject(0).getString("assetId") == "libfixture.so")
        check(AndroidTombstone.frames(container, 41, 10001, "arm64",
            listOf(NativeDiagnosticImage("wrong.so", "0123456789abcd00"))).length() == 0)
        rejected { AndroidTombstone.frames(container, 41, 10001, "arm64", inventory + inventory) }
        native = diagnostic(old, "native-crash", "android-exit-info", 201, "os.report")
            .put("frames", frames).toString()
        check(AndroidTombstone.frames(tombstone(pc = 0), 41, 10001, "arm64")
            .getJSONObject(0).getString("relativeAddress") == "0")
    }
    run("protobuf-malformed-identity-and-boundaries") {
        rejected { AndroidTombstone.frames(tombstone(pid = 99), 41, 10001, "arm64") }
        rejected { AndroidTombstone.frames(tombstone(uid = 99), 41, 10001, "arm64") }
        rejected { AndroidTombstone.frames(tombstone(arch = 3), 41, 10001, "arm64") }
        rejected { AndroidTombstone.frames(tombstone(duplicate = true), 41, 10001, "arm64") }
        rejected { AndroidTombstone.frames(byteArrayOf(0x82.toByte(), 1, 0x7f), 41, 10001, "arm64") }
        rejected { AndroidTombstone.frames(byteArrayOf(11, 12), 41, 10001, "arm64") }
        rejected { AndroidTombstone.frames(ByteArray(AndroidTombstone.MAX_TRACE + 1), 41, 10001, "arm64") }
        check(AndroidTombstone.frames(tombstone(buildId = "short"), 41, 10001, "arm64").length() == 0)
    }
    run("limits-close-and-stable-os-dedup") {
        val q = DiagnosticsQueue(Memory()); rejected { q.pending(0) }; rejected { q.pending(33) }
        q.closeWrites(); check(!q.append(old, report(), q.epoch()))
        check(exitReportId(41, 200, 5, old) == exitReportId(41, 200, 5, old))
        check(exitReportId(41, 200, 5, old) != exitReportId(41, 200, 5, fresh))
    }
    val statuses = JSONArray()
    for (api in listOf(24, 29, 30, 31, 36)) {
        statuses.put(JSONObject(diagnosticsStatus(api, true, true, "", 2)))
        statuses.put(JSONObject(diagnosticsStatus(api, false, false, "disabled", 0)))
    }
    println(JSONObject().put("cases", cases).put("statuses", statuses)
        .put("pending", JSONObject(pending)).put("nativeDiagnostic", JSONObject(native))
        .put("ack", JSONObject().put("protocolVersion", 1).put("acknowledged", true))
        .put("clear", JSONObject().put("protocolVersion", 1).put("cleared", 1)).toString())
}
