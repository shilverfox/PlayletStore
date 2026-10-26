package org.foundation.session

import org.foundation.http.*

import org.foundation.storage.*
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
}
