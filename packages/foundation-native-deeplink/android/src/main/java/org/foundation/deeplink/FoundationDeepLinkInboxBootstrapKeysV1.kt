package org.foundation.deeplink

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.security.MessageDigest
import java.util.Enumeration
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import org.json.JSONArray
import org.json.JSONObject

/** S2b-only creation adapter. Bootstrap owner owns all calls under its OS lock.
 * No Session/Boot/Candidate keys, saved-state MAC, arbitrary seal or exported key. */
internal class FoundationDeepLinkInboxBootstrapKeysV1 private constructor(private val app: String, private val backend: Backend, private val files: FoundationDeepLinkInboxBootstrapFilesV1, private val provider: FoundationDeepLinkInboxKeyProviderV1) {
  internal interface Backend : FoundationDeepLinkInboxKeyProviderV1.Backend { fun create(alias: String, aes: Boolean) }
  internal class Snapshot(val installation: String?, val intent: String?, val aes: Boolean, val auth: Boolean, val bound: String?, val complete: String?, val total: Int) {
    override fun toString() = "InboxBootstrapKeys(private)"
    fun same(other: Snapshot): Boolean = installation == other.installation && intent == other.intent && aes == other.aes && auth == other.auth && bound == other.bound && complete == other.complete && total == other.total
  }
  private val prefix = "foundation.c05.inbox.v1.${FoundationDeepLinkInboxBootstrapCodecV1.hash(app.toByteArray(Charsets.US_ASCII))}."
  private fun need(ok: Boolean) { if (!ok) throw FoundationDeepLinkInboxBootstrapV1.Blocked() }
  /** Pure OS pre-observation, before any bootstrap-private IO effect. */
  fun preflightBeforeBootstrapIO() {
    val s=FoundationDeepLinkInboxNamespaceV1.observe(app,backend)
    need(!s.hasHeadEvidence())
    if(s.installation==null)need(s.total<=FoundationDeepLinkInboxNamespaceV1.FRESH_UNRELATED_LIMIT)
  }
  private fun readOne(): Snapshot {
    files.checkpointBootstrap()
    val s=FoundationDeepLinkInboxNamespaceV1.readOnce(app,backend)
    need(!s.hasHeadEvidence() && (!s.auth||s.aes))
    return Snapshot(s.installation,s.intent,s.aes,s.auth,s.bound,s.complete,s.total)
  }
  fun observe(): Snapshot { val a = readOne(); val b = readOne(); need(a.same(b)); return b }
  fun scope(snapshot: Snapshot) = FoundationDeepLinkInboxCodecV1.Scope(app, snapshot.installation ?: throw FoundationDeepLinkInboxBootstrapV1.Blocked(), "android")
  private fun dataAlias(role: String, scope: FoundationDeepLinkInboxCodecV1.Scope) = "$prefix$role.${scope.inboxInstallation}"
  private fun loaded(alias: String, aes: Boolean): SecretKey {
    val stored = backend.load(alias) ?: throw FoundationDeepLinkInboxBootstrapV1.Blocked(); val m = stored.metadata
    val expected = if (aes) "AES" else "HmacSHA256"
    need(m.alias == alias && m.algorithm == expected && stored.handle.algorithm == expected && m.sizeBits == 256 && m.origin == KeyProperties.ORIGIN_GENERATED && !m.userAuthenticationRequired)
    if (aes) need(m.purposes == (KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT) && m.blockModes == listOf(KeyProperties.BLOCK_MODE_GCM) && m.encryptionPaddings == listOf(KeyProperties.ENCRYPTION_PADDING_NONE) && m.digests.isEmpty())
    else need(m.purposes == (KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY) && m.blockModes.isEmpty() && m.encryptionPaddings.isEmpty() && m.digests == listOf(KeyProperties.DIGEST_SHA256))
    return stored.handle
  }
  private fun append(alias: String, aes: Boolean) {
    val before = observe(); need(before.total < 4096 && backend.load(alias) == null)
    backend.create(alias, aes); loaded(alias, aes); observe()
  }
  private fun requireUnboundDisk() {
    files.checkpointBootstrap(); val inventory = files.inventory()
    need(!files.hasInbox() && inventory.keys.none { it != FoundationDeepLinkInboxBootstrapFilesV1.Leaf.BOOT_LOCK })
  }
  fun intent(scope: FoundationDeepLinkInboxCodecV1.Scope) {
    FoundationDeepLinkInboxBootstrapCodecV1.scope(scope); need(scope.appId == app)
    requireUnboundDisk()
    val before = observe(); need(before.installation == null && before.total <= FoundationDeepLinkInboxNamespaceV1.FRESH_UNRELATED_LIMIT)
    append("${prefix}intent.${scope.inboxInstallation}.${FoundationDeepLinkInboxBootstrapCodecV1.descriptorHash(scope)}", false)
    val after = observe(); need(after.installation == scope.inboxInstallation && after.intent == FoundationDeepLinkInboxBootstrapCodecV1.descriptorHash(scope) && !after.aes && !after.auth && after.bound == null && after.complete == null)
  }
  fun provisionInitialKeys() {
    requireUnboundDisk()
    var s = observe(); need(s.installation != null && s.bound == null && s.complete == null)
    val scope = scope(s)
    if (!s.aes) { append(dataAlias("aes", scope), true); s = observe() }
    // INTENT+AUTH without AES is never an accepted creation prefix.
    need(s.aes); if (!s.auth) append(dataAlias("auth", scope), false)
  }
  fun createBinding(): ByteArray {
    requireUnboundDisk()
    val before = observe(); need(before.bound == null && before.complete == null && before.aes && before.auth)
    val scope = scope(before)
    val clear = JSONObject().put("formatVersion", 1).put("purpose", FoundationDeepLinkInboxCodecV1.PURPOSE).put("platform", "android").put("appId", app).put("inboxInstallation", scope.inboxInstallation).put("version", 1).put("nextIngressSeq", 1).put("timeFloor", 0).put("records", JSONArray()).put("episodes", JSONArray())
    val frame = FoundationDeepLinkInboxCryptoV1.sealActive(clear, scope, loaded(dataAlias("aes", scope), true))
    val unsigned = FoundationDeepLinkInboxBootstrapCodecV1.encode(scope, frame, ByteArray(32))
    val input = FoundationDeepLinkInboxBootstrapCodecV1.decode(unsigned, scope).possessionInput()
    val mac = Mac.getInstance("HmacSHA256"); mac.init(loaded(dataAlias("auth", scope), false)); val tag = mac.doFinal(input)
    val raw = FoundationDeepLinkInboxBootstrapCodecV1.encode(scope, frame, tag); tag.fill(0)
    need(before.same(observe())); authenticate(raw); return raw.copyOf()
  }
  fun authenticate(raw: ByteArray): FoundationDeepLinkInboxBootstrapCodecV1.Binding {
    val before = observe(); need(before.aes && before.auth)
    val scope = scope(before); val b = FoundationDeepLinkInboxBootstrapCodecV1.decode(raw, scope)
    need(before.bound == null || before.bound == b.rawHash()); need(before.complete == null || before.complete == b.rawHash())
    repeat(2) {
      val mac = Mac.getInstance("HmacSHA256"); mac.init(loaded(dataAlias("auth", scope), false)); val tag = mac.doFinal(b.possessionInput())
      try { need(MessageDigest.isEqual(tag, b.tag32())) } finally { tag.fill(0) }
      val opened = FoundationDeepLinkInboxCryptoV1.openActive(b.activeFrame(), scope, loaded(dataAlias("aes", scope), true)).canonicalBytes()
      try {
        val ledger = FoundationDeepLinkInboxCodecV1.decode(opened, scope)
        need(ledger.getLong("version") == 1L && ledger.getLong("nextIngressSeq") == 1L && ledger.getLong("timeFloor") == 0L && ledger.getJSONArray("records").length() == 0 && ledger.getJSONArray("episodes").length() == 0)
        need(before.same(observe()))
      } finally { opened.fill(0) }
    }
    return b
  }
  /** Caller is solely BootstrapV1 after its concrete fixed-IO sync/readback.
   * No supplied durable=true or validator callback exists. */
  fun appendBound(proof: FoundationDeepLinkInboxBootstrapFilesV1.DurableBinding) { val raw = proof.checkedBytes(); val b = authenticate(raw); val s = observe(); need(s.complete == null); if (s.bound == null) { need(!files.hasInbox()); append("${prefix}bound.${b.rawHash()}", false) }; need(observe().bound == b.rawHash()); provider.openBoundInitial(raw) }
  fun appendComplete(proof: FoundationDeepLinkInboxBootstrapFilesV1.DurableInitial) { val raw = proof.checkedBytes(); val b = authenticate(raw); proof.checkedFor(b); val s = observe(); need(s.bound == b.rawHash()); if (s.complete == null) append("${prefix}complete.${b.rawHash()}", false); need(observe().complete == b.rawHash()); provider.openBoundInitial(raw) }
  private class AndroidBackend : Backend {
    private fun store() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    override fun aliases() = store().aliases()
    override fun load(alias: String): FoundationDeepLinkInboxKeyProviderV1.StoredKey? {
      val s = store(); if (!s.containsAlias(alias)) return null
      val key = s.getKey(alias, null) as? SecretKey ?: throw FoundationDeepLinkInboxBootstrapV1.Blocked()
      val info = SecretKeyFactory.getInstance(key.algorithm, "AndroidKeyStore").getKeySpec(key, KeyInfo::class.java) as KeyInfo
      return FoundationDeepLinkInboxKeyProviderV1.StoredKey(key, FoundationDeepLinkInboxKeyProviderV1.Metadata(info.keystoreAlias, key.algorithm, info.keySize, info.origin, info.purposes, info.blockModes.toList(), info.encryptionPaddings.toList(), info.digests.toList(), info.isUserAuthenticationRequired))
    }
    override fun create(alias: String, aes: Boolean) {
      check(!store().containsAlias(alias))
      val algorithm = if (aes) KeyProperties.KEY_ALGORITHM_AES else KeyProperties.KEY_ALGORITHM_HMAC_SHA256
      val purposes = if (aes) KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT else KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY
      val spec = KeyGenParameterSpec.Builder(alias, purposes).setKeySize(256).setUserAuthenticationRequired(false)
      if (aes) spec.setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setRandomizedEncryptionRequired(true) else spec.setDigests(KeyProperties.DIGEST_SHA256)
      KeyGenerator.getInstance(algorithm, "AndroidKeyStore").apply { init(spec.build()); generateKey() }
    }
  }
  companion object {
    fun forNativeContext(context: Context, files: FoundationDeepLinkInboxBootstrapFilesV1): FoundationDeepLinkInboxBootstrapKeysV1 = FoundationDeepLinkInboxBootstrapKeysV1(context.applicationContext.packageName, AndroidBackend(), files, FoundationDeepLinkInboxKeyProviderV1.forNativeContext(context.applicationContext))
    internal fun forNativeTesting(app: String, backend: Backend, files: FoundationDeepLinkInboxBootstrapFilesV1) = FoundationDeepLinkInboxBootstrapKeysV1(app, backend, files, FoundationDeepLinkInboxKeyProviderV1.forNativeTesting(app, backend))
  }
}
