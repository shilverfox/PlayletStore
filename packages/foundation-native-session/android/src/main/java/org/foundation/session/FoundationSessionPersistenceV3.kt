package org.foundation.session

import org.foundation.storage.*

import org.json.JSONObject
import org.json.JSONArray

/**
 * Native-private persistence constraints, NOT a Session3/domain reducer. The caller owns the real
 * Store lock/key/floors and seals encode's SAME bytes.
 */
internal class FoundationSessionPersistenceV3(
    private val app: String,
    private val installation: String
) {
  fun same(a: Any?, b: Any?) =
      FoundationDebugIdentityRegistry.canonical(a) == FoundationDebugIdentityRegistry.canonical(b)

  fun digest(v: Any?) = FoundationDebugIdentityRegistry.digest(v)

  /** Pure facts only. No current floor, asset bytes, key or authority result is retained. */
  class PureBindingFacts
  private constructor(
      private val appId: String,
      private val installation: String,
      private val strings: Map<String, String>,
      private val numbers: Map<String, Long>,
      private val sourceFloors: Map<String, FoundationCommitFloor?>,
      private val debugDigest: String
  ) {
    companion object {
      internal fun prepare(
          policy: FoundationSessionPersistenceV3,
          value: JSONObject
      ): PureBindingFacts {
        policy.encode(value)
        val ref = policy.reference(value) ?: error("V3 immutable asset required")
        val debug = policy.digest(value.getJSONObject("debugHead"))
        policy.checkMigrationDigests(value)
        val strings =
            listOf(
                    "sourceSessionCipherHash",
                    "sourceSetDigest",
                    "purpose",
                    "installation",
                    "appId",
                    "domain",
                    "assetId",
                    "cipherHash")
                .associateWith { ref.getString(it) }
        val numbers =
            listOf("sourceVersion", "sourceCount", "formatVersion").associateWith {
              ref.getLong(it)
            }
        val source = ref.getJSONObject("sourceFloors")
        check(source.getString("platform") == "android")
        val floors =
            listOf("network", "debug", "commit").associateWith { name ->
              if (source.isNull(name)) null
              else
                  source.getJSONObject(name).let {
                    FoundationCommitFloor(it.getLong("version"), it.getString("digest"))
                  }
            }
        return PureBindingFacts(
            policy.app,
            policy.installation,
            java.util.Collections.unmodifiableMap(strings),
            java.util.Collections.unmodifiableMap(numbers),
            java.util.Collections.unmodifiableMap(floors),
            debug)
      }
    }

    // A new fixed-schema reference is built for every physical observation.
    // Numbers remain Long; no JSONObject/string roundtrip or mutable alias escapes.
    private fun referenceCopy(): JSONObject {
      val reference = JSONObject()
      strings.forEach { (key, value) -> reference.put(key, value) }
      numbers.forEach { (key, value) -> reference.put(key, value) }
      val floors = JSONObject().put("platform", "android")
      sourceFloors.forEach { (key, value) ->
        floors.put(
            key,
            if (value == null) JSONObject.NULL
            else JSONObject().put("version", value.version).put("digest", value.digest))
      }
      return reference.put("sourceFloors", floors)
    }

    internal fun bindDynamic(
        app: String,
        currentInstallation: String,
        floors: Map<String, FoundationCommitFloor?>,
        witness: (JSONObject) -> JSONObject
    ) {
      check(appId == app && installation == currentInstallation) { "V3 pure binding scope changed" }
      val asset = witness(referenceCopy())
      check(asset.getString("assetId") == strings.getValue("assetId"))
      check(floors["network"] == sourceFloors["network"]) { "V3 Network legacy floor changed" }
      check(floors["debug"]?.digest == debugDigest) { "V3 Debug head floor mismatch" }
    }
  }

  internal fun preparePure(value: JSONObject): PureBindingFacts =
      PureBindingFacts.prepare(this, value)

  internal fun bindDynamic(
      facts: PureBindingFacts,
      floors: Map<String, FoundationCommitFloor?>,
      witness: (JSONObject) -> JSONObject
  ) = facts.bindDynamic(app, installation, floors, witness)

  fun reference(v: JSONObject): JSONObject? =
      v.getJSONObject("networkHead").getJSONObject("references").let {
        if (it.isNull("legacyNegative")) null else it.getJSONObject("legacyNegative")
      }

  fun encode(v: JSONObject) = FoundationSessionPayloadCodecV3.encode(v, app, installation)

  private fun keys(j: JSONObject) = j.keys().asSequence().toSet()

  private fun empty(o: JSONObject) =
      check(o.length() == 0) { "V3 uncontrolled enrollment/coverage" }

  private fun empty(a: JSONArray) = check(a.length() == 0) { "V3 uncontrolled producer facts" }

  fun migrationPreflight(v: JSONObject) {
    val life = v.getJSONObject("lifecycle")
    empty(life.getJSONObject("enrollment"))
    check(life.getLong("producerClosedThrough") == -1L)
    empty(life.getJSONArray("candidates"))
    check(life.isNull("candidateAuthorization") && life.isNull("cleanupConfirmation"))
    empty(v.getJSONArray("lifecycleReceipts"))
    for (n in listOf("debugHead", "networkHead")) {
      val h = v.getJSONObject(n)
      check(h.getLong("revision") == 0L)
      empty(h.getJSONObject("environments"))
      empty(h.getJSONArray("live"))
    }
    empty(v.getJSONObject("networkHead").getJSONArray("legacy"))
    val m = life.getJSONObject("migration")
    for (k in listOf("sourceDigests", "targetDigests")) check(
        keys(m.getJSONObject(k)).all { it in setOf("debug", "network") }) {
          "V3 unverifiable migration digest"
        }
    val done = m.getJSONArray("completedDomains")
    check(done.length() <= 1 && (done.length() == 0 || done.getString(0) == "network")) {
      "V3 unproven completed domain"
    }
  }

  /**
   * Native-only partial migration: preserves the authenticated V2 source and creates no coverage,
   * candidate, cleanup confirmation or producer rows.
   */
  fun partialMigrationTarget(source: JSONObject, migrationId: String): JSONObject {
    check(migrationId.matches(Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}")))
    check(source.getInt("schema") == 2 && !source.isNull("debugRegistry"))
    val registry = source.getJSONObject("debugRegistry")
    val legacy = JSONArray()
    val records = registry.getJSONArray("records")
    val debugDigest = digest(registry)
    for (i in 0 until records.length()) {
      val row = records.getJSONObject(i)
      legacy.put(
          JSONObject()
              .put("identity", row.get("identity"))
              .put("status", row.get("status"))
              .put("payload", JSONObject().put("sessions", row.get("sessions")))
              .put("sourceVersion", 2)
              .put("sourceDigest", debugDigest))
    }
    fun head(domain: String) =
        JSONObject()
            .put("formatVersion", 3)
            .put("domain", domain)
            .put("installation", installation)
            .put("appId", app)
            .put("revision", 0)
            .put("environments", JSONObject())
            .put("live", JSONArray())
            .put("legacy", if (domain == "debug") legacy else JSONArray())
            .put(
                "references",
                if (domain == "debug")
                    JSONObject().put("handoffEscrow", registry.get("handoffEscrow"))
                else JSONObject().put("legacyNegative", JSONObject.NULL))
    val debug = head("debug")
    val network = head("network")
    val target = JSONObject().put("schema", 3)
    for (k in listOf("state", "credentials", "pending", "receipts")) target.put(k, source.get(k))
    target.put("lifecycleReceipts", JSONArray()).put("debugHead", debug).put("networkHead", network)
    target.put(
        "lifecycle",
        JSONObject()
            .put("formatVersion", 3)
            .put("producerClosedThrough", -1)
            .put("enrollment", JSONObject())
            .put("candidates", JSONArray())
            .put("candidateAuthorization", JSONObject.NULL)
            .put("cleanupConfirmation", JSONObject.NULL)
            .put(
                "migration",
                JSONObject()
                    .put("id", migrationId)
                    .put("phase", "preparing")
                    .put(
                        "sourceDigests",
                        JSONObject()
                            .put("debug", debugDigest)
                            .put("network", digest(source.getJSONArray("networkRetirements"))))
                    .put(
                        "targetDigests",
                        JSONObject().put("debug", digest(debug)).put("network", digest(network)))
                    .put("completedDomains", JSONArray())
                    .put("legacyNetworkAsset", JSONObject.NULL)))
    val validated = FoundationSessionPayloadCodecV3.decode(encode(target), app, installation)
    migrationFacts(source, validated)
    return validated
  }

  fun migrationFacts(source: JSONObject, input: JSONObject) {
    migrationPreflight(input)
    check(source.getInt("schema") == 2 && !source.isNull("debugRegistry")) {
      "V3 source mapping required"
    }
    val state = source.getJSONObject("state")
    check(
        source.isNull("pending") &&
            state.getString("phase") in setOf("anonymous", "authenticated") &&
            !state.getBoolean("cleanupPending")) {
          "V3 source transition pending"
        }
    val target = JSONObject(input.toString())
    for (k in listOf("state", "credentials", "pending", "receipts")) check(
        same(source.get(k), target.get(k))) {
          "V3 migration changed $k"
        }
    val old = source.getJSONObject("debugRegistry")
    val rows = old.getJSONArray("records")
    val next = target.getJSONObject("debugHead").getJSONArray("legacy")
    check(next.length() == rows.length()) { "V3 legacy Debug rows lost" }
    val d = digest(old)
    for (i in 0 until rows.length()) {
      val r = rows.getJSONObject(i)
      val n = next.getJSONObject(i)
      check(
          n.getInt("sourceVersion") == 2 &&
              n.getString("sourceDigest") == d &&
              same(r.get("identity"), n.get("identity")) &&
              same(r.get("status"), n.get("status")) &&
              same(r.get("sessions"), n.getJSONObject("payload").get("sessions"))) {
            "V3 legacy Debug mapping changed"
          }
    }
    check(
        same(
            old.get("handoffEscrow"),
            target.getJSONObject("debugHead").getJSONObject("references").get("handoffEscrow"))) {
          "V3 Debug escrow lost"
        }
    check(reference(target) == null) { "V3 caller supplied asset" }
  }

  fun migrationTarget(source: JSONObject, input: JSONObject, ref: JSONObject): JSONObject {
    migrationFacts(source, input)
    val target = JSONObject(input.toString())
    val d = digest(source.getJSONObject("debugRegistry"))
    target.getJSONObject("networkHead").getJSONObject("references").put("legacyNegative", ref)
    val m = target.getJSONObject("lifecycle").getJSONObject("migration")
    m.put("legacyNetworkAsset", ref)
    m.put("sourceDigests", JSONObject().put("debug", d).put("network", ref.get("sourceSetDigest")))
    recomputeTargetDigests(target)
    encode(target)
    return target
  }

  fun recomputeTargetDigests(v: JSONObject) {
    val l = v.getJSONObject("lifecycle")
    if (!l.isNull("migration"))
        l.getJSONObject("migration")
            .put(
                "targetDigests",
                JSONObject()
                    .put("debug", digest(v.getJSONObject("debugHead")))
                    .put("network", digest(v.getJSONObject("networkHead"))))
  }

  fun checkMigrationDigests(v: JSONObject) {
    val l = v.getJSONObject("lifecycle")
    if (!l.isNull("migration")) {
      val m = l.getJSONObject("migration")
      check(
          keys(m.getJSONObject("sourceDigests")) == setOf("debug", "network") &&
              keys(m.getJSONObject("targetDigests")) == setOf("debug", "network"))
      check(same(m.getJSONObject("legacyNetworkAsset"), reference(v)))
      check(
          m.getJSONObject("targetDigests").getString("debug") ==
              digest(v.getJSONObject("debugHead")) &&
              m.getJSONObject("targetDigests").getString("network") ==
                  digest(v.getJSONObject("networkHead"))) {
            "V3 migration target digest"
          }
      val r = reference(v) ?: error("V3 asset required")
      check(m.getJSONObject("sourceDigests").getString("network") == r.getString("sourceSetDigest"))
      val h = v.getJSONObject("debugHead")
      val rows = h.getJSONArray("legacy")
      val old = FoundationDebugIdentityRegistry.newRegistry()
      val oldRows = old.getJSONArray("records")
      for (i in 0 until rows.length()) {
        val row = rows.getJSONObject(i)
        oldRows.put(
            JSONObject()
                .put("identity", row.get("identity"))
                .put("status", row.get("status"))
                .put("sessions", row.getJSONObject("payload").get("sessions")))
      }
      old.put("handoffEscrow", h.getJSONObject("references").get("handoffEscrow"))
      val oldDigest = digest(old)
      check(
          m.getJSONObject("sourceDigests").getString("debug") == oldDigest &&
              r.getJSONObject("sourceFloors").getJSONObject("debug").getString("digest") ==
                  oldDigest) {
            "V3 source Debug digest"
          }
      for (i in 0 until rows.length()) check(
          rows.getJSONObject(i).getString("sourceDigest") == oldDigest)
    }
  }

  fun metadataWrite(before: JSONObject, input: JSONObject): JSONObject {
    check(before.getInt("schema") == 3)
    val next = JSONObject(input.toString())
    for (k in
        listOf("schema", "state", "credentials", "pending", "receipts", "lifecycleReceipts")) check(
        same(before.get(k), next.get(k))) {
          "V3 metadata changed $k"
        }
    if (!next.getJSONObject("lifecycle").isNull("migration"))
        for (k in listOf("sourceDigests", "targetDigests")) check(
            keys(next.getJSONObject("lifecycle").getJSONObject("migration").getJSONObject(k)).all {
              it in setOf("debug", "network")
            }) {
              "V3 unverifiable metadata digest"
            }
    val oldLife = JSONObject(before.getJSONObject("lifecycle").toString())
    val newLife = JSONObject(next.getJSONObject("lifecycle").toString())
    if (!oldLife.isNull("migration") && !newLife.isNull("migration")) {
      oldLife.getJSONObject("migration").remove("targetDigests")
      newLife.getJSONObject("migration").remove("targetDigests")
    }
    check(same(oldLife, newLife)) { "V3 metadata changed lifecycle facts" }
    for (n in listOf("debugHead", "networkHead")) {
      val a = JSONObject(before.getJSONObject(n).toString())
      val b = JSONObject(next.getJSONObject(n).toString())
      val old = a.getLong("revision")
      val current = b.getLong("revision")
      check(current == old || (old < 9007199254740991L && current == old + 1)) {
        "V3 head revision regression/jump"
      }
      a.remove("revision")
      b.remove("revision")
      check(same(a, b)) { "V3 metadata changed head facts" }
    }
    recomputeTargetDigests(next)
    encode(next)
    return next
  }

  fun binding(
      value: JSONObject,
      floors: Map<String, FoundationCommitFloor?>,
      witness: (JSONObject) -> JSONObject
  ) {
    encode(value)
    val ref = reference(value) ?: error("V3 immutable asset required")
    val asset = witness(ref)
    check(asset.getString("assetId") == ref.getString("assetId"))
    val source = ref.getJSONObject("sourceFloors")
    val network =
        if (source.isNull("network")) null
        else
            source.getJSONObject("network").let {
              FoundationCommitFloor(it.getLong("version"), it.getString("digest"))
            }
    check(floors["network"] == network) { "V3 Network legacy floor changed" }
    check(floors["debug"]?.digest == digest(value.getJSONObject("debugHead"))) {
      "V3 Debug head floor mismatch"
    }
    checkMigrationDigests(value)
  }
}
