package org.foundation.session

import android.content.Context
import java.io.File
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.foundation.storage.FoundationResourceJsonV3
import org.json.JSONObject

/** Real policy/JCA/OkHttp; Context assets are explicit host ports, not an Android OS claim. */
private fun rejected(work: () -> Unit) {
  var denied = false
  try {
    work()
  } catch (_: Exception) {
    denied = true
  }
  check(denied) { "Expected actual policy rejection" }
}

fun main(args: Array<String>) {
  val root = File(args[0])
  val settings = JSONObject(File(root, "case.json").readText())
  val context = Context(File(root, "assets"), File(root, "files").apply { mkdirs() })
  var policy: FoundationInstalledModulePolicyV3? = null
  var failure: Exception? = null
  try {
    policy =
        FoundationInstalledModulePolicyV3.forContext(
            context, settings.getBoolean("internal"), settings.getBoolean("production"))
  } catch (error: Exception) {
    failure = error
  }
  val expectedFiles = settings.getJSONArray("fixtureOpens")
  val expected = (0 until expectedFiles.length()).map { expectedFiles.getString(it) }
  check(context.assets.opened.filter { it.endsWith("Fixture.json") } == expected) {
    "Unexpected diagnostic fixture access"
  }
  if (settings.getBoolean("constructorRejects")) {
    check(failure != null && policy == null) { "Expected constructor to fail closed" }
  } else {
    if (failure != null) throw failure
    val actual = checkNotNull(policy)
    actual.authorizeInstalledModule("host-session")
    if (settings.getBoolean("internal")) actual.authorizeInstalledModule("debug-host")
    else rejected { actual.authorizeInstalledModule("debug-host") }
    rejected { actual.authorizeInstalledModule("undeclared-module") }
    fun envelope(name: String): JSONObject =
        FoundationResourceJsonV3.parse(File(root, "$name.json").readBytes()) as JSONObject
    actual.verifySignedArtifact(envelope("compiled-envelope"))
    rejected { actual.verifySignedArtifact(envelope("wrong-signature-envelope")) }
    rejected { actual.verifySignedArtifact(envelope("unknown-key-envelope")) }
    if (settings.getBoolean("diagnosticKey"))
        actual.verifySignedArtifact(envelope("diagnostic-envelope"))
    else rejected { actual.verifySignedArtifact(envelope("diagnostic-envelope")) }
    if (settings.getBoolean("acceptanceKey"))
        actual.verifySignedArtifact(envelope("acceptance-envelope"))
    else rejected { actual.verifySignedArtifact(envelope("acceptance-envelope")) }
    fun allows(module: String, path: String) =
        actual.allows(module, ("https://127.0.0.1:19443" + path).toHttpUrl())
    val suffix = "?platform=android&runtimeId=android:sha256:" + "a".repeat(64)
    for ((scope, enabled) in
        listOf(
            "reviewed-app/environments/development/channels/stable" to
                settings.getBoolean("compiledControls"),
            "fixture-app/environments/development/channels/diagnostic" to
                settings.getBoolean("diagnosticControls"),
            "acceptance-app/environments/development/channels/qualification" to
                settings.getBoolean("acceptanceControls"))) {
      check(allows("host-configuration", "/v1/apps/$scope/configs/current$suffix") == enabled)
      check(!allows("undeclared-module", "/v1/apps/$scope/configs/current$suffix"))
      check(!allows("host-configuration", "/v1/apps/$scope/configs/current$suffix&extra=1"))
      check(!allows("host-configuration", "/v1/apps/$scope/configs/other$suffix"))
      check(
          allows("host-upgrade", "/v1/apps/$scope/upgrades/current$suffix") ==
              (enabled && !scope.startsWith("acceptance-app/")))
    }
    val anyControls =
        settings.getBoolean("compiledControls") ||
            settings.getBoolean("diagnosticControls") ||
            settings.getBoolean("acceptanceControls")
    check(allows("host-configuration", "/provision") == anyControls)
    check(!allows("host-configuration", "/provision?extra=1"))
    check(!allows("host-upgrade", "/undeclared"))
    if (settings.getBoolean("compiledControls")) {
      val config = actual.releaseConfiguration("development")
      check(config.getJSONObject("scope").getString("appId") == "reviewed-app")
      val provision = "https://127.0.0.1:19443/provision".toHttpUrl()
      check(actual.allowsRequest("host-release", provision, "GET"))
      check(!actual.allowsRequest("host-release", provision, "POST"))
      val resolve =
          "https://127.0.0.1:19443/v1/apps/reviewed-app/environments/development/resolve"
              .toHttpUrl()
      check(actual.allowsRequestBody("host-release", resolve, "POST", "{\"channel\":\"stable\"}"))
      check(!actual.allowsRequestBody("host-release", resolve, "POST", "{\"channel\":\"other\"}"))
      rejected { actual.releaseConfiguration("production") }
    } else {
      rejected { actual.releaseConfiguration("development") }
      check(
          !actual.allowsRequest(
              "host-release", "https://127.0.0.1:19443/provision".toHttpUrl(), "GET"))
    }
  }
  println(
      JSONObject()
          .put("case", settings.getString("name"))
          .put("passed", true)
          .put("fixtureOpens", context.assets.opened.filter { it.endsWith("Fixture.json") })
          .put("constructorRejected", failure != null))
}
