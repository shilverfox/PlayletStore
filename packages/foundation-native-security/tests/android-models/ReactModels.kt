package com.facebook.react.bridge
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
interface NativeModule
interface Promise {fun resolve(value:Any?);fun reject(code:String,message:String)}
class TestPromise:Promise {
 var code:String?=null;var message:String?=null;var value:Any?=null;var settlements=0
 private val done=CountDownLatch(1)
 @Synchronized override fun resolve(value:Any?){check(++settlements==1);this.value=value;done.countDown()}
 @Synchronized override fun reject(code:String,message:String){check(++settlements==1);this.code=code;this.message=message;done.countDown()}
 fun await():TestPromise {check(done.await(5,TimeUnit.SECONDS));return this}
}
open class ReadableMap(private val data:Map<String,Any?>) {fun getString(key:String)=data[key] as String?}
class WritableMap(val data:MutableMap<String,Any?> = mutableMapOf()) {fun putString(key:String,value:String?){data[key]=value};fun putDouble(key:String,value:Double){data[key]=value};fun toHashMap()=HashMap(data)}
object Arguments {fun createMap()=WritableMap()}
class ReactApplicationContext(root:File){val noBackupFilesDir=File(root,"no-backup").apply{mkdirs()};val filesDir=File(root,"files").apply{mkdirs()};val packageName="org.example.securitytest"}
open class ReactContextBaseJavaModule(val reactApplicationContext:ReactApplicationContext):NativeModule {open fun getName():String="";open fun invalidate(){}}
annotation class ReactMethod

object JavaOnlyMap {fun of(vararg values:Any?):ReadableMap {val map=mutableMapOf<String,Any?>();for(i in values.indices step 2)map[values[i] as String]=values[i+1];return ReadableMap(map)}}
