package com.facebook.react.bridge
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
interface NativeModule
interface Promise { fun resolve(value:Any?); fun reject(code:String,message:String?,error:Throwable?=null) }
class TestPromise:Promise {
 private val done=CountDownLatch(1)
 @Volatile var code:String?=null
 @Volatile var value:Any?=null
 val settlements=java.util.concurrent.atomic.AtomicInteger()
 override fun resolve(value:Any?){check(settlements.incrementAndGet()==1);this.value=value;done.countDown()}
 override fun reject(code:String,message:String?,error:Throwable?){check(settlements.incrementAndGet()==1);this.code=code;done.countDown()}
 fun await():TestPromise{check(done.await(8,TimeUnit.SECONDS)){"Promise timeout"};return this}
}
class ReactApplicationContext(root:File){val filesDir=File(root,"files").apply{mkdirs()}}
open class ReactContextBaseJavaModule(val reactApplicationContext:ReactApplicationContext):NativeModule {open fun getName():String="";open fun invalidate(){}}
annotation class ReactMethod
class WritableMap(val data:MutableMap<String,Any?> = mutableMapOf()) {
 fun putString(key:String,value:String?){data[key]=value}
 fun putBoolean(key:String,value:Boolean){data[key]=value}
 fun putDouble(key:String,value:Double){data[key]=value}
}
class WritableArray(val data:MutableList<Any?> = mutableListOf()) {fun pushMap(value:WritableMap){data.add(value.data)}}
object Arguments {fun createMap()=WritableMap();fun createArray()=WritableArray()}
