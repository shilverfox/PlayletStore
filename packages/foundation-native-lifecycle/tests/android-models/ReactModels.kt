package com.facebook.react.bridge
import android.app.Application
import com.facebook.react.common.LifecycleState
import com.facebook.react.modules.core.DeviceEventManagerModule
interface NativeModule
interface Promise {fun resolve(value:Any?);fun reject(code:String,message:String)}
class TestPromise:Promise {var value:Any?=null;var code:String?=null;var message:String?=null;var settlements=0;override fun resolve(value:Any?){check(++settlements==1);this.value=value};override fun reject(code:String,message:String){check(++settlements==1);this.code=code;this.message=message}}
enum class ReadableType {Null,Boolean,Number,String,Map,Array}
class ReadableMap(private val data:Map<String,Any?>) {fun toHashMap()=HashMap(data);fun getType(key:String)=when(data[key]){null->ReadableType.Null;is Number->ReadableType.Number;is String->ReadableType.String;is Boolean->ReadableType.Boolean;is Map<*,*>->ReadableType.Map;else->ReadableType.Array};fun getDouble(key:String)=(data[key]as Number).toDouble()}
class WritableMap(val data:MutableMap<String,Any?> = mutableMapOf()) {fun putString(k:String,v:String?){data[k]=v};fun putInt(k:String,v:Int){data[k]=v};fun putDouble(k:String,v:Double){data[k]=v}}
object Arguments {fun createMap()=WritableMap()}
interface LifecycleEventListener {fun onHostResume();fun onHostPause();fun onHostDestroy()}
class ReactApplicationContext(val applicationContext:Application=Application(),var lifecycleState:LifecycleState=LifecycleState.BEFORE_CREATE) {
 val lifecycleListeners=mutableListOf<LifecycleEventListener>();val events=mutableListOf<Pair<String,WritableMap>>();var removals=0;var active=true
 private val emitter=object:DeviceEventManagerModule.RCTDeviceEventEmitter {override fun emit(name:String,value:Any?){events.add(name to (value as WritableMap))}}
 fun addLifecycleEventListener(listener:LifecycleEventListener){lifecycleListeners.add(listener)}
 fun removeLifecycleEventListener(listener:LifecycleEventListener){check(lifecycleListeners.remove(listener));removals++}
 fun hasActiveReactInstance()=active
 @Suppress("UNCHECKED_CAST") fun <T> getJSModule(type:Class<T>):T=emitter as T
}
open class ReactContextBaseJavaModule(val reactApplicationContext:ReactApplicationContext):NativeModule {var invalidations=0;open fun getName()="";open fun invalidate(){invalidations++}}
annotation class ReactMethod
