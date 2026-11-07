package org.foundation.files

/**
 * Trusted native host configuration. JS cannot enable namespace cleanup. Default consumers retain
 * all file/installer/lock operations, with debug cleanup denied. The value is fixed for this
 * package/module instance; no global configuration setter.
 */
class FilesHostConfiguration
@JvmOverloads
constructor(
    val allowDebugNamespaceCleanup: Boolean = false,
    val storageV3: org.foundation.storage.FoundationStorageLifecycleOwnerV3? = null,
    val moduleFactory: ((com.facebook.react.bridge.ReactApplicationContext) -> com.facebook.react.bridge.ReactContextBaseJavaModule)? = null,
)
