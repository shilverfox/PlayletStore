package com.boilerplate

import org.json.JSONObject

/** Production cleanup choreography. Never hold Session while waiting for module.
 * Finalizers hold module across the last Session commit. Cancellation captures
 * exact task references under Session and runs after release without module waits. */
internal object FoundationDebugIdentityCleanup {
 fun run(
  method:String,
  mutate:()->JSONObject,
  plan:()->JSONObject,
  moduleLock:((()->JSONObject)->JSONObject),
  cancel:(JSONObject)->Unit,
  cleanup:(JSONObject,JSONObject)->Unit
 ):JSONObject {
  if(method=="complete") {
   val first=plan()
   if(first.getJSONObject("record").getString("status")=="completed")return mutate()
   return moduleLock {
    val latest=plan();val record=latest.getJSONObject("record")
    if(record.getString("status")!="completed")cleanup(latest.getJSONObject("registry"),record)
    mutate()
   }
  }
  val receipt=mutate()
  if(method=="begin") {
   val first=plan()
   // cancel must capture native Task references under a fresh Session gate and
   // invoke those objects after gate release. Waiting for module here would stop
   // us cancelling a download that itself holds the installer module lock.
   if(first.getJSONObject("record").getString("status")!="completed")cancel(first.getJSONObject("record"))
  }
  return receipt
 }
}
