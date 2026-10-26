package org.foundation.appstore

import java.net.URI

internal class AppStorePolicyException(val code: String) : Exception(code)
internal object FoundationAppStorePolicy {
  private val scopeKeys = setOf("appId", "binaryAppId", "environment", "platform", "channel")
  private val requestKeys = scopeKeys + setOf("protocolVersion", "targetId", "uri")
  fun authorize(input: Map<String, Any?>, actualAppId: String, scope: Map<String, String>, targets: List<Map<String, String>>): Map<String, String> {
    if (input.keys != requestKeys || input["protocolVersion"] !is Number || (input["protocolVersion"] as Number).toDouble() != 1.0) throw AppStorePolicyException("E_INVALID_ARGUMENT")
    for (key in requestKeys - "protocolVersion") {
      val value = input[key]
      if (value !is String || value.isEmpty() || value.length > 256 || value.any { it.code < 32 }) throw AppStorePolicyException("E_INVALID_ARGUMENT")
    }
    if (targets.isEmpty()) throw AppStorePolicyException("E_UNSUPPORTED")
    if (targets.size > 64 || scope.keys != scopeKeys || scope["platform"] != "android" || scope["binaryAppId"] != actualAppId || scopeKeys.any { input[it] != scope[it] }) throw AppStorePolicyException("E_TARGET_REJECTED")
    val target = targets.singleOrNull { it["targetId"] == input["targetId"] } ?: throw AppStorePolicyException("E_TARGET_REJECTED")
    if (scopeKeys.any { target[it] != input[it] } || target["uri"] != input["uri"]) throw AppStorePolicyException("E_TARGET_REJECTED")
    try {
      val uri = URI(target["uri"])
      if (uri.scheme != "https" || uri.host.isNullOrEmpty() || uri.rawUserInfo != null || uri.rawFragment != null) throw AppStorePolicyException("E_TARGET_REJECTED")
      when (target["distribution"]) {
        "public" -> if (target["uri"] != "https://play.google.com/store/apps/details?id=$actualAppId") throw AppStorePolicyException("E_TARGET_REJECTED")
        "internal" -> if (uri.rawQuery != null) throw AppStorePolicyException("E_TARGET_REJECTED")
        else -> throw AppStorePolicyException("E_TARGET_REJECTED")
      }
    } catch (_: Exception) { throw AppStorePolicyException("E_TARGET_REJECTED") }
    return target
  }
}
