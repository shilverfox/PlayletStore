package com.facebook.react.modules.core
object DeviceEventManagerModule {
  interface RCTDeviceEventEmitter {
    fun emit(eventName: String, event: Any?)
  }
}
