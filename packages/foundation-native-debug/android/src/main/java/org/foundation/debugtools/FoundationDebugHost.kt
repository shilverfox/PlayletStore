package org.foundation.debugtools

import android.content.Context
import android.content.pm.ApplicationInfo
import org.foundation.http.HttpTransportPolicy
import org.foundation.session.FoundationInstalledModulePolicyV3
import org.foundation.storage.FoundationResourceJsonV3
import org.json.JSONObject

/** Native immutable composition. No JS method configures a scanner, origin or key. */
class FoundationDebugHostConfiguration(
    val context: Context,
    val internalHost: Boolean,
    val installedPolicy: FoundationInstalledModulePolicyV3,
    val snapshotChanged: (JSONObject) -> Unit,
)

object FoundationDebugHost {
  @Volatile private var configuration: FoundationDebugHostConfiguration? = null

  @Synchronized
  fun configure(value: FoundationDebugHostConfiguration) {
    check(configuration == null || configuration === value) { "E_DEBUG_HOST_CONFIGURED" }
    check(
        value.internalHost &&
            value.context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
          "E_NOT_INTERNAL"
        }
    configuration = value
  }

  internal fun available(context: Context) =
      configuration?.let {
        it.internalHost &&
            it.context.packageName == context.packageName &&
            context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
      } == true

  internal fun required(context: Context): FoundationDebugHostConfiguration {
    check(available(context)) { "E_NOT_INTERNAL" }
    return checkNotNull(configuration)
  }

  internal fun asset(context: Context, name: String): JSONObject {
    val bytes =
        context.assets.open(name).use { input ->
          val out = java.io.ByteArrayOutputStream()
          val buffer = ByteArray(8192)
          while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            check(out.size() + read <= 1048576) { "E_DEBUG_CONFIGURATION_BUDGET" }
            out.write(buffer, 0, read)
          }
          out.toByteArray()
        }
    return FoundationResourceJsonV3.parse(bytes) as? JSONObject ?: error("E_DEBUG_CONFIGURATION")
  }

  internal fun configuration(context: Context): JSONObject {
    required(context)
    val policy = asset(context, "native-devtools.json")
    FoundationResourceJsonV3.exact(
        policy,
        setOf(
            "schemaVersion",
            "appId",
            "sdkVersion",
            "sdkCapabilities",
            "trustedSessionOrigins",
            "trustedArtifactOrigins",
            "artifactBaseUrls",
            "identities",
            "allowLoopbackHttp"))
    check(policy.getInt("schemaVersion") == 1 && policy.getString("appId") == context.packageName) {
      "E_DEBUG_CONFIGURATION"
    }
    val descriptor = asset(context, "native-runtime-compatibility.json")
    check(
        descriptor.getString("platform") == "android" &&
            descriptor.getString("runtimeScope") == "build-inputs" &&
            descriptor.getString("bundleFormat") == "repack-federation-js") {
          "E_DEBUG_RUNTIME_COMPATIBILITY"
        }
    val host = JSONObject()
    for (key in
        listOf(
            "platform",
            "engineId",
            "bundleFormat",
            "runtimeId",
            "runtimeScope",
            "basePackageFingerprint")) host.put(key, descriptor.get(key))
    host
        .put("sdkVersion", policy.get("sdkVersion"))
        .put("sdkCapabilities", policy.get("sdkCapabilities"))
        .put("osApi", android.os.Build.VERSION.SDK_INT)
        .put("modules", JSONObject())
    return JSONObject(policy.toString())
        .put("host", host)
        .put(
            "artifactPublicKeys",
            asset(context, "native-host-manifest.json").getJSONObject("artifactPublicKeys"))
  }
}

/**
 * HTTPS remains the general host policy. Explicit reviewed loopback debug origins are the sole
 * additional transport route, only in this native host.
 */
class FoundationDebugTransportPolicy(private val context: Context) : HttpTransportPolicy {
  override fun allows(url: okhttp3.HttpUrl): Boolean {
    if (url.isHttps) return true
    if (!FoundationDebugHost.available(context) ||
        url.scheme != "http" ||
        url.host !in setOf("localhost", "127.0.0.1", "10.0.2.2", "::1"))
        return false
    val policy = FoundationDebugHost.asset(context, "native-devtools.json")
    if (!policy.getBoolean("allowLoopbackHttp")) return false
    val origin =
        url.newBuilder()
            .encodedPath("/")
            .query(null)
            .fragment(null)
            .build()
            .toString()
            .removeSuffix("/")
    return listOf("trustedSessionOrigins", "trustedArtifactOrigins").any { key ->
      val values = policy.getJSONArray(key)
      (0 until values.length()).any { values.getString(it) == origin }
    }
  }
}
