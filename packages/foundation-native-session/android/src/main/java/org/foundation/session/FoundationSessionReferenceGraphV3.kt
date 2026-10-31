package org.foundation.session

import org.foundation.storage.ResourceIdentityV3
import org.json.JSONObject

/** Full native retained reference graph; no IO and no producer grant. */
internal fun foundationSessionRetainedPinsV3(
    value: JSONObject,
    scopedTarget: ResourceIdentityV3,
    appId: String
): List<ResourceIdentityV3> {
  val result = linkedSetOf<ResourceIdentityV3>()
  fun add(raw: JSONObject) {
    result.add(
        ResourceIdentityV3(
            raw.getString("installation"),
            raw.getString("appId"),
            raw.getString("environment"),
            if (raw.isNull("accountId")) null else raw.getString("accountId"),
            raw.getLong("generation")))
  }
  fun addPublic(raw: JSONObject) {
    val f = raw.getJSONObject("fence")
    add(
        JSONObject()
            .put("installation", f.getString("installation"))
            .put("appId", appId)
            .put("environment", f.getString("environment"))
            .put("accountId", raw.get("accountId"))
            .put("generation", f.getLong("generation")))
  }
  result.add(scopedTarget)
  addPublic(value.getJSONObject("state"))
  value.optJSONObject("pending")?.optJSONObject("cleanupPrevious")?.let(::addPublic)
  val life = value.getJSONObject("lifecycle")
  val candidates = life.getJSONArray("candidates")
  for (i in 0 until candidates.length()) add(candidates.getJSONObject(i).getJSONObject("identity"))
  life.optJSONObject("candidateAuthorization")?.let { add(it.getJSONObject("identity")) }
  life.optJSONObject("cleanupConfirmation")?.let { add(it.getJSONObject("previous")) }
  for (name in listOf("debugHead", "networkHead")) {
    val head = value.getJSONObject(name)
    for (kind in listOf("live", "legacy")) {
      val rows = head.getJSONArray(kind)
      for (index in 0 until rows.length()) {
        val row = rows.getJSONObject(index)
        if (row.getString("status") != "completed") add(row.getJSONObject("identity"))
      }
    }
  }
  value
      .getJSONObject("debugHead")
      .getJSONObject("references")
      .optJSONObject("handoffEscrow")
      ?.let { escrow ->
        add(escrow.getJSONObject("sourceIdentity"))
        val eligible = escrow.optJSONObject("eligibleIdentity")
        if (eligible != null) add(eligible)
        else
            add(
                JSONObject(escrow.getJSONObject("sourceIdentity").toString())
                    .put("generation", escrow.getLong("targetGeneration")))
      }
  check(result.size <= 512) { "E_IDENTITY_METADATA_CAPACITY" }
  return result.toList()
}
