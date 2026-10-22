package com.boilerplate

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat
import com.facebook.react.ReactApplication
import com.facebook.react.common.LifecycleState
import com.facebook.react.bridge.*
import com.facebook.react.module.annotations.ReactModule
import java.util.ArrayDeque
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicReference
import java.lang.ref.WeakReference
import org.json.JSONObject
import org.json.JSONArray

@ReactModule(name = FoundationDebugModule.NAME)
class FoundationDebugModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  companion object { const val NAME = "FoundationDebug"; private val identityInstances = mutableListOf<WeakReference<FoundationDebugModule>>() }
  private data class ScanTask(val requestId: String, val moduleId: String, val sessionId: String, val requestCode: Int, val promise: Promise)
  private data class ReloadTask(val requestId: String, val moduleId: String, val sessionId: String, val action: Runnable)
  private val main = Handler(Looper.getMainLooper())
  private val observer = Executors.newSingleThreadExecutor()
  private val closed = AtomicBoolean(false)
  private var scanning: ScanTask? = null
  private val reloads = mutableMapOf<String, ReloadTask>()
  private val retired = mutableSetOf<String>()
  private val history = ArrayDeque<String>()
  private var activityCode = 41000
  private val activityListener = object : BaseActivityEventListener() {
    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
      main.post {
        val task = scanning ?: return@post
        if (task.requestCode != requestCode || (data?.getStringExtra("requestId") != null && data.getStringExtra("requestId") != task.requestId)) return@post
        if (resultCode == Activity.RESULT_OK) {
          val text = data?.getStringExtra("qr")
          if (text != null && text.isNotEmpty() && text.length <= 16384) finishScan(task, null, text) else finishScan(task, "E_SCAN")
        } else finishScan(task, data?.getStringExtra("errorCode") ?: "E_CANCELLED")
      }
    }
  }
  init { context.addActivityEventListener(activityListener); synchronized(identityInstances){identityInstances.removeAll{it.get()==null};identityInstances.add(WeakReference(this))} }
  override fun getName() = NAME
  private fun identity(input: ReadableMap, key: String): String {
    require(input.getType(key) == ReadableType.String)
    val value = input.getString(key) ?: throw IllegalArgumentException()
    require(value.isNotEmpty() && value.length <= 256 && !value.any { it.code < 32 })
    return value
  }
  private fun remember(requestId: String) {
    retired.add(requestId); history.addLast(requestId)
    while (history.size > 1000) retired.remove(history.removeFirst())
  }
  private fun finishScan(task: ScanTask, code: String?, value: String? = null) {
    if (scanning !== task) return
    scanning = null; remember(task.requestId)
    if (code == null) task.promise.resolve(value) else task.promise.reject(code, "Native debug scan terminated")
  }
  private fun guard(promise: Promise): Boolean {
    if (!BuildConfig.FOUNDATION_INTERNAL_HOST) { promise.reject("E_NOT_INTERNAL", "Internal host required"); return false }
    if (closed.get()) { promise.reject("E_CANCELLED", "Debug module disposed"); return false }
    return true
  }
  @ReactMethod fun getCapabilities(promise: Promise) {
    val internal = BuildConfig.FOUNDATION_INTERNAL_HOST && !closed.get()
    promise.resolve(Arguments.createMap().apply {
      putBoolean("internalHost", internal)
      putBoolean("scan", internal && reactApplicationContext.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY))
      putBoolean("reload", internal && (reactApplicationContext.applicationContext as? ReactApplication)?.reactHost != null)
      putString("cameraPermission", if (ContextCompat.checkSelfPermission(reactApplicationContext, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) "granted" else "not-granted")
    })
  }
  @ReactMethod fun scan(input: ReadableMap, promise: Promise) {
    main.post {
      if (!guard(promise)) return@post
      try {
        val id = identity(input, "requestId"); val moduleId = identity(input, "moduleId"); val sessionId = identity(input, "sessionId")
        if (scanning?.requestId == id || reloads.containsKey(id) || retired.contains(id)) { promise.reject("E_DUPLICATE", "Duplicate debug request"); return@post }
        if (scanning != null || reloads.isNotEmpty()) { promise.reject("E_BUSY", "Debug action already active"); return@post }
        val activity = reactApplicationContext.currentActivity
        if (activity == null || activity.isFinishing || activity.isDestroyed || reactApplicationContext.lifecycleState != LifecycleState.RESUMED) { promise.reject("E_BACKGROUND", "Foreground host required"); return@post }
        if (!reactApplicationContext.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) { promise.reject("E_NO_CAMERA", "Camera unavailable"); return@post }
        activityCode = if (activityCode >= 60000) 41000 else activityCode + 1
        val task = ScanTask(id, moduleId, sessionId, activityCode, promise)
        scanning = task
        try { FoundationScanActivity.prepare(id); activity.startActivityForResult(Intent(activity, FoundationScanActivity::class.java).putExtra("requestId", id), task.requestCode) }
        catch (_: Exception) { FoundationScanActivity.cancel(id); finishScan(task, "E_UNAVAILABLE") }
      } catch (_: Exception) { promise.reject("E_INVALID_REQUEST", "Invalid debug scan request") }
    }
  }
  @ReactMethod fun cancel(input: ReadableMap, promise: Promise) {
    main.post {
      try {
        val id=identity(input,"requestId"); val moduleId=identity(input,"moduleId"); val sessionId=identity(input,"sessionId")
        val scan=scanning?.takeIf { it.requestId==id }; val reload=reloads[id]
        if ((scan!=null && (scan.moduleId!=moduleId || scan.sessionId!=sessionId)) || (reload!=null && (reload.moduleId!=moduleId || reload.sessionId!=sessionId))) { promise.reject("E_OWNER","Debug ownership mismatch"); return@post }
        if (scan!=null) { finishScan(scan,"E_CANCELLED"); FoundationScanActivity.cancel(id); promise.resolve(true) }
        else if(reload!=null) { main.removeCallbacks(reload.action); reloads.remove(id); remember(id); promise.resolve(true) }
        else promise.resolve(false)
      } catch (_:Exception) { promise.reject("E_INVALID_REQUEST","Invalid debug cancellation") }
    }
  }
  @ReactMethod fun cancelScope(input: ReadableMap,promise:Promise) {
    main.post {
      try {
        val moduleId=identity(input,"moduleId"); val sessionId=identity(input,"sessionId");var count=0
        scanning?.takeIf { it.moduleId==moduleId && it.sessionId==sessionId }?.let { finishScan(it,"E_CANCELLED");FoundationScanActivity.cancel(it.requestId);count++ }
        for(job in reloads.values.filter { it.moduleId==moduleId && it.sessionId==sessionId }) { main.removeCallbacks(job.action);reloads.remove(job.requestId);remember(job.requestId);count++ }
        promise.resolve(count)
      } catch (_:Exception) { promise.reject("E_INVALID_REQUEST","Invalid debug scope") }
    }
  }
  @ReactMethod fun reload(input:ReadableMap,promise:Promise) {
    main.post {
      if(!guard(promise))return@post
      try {
        val id=identity(input,"requestId");val moduleId=identity(input,"moduleId");val sessionId=identity(input,"sessionId")
        if(scanning?.requestId==id || reloads.containsKey(id)||retired.contains(id)){promise.reject("E_DUPLICATE","Duplicate debug request");return@post}
        if(scanning!=null||reloads.isNotEmpty()){promise.reject("E_BUSY","Debug action already active");return@post}
        val activity=reactApplicationContext.currentActivity
        if(activity==null||activity.isFinishing||activity.isDestroyed||reactApplicationContext.lifecycleState!=LifecycleState.RESUMED){promise.reject("E_BACKGROUND","Foreground host required");return@post}
        val host=(reactApplicationContext.applicationContext as? ReactApplication)?.reactHost
        if(host==null){promise.reject("E_UNAVAILABLE","RN host unavailable");return@post}
        val action=Runnable {
          if(reloads.remove(id)==null||closed.get())return@Runnable
          remember(id)
          if(reactApplicationContext.lifecycleState!=LifecycleState.RESUMED){Log.i(NAME,"RN reload skipped: background");return@Runnable}
          try {
            val app = reactApplicationContext.applicationContext as MainApplication
            app.bootSnapshot = try { FoundationBootLedger.prepareReload(reactApplicationContext) } catch (_: Exception) {
              org.json.JSONObject().put("schemaVersion", 1).put("revision", 0).put("bootId", "unavailable")
                .put("hostFailures", 3).put("hostPending", false).put("recoveryRequired", true)
                .put("blockedReleaseIds", org.json.JSONArray()).put("reason", "storage-unavailable")
            }
            if (app.bootSnapshot.getBoolean("recoveryRequired")) {
              host.destroy("foundation-native-recovery", null) { destroyed ->
                main.post { if (!activity.isFinishing && !activity.isDestroyed) activity.recreate() }
                if (!destroyed) Log.e(NAME, "RN recovery teardown failed")
              }
              return@Runnable
            }
            val task=host.reload("foundation-debug")
            observer.execute {
              try {
                val completed=task.waitForCompletion(30,TimeUnit.SECONDS)
                Log.i(NAME,"RN reload ${if(!completed) "timeout" else if(task.isFaulted()) "failed" else if(task.isCancelled()) "cancelled" else "completed"}")
              }catch(_:Exception){Log.e(NAME,"RN reload observer failed")}
            }
          } catch(_:Exception){Log.e(NAME,"RN reload command failed")}
        }
        reloads[id]=ReloadTask(id,moduleId,sessionId,action)
        promise.resolve(Arguments.createMap().apply { putBoolean("accepted",true) })
        main.postDelayed(action,100)
      }catch(_:Exception){promise.reject("E_INVALID_REQUEST","Invalid RN reload request")}
    }
  }
  private fun encodeIdentity(value:Any?):Any?=when(value){null,JSONObject.NULL->null;is JSONObject->value.keys().asSequence().associateWith{encodeIdentity(value.get(it))};is JSONArray->(0 until value.length()).map{encodeIdentity(value.get(it))};else->value}
  private fun cancelIdentityOwners(input:JSONObject) {
    val instances=synchronized(identityInstances){identityInstances.mapNotNull{it.get()}}
    // Pin retirement while taking native task-object references. Never call a
    // fenced Network.finish while Session is held (it enters that gate itself).
    val cancellations=FoundationSessionDebugIdentity.withCleanupPlan(reactApplicationContext,input){record->
      if(record.getString("status")=="completed")emptyList<()->Unit>() else {
        val owners=FoundationDebugIdentityRegistry.sessions(record).map{it.getJSONObject("owner")}.distinctBy{FoundationDebugIdentityRegistry.canonical(it)}
        instances.flatMap{instance->val network=instance.reactApplicationContext.getNativeModule(FoundationNetworkModule::class.java)
          if(network==null)emptyList()else owners.map{owner->network.captureDebugOwnerCancellation(owner.getString("moduleId"),owner.getString("sessionId"))}}
      }
    }
    for(cancel in cancellations)cancel()
    for(instance in instances){
      val done=CountDownLatch(1);val failure=AtomicReference<Exception?>(null)
      instance.main.post {try{
        // Scan/reload state lives on main. Read a new Session plan on this thread
        // and cancel immediately while retirement is pinned, without Network IO.
        FoundationSessionDebugIdentity.withCleanupPlan(instance.reactApplicationContext,input){record->
          if(record.getString("status")!="completed")for(owner in FoundationDebugIdentityRegistry.sessions(record).map{it.getJSONObject("owner")}){
            val moduleId=owner.getString("moduleId");val sessionId=owner.getString("sessionId")
            instance.scanning?.takeIf{it.moduleId==moduleId&&it.sessionId==sessionId}?.let{instance.finishScan(it,"E_CANCELLED");FoundationScanActivity.cancel(it.requestId)}
            for(job in instance.reloads.values.filter{it.moduleId==moduleId&&it.sessionId==sessionId}){instance.main.removeCallbacks(job.action);instance.reloads.remove(job.requestId);instance.remember(job.requestId)}
          }
        }
      }catch(error:Exception){failure.set(error)}finally{done.countDown()}}
      if(!done.await(3,TimeUnit.SECONDS)||failure.get()!=null)throw DebugIdentityException("E_DEBUG_IDENTITY_UNAVAILABLE")
    }
  }
  private fun identityOperation(method:String,raw:ReadableMap,promise:Promise){
    try{observer.execute{
      try{
        if(closed.get())throw DebugIdentityException("E_DISPOSED")
        val input=JSONObject(raw.toHashMap())
        val result=FoundationDebugIdentityCleanup.run(method,
          mutate={FoundationSessionDebugIdentity.operate(reactApplicationContext,method,input)},
          plan={FoundationSessionDebugIdentity.cleanupPlan(reactApplicationContext,input)},
          moduleLock={work->FoundationDebugIdentityFiles.locked(reactApplicationContext,work)},
          cancel={_->cancelIdentityOwners(input)},
          cleanup={registry,record->FoundationDebugIdentityFiles.assertOwned(reactApplicationContext,registry);FoundationDebugIdentityFiles.cleanup(reactApplicationContext,record)})
        if(closed.get())throw DebugIdentityException("E_DISPOSED")
        promise.resolve(Arguments.makeNativeMap(encodeIdentity(result) as Map<String,Any?>))
      }catch(error:Exception){val code=when(error){is DebugIdentityException->error.code;is NetworkFenceException->error.code;else->"E_DEBUG_IDENTITY_UNAVAILABLE"};promise.reject(code,"Debug identity operation unavailable")}
    }}catch(_:Exception){promise.reject("E_DISPOSED","Debug identity provider disposed")}
  }
  @ReactMethod fun getIdentityCapabilities(raw:ReadableMap,promise:Promise){try{val input=JSONObject(raw.toHashMap());require(input.keys().asSequence().toSet()==setOf("protocolVersion")&&input.get("protocolVersion") is Number&&input.getDouble("protocolVersion")==2.0&&!closed.get());promise.resolve(Arguments.makeNativeMap(mapOf("protocolVersion" to 2,"durableIdentityCleanup" to true,"sessionFence" to true,"legacyInventory" to true)))}catch(_:Exception){promise.reject("E_INVALID_REQUEST","Debug identity capabilities unavailable")}}
  @ReactMethod fun prepareIdentity(raw:ReadableMap,promise:Promise)=identityOperation("prepare",raw,promise)
  @ReactMethod fun registerIdentitySession(raw:ReadableMap,promise:Promise)=identityOperation("register",raw,promise)
  @ReactMethod fun registerIdentityStage(raw:ReadableMap,promise:Promise)=identityOperation("stage",raw,promise)
  @ReactMethod fun registerIdentityRepair(raw:ReadableMap,promise:Promise)=identityOperation("repair",raw,promise)
  @ReactMethod fun markIdentityExecuting(raw:ReadableMap,promise:Promise)=identityOperation("executing",raw,promise)
  @ReactMethod fun beginIdentityCleanup(raw:ReadableMap,promise:Promise)=identityOperation("begin",raw,promise)
  @ReactMethod fun completeIdentityCleanup(raw:ReadableMap,promise:Promise)=identityOperation("complete",raw,promise)
  @ReactMethod fun registerIdentityHandoff(raw:ReadableMap,promise:Promise)=identityOperation("handoff",raw,promise)
  @ReactMethod fun clearIdentityHandoff(raw:ReadableMap,promise:Promise)=identityOperation("clear",raw,promise)
  @ReactMethod fun consumeIdentityHandoff(raw:ReadableMap,promise:Promise)=identityOperation("consume",raw,promise)
  override fun invalidate() {
    closed.set(true);reactApplicationContext.removeActivityEventListener(activityListener)
    main.post {
      scanning?.let { finishScan(it,"E_CANCELLED");FoundationScanActivity.cancel(it.requestId) }
      for(job in reloads.values)main.removeCallbacks(job.action);reloads.clear()
    }
    observer.shutdown();super.invalidate()
  }
}
