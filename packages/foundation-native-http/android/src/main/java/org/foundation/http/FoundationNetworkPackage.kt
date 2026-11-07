package org.foundation.http

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

/** Classic module exposed through the new-architecture legacy interop path. */
class FoundationNetworkPackage(private val configuration: HttpHostConfiguration = HttpHostConfiguration()) : BaseReactPackage() {
  override fun getModule(name: String, context: ReactApplicationContext): NativeModule? =
    if (name == FoundationNetworkModule.NAME) (configuration.moduleFactory?.invoke(context) ?: FoundationNetworkModule(context, configuration)) else null
  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
    mapOf(FoundationNetworkModule.NAME to ReactModuleInfo(
      FoundationNetworkModule.NAME,
      FoundationNetworkModule::class.java.name,
      false, false, false, false,
    ))
  }
}
