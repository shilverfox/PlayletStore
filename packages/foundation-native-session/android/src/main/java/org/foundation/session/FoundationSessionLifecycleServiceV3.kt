package org.foundation.session

import android.content.Context
import org.foundation.boot.FoundationBootLedger
import org.foundation.storage.*
import org.json.JSONObject
import java.util.concurrent.CompletableFuture

/**
 * Native business coordinator. Resource calls occur outside Session locks; each domain calls back
 * through the actual resource -> Boot -> Session gate.
 */
internal class FoundationSessionLifecycleServiceV3(context: Context) {
  private val context = context.applicationContext
  private val store = FoundationSessionStore(this.context)
  private val authority = FoundationSessionResourceAuthorityV3(this.context)

  private fun copy(value: JSONObject) = JSONObject(value.toString())

  private fun same(a: JSONObject, b: JSONObject) =
      FoundationDebugIdentityRegistry.canonical(a) == FoundationDebugIdentityRegistry.canonical(b)

  private fun fence(raw: JSONObject) =
      ResourceFenceV3(
          raw.getString("installation"),
          raw.getString("bootId"),
          raw.getString("realmId"),
          raw.getString("environment"),
          raw.getLong("generation"),
          raw.getLong("revision"))

  private fun identity(raw: JSONObject) =
      ResourceIdentityV3(
          raw.getString("installation"),
          raw.getString("appId"),
          raw.getString("environment"),
          if (raw.isNull("accountId")) null else raw.getString("accountId"),
          raw.getLong("generation"))

  private fun currentIdentity(state: JSONObject): ResourceIdentityV3 {
    val f = state.getJSONObject("fence")
    return ResourceIdentityV3(
        f.getString("installation"),
        context.packageName,
        f.getString("environment"),
        if (state.isNull("accountId")) null else state.getString("accountId"),
        f.getLong("generation"))
  }

  private fun <T> locked(
      fence: JSONObject,
      exactFence: Boolean = true,
      work: (FoundationSessionAttachV3, JSONObject) -> T
  ): T =
      FoundationBootLedger.withSessionGate(context, fence.getString("bootId")) {
        store.locked {
          val owner = FoundationSessionAttachV3.forBusiness(context, store)
          owner.recoverPendingExact()
          check(!owner.inspectReadOnly()) { "E_RECOVERY_REQUIRED" }
          val payload = store.attachV3Payload(store.attachV3Active())
          val actual = payload.getJSONObject("state").getJSONObject("fence")
          check(
              listOf("installation", "bootId", "realmId", "environment").all {
                actual.get(it) == fence.get(it)
              }) {
                "E_STALE_FENCE"
              }
          if (exactFence) check(same(actual, fence)) { "E_STALE_FENCE" }
          work(owner, payload)
        }
      }

  private val frozenOwners: List<ResourceDomainOwnerV3> by lazy {
    val factory =
        FoundationSessionHost.configuration().domainOwners
            ?: error("E_LIFECYCLE_OWNERS_UNAVAILABLE")
    val result = factory(authority).toList()
    check(result.size == 4 && result.map { it.domain }.toSet() == RESOURCE_DOMAINS_V3) {
      "E_LIFECYCLE_OWNERS_INVALID"
    }
    result
  }

  private fun owners() = frozenOwners

  fun capabilities(): JSONObject {
    val host = FoundationSessionHost.configuration()
    check(
        host.applicationId == context.packageName &&
            host.candidateKeyProviderEnabled &&
            host.candidateKeySigningPolicyHash.matches(Regex("[a-f0-9]{64}")) &&
            host.moduleAuthorizer != null &&
            host.authenticationProvider != null) {
          "E_LIFECYCLE_NOT_READY"
        }
    owners() // Native frozen exact-four registry, never JS booleans.
    return JSONObject()
        .put("protocolVersion", 3)
        .put("coverageRetirement", 1)
        .put("recoverableCommit", 1)
        .put("nativeProducerGate", true)
        .put("nativeCandidateBinding", true)
        .put("nativeCleanupConfirmation", true)
        .put("storageNativeLease", true)
        .put("publicSessionProtocol", 2)
  }

  fun ensure(request: JSONObject): JSONObject {
    check(
        request.keys().asSequence().toSet() == setOf("protocolVersion", "operationId", "fence") &&
            request.getInt("protocolVersion") == 3) {
          "E_INVALID_REQUEST"
        }
    val f = request.getJSONObject("fence")
    val cached = locked(f, false) { owner, _ -> owner.retainedReply(request, true) }
    if (cached != null) return cached
    val snapshot = locked(f) { _, value -> copy(value) }
    val state = snapshot.getJSONObject("state")
    val target = currentIdentity(state)
    // Each owner validates app/installation and reads back its real durable
    // head before publishing; no returned success boolean grants enrollment.
    for (owner in owners()) owner.enrollCurrent(target, fence(f))
    return locked(f) { owner, _ -> owner.commitLifecycle("native-ensure-lifecycle", request) }
  }

  fun acknowledge(request: JSONObject): JSONObject {
    val f = request.getJSONObject("currentFence")
    val cached = locked(f, false) { owner, _ -> owner.retainedReply(request, true) }
    if (cached != null) return cached
    return locked(f) { owner, _ -> owner.commitLifecycle("native-acknowledge-cleanup", request) }
  }

  fun prepare(request: JSONObject): CompletableFuture<JSONObject> {
    val f = request.getJSONObject("currentFence")
    val cached = locked(f, false) { owner, _ -> owner.retainedReply(request, true) }
    if (cached != null) return CompletableFuture.completedFuture(cached)
    val captured =
        locked(f) { _, value ->
          val state = value.getJSONObject("state")
          val life = copy(value.getJSONObject("lifecycle")).put("migration", JSONObject.NULL)
          val policy =
              FoundationSessionLifecyclePolicyV3(
                  context.packageName,
                  f.getString("installation"),
                  JSONObject().put("lifecycleBytes", 65536))
          val nativeContext = copy(request)
          nativeContext.remove("operationId")
          nativeContext.remove("credentials")
          policy.candidateContext(nativeContext, state, value.getJSONObject("pending"), life)
          FoundationSessionCandidateCommitmentV3.canonicalBytes(
                  JSONObject()
                      .put("identity", request.getJSONObject("identity"))
                      .put("transitionTicket", request.getString("transitionTicket"))
                      .put("credentials", request.get("credentials")))
              .fill(0)
          copy(value)
        }
    val target = request.getJSONObject("identity")
    val credentials = request.optJSONObject("credentials")
    val candidate = credentials?.let {
      SessionUnverifiedAuthenticationCandidate(
          target.getString("accountId"),
          it.getString("accessToken"),
          it.getLong("expiresAt"),
          if (it.has("refreshToken")) it.getString("refreshToken") else null)
    }
    val authRequest =
        SessionAuthenticationRequest(
            context.packageName,
            f.getString("installation"),
            f.getString("environment"),
            f.getString("bootId"),
            f.getString("realmId"),
            f.getLong("generation"),
            f.getLong("revision"),
            request.getString("operationId"),
            request.getString("transitionTicket"),
            captured.getJSONObject("pending").getString("intent"),
            candidate?.accountId,
            candidate)
    val authenticated =
        if (candidate == null)
            CompletableFuture.completedFuture<SessionVerifiedAuthentication?>(null)
        else
            FoundationSessionAuthentication.request(
                    FoundationSessionHost.configuration().authenticationProvider, authRequest)
                .thenApply<SessionVerifiedAuthentication?> { it }
    return authenticated.thenApply { verified ->
      check(candidate == null || (verified != null && candidate.matches(verified))) {
        "E_AUTHENTICATION_REJECTED"
      }
      locked(f) { owner, value ->
        // Concurrent logout/switch/fail, cold realm, ACK mutation or
        // cancellation cannot reuse the old provider completion.
        check(same(value.getJSONObject("pending"), captured.getJSONObject("pending"))) {
          "E_STALE_FENCE"
        }
        owner.prepareCandidate(request)
      }
    }
  }

  fun refresh(request: JSONObject): CompletableFuture<JSONObject> {
    val f = request.getJSONObject("fence")
    val cached = locked(f, false) { owner, _ -> owner.retainedReply(request, false) }
    if (cached != null) return CompletableFuture.completedFuture(cached)
    val captured =
        locked(f) { _, value ->
          val state = value.getJSONObject("state")
          val pending = value.getJSONObject("pending")
          check(
              state.getString("phase") == "authenticated" &&
                  !state.getBoolean("cleanupPending") &&
                  pending.getString("kind") == "refresh" &&
                  pending.getString("ticket") == request.getString("ticket") &&
                  pending.getString("ownerBoot") == f.getString("bootId") &&
                  pending.getString("ownerRealm") == f.getString("realmId") &&
                  pending.getLong("deadline") > android.os.SystemClock.elapsedRealtime()) {
                "E_STALE_FENCE"
              }
          copy(value)
        }
    val credentials = request.getJSONObject("credentials")
    val state = captured.getJSONObject("state")
    val target =
        JSONObject()
            .put("installation", f.getString("installation"))
            .put("appId", context.packageName)
            .put("environment", f.getString("environment"))
            .put("accountId", state.get("accountId"))
            .put("generation", f.getLong("generation"))
    FoundationSessionCandidateCommitmentV3.canonicalBytes(
            JSONObject()
                .put("identity", target)
                .put("transitionTicket", request.getString("ticket"))
                .put("credentials", credentials))
        .fill(0)
    val candidate =
        SessionUnverifiedAuthenticationCandidate(
            state.getString("accountId"),
            credentials.getString("accessToken"),
            credentials.getLong("expiresAt"),
            if (credentials.has("refreshToken")) credentials.getString("refreshToken") else null)
    val auth =
        SessionAuthenticationRequest(
            context.packageName,
            f.getString("installation"),
            f.getString("environment"),
            f.getString("bootId"),
            f.getString("realmId"),
            f.getLong("generation"),
            f.getLong("revision"),
            request.getString("operationId"),
            request.getString("ticket"),
            "refresh",
            candidate.accountId,
            candidate)
    return FoundationSessionAuthentication.request(
            FoundationSessionHost.configuration().authenticationProvider, auth)
        .thenApply { verified ->
          check(candidate.matches(verified)) { "E_AUTHENTICATION_REJECTED" }
          locked(f) { owner, value ->
            check(same(value.getJSONObject("pending"), captured.getJSONObject("pending"))) {
              "E_STALE_FENCE"
            }
            owner.refresh(request)
          }
        }
  }

  fun inspect(request: JSONObject): JSONObject {
    check(
        request.keys().asSequence().toSet() ==
            setOf("protocolVersion", "bootId", "environment", "operationId") &&
            request.getInt("protocolVersion") == 3) {
          "E_INVALID_REQUEST"
        }
    return FoundationBootLedger.withSessionGate(context, request.getString("bootId")) {
      store.locked {
        val owner = FoundationSessionAttachV3.forBusiness(context, store)
        owner.recoverPendingExact()
        val value = store.attachV3Payload(store.attachV3Active())
        val actual = value.getJSONObject("state").getJSONObject("fence")
        check(
            actual.getString("bootId") == request.getString("bootId") &&
                actual.getString("environment") == request.getString("environment")) {
              "E_STALE_FENCE"
            }
        var result: JSONObject? = null
        val rows = value.getJSONArray("lifecycleReceipts")
        for (index in 0 until rows.length()) if (rows
            .getJSONObject(index)
            .getString("operationId") == request.getString("operationId"))
            result = copy(rows.getJSONObject(index).getJSONObject("result"))
        // Compatibility literal means unknown, never a retry grant.
        copy(request)
            .put("status", if (result == null) "not-recorded" else "recorded")
            .put("result", result ?: JSONObject.NULL)
      }
    }
  }
}
