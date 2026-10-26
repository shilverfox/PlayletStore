package org.example.sessionruntimeconsumer

import android.content.Context
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import org.foundation.session.*
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import android.system.Os
import android.system.OsConstants

class SessionRuntimeHost(context:ReactApplicationContext):ReactContextBaseJavaModule(context) {
  override fun getName()="SessionRuntimeHost"
  /** Test-only fixed fixture comparison. Authorization is never returned to JS. */
  @ReactMethod fun checkFixtureAuthorization(input:ReadableMap,promise:Promise) {
    try {
      check(reactApplicationContext.packageName=="org.example.sessionruntimeconsumer")
      val raw=input.toHashMap()
      require(raw.keys==setOf("protocolVersion","identity","fence") && (raw["protocolVersion"] as? Number)?.toDouble()==2.0)
      @Suppress("UNCHECKED_CAST") val identity=raw["identity"] as Map<String,Any?>
      @Suppress("UNCHECKED_CAST") val fence=raw["fence"] as Map<String,Any?>
      val matched=FoundationSessionHttpService(reactApplicationContext).withFence(identity,fence,"native-session") { actual ->
        actual=="Bearer foundation-auth-restoration-fixture"
      }
      promise.resolve(Arguments.makeNativeMap(mapOf("matched" to matched,"tokenReturnedToJavaScript" to false)))
    } catch(error:Exception) {promise.reject("E_TEST_AUTH_COMPARISON","Native fixture comparison unavailable",error)}
  }
  @ReactMethod fun debug(method:String,input:ReadableMap,promise:Promise) {
    try {
      check(method in setOf("prepare","begin","complete"))
      val raw=JSONObject(input.toHashMap())
      if(method=="complete") {
        FoundationModuleStoragePort().withExclusiveLock(reactApplicationContext) {
          FoundationModuleStoragePort().validateEmptyLegacyInventory(reactApplicationContext)
          val plan=FoundationSessionDebugGateway.cleanupPlan(reactApplicationContext,raw)
          val record=plan.getJSONObject("record")
          check(record.getJSONArray("sessions").length()==0) {"Nonempty cleanup requires the full host inventory implementation"}
          FoundationSessionDebugGateway.withCleanupPlan(reactApplicationContext,raw) { exact ->
            check(exact.toString()==record.toString())
          }
        }
      }
      val result=FoundationSessionDebugGateway.operate(reactApplicationContext,method,raw)
      promise.resolve(Arguments.makeNativeMap(result.keys().asSequence().associateWith { key ->
        val value=result.get(key);if(value==JSONObject.NULL)null else if(value is JSONObject)value.toMap() else value
      }))
    } catch(error:Exception) {val base=reactApplicationContext.filesDir;val directory=File(base,"foundation")
      val metadata=JSONObject().put("contextFilesDir",base.path).put("canonicalFilesDir",base.canonicalPath).put("rootPath",directory.path).put("rootAbsolute",directory.absolutePath).put("rootCanonical",directory.canonicalPath)
      promise.reject("E_TEST_HOST",error.message+" "+metadata.toString(),error)}
  }
  private fun JSONObject.toMap():Map<String,Any?> = keys().asSequence().associateWith { key ->
    val value=get(key);when(value){JSONObject.NULL->null;is JSONObject->value.toMap();else->value}
  }
}
class SessionRuntimePackage:ReactPackage {
 override fun createNativeModules(context:ReactApplicationContext)=listOf(SessionRuntimeHost(context))
 override fun createViewManagers(context:ReactApplicationContext):List<ViewManager<*,*>> = emptyList()
}
