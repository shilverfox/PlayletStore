package com.facebook.react
interface ReactPackage{fun createNativeModules(context:com.facebook.react.bridge.ReactApplicationContext):List<com.facebook.react.bridge.NativeModule>;fun createViewManagers(context:com.facebook.react.bridge.ReactApplicationContext):List<com.facebook.react.uimanager.ViewManager<*,*>>}
