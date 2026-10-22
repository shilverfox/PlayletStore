package com.boilerplate
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
class FoundationDebugPackage:BaseReactPackage(){
 override fun getModule(name:String,context:ReactApplicationContext):NativeModule?=if(name==FoundationDebugModule.NAME)FoundationDebugModule(context)else null
 override fun getReactModuleInfoProvider():ReactModuleInfoProvider=ReactModuleInfoProvider{mapOf(FoundationDebugModule.NAME to ReactModuleInfo(FoundationDebugModule.NAME,FoundationDebugModule::class.java.name,false,false,false,false))}
}
