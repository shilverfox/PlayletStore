package com.facebook.react.bridge
interface NativeModule
interface Promise { fun resolve(value:Any?); fun reject(code:String,message:String) }
class TestPromise:Promise { var result:Any?=null;var code:String?=null;var calls=0;override fun resolve(value:Any?){check(++calls==1);result=value};override fun reject(code:String,message:String){check(++calls==1);this.code=code} }
class ReadableMap(val values:Map<String,Any?>){fun toHashMap()=HashMap(values)}
class WritableMap(val data:MutableMap<String,Any?> = mutableMapOf()){fun putString(k:String,v:String){data[k]=v};fun putBoolean(k:String,v:Boolean){data[k]=v};fun putInt(k:String,v:Int){data[k]=v}}
object Arguments{fun createMap()=WritableMap()}
class ReactApplicationContext:android.content.Context(){var active=true;var currentActivity:android.app.Activity?=android.app.Activity();var lifecycleState=com.facebook.react.common.LifecycleState.RESUMED;fun hasActiveReactInstance()=active}
open class ReactContextBaseJavaModule(val reactApplicationContext:ReactApplicationContext):NativeModule{open fun getName()="";open fun invalidate(){}}
annotation class ReactMethod
object UiThreadUtil{var immediate=true;val work=java.util.concurrent.ConcurrentLinkedQueue<()->Unit>();fun runOnUiThread(body:()->Unit){if(immediate)body() else work.add(body)};fun drain(){while(true)(work.poll()?:break).invoke()}}
