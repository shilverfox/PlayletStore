package org.foundation.security

import org.foundation.storage.*
import org.json.JSONObject
import android.util.JsonReader
import android.util.JsonToken
import java.io.StringReader

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.facebook.react.bridge.*
import com.facebook.react.module.annotations.ReactModule
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.security.KeyFactory
import java.security.KeyStore
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.UUID
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@ReactModule(name = FoundationSecurityModule.NAME)
class FoundationSecurityModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  companion object { const val NAME = "FoundationSecurity"; private const val ALIAS = "foundation.aesgcm.v1"; private val INTEGRITY_LOCK = Any() }
  private val queue = Executors.newSingleThreadExecutor()
  private var releaseRealmClaimed = false
  private val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
  override fun getName() = NAME
  @ReactMethod fun claimReleaseRealm(promise: Promise) = perform(promise, "E_REALM") {
    require(!releaseRealmClaimed) { "Release realm already claimed" }
    releaseRealmClaimed = true
    UUID.randomUUID().toString()
  }
  private fun perform(promise: Promise, code: String, work: () -> Any?) {
    try { queue.execute { try { promise.resolve(work()) } catch (_: Exception) { promise.reject(code, "Foundation security operation failed") } } }
    catch (_: Exception) { promise.reject("E_DISPOSED", "Foundation security disposed") }
  }
  private fun segment(value: String) { require(value.length <= 128 && value.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]*"))) { "Invalid namespace/key" } }
  private fun secureFile(namespace: String, key: String): File {
    segment(namespace); segment(key)
    require(!namespace.lowercase().startsWith("foundation-session") && !namespace.lowercase().startsWith("session-v2")) { "Reserved session namespace" }
    val root = File(reactApplicationContext.noBackupFilesDir, "foundation-secure").apply { mkdirs() }
    require(root.isDirectory && !FoundationCommitAndroidFiles.isSymbolicLink(root)) { "Invalid secure root" }
    val name = MessageDigest.getInstance("SHA-256").digest((namespace + "\u0000" + key).toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    return File(root, "$name.enc").also { require(!FoundationCommitAndroidFiles.isSymbolicLink(it)) { "Invalid secure file" } }
  }
  private fun aad(namespace: String, key: String) = (reactApplicationContext.packageName + "\u0000" + namespace + "\u0000" + key).toByteArray(Charsets.UTF_8)
  private fun aesKey(create: Boolean): SecretKey {
    val existing = store.getKey(ALIAS, null)
    if (existing is SecretKey) return existing
    require(create) { "Secure key unavailable" }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    generator.init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).setRandomizedEncryptionRequired(true).build())
    return generator.generateKey()
  }
  @ReactMethod fun read(namespace: String, key: String, promise: Promise) = perform(promise, "E_STORAGE") {
    val file = secureFile(namespace, key)
    if (!file.exists()) return@perform null
    require(file.isFile && file.length() in 32L..65568L) { "Invalid encrypted record" }
    val data = file.readBytes(); require(data.copyOfRange(0, 4).contentEquals(byteArrayOf(70,83,86,49))) { "Invalid encrypted format" }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, aesKey(false), GCMParameterSpec(128, data.copyOfRange(4, 16))); cipher.updateAAD(aad(namespace,key))
    val clear = cipher.doFinal(data, 16, data.size - 16)
    Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(clear)).toString()
  }
  @ReactMethod fun write(namespace: String, key: String, value: String, promise: Promise) = perform(promise, "E_STORAGE") {
    val file = secureFile(namespace,key); val clear = value.toByteArray(Charsets.UTF_8); require(clear.size <= 65536) { "Secure value too large" }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.ENCRYPT_MODE, aesKey(true)); cipher.updateAAD(aad(namespace,key)); require(cipher.iv.size == 12) { "Unexpected IV" }
    val encrypted = byteArrayOf(70,83,86,49) + cipher.iv + cipher.doFinal(clear)
    val temp = File(file.parentFile, UUID.randomUUID().toString() + ".tmp")
    try { require(temp.createNewFile()); FileOutputStream(temp).use { it.write(encrypted); it.flush(); it.fd.sync() }; secureFile(namespace,key); FoundationCommitAndroidFiles.replace(temp, file) }
    finally { temp.delete() }; null
  }
  @ReactMethod fun delete(namespace: String, key: String, promise: Promise) = perform(promise, "E_STORAGE") { val file = secureFile(namespace,key); require(!file.exists() || file.delete()) { "Delete failed" }; null }
  @ReactMethod fun verify(input: ReadableMap, promise: Promise) = perform(promise, "E_SECURITY") {
    require(input.getString("algorithm") == "ecdsa-p256-sha256") { "Unsupported algorithm" }
    val payload = input.getString("payload") ?: throw IllegalArgumentException(); require(payload.toByteArray(Charsets.UTF_8).size <= 1048576)
    val publicValue = input.getString("publicKey") ?: throw IllegalArgumentException(); require(publicValue.length <= 256)
    val signatureValue = input.getString("signature") ?: throw IllegalArgumentException(); require(signatureValue.length <= 128)
    val publicBytes = Base64.decode(publicValue,Base64.NO_WRAP)
    val prefix = byteArrayOf(0x30,0x59,0x30,0x13,0x06,0x07,0x2a,0x86.toByte(),0x48,0xce.toByte(),0x3d,0x02,0x01,0x06,0x08,0x2a,0x86.toByte(),0x48,0xce.toByte(),0x3d,0x03,0x01,0x07,0x03,0x42,0x00)
    require(publicBytes.size == 91 && publicBytes.copyOfRange(0,26).contentEquals(prefix) && publicBytes[26] == 4.toByte()) { "Only P256 SPKI supported" }
    val signature = Base64.decode(signatureValue,Base64.NO_WRAP); require(signature.size in 8..80) { "Invalid DER signature" }
    val key = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(publicBytes))
    val verifier = Signature.getInstance("SHA256withECDSA"); verifier.initVerify(key); verifier.update(payload.toByteArray(Charsets.UTF_8))
    try { verifier.verify(signature) } catch (_: java.security.SignatureException) { false }
  }
  @ReactMethod fun sha256(payload: String, promise: Promise) = perform(promise, "E_SECURITY") {
    val bytes = payload.toByteArray(Charsets.UTF_8); require(bytes.size <= 1048576)
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
  }
  private fun integrityKey(scope: String, create: Boolean): SecretKey? = synchronized(INTEGRITY_LOCK) {
    require(scope.matches(Regex("[a-f0-9]{64}")))
    val alias = "foundation.integrity.hmac.v1.$scope"
    val existing = store.getKey(alias, null)
    if (existing != null) { require(existing is SecretKey && existing.algorithm == KeyProperties.KEY_ALGORITHM_HMAC_SHA256); return@synchronized existing }
    require(!store.containsAlias(alias)) { "Integrity key unavailable" }
    if (!create) return@synchronized null
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore")
    generator.init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY).setKeySize(256).setDigests(KeyProperties.DIGEST_SHA256).build())
    generator.generateKey()
  }
  private fun integrityPayload(scope: String, payload: String): ByteArray {
    require(scope.matches(Regex("[a-f0-9]{64}")))
    require(payload.toByteArray(Charsets.UTF_8).size <= 1048576)
    return ("foundation-release-state-v1\u0000" + reactApplicationContext.packageName + "\u0000" + scope + "\u0000" + payload).toByteArray(Charsets.UTF_8)
  }
  @ReactMethod fun seal(scope: String, payload: String, promise: Promise) = perform(promise, "E_SEAL") {
    val bytes = integrityPayload(scope, payload)
    val mac = Mac.getInstance("HmacSHA256"); mac.init(integrityKey(scope, true) ?: throw IllegalStateException())
    Base64.encodeToString(mac.doFinal(bytes), Base64.NO_WRAP)
  }
  @ReactMethod fun verifySeal(scope: String, payload: String, tag: String, promise: Promise) = perform(promise, "E_SEAL") {
    val bytes = integrityPayload(scope, payload)
    if (!tag.matches(Regex("[A-Za-z0-9+/]{43}="))) return@perform false
    val decoded = Base64.decode(tag, Base64.NO_WRAP)
    if (decoded.size != 32 || Base64.encodeToString(decoded, Base64.NO_WRAP) != tag) return@perform false
    val key = integrityKey(scope, false) ?: return@perform false
    val mac = Mac.getInstance("HmacSHA256"); mac.init(key)
    MessageDigest.isEqual(mac.doFinal(bytes), decoded)
  }
  @ReactMethod fun inspectFile(handle: String, promise: Promise) = perform(promise, "E_FILE") {
    require(handle.length <= 1024 && handle.split('/').all { it.matches(Regex("[A-Za-z0-9_][A-Za-z0-9._-]*")) && it != "." && it != ".." })
    val root = File(reactApplicationContext.filesDir,"foundation"); require(!FoundationCommitAndroidFiles.isSymbolicLink(root))
    var file = root; handle.split('/').forEach { file = File(file,it); require(!FoundationCommitAndroidFiles.isSymbolicLink(file)) }
    require(file.canonicalPath.startsWith(root.canonicalPath + File.separator) && file.isFile && file.length() <= 512L*1024*1024)
    val digest = MessageDigest.getInstance("SHA-256"); var count = 0L
    file.inputStream().use { stream -> val bytes = ByteArray(65536); while (true) { val read = stream.read(bytes); if (read < 0) break; count += read; require(count <= 512L*1024*1024); digest.update(bytes,0,read) } }
    Arguments.createMap().apply { putDouble("size",count.toDouble()); putString("sha256",digest.digest().joinToString("") { "%02x".format(it) }) }
  }

  // ASCII wire transport avoids RN's NUL-terminated native string conversion.
  // Existing methods retain their original crypto, persistence and queue policy.
  private fun wireString(value: String): Boolean {
    var index = 0
    while (index < value.length) {
      val unit = value[index++]
      if (unit.isHighSurrogate()) {
        if (index == value.length || !value[index++].isLowSurrogate()) return false
      } else if (unit.isLowSurrogate()) return false
    }
    return true
  }
  private fun wireResponse(value: Any?): String {
    val plain = when (value) { is WritableMap -> JSONObject(value.toHashMap()); else -> value }
    val json = JSONObject().put("protocolVersion", 1).put("value", plain ?: JSONObject.NULL).toString()
    return buildString(json.length) {
      for (unit in json) {
        if (unit.code !in 32..126) append("\\u").append(unit.code.toString(16).padStart(4, '0')) else append(unit)
      }
    }
  }
  @ReactMethod fun executeEncoded(input: String, promise: Promise) {
    val operation: String
    val values: Map<String, String>
    try {
      require(input.length <= 6 * 1048576 + 4096 && input.all { it.code in 32..126 })
      var parsedOperation: String? = null
      var versionValid = false
      val parsedValues = mutableMapOf<String, String>()
      JsonReader(StringReader(input)).use { reader ->
        reader.isLenient = false
        val frameKeys = mutableSetOf<String>()
        reader.beginObject()
        while (reader.hasNext()) {
          val name = reader.nextName(); require(frameKeys.add(name))
          when (name) {
            "protocolVersion" -> { require(reader.peek() == JsonToken.NUMBER); versionValid = reader.nextString().toDoubleOrNull() == 1.0 }
            "operation" -> { require(reader.peek() == JsonToken.STRING); parsedOperation = reader.nextString() }
            "arguments" -> {
              reader.beginObject()
              while (reader.hasNext()) {
                val field = reader.nextName(); require(!parsedValues.containsKey(field) && parsedValues.size < 4 && reader.peek() == JsonToken.STRING)
                val value = reader.nextString(); require(wireString(value)); parsedValues[field] = value
              }
              reader.endObject()
            }
            else -> throw IllegalArgumentException()
          }
        }
        reader.endObject()
        require(frameKeys == setOf("protocolVersion", "operation", "arguments") && versionValid && reader.peek() == JsonToken.END_DOCUMENT)
      }
      operation = parsedOperation ?: throw IllegalArgumentException()
      val fields = when (operation) {
        "read", "delete" -> setOf("namespace", "key")
        "write" -> setOf("namespace", "key", "value")
        "verify" -> setOf("algorithm", "payload", "signature", "publicKey")
        "sha256" -> setOf("payload")
        "inspectFile" -> setOf("handle")
        "seal" -> setOf("scope", "payload")
        "verifySeal" -> setOf("scope", "payload", "tag")
        else -> throw IllegalArgumentException()
      }
      require(parsedValues.keys == fields)
      values = parsedValues
    } catch (_: Exception) {
      promise.reject("E_INVALID_REQUEST", "Invalid encoded security request"); return
    }
    val response = object : Promise by promise {
      override fun resolve(value: Any?) {
        val encoded = try { wireResponse(value) } catch (_: Exception) {
          promise.reject("E_INVALID_REQUEST", "Invalid encoded security response"); return
        }
        promise.resolve(encoded)
      }
    }
    fun arg(name: String) = checkNotNull(values[name])
    when (operation) {
      "read" -> read(arg("namespace"), arg("key"), response)
      "write" -> write(arg("namespace"), arg("key"), arg("value"), response)
      "delete" -> delete(arg("namespace"), arg("key"), response)
      "sha256" -> sha256(arg("payload"), response)
      "inspectFile" -> inspectFile(arg("handle"), response)
      "seal" -> seal(arg("scope"), arg("payload"), response)
      "verifySeal" -> verifySeal(arg("scope"), arg("payload"), arg("tag"), response)
      "verify" -> verify(JavaOnlyMap.of("algorithm", arg("algorithm"), "payload", arg("payload"), "signature", arg("signature"), "publicKey", arg("publicKey")), response)
    }
  }
  override fun invalidate() { queue.shutdown(); super.invalidate() }
}
