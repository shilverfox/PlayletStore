package org.foundation.session

import org.json.JSONObject

/**
 * Pure fail-closed guest policy over an already authenticated complete payload. It grants nothing
 * and never mutates or discards old account data.
 */
internal object FoundationSessionAnonymousPolicyV3 {
  fun requireSource(value: JSONObject) {
    val state = value.optJSONObject("state") ?: value
    val pending = value.optJSONObject("pending")
    val previous = pending?.optJSONObject("cleanupPrevious")
    val life = value.optJSONObject("lifecycle")
    check(
        state.isNull("accountId") &&
            value.isNull("credentials") &&
            (previous == null || previous.isNull("accountId")) &&
            (pending == null || pending.optString("kind") != "refresh") &&
            life
                ?.optJSONObject("candidateAuthorization")
                ?.optJSONObject("identity")
                ?.isNull("accountId") != false) {
          "E_AUTHENTICATION_PROVIDER_REQUIRED"
        }
    life?.optJSONArray("candidates")?.let { rows ->
      for (i in 0 until rows.length()) check(
          rows.getJSONObject(i).getJSONObject("identity").isNull("accountId")) {
            "E_AUTHENTICATION_PROVIDER_REQUIRED"
          }
    }
  }
}
