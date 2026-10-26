package com.facebook.react.module.model
class ReactModuleInfo(val name:String,val className:String,val canOverrideExistingModule:Boolean,val needsEagerInit:Boolean,val hasConstants:Boolean,val isCxxModule:Boolean)
fun interface ReactModuleInfoProvider {fun getReactModuleInfos():Map<String,ReactModuleInfo>}
