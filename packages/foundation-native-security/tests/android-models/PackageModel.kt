package com.facebook.react
import com.facebook.react.bridge.*
import com.facebook.react.module.model.ReactModuleInfoProvider
abstract class BaseReactPackage {abstract fun getModule(name:String,context:ReactApplicationContext):NativeModule?;abstract fun getReactModuleInfoProvider():ReactModuleInfoProvider}
