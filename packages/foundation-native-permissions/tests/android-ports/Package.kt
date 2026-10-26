package com.facebook.react
interface ReactPackage{fun createNativeModules(c:com.facebook.react.bridge.ReactApplicationContext):List<com.facebook.react.bridge.NativeModule>;fun createViewManagers(c:com.facebook.react.bridge.ReactApplicationContext):List<com.facebook.react.uimanager.ViewManager<*,*>>}
