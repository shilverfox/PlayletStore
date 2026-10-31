package org.foundation.session

import com.facebook.react.bridge.ReactApplicationContext
import org.foundation.files.FoundationDebugModuleStoreV3
import org.foundation.storage.FoundationResourceJsonV3
import org.json.JSONObject
import java.security.MessageDigest

internal class FoundationSessionReleaseScriptV3(
    private val caller: ReactApplicationContext,
    private val runtime: FoundationSessionReleaseRuntimeV3
) {
  @OptIn(com.facebook.react.common.annotations.FrameworkAPI::class)
  fun evaluate(input: JSONObject): Boolean {
    val callerRuntime = caller.javaScriptContextHolder?.get() ?: 0L
    check(callerRuntime != 0L) { "E_RELEASE_CALLER_REALM" }
    FoundationResourceJsonV3.exact(
        input,
        setOf(
            "protocolVersion",
            "runtimeToken",
            "current",
            "moduleLockToken",
            "launch",
            "namespace",
            "moduleId",
            "artifactId",
            "relativePath"))
    check(FoundationResourceJsonV3.uint(input.get("protocolVersion")) == 3L) { "E_INVALID_REQUEST" }
    val current = ReleaseCurrentV3.parse(input.getJSONObject("current"))
    val module = input.getString("moduleId")
    val namespace = input.getString("namespace")
    val artifact = input.getString("artifactId")
    val relative = input.getString("relativePath")
    val launch = input.getJSONObject("launch")
    check(
        module.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,255}")) &&
            namespace == "release/$module" &&
            artifact.matches(Regex("sha256:[a-f0-9]{64}")) &&
            relative.length <= 1024 &&
            relative.split('/').all {
              it.matches(Regex("[A-Za-z0-9_][A-Za-z0-9._-]{0,255}")) && it != "." && it != ".."
            }) {
          "E_RELEASE_PATH"
        }
    val host = FoundationSessionReleaseHostV3.required()
    val evaluate = host.evaluate ?: error("E_RELEASE_EVALUATOR_UNAVAILABLE")
    val expectedScope =
        MessageDigest.getInstance("SHA-256")
            .digest(
                FoundationResourceJsonV3.utf8(
                    FoundationResourceJsonV3.canonical(
                        host.policy
                            .releaseConfiguration(current.identity.environment)
                            .getJSONObject("scope"))))
            .joinToString("") { "%02x".format(it) }
    check(launch.getString("scopeKey") == expectedScope) { "E_RELEASE_SCOPE" }
    val physical = FoundationDebugModuleStoreV3(host.context)
    val token = if (input.isNull("moduleLockToken")) null else input.getString("moduleLockToken")
    return runtime.enter(input.getString("runtimeToken"), current).use { work ->
      val bytes =
          physical.withModuleAccess(token) { held ->
            work.checkpoint()
            held()
            val bytes =
                physical.readScriptBytes(
                    "installed/$namespace/" + artifact.substring(7) + "/$relative")
            val sha =
                MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {
                  "%02x".format(it)
                }
            val manifest =
                host.policy.assertArtifactFile(
                    namespace, module, artifact, relative, bytes.size.toLong(), sha)
            check(manifest.getString("bundleFormat") == "repack-federation-js") {
              "E_RELEASE_SCRIPT_FORMAT"
            }
            val text =
                Charsets.UTF_8.newDecoder()
                    .onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
                    .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT)
                    .decode(java.nio.ByteBuffer.wrap(bytes))
                    .toString()
            check(!text.contains('\u0000')) { "E_RELEASE_SCRIPT_FORMAT" }
            held()
            bytes to manifest.getJSONArray("files").length()
          }
      // The physical FD read is complete before Session/Boot. Evaluation is after both gates.
      host.authority.withCurrentReleaseLaunch(current.identity, current.fence, launch) { scope ->
        scope.requireCurrentProducer("network", "host-release")
        host.policy.authorizeInstalledModule(module)
        work.checkpoint()
        work.consumeExecution(
            FoundationResourceJsonV3.canonical(launch), module, artifact, relative, bytes.second)
      }
      work.checkpoint()
      check(caller.javaScriptContextHolder?.get() == callerRuntime) { "E_RELEASE_CALLER_REALM" }
      evaluate(caller, bytes.first, "foundation-release3://$module/$artifact/$relative")
    }
  }
}
