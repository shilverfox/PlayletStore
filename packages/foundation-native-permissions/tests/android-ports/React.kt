package com.facebook.react.bridge
interface NativeModule
interface Promise{fun resolve(value:Any?);fun reject(code:String,message:String);fun reject(code:String,message:String,cause:Throwable){reject(code,message)}}
class TestPromise:Promise{var result:Any?=null;var code:String?=null;var calls=0;override fun resolve(value:Any?){check(++calls==1);result=value};override fun reject(code:String,message:String){check(++calls==1);this.code=code}}
enum class ReadableType {String,Number,Boolean,Null}
open class ReadableMap(val values:Map<String,Any?>){fun hasKey(key:String)=values.containsKey(key);fun getType(key:String)=when(values[key]){is String->ReadableType.String;is Number->ReadableType.Number;is Boolean->ReadableType.Boolean;else->ReadableType.Null};fun getString(key:String)=values[key] as String?;fun getDouble(key:String)=(values[key] as Number).toDouble();fun getBoolean(key:String)=values[key] as Boolean}
class WritableMap(val data:MutableMap<String,Any?> = mutableMapOf()):ReadableMap(data){fun putString(key:String,value:String?){data[key]=value};fun putBoolean(key:String,value:Boolean){data[key]=value}}
object Arguments{fun createMap()=WritableMap()}
interface LifecycleEventListener{fun onHostResume();fun onHostPause();fun onHostDestroy()}
class ReactApplicationContext:android.content.Context(){var currentActivity:android.app.Activity?=null;var lifecycleState=com.facebook.react.common.LifecycleState.RESUMED;val listeners=mutableListOf<LifecycleEventListener>();fun addLifecycleEventListener(l:LifecycleEventListener){listeners.add(l)};fun removeLifecycleEventListener(l:LifecycleEventListener){listeners.remove(l)}}
open class ReactContextBaseJavaModule(val reactApplicationContext:ReactApplicationContext):NativeModule{open fun getName()="";open fun invalidate(){}}
annotation class ReactMethod
object UiThreadUtil {var immediate=true;val work=java.util.concurrent.ConcurrentLinkedQueue<()->Unit>();fun runOnUiThread(body:()->Unit){if(immediate)body() else work.add(body)};fun drain(){while(true)(work.poll()?:break).invoke()}}
