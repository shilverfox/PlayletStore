package org.foundation.session

import android.content.Context
import android.system.Os
import android.system.OsConstants
import android.util.Base64
import java.io.File
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.foundation.http.HttpControlAuthorizationPolicy
import org.foundation.session.SessionModuleAuthorizerV3
import org.foundation.storage.FoundationResourceJsonV3
import org.json.JSONObject

/** Installed APK assets, not a JS registration or caller-selected public key. */
class FoundationInstalledModulePolicyV3
private constructor(
    private val context: Context,
    private val internal: Boolean,
    private val production: Boolean
) : SessionModuleAuthorizerV3, HttpControlAuthorizationPolicy {
  companion object {
    @Volatile private var instance: FoundationInstalledModulePolicyV3? = null

    @Synchronized
    fun forContext(
        context: Context,
        internalHost: Boolean,
        production: Boolean
    ): FoundationInstalledModulePolicyV3 {
      require(!production || !internalHost) { "E_MODULE_POLICY_CONFIGURATION" }
      instance?.let {
        check(
            it.context.packageName == context.packageName &&
                it.internal == internalHost &&
                it.production == production) {
              "E_MODULE_POLICY_CONFIGURED"
            }
        return it
      }
      return FoundationInstalledModulePolicyV3(context.applicationContext, internalHost, production)
          .also { instance = it }
    }
  }

  private fun asset(name: String): JSONObject {
    val bytes =
        context.assets.open(name).use { input ->
          val out = java.io.ByteArrayOutputStream()
          val buffer = ByteArray(8192)
          while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            check(out.size() + count <= 1048576) { "E_MODULE_MANIFEST_BUDGET" }
            out.write(buffer, 0, count)
          }
          out.toByteArray()
        }
    return FoundationResourceJsonV3.parse(bytes) as? JSONObject ?: error("E_MODULE_NOT_AUTHORIZED")
  }

  private val host =
      asset("native-host-manifest.json").also {
        FoundationResourceJsonV3.exact(
            it,
            setOf(
                "schemaVersion",
                "hostModules",
                "internalModules",
                "artifactPublicKeys",
                "controlServices"))
        check(FoundationResourceJsonV3.uint(it.get("schemaVersion")) == 1L)
      }
  private val declarations =
      asset("host-modules.json")
          .also {
            FoundationResourceJsonV3.exact(it, setOf("schemaVersion", "modules"))
            check(FoundationResourceJsonV3.uint(it.get("schemaVersion")) == 1L)
          }
          .getJSONObject("modules")
  private val acceptance = asset("module-host-acceptance.json")
  private val knownHost = buildSet {
    for (name in listOf("hostModules") + if (internal) listOf("internalModules") else emptyList()) {
      val rows = host.getJSONArray(name)
      check(rows.length() <= 128)
      for (i in 0 until rows.length()) {
        val id = rows.getString(i)
        check(id.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,255}")) && add(id))
      }
    }
  }
  // DevTools is internal too; only the compiled Main diagnostic role grants fixture access.
  private val diagnosticFixturesEnabled =
      internal &&
          host.getJSONArray("internalModules").let { modules ->
            (0 until modules.length()).any { modules.getString(it) == "host-native-diagnostics" }
          }
  private val artifactKeys =
      buildMap<String, String> {
        val compiled = host.getJSONObject("artifactPublicKeys")
        check(compiled.length() <= 8) { "E_MODULE_POLICY_CONFIGURATION" }
        for (name in compiled.keys()) {
          check(name.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,127}"))) {
            "E_MODULE_POLICY_CONFIGURATION"
          }
          put(name, compiled.getString(name))
        }
        if (internal && acceptance.opt("enabled") == true) {
          val keys = acceptance.getJSONObject("release").getJSONObject("artifactPublicKeys")
          check(keys.length() in 1..8)
          for (name in keys.keys()) {
            val value = keys.getString(name)
            check(get(name) == null || get(name) == value) { "E_MODULE_POLICY_CONFIGURATION" }
            put(name, value)
          }
        }
        if (diagnosticFixturesEnabled) {
          val value = asset("installationFixture.json").getJSONObject("android").get("publicKey")
          check(value is String && value.isNotEmpty()) { "E_MODULE_POLICY_CONFIGURATION" }
          check(get("diagnostic-only") == null || get("diagnostic-only") == value) {
            "E_MODULE_POLICY_CONFIGURATION"
          }
          put("diagnostic-only", value)
        }
      }
  private val compatibility by lazy {
    asset("native-runtime-compatibility.json").also { c ->
      FoundationResourceJsonV3.exact(
          c,
          setOf(
              "schemaVersion",
              "platform",
              "engineId",
              "bundleFormat",
              "runtimeId",
              "basePackageFingerprint",
              "profile",
              "runtimeScope"))
      requireModule(
          FoundationResourceJsonV3.uint(c.get("schemaVersion")) == 1L &&
              c.getString("platform") == "android" &&
              c.getString("runtimeScope") == "build-inputs" &&
              c.getString("profile") in setOf("production", "module-acceptance") &&
              (!production || c.getString("profile") == "production"))
      requireModule(
          c.getString("runtimeId").matches(Regex("android:sha256:[a-f0-9]{64}")) &&
              c.getString("basePackageFingerprint").matches(Regex("[a-f0-9]{64}")))
    }
  }
  private val base = context.filesDir.canonicalFile
  private val root = File(base, "foundation")

  private fun requireModule(ok: Boolean) {
    check(ok) { "E_MODULE_NOT_AUTHORIZED" }
  }

  private fun checked(relative: String): File {
    var file = base
    for (part in ("foundation/$relative").split('/')) {
      requireModule(
          part.matches(Regex("[A-Za-z0-9_][A-Za-z0-9._-]{0,255}")) && part != "." && part != "..")
      file = File(file, part)
      val stat = Os.lstat(file.path)
      requireModule(!OsConstants.S_ISLNK(stat.st_mode) && stat.st_uid == Os.getuid())
    }
    return file
  }

  private fun names(relative: String): List<String> {
    val file =
        try {
          checked(relative)
        } catch (e: android.system.ErrnoException) {
          if (e.errno == OsConstants.ENOENT) return emptyList()
          throw e
        }
    requireModule(file.isDirectory)
    return checkNotNull(file.list()).also { requireModule(it.size <= 256) }.sorted()
  }

  private fun read(relative: String): ByteArray {
    val file = checked(relative)
    val fd =
        Os.open(
            file.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK, 0)
    try {
      val before = Os.fstat(fd)
      requireModule(
          OsConstants.S_ISREG(before.st_mode) &&
              before.st_nlink == 1L &&
              before.st_size in 1..524288L)
      val bytes = ByteArray(before.st_size.toInt())
      var offset = 0
      while (offset < bytes.size) {
        val count = Os.read(fd, bytes, offset, bytes.size - offset)
        requireModule(count > 0)
        offset += count
      }
      val extra = ByteArray(1)
      requireModule(Os.read(fd, extra, 0, 1) == 0)
      val after = Os.fstat(fd)
      val named = Os.lstat(checked(relative).path)
      requireModule(
          before.st_dev == after.st_dev &&
              before.st_ino == after.st_ino &&
              before.st_size == after.st_size &&
              before.st_mtime == after.st_mtime &&
              before.st_ctime == after.st_ctime &&
              before.st_dev == named.st_dev &&
              before.st_ino == named.st_ino)
      return bytes
    } finally {
      Os.close(fd)
    }
  }

  private fun digest(bytes: ByteArray) =
      MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

  private fun authorizeDeclaration(module: String) {
    requireModule(
        module.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,255}")) && declarations.has(module))
    val declaration = declarations.getJSONObject(module)
    FoundationResourceJsonV3.exact(
        declaration, setOf("runtimeIdentity", "expose", "entryRoute", "usages"))
    requireModule(
        declaration.getString("runtimeIdentity").startsWith("$module:") &&
            declaration.getString("expose") == "./App" &&
            declaration.getString("entryRoute") == "App")
  }

  /** First-download verification uses the same compiled keys and actual binary compatibility. */
  fun verifySignedArtifact(signedArtifact: JSONObject): JSONObject {
    val signed =
        FoundationResourceJsonV3.parse(
            FoundationResourceJsonV3.utf8(FoundationResourceJsonV3.canonical(signedArtifact)))
            as JSONObject
    FoundationResourceJsonV3.exact(signed, setOf("manifest", "signature"))
    val manifest = signed.getJSONObject("manifest")
    authorizeDeclaration(manifest.getString("moduleId"))
    val signature = signed.getJSONObject("signature")
    FoundationResourceJsonV3.exact(signature, setOf("algorithm", "keyId", "value"))
    requireModule(
        declarations.has(manifest.getString("moduleId")) &&
            manifest.getString("platform") == "android" &&
            manifest.getString("artifactId").matches(Regex("sha256:[a-f0-9]{64}")) &&
            FoundationResourceJsonV3.uint(manifest.get("schemaVersion")) == 1L)
    requireModule(signature.getString("algorithm") == "ecdsa-p256-sha256")
    val unsigned = JSONObject(manifest.toString()).apply { remove("artifactId") }
    requireModule(
        digest(FoundationResourceJsonV3.utf8(FoundationResourceJsonV3.canonical(unsigned))) ==
            manifest.getString("artifactId").substring(7))
    val encoded = artifactKeys[signature.getString("keyId")] ?: error("E_MODULE_NOT_AUTHORIZED")
    val keyBytes = Base64.decode(encoded, Base64.NO_WRAP)
    val prefix =
        byteArrayOf(
            0x30,
            0x59,
            0x30,
            0x13,
            0x06,
            0x07,
            0x2a,
            0x86.toByte(),
            0x48,
            0xce.toByte(),
            0x3d,
            0x02,
            0x01,
            0x06,
            0x08,
            0x2a,
            0x86.toByte(),
            0x48,
            0xce.toByte(),
            0x3d,
            0x03,
            0x01,
            0x07,
            0x03,
            0x42,
            0x00)
    requireModule(
        keyBytes.size == 91 &&
            keyBytes.copyOfRange(0, 26).contentEquals(prefix) &&
            keyBytes[26] == 4.toByte())
    val der = Base64.decode(signature.getString("value"), Base64.NO_WRAP)
    requireModule(der.size in 8..80)
    val verifier = Signature.getInstance("SHA256withECDSA")
    verifier.initVerify(KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(keyBytes)))
    verifier.update(FoundationResourceJsonV3.utf8(FoundationResourceJsonV3.canonical(manifest)))
    requireModule(verifier.verify(der))
    requireModule(manifest.getString("runtimeScope") == "build-inputs")
    for (field in
        listOf(
            "platform",
            "engineId",
            "bundleFormat",
            "runtimeId",
            "basePackageFingerprint")) requireModule(
        compatibility.get(field) == manifest.get(field))

    val files = manifest.getJSONArray("files")
    requireModule(files.length() in 1..4096)
    val names = mutableSetOf<String>()
    var total = 0L
    for (i in 0 until files.length()) {
      val file = files.getJSONObject(i)
      FoundationResourceJsonV3.exact(file, setOf("path", "size", "sha256"))
      val path = file.getString("path")
      requireModule(
          path.length <= 1024 &&
              path.split('/').all {
                it.matches(Regex("[A-Za-z0-9_][A-Za-z0-9._-]{0,255}")) && it != "." && it != ".."
              } &&
              names.add(path.lowercase(java.util.Locale.ROOT)))
      val size = FoundationResourceJsonV3.uint(file.get("size"))
      requireModule(
          size <= 536870912L &&
              total <= 536870912L - size &&
              file.getString("sha256").matches(Regex("[a-f0-9]{64}")))
      total += size
    }
    return JSONObject(manifest.toString())
  }

  private fun verified(module: String, artifact: String, relative: String): JSONObject? =
      try {
        val raw = read(relative)
        val signed = FoundationResourceJsonV3.parse(raw) as JSONObject
        val manifest = verifySignedArtifact(signed)
        requireModule(
            manifest.getString("moduleId") == module &&
                manifest.getString("artifactId") == "sha256:$artifact" &&
                read(relative).contentEquals(raw))
        manifest
      } catch (_: Exception) {
        null
      }

  override fun authorizeInstalledModule(moduleId: String) {
    requireModule(moduleId.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,255}")))
    if (moduleId in knownHost) return
    requireModule(declarations.has(moduleId) && artifactKeys.isNotEmpty())
    authorizeDeclaration(moduleId)
    var budget = 0
    fun installed(namespace: String): Boolean {
      for (id in names("installed/$namespace")) {
        requireModule(++budget <= 512 && id.matches(Regex("[a-f0-9]{64}")))
        if (verified(moduleId, id, "installed/$namespace/$id/signed-artifact.json") != null)
            return true
      }
      return false
    }
    if (installed(moduleId) || installed("release/$moduleId")) return
    if (internal)
        for (session in names("installed/debug")) {
          requireModule(
              ++budget <= 512 && session.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,255}")))
          if (installed("debug/$session/$moduleId")) return
        }
    error("E_MODULE_NOT_AUTHORIZED")
  }

  /** Called only with actual bytes measured by the native ModuleStorage reader. */
  fun assertArtifactFile(
      namespace: String,
      moduleId: String,
      artifactId: String,
      relativePath: String,
      actualSize: Long,
      actualSha: String
  ): JSONObject {
    requireModule(
        declarations.has(moduleId) &&
            (namespace == moduleId ||
                namespace == "release/$moduleId" ||
                internal &&
                    namespace.matches(
                        Regex("debug/[A-Za-z0-9][A-Za-z0-9._-]{0,255}/" + Regex.escape(moduleId)))))
    requireModule(
        artifactId.matches(Regex("sha256:[a-f0-9]{64}")) &&
            actualSize >= 0 &&
            actualSha.matches(Regex("[a-f0-9]{64}")))
    requireModule(
        relativePath.split('/').all {
          it.matches(Regex("[A-Za-z0-9_][A-Za-z0-9._-]{0,255}")) && it != "." && it != ".."
        })
    val manifest =
        verified(
            moduleId,
            artifactId.substring(7),
            "installed/$namespace/${artifactId.substring(7)}/signed-artifact.json")
            ?: error("E_MODULE_NOT_AUTHORIZED")
    val compatibility = this.compatibility
    for (field in
        listOf(
            "platform",
            "engineId",
            "bundleFormat",
            "runtimeId",
            "basePackageFingerprint")) requireModule(
        compatibility.get(field) == manifest.get(field))
    val files = manifest.getJSONArray("files")
    requireModule(files.length() in 1..4096)
    var match: JSONObject? = null
    for (i in 0 until files.length()) {
      val file = files.getJSONObject(i)
      FoundationResourceJsonV3.exact(file, setOf("path", "size", "sha256"))
      if (file.getString("path") == relativePath) {
        requireModule(match == null)
        match = file
      }
    }
    val file = match ?: error("E_MODULE_NOT_AUTHORIZED")
    requireModule(
        FoundationResourceJsonV3.uint(file.get("size")) == actualSize &&
            file.getString("sha256") == actualSha)
    return JSONObject(manifest.toString())
  }

  /** Trusted service scope is independent of the native package/bundle application ID. */
  fun releaseConfiguration(environment: String): JSONObject {
    val config = host.getJSONObject("controlServices").getJSONObject("release")
    FoundationResourceJsonV3.exact(config, setOf("scope", "origin", "provisionOrigin"))
    val scope = config.getJSONObject("scope")
    FoundationResourceJsonV3.exact(scope, setOf("appId", "environment", "channel"))
    requireModule(
        scope.getString("environment") == environment &&
            environment in setOf("development", "staging", "production"))
    for (key in listOf("appId", "channel")) requireModule(
        scope.getString(key).matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")))
    origin(config.getString("origin"))
    origin(config.getString("provisionOrigin"))
    requireModule("host-release" in knownHost)
    return JSONObject(config.toString())
  }

  /** Returns the signed inventory entry, never a caller-provided size/hash. */
  fun authorizeReleaseDownload(
      signed: JSONObject,
      filePath: String,
      url: HttpUrl,
      environment: String
  ): JSONObject {
    val config = releaseConfiguration(environment)
    val manifest = verifySignedArtifact(signed)
    val expected =
        origin(config.getString("origin"))
            .newBuilder()
            .addPathSegments("v1/blobs")
            .addPathSegment(config.getJSONObject("scope").getString("appId"))
            .addPathSegment(manifest.getString("artifactId"))
            .addQueryParameter("path", filePath)
            .build()
    requireModule(
        url.scheme == expected.scheme &&
            url.host == expected.host &&
            url.port == expected.port &&
            url.encodedPath == expected.encodedPath &&
            url.querySize == 1 &&
            url.queryParameterNames == setOf("path") &&
            url.queryParameter("path") == filePath &&
            url.fragment == null &&
            url.username.isEmpty() &&
            url.password.isEmpty())
    val files = manifest.getJSONArray("files")
    return (0 until files.length())
        .map { files.getJSONObject(it) }
        .singleOrNull { it.getString("path") == filePath }
        ?.let { JSONObject(it.toString()) } ?: error("E_MODULE_NOT_AUTHORIZED")
  }

  override fun allowsRequest(moduleId: String, url: HttpUrl, method: String): Boolean {
    if (moduleId != "host-release") return allows(moduleId, url)
    val config = host.getJSONObject("controlServices").optJSONObject("release") ?: return false
    val scope = config.getJSONObject("scope")
    val base = origin(config.getString("origin"))
    val provision =
        origin(config.getString("provisionOrigin")).newBuilder().addPathSegment("provision").build()
    val prefix =
        base
            .newBuilder()
            .addPathSegments("v1/apps")
            .addPathSegment(scope.getString("appId"))
            .addPathSegment("environments")
            .addPathSegment(scope.getString("environment"))
    return (method == "GET" && url == provision) ||
        (method == "POST" &&
            (url == prefix.build().newBuilder().addPathSegment("resolve").build() ||
                url == prefix.build().newBuilder().addPathSegment("health").build()))
  }

  override fun allowsRequestBody(
      moduleId: String,
      url: HttpUrl,
      method: String,
      body: String?
  ): Boolean {
    if (moduleId != "host-release") return allowsRequest(moduleId, url, method)
    if (!allowsRequest(moduleId, url, method)) return false
    if (method == "GET") return body == null
    return runCatching {
          val input =
              FoundationResourceJsonV3.parse(checkNotNull(body).toByteArray(Charsets.UTF_8))
                  as JSONObject
          input.getString("channel") ==
              host
                  .getJSONObject("controlServices")
                  .getJSONObject("release")
                  .getJSONObject("scope")
                  .getString("channel")
        }
        .getOrDefault(false)
  }

  private data class Rule(
      val module: String,
      val origin: HttpUrl,
      val path: String,
      val query: Boolean
  )

  private fun origin(raw: String): HttpUrl =
      raw.toHttpUrl().also {
        requireModule(
            it.username.isEmpty() &&
                it.password.isEmpty() &&
                it.encodedPath == "/" &&
                it.encodedQuery == null &&
                it.fragment == null &&
                (it.isHttps ||
                    internal && it.scheme == "http" && it.host in setOf("localhost", "127.0.0.1")))
      }

  private val rules = buildList {
    fun addRules(module: String, configuration: JSONObject, provision: String) {
      val scope = configuration.getJSONObject("scope")
      for (key in listOf("appId", "environment", "channel")) requireModule(
          scope.getString(key).matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")))
      val suffix = if (module == "host-configuration") "configs" else "upgrades"
      add(
          Rule(
              module,
              origin(configuration.getString("origin")),
              "/v1/apps/${scope.getString("appId")}/environments/${scope.getString("environment")}/channels/${scope.getString("channel")}/$suffix/current",
              true))
      val endpoint = provision.toHttpUrl()
      val base = origin(endpoint.newBuilder().encodedPath("/").query(null).build().toString())
      requireModule(
          endpoint.encodedPath == "/provision" &&
              endpoint.encodedQuery == null &&
              endpoint.fragment == null)
      add(Rule(module, base, "/provision", false))
    }
    val compiled = host.getJSONObject("controlServices")
    check(compiled.keys().asSequence().all { it in setOf("configuration", "upgrade", "release") })
    for (name in compiled.keys()) {
      if (name == "release") {
        releaseConfiguration(
            compiled.getJSONObject(name).getJSONObject("scope").getString("environment"))
        continue
      }
      val c = compiled.getJSONObject(name)
      FoundationResourceJsonV3.exact(c, setOf("scope", "origin", "provisionOrigin"))
      addRules(
          if (name == "configuration") "host-configuration" else "host-upgrade",
          c,
          c.getString("provisionOrigin") + "/provision")
    }
    if (internal && acceptance.opt("enabled") == true) {
      val c =
          JSONObject(acceptance.getJSONObject("configuration").toString())
              .put("scope", acceptance.getJSONObject("scope"))
      addRules("host-configuration", c, c.getString("provisionOrigin") + "/provision")
    } else if (diagnosticFixturesEnabled) {
      val c = asset("configFixture.json")
      check(c.get("enabled") is Boolean) { "E_MODULE_POLICY_CONFIGURATION" }
      if (c.getBoolean("enabled")) addRules("host-configuration", c, c.getString("provisionUrl"))
    }
    if (diagnosticFixturesEnabled) {
      val u = asset("upgradeFixture.json")
      check(u.get("enabled") is Boolean) { "E_MODULE_POLICY_CONFIGURATION" }
      if (u.getBoolean("enabled")) addRules("host-upgrade", u, u.getString("provisionUrl"))
    }
  }

  override fun allows(moduleId: String, url: HttpUrl): Boolean = rules.any { rule ->
    rule.module == moduleId &&
        rule.origin.scheme == url.scheme &&
        rule.origin.host == url.host &&
        rule.origin.port == url.port &&
        rule.path == url.encodedPath &&
        url.username.isEmpty() &&
        url.password.isEmpty() &&
        url.fragment == null &&
        if (rule.query)
            url.querySize == 2 &&
                url.queryParameterNames == setOf("platform", "runtimeId") &&
                url.queryParameter("platform") == "android" &&
                url.queryParameter("runtimeId")?.matches(Regex("android:sha256:[a-f0-9]{64}")) ==
                    true
        else url.encodedQuery == null
  }
}
