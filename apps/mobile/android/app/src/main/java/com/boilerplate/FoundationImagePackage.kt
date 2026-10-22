package com.boilerplate

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.ViewManager

class FoundationImagePackage : BaseReactPackage() {
  override fun getModule(name:String,context:ReactApplicationContext):NativeModule? = if(name==FoundationImageModule.NAME) FoundationImageModule(context) else null
  override fun createViewManagers(context:ReactApplicationContext):List<ViewManager<*,*>> = listOf(FoundationImageViewManager())
  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {mapOf(FoundationImageModule.NAME to ReactModuleInfo(FoundationImageModule.NAME,FoundationImageModule::class.java.name,false,false,false,false))}
}
