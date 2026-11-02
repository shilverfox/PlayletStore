package org.foundation.diagnostics.probe.r1

import android.app.Application
import android.app.Activity
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.widget.TextView
import org.foundation.observability.DiagnosticContext
import org.foundation.observability.DiagnosticsConfiguration
import org.foundation.observability.FoundationDiagnosticsHost
import org.json.JSONObject
import java.io.File

class ProbeApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        val generation = getSharedPreferences("probe-control", 0).getInt("generation", 1)
        FoundationDiagnosticsHost.configure(this, DiagnosticsConfiguration(
            enabled = true,
            context = DiagnosticContext(packageName, "1", "probe.runtime.$generation",
                "probe.release.$generation", "probe.build.$generation"),
            arch = "arm64", watchdogThresholdMs = 500, nativeImages = ProbeNativeImages.values))
    }
}

class MainActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    external fun crashNative()
    private fun snapshot() {
        val value = JSONObject().put("status", JSONObject(FoundationDiagnosticsHost.getStatus()))
            .put("pending", JSONObject(FoundationDiagnosticsHost.readPending(32)))
        File(filesDir, "probe-result.json").writeText(value.toString())
        setContentView(TextView(this).apply { text = "Native diagnostics probe: snapshot ready" })
    }
    private fun nextBuild() {
        val prefs = getSharedPreferences("probe-control", 0)
        check(prefs.edit().putInt("generation", prefs.getInt("generation", 1) + 1).commit())
    }
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setContentView(TextView(this).apply { text = "Native diagnostics isolated probe" })
        when (intent.getStringExtra("action")) {
            "hang" -> {
                handler.postDelayed({ Thread.sleep(1500) }, 1000)
                handler.postDelayed({ snapshot() }, 4000)
            }
            "java" -> {
                nextBuild()
                handler.postDelayed({ throw IllegalStateException("private-probe-message-must-never-be-collected") }, 1000)
            }
            "native" -> {
                System.loadLibrary("foundation_diagnostics_probe")
                nextBuild()
                handler.postDelayed({ crashNative() }, 1000)
            }
            "disabled-clear" -> {
                val generation = getSharedPreferences("probe-control", 0).getInt("generation", 1)
                FoundationDiagnosticsHost.configure(this, DiagnosticsConfiguration(
                    enabled = false,
                    context = DiagnosticContext(packageName, "1", "probe.runtime.$generation",
                        "probe.release.$generation", "probe.build.$generation"), arch = "arm64"))
                File(filesDir, "probe-disabled-status.json").writeText(FoundationDiagnosticsHost.getStatus())
                File(filesDir, "probe-clear.json").writeText(FoundationDiagnosticsHost.clear())
                handler.postDelayed({ snapshot() }, 1000)
            }
            "clear" -> {
                val result = JSONObject(FoundationDiagnosticsHost.clear())
                File(filesDir, "probe-clear.json").writeText(result.toString())
                handler.postDelayed({ snapshot() }, 1000)
            }
            "ack" -> {
                val reports = JSONObject(FoundationDiagnosticsHost.readPending(32)).getJSONArray("reports")
                val replies = org.json.JSONArray()
                for (i in 0 until reports.length()) replies.put(JSONObject(FoundationDiagnosticsHost.acknowledge(
                    reports.getJSONObject(i).getJSONObject("diagnostic").getString("reportId"))))
                File(filesDir, "probe-acks.json").writeText(replies.toString())
                handler.postDelayed({ snapshot() }, 1000)
            }
            else -> handler.postDelayed({ snapshot() }, 2000)
        }
    }
}
