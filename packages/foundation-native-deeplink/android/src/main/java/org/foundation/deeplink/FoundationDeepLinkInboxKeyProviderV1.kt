package org.foundation.deeplink

import android.content.Context
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.security.MessageDigest
import java.util.Enumeration
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import org.json.JSONArray
import org.json.JSONObject

/** Native-private S2a LOAD-ONLY candidate. No directory/key/alias creation,
 * filesystem access, general key/MAC/seal API, bootstrap effect, native
 * ingress/Session authority, production caller or capability readiness.
 * Namespace snapshots detect observed changes, not noncooperating OS ABA or
 * a Store transaction lock. Future bootstrap/protected head is a separate layer. */
internal class FoundationDeepLinkInboxKeyProviderV1 private constructor(
  private val appId: String, private val backend: Backend
) {
  class InvalidInput : IllegalArgumentException("E_INVALID_REQUEST")
  class Blocked : IllegalStateException("E_INBOX_KEY_STATE_BLOCKED")
  class DiscoveryLimit : IllegalStateException("E_INBOX_DISCOVERY_LIMIT")
  enum class Phase { NO_INSTALLATION_EVIDENCE, IN_PROGRESS, BOUND, COMPLETED }
  class Discovery private constructor(val phase: Phase, private val installation: String?) {
    fun inboxInstallation(): String? = installation
    override fun toString(): String = "InboxKeyDiscovery($phase)"
    internal companion object { internal fun of(phase: Phase, installation: String?) = Discovery(phase, installation) }
  }
  class InitialCandidate private constructor(clear: ByteArray, private val expected: FoundationDeepLinkInboxCodecV1.Scope) {
    private val captured = clear.copyOf()
    fun canonicalBytes(): ByteArray = captured.copyOf()
    fun ledger(): JSONObject = FoundationDeepLinkInboxCodecV1.decode(captured.copyOf(), expected)
    override fun toString(): String = "InboxInitialCandidate(private-not-stable)"
    internal companion object {
      // Even a native direct factory call runs the SAME complete OS verifier.
      internal fun authenticated(owner: FoundationDeepLinkInboxKeyProviderV1, raw: ByteArray): InitialCandidate {
        val result = owner.authenticateInitial(raw)
        return try { InitialCandidate(result.first, result.second) } finally { result.first.fill(0) }
      }
    }
  }
  /** Internal host-test seam. Production backend has NO create/delete methods. */
  internal interface Backend { fun aliases(): Enumeration<String>; fun load(alias: String): StoredKey? }
  internal class Metadata(
    val alias: String, val algorithm: String, val sizeBits: Int, val origin: Int, val purposes: Int,
    blockModes: List<String>, encryptionPaddings: List<String>, digests: List<String>, val userAuthenticationRequired: Boolean
  ) {
    val blockModes = blockModes.toList(); val encryptionPaddings = encryptionPaddings.toList(); val digests = digests.toList()
  }
  internal class StoredKey(val handle: SecretKey, val metadata: Metadata)
  private data class State(val installation: String?, val intent: String?, val aesAlias: String?, val authAlias: String?, val bound: String?, val complete: String?, val namespaceStamp: List<String>, val total: Int) {
    fun phase(): Phase = if (installation == null) Phase.NO_INSTALLATION_EVIDENCE else if (complete != null) Phase.COMPLETED else if (bound != null) Phase.BOUND else Phase.IN_PROGRESS
  }
  private class Read(val state: State, val aes: SecretKey?, val auth: SecretKey?)
  private val base: String
  init {
    try { FoundationDeepLinkInboxCodecV1.app(appId) } catch (_: Exception) { throw InvalidInput() }
    base = "foundation.c05.inbox.v1.${FoundationDeepLinkInboxBootstrapCodecV1.hash(appId.toByteArray(Charsets.US_ASCII))}"
  }
  private fun need(ok: Boolean) { if (!ok) throw Blocked() }
  private inline fun <T> guarded(work: () -> T): T = try { work() }
    catch (e: InvalidInput) { throw e } catch (e: DiscoveryLimit) { throw e } catch (e: Blocked) { throw e }
    catch (_: Exception) { throw Blocked() }
  private fun validUuid(s: String): Boolean = try { FoundationDeepLinkInboxCodecV1.uuid(s); true } catch (_: Exception) { false }
  private fun hex(s: String) = s.length == 64 && s.all { it in '0'..'9' || it in 'a'..'f' }
  private fun read(): Read {
    val s=FoundationDeepLinkInboxNamespaceV1.readOnce(appId,backend)
    val scope=s.installation
    val aesAlias=if(s.aes) "$base.aes.$scope" else null
    val authAlias=if(s.auth) "$base.auth.$scope" else null
    return Read(State(scope,s.intent,aesAlias,authAlias,s.bound,s.complete,s.stamp(),s.total),
      aesAlias?.let{FoundationDeepLinkInboxNamespaceV1.loaded(backend,it,true)},
      authAlias?.let{FoundationDeepLinkInboxNamespaceV1.loaded(backend,it,false)})
  }
  /** Complete observed OS namespace ONLY, no disk observation and no permission
   * to initialize. Recognized pre-BOUND partial states stay IN_PROGRESS. */
  fun observeExisting(): Discovery = guarded {
    val before = read(); val after = read(); need(before.state == after.state)
    Discovery.of(after.state.phase(), after.state.installation)
  }
  /** Caller bytes are untrusted. Only exact OS BOUND + actual auth-key HMAC +
   * AES-GCM + complete old codec + exact canonical EMPTY ledger can return.
   * This says nothing about durable files/current head or ingress authority. */
  fun openBoundInitial(rawBinding: ByteArray): InitialCandidate {
    val copied = try { FoundationDeepLinkInboxBootstrapCodecV1.preflight(rawBinding) }
      catch (_: Exception) { throw InvalidInput() }
    return InitialCandidate.authenticated(this, copied)
  }
  private fun decrypt(binding: FoundationDeepLinkInboxBootstrapCodecV1.Binding, aes: SecretKey, auth: SecretKey): ByteArray {
    val mac = Mac.getInstance("HmacSHA256"); mac.init(auth)
    val actual = mac.doFinal(binding.possessionInput())
    try { if (actual.size != 32 || !MessageDigest.isEqual(actual, binding.tag32())) throw Blocked() }
    finally { actual.fill(0) }
    val expected = binding.scope()
    val clear = FoundationDeepLinkInboxCryptoV1.openActive(binding.activeFrame(), expected, aes).canonicalBytes()
    if (!clear.contentEquals(emptyBytes(expected))) { clear.fill(0); throw Blocked() }
    return clear
  }
  private fun authenticateInitial(raw: ByteArray): Pair<ByteArray, FoundationDeepLinkInboxCodecV1.Scope> = guarded {
    val copied = try { FoundationDeepLinkInboxBootstrapCodecV1.preflight(raw) } catch (_: Exception) { throw InvalidInput() }
    val before = read(); val s = before.state
    need(s.bound != null && s.installation != null && before.aes != null && before.auth != null)
    val expected = FoundationDeepLinkInboxCodecV1.Scope(appId, s.installation!!, "android")
    val binding = try { FoundationDeepLinkInboxBootstrapCodecV1.decode(copied, expected) } catch (_: Exception) { throw InvalidInput() }
    need(binding.rawHash() == s.bound)
    val first = decrypt(binding, before.aes!!, before.auth!!)
    try {
      val after = read(); need(s == after.state && after.aes != null && after.auth != null)
      // Fresh handles must prove possession too; metadata/alias equality alone
      // cannot bless an observed replacement key under the same alias text.
      val fresh = decrypt(binding, after.aes!!, after.auth!!)
      try { need(first.contentEquals(fresh)); need(s == read().state); Pair(fresh.copyOf(), expected) }
      finally { fresh.fill(0) }
    } finally { first.fill(0) }
  }
  companion object {
    const val MAX_SCANNED_ALIASES = 4096
    fun forNativeContext(context: Context): FoundationDeepLinkInboxKeyProviderV1 = try {
      // No noBackup getter: factory never creates even the OS base directory.
      FoundationDeepLinkInboxKeyProviderV1(context.applicationContext.packageName, FoundationDeepLinkInboxNamespaceV1.AndroidBackend())
    } catch (_: Exception) { throw InvalidInput() }
    internal fun forNativeTesting(appId: String, backend: Backend) = FoundationDeepLinkInboxKeyProviderV1(appId, backend)
    private fun emptyBytes(scope: FoundationDeepLinkInboxCodecV1.Scope): ByteArray = FoundationDeepLinkInboxCodecV1.encode(JSONObject()
      .put("formatVersion", 1).put("purpose", FoundationDeepLinkInboxCodecV1.PURPOSE).put("platform", "android").put("appId", scope.appId).put("inboxInstallation", scope.inboxInstallation)
      .put("version", 1).put("nextIngressSeq", 1).put("timeFloor", 0).put("records", JSONArray()).put("episodes", JSONArray()), scope)
  }
}
