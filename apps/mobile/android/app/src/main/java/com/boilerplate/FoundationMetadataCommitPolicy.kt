package com.boilerplate
import org.json.JSONArray
import org.json.JSONObject

/** Payload/floor bindings shared by actual native adapters and host fault-cut tests. */
internal object FoundationMetadataCommitPolicy {
 fun session(value:JSONObject,floors:Map<String,FoundationCommitFloor?>){
  val rows=value.getJSONArray("networkRetirements");val retired=(0 until rows.length()).map{rows.getString(it)}
  FoundationNetworkFenceGuard.verifyRetirementFloor(retired,floors["network"]?.digest)
  val registry=value.get("debugRegistry");FoundationDebugIdentityRegistry.validate(registry)
  val debug=floors["debug"];check(if(debug==null)registry==JSONObject.NULL else registry!=JSONObject.NULL&&debug.digest==FoundationDebugIdentityRegistry.digest(registry)){"Commit debug binding"}
 }
 fun image(doc:JSONObject,floor:Long,identity:(JSONObject)->String):JSONArray {
  check(doc.keys().asSequence().toSet()==setOf("formatVersion","revision","selection","records")&&doc.get("formatVersion") is Number&&doc.getDouble("formatVersion")==2.0&&doc.get("revision") is Number&&doc.getDouble("revision")==floor.toDouble()){"E_IMAGE_LEDGER_CORRUPT"}
  if(!doc.isNull("selection"))identity(JSONObject().put("identity",doc.getJSONObject("selection")))
  val rows=doc.getJSONArray("records");check(rows.length()<=256){"E_IMAGE_LEDGER_CAPACITY"};val seen=mutableSetOf<String>()
  for(i in 0 until rows.length()){val r=rows.getJSONObject(i);check(r.keys().asSequence().toSet()==setOf("identity","status")&&r.getString("status") in setOf("prepared","pending","completed")){"E_IMAGE_LEDGER_CORRUPT"};check(seen.add(identity(r))){"E_IMAGE_LEDGER_CORRUPT"}}
  return rows
 }
}
